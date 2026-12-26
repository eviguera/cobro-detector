# Checklist — ventana en prod: hardening BD (20261123 + 20261208)

Checklist operativo para aplicar en **producción** dos migraciones ya mergeadas en `main`
que, a la fecha de este documento, siguen sin aplicarse en la nube:

| # | Archivo | PR | Qué deja |
|---|---------|----|----------|
| 1 | `supabase/migrations/20261123000000_db_hardening_fixes.sql` | #6 | `product_events` con `security_invoker`, refund company-aware, paywall solo `completed`, revocación de grants peligrosos, FKs de `payment_events`, CHECKs `NOT VALID`, índices `CONCURRENTLY` |
| 2 | `supabase/migrations/20261208000000_db_hardening2_p0.sql` | #11 | Correctiva **P0**: CHECK de `analyses.status` con `pending`, paywall por `anomalies`, vistas con `security_invoker` y columnas explícitas, `mark_analysis_failed` sin tocar `awaiting_payment`, mint de referido vía `add_credits`, `verify_api_key` sin `anon`, `get_analysis_report` en dos pasos, `search_path=''` |

Verificación: `scripts/verify-db-hardening.sql` (READ-ONLY, falla con `EXCEPTION` si falta algo).

> Nada de esto se aplica desde el repo: todo lo ejecuta una persona con acceso a la BD de prod.
> Ninguna de las dos migraciones tiene `DOWN`.

---

## 1) Prerrequisitos

- [ ] `DATABASE_URL` **directa** de Postgres de prod: `postgresql://postgres:<pass>@db.<ref>.supabase.co:5432/postgres`
      (Dashboard → Project Settings → Database → Connection string → *Direct connection*).
      **No** usar el pooler (`aws-0-<region>.pooler.supabase.com:6543`): las sesiones se multiplexan y los `CREATE INDEX CONCURRENTLY` / locks de sesión no son confiables.
- [ ] `psql` disponible (`psql --version`); alternativa: `scripts/apply-prod-migration.sh`, que cae a Docker (`postgres:17`) si no hay `psql`.
- [ ] Ventana acordada y comunicada (duración estimada: 10–20 min; los tres índices `CONCURRENTLY` son el tramo más largo).
- [ ] Roles definidos: **quién ejecuta** (una sola persona, una sola sesión `psql`) y **quién observa** (logs de Vercel, errores 5xx de `analysis-svc`/`payment-svc`, cola Redis).
- [ ] Si la ventana es con tráfico vivo: acordar pausar el worker de `analysis-svc` o drenar la cola (ver nota de orden en §4).
- [ ] `gh`/dashboard de Supabase abiertos para advisors y backups.

---

## 2) Pre-checks (solo lectura, antes de tocar nada)

Guardar la salida completa: es la línea base para el rollback y para el registro (§7).

```bash
export DATABASE_URL='postgresql://postgres:<pass>@db.<ref>.supabase.co:5432/postgres'
psql "$DATABASE_URL"
```

```sql
-- 2.1 Versión del server y sesión
SELECT version(), current_database(), current_user, now();

-- 2.2 Extensiones (20261208 exige digest(text,text) en extensions o public)
SELECT extname, extversion FROM pg_extension ORDER BY 1;
SELECT n.nspname FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
 WHERE p.proname = 'digest'
   AND pg_get_function_identity_arguments(p.oid) = 'text, text';

-- 2.3 Objetos prerequisito de 20261208 (si falta alguno, la migración falla)
SELECT to_regnamespace('internal') AS internal_schema,
       to_regclass('public.api_keys') AS api_keys,
       to_regclass('public.credits')  AS credits;

-- 2.4 product_events: relkind esperado 'v' y security_invoker (antes de la ventana
--     se espera reloptions NULL: sin security_invoker el RLS de events se salta)
SELECT c.relkind, c.reloptions
  FROM pg_class c WHERE c.oid = 'public.product_events'::regclass;

-- 2.5 Vistas afectadas
SELECT c.relname, c.reloptions
  FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
 WHERE n.nspname = 'public'
   AND c.relname IN ('product_events', 'analyses_with_company', 'orders_with_credits');

-- 2.6 Policies de anomalies (se espera anomalies_select_own sin filtro de status)
SELECT polname, polcmd, pg_get_expr(polqual, polrelid) AS using_expr
  FROM pg_policy WHERE polrelid = 'public.anomalies'::regclass
 ORDER BY 1;

-- 2.7 Grants de analyses que el hardening debe quitar
SELECT grantee, privilege_type, column_name
  FROM information_schema.column_privileges
 WHERE table_schema = 'public' AND table_name = 'analyses'
   AND grantee IN ('authenticated', 'anon')
   AND privilege_type IN ('SELECT', 'UPDATE', 'INSERT')
   AND column_name IN ('anomalies', 'encryption_key_base64', 'status')
 ORDER BY 1, 3, 2;

-- 2.8 RPCs presentes (firmas que verifica el script)
SELECT n.nspname, p.proname, pg_get_function_identity_arguments(p.oid) AS args
  FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
 WHERE n.nspname IN ('public', 'internal')
   AND p.proname IN ('get_analysis_report', 'charge_analysis_credit', 'refund_analysis_credit',
                     'mark_analysis_failed', 'verify_api_key', 'add_credits',
                     'consume_credit', 'handle_new_user')
 ORDER BY 1, 2;

-- 2.9 Columnas que usan las migraciones
SELECT attname FROM pg_attribute
 WHERE attrelid = 'public.analyses'::regclass AND NOT attisdropped
   AND attname IN ('credit_consumed_at', 'storage_path', 'storage_driver',
                   'encryption_key_base64', 'anomalies', 'status')
 ORDER BY 1;

-- 2.10 CHECK constraints de estado (anotar convalidated y la definición exacta)
SELECT conname, convalidated, pg_get_constraintdef(oid)
  FROM pg_constraint
 WHERE conrelid = 'public.analyses'::regclass AND conname LIKE '%status%';
```

```bash
# 2.11 Registrar el "antes": se ESPERA que falle con EXCEPTION (falta el hardening)
psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -f scripts/verify-db-hardening.sql 2>&1 | tee /tmp/verify-before.log
```

> Sesión de pre-checks sin `ON_ERROR_STOP` a propósito: si una consulta falla porque el objeto no existe (p. ej. `product_events`), ese "no existe" es en sí un dato que hay que anotar y la sesión debe seguir.

- [ ] Si el script **pasa entero** (`NOTICE` ×7, `DO`): el hardening ya está aplicado → **abortar la ventana**, no hay nada que hacer y hay drift entre repo y nube que hay que explicar.
- [ ] Anotar **cuál** de las 7 verificaciones falla primero (el `EXCEPTION` trae el prefijo `FALTA:`).

---

## 3) Snapshot / backup

- [ ] Confirmar en Supabase → Database → Backups que hay un backup reciente (diario en plan Free/Pro).
- [ ] Si hay **PITR** (add-on): confirmarlo activo y anotar la ventana de retención.
- [ ] Anotar **timestamp UTC** del punto de restauración elegido (debe ser ≤ inicio de la ventana y posterior al último backup).
- [ ] Confirmar que se sabe restaurar: quién tiene permiso, y que el restore crea una instancia/DB aparte o pausa la actual (según plan). Sin esto, el rollback de §6 no es ejecutable.

| Dato | Valor |
|---|---|
| Backup más reciente (UTC) | |
| PITR activo / retención | |
| Punto de restauración elegido (UTC) | |
| Responsable del restore | |

---

## 4) Aplicación

Orden: **20261123 → 20261208**. Las dos son idempotentes (se pueden re-ejecutar).

> ⚠️ **Orden — leer antes de ejecutar.** El encabezado de `20261208000000_db_hardening2_p0.sql` pide aplicarla **antes** de `20261123`; este checklist usa el orden 20261123 → 20261208 porque es el orden de merge y el resultado final es el mismo (20261208 hace `DROP CONSTRAINT` + `ADD CONSTRAINT` de `analyses_status_check`, así que gana su definición con `pending`).
> El riesgo concreto: `NOT VALID` **no exime** de validar filas nuevas, así que entre el fin de 20261123 y el fin de 20261208 un `INSERT` con `status='pending'` (el insert inicial de `analysis-svc`) falla. Mitigación obligatoria: correr los dos archivos **seguidos, en la misma sesión**, y pausar el worker de `analysis-svc` (o drenar la cola) durante el tramo. Si no se puede pausar el worker, invertir el orden: 20261208 primero.

```bash
cd /path/to/cobro-detector
export DATABASE_URL='postgresql://postgres:<pass>@db.<ref>.supabase.co:5432/postgres'

# 4.1 Migración 1 — dura segundos de DDL + índices CONCURRENTLY (minutos)
time psql "$DATABASE_URL" -v ON_ERROR_STOP=1 --echo-all \
  -f supabase/migrations/20261123000000_db_hardening_fixes.sql 2>&1 | tee /tmp/mig-20261123.log

# 4.2 Migración 2 — correctiva P0 (una sola transacción interna)
time psql "$DATABASE_URL" -v ON_ERROR_STOP=1 --echo-all \
  -f supabase/migrations/20261208000000_db_hardening2_p0.sql 2>&1 | tee /tmp/mig-20261208.log
```

Alternativa con el wrapper del repo (respeta `ON_ERROR_STOP=1`, sin transacción externa):

```bash
./scripts/apply-prod-migration.sh \
  20261123000000_db_hardening_fixes.sql 20261208000000_db_hardening2_p0.sql
```

**No usar `apply-prod-migration.sh chain`** para esta ventana: su lista termina en `20261123000000` y no incluye `20261208`.

**No usar `psql --single-transaction`** (ni `-1`): `20261123000000` abre y cierra su propio `BEGIN/COMMIT` y deja los tres `CREATE INDEX CONCURRENTLY` **fuera** de la transacción; envolverlo rompe la migración.

> Aplicar por `psql` **no** registra la migración en `supabase_migrations.schema_migrations`. Si el equipo además usa `supabase db push`, correrá ambas de nuevo (son idempotentes, no rompen) y recién ahí las registrará; avisar en el registro §7 para que nadie se asuste con un "re-apply".

Qué trae cada una (para reconocer fallos en el log):

- `20261123`: vista `product_events` con `security_invoker=true`; `refund_analysis_credit` company-aware; `get_analysis_report` solo `completed`; `confirm_order_paid` sin reacreditar; `dispatch_outgoing_webhooks` sin `wh.secret` en `pg_notify`; revocación de `INSERT/DELETE` en `profiles`, `EXECUTE` de `cleanup_old_api_logs` y de triggers; FKs `NOT VALID` de `payment_events`; CHECKs `NOT VALID`; 3 índices `CONCURRENTLY`.
- `20261208` (P0): `analyses_status_check` **con** `pending` (`NOT VALID`); policy `anomalies_select_own` con `analyses.status='completed'`; `analyses_with_company` / `orders_with_credits` con `security_invoker` y columnas explícitas (sin DEK/IV, `raw_data`, `anomalies`, `ai_summary`); `mark_analysis_failed` solo desde `pending`/`processing`; referidos vía `public.add_credits`; `verify_api_key` sin `anon`; `get_analysis_report` en dos pasos; `search_path=''` en todas las `SECURITY DEFINER`.
  El otro P0 del lote, **pago aprobado perdible**, no se arregla en este SQL: es del lado del código (`payment-svc` solo devuelve `null` ante `PGRST116`). Se cubre con el smoke del webhook (§5.6).

- [ ] Cada archivo salió con exit code 0 (`echo $?`) y sin `ERROR:` en el log.
- [ ] Duración registrada de cada uno.
- [ ] Si un índice `CONCURRENTLY` queda invalidado (el `psql` se cortó a mitad): `SELECT indexrelid::regclass, indisvalid FROM pg_index WHERE NOT indisvalid;` y reparar con `REINDEX INDEX CONCURRENTLY <idx>;`.

---

## 5) Verificación post

```bash
# 5.1 Debe pasar completo (7 NOTICE + DO), SIN EXCEPTION
psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -f scripts/verify-db-hardening.sql 2>&1 | tee /tmp/verify-after.log
```

> `verify-db-hardening.sql` valida **solo** los hallazgos de `20261123` (son los 7 checks). Lo específico de `20261208` — CHECK con `pending`, paywall de `anomalies`, vistas sin columnas sensibles, `mark_analysis_failed`, grants de `verify_api_key`, `search_path` — se verifica con 5.2–5.5 y con el smoke de §5.6.

```sql
-- 5.2 Estado final de los CHECK (deben existir y seguir NOT VALID: no se validan en esta ventana)
SELECT conname, convalidated, pg_get_constraintdef(oid)
  FROM pg_constraint
 WHERE conrelid = 'public.analyses'::regclass AND conname LIKE '%status%';

-- 5.3 RLS activa en las tablas afectadas (relrowsecurity = t)
SELECT c.relname, c.relrowsecurity, c.relforcerowsecurity
  FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
 WHERE n.nspname = 'public'
   AND c.relname IN ('analyses', 'anomalies', 'credits', 'orders', 'payment_events',
                     'events', 'api_logs', 'api_keys', 'profiles', 'companies', 'referrals')
 ORDER BY 1;

-- 5.4 Vistas con invoker y sin columnas sensibles
SELECT c.relname, c.reloptions
  FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
 WHERE n.nspname = 'public'
   AND c.relname IN ('product_events', 'analyses_with_company', 'orders_with_credits');
SELECT table_name, column_name FROM information_schema.columns
 WHERE table_schema = 'public'
   AND table_name IN ('analyses_with_company', 'orders_with_credits')
   AND column_name IN ('encryption_key_base64', 'encryption_key_iv', 'raw_data', 'anomalies', 'ai_summary');
-- esperado: 0 filas

-- 5.5 Específico de 20261208: paywall de anomalies, grants de verify_api_key, search_path
SELECT pg_get_expr(polqual, polrelid) AS policy_anomalies
  FROM pg_policy
 WHERE polrelid = 'public.anomalies'::regclass AND polname = 'anomalies_select_own';
-- debe filtrar por analyses.status = 'completed'

SELECT r.rolname,
       has_function_privilege(r.oid, 'public.verify_api_key(text)', 'EXECUTE')   AS pub_api_key,
       has_function_privilege(r.oid, 'internal.verify_api_key(text)', 'EXECUTE') AS int_api_key
  FROM pg_roles r
 WHERE r.rolname IN ('anon', 'authenticated', 'service_role')
 ORDER BY 1;
-- esperado tras esta ventana (hasta 20261208): anon = f|f; authenticated = t|f; service_role = t|t
-- Nota post-20261215000000 (estado final del repo): 20261215 revoca también authenticated -> anon = f|f; authenticated = f|f; service_role = t|t (lo exige scripts/verify-db-hardening.sql actual).

SELECT p.proname, p.proconfig
  FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
 WHERE n.nspname IN ('public', 'internal')
   AND p.proname IN ('handle_new_user', 'verify_api_key', 'consume_credit', 'can_access_company',
                     'add_credits', 'charge_analysis_credit', 'mark_analysis_failed', 'get_analysis_report')
 ORDER BY 1;
-- esperado: ninguna con proconfig NULL; las que reescribe 20261208 muestran search_path vacío (""),
-- no 'public' (pueden quedar overloads legacy, p. ej. public.consume_credit(uuid))
```

- [ ] Supabase → Advisors → **Security**: sin hallazgos nuevos (en particular: vistas `security_invoker`, `search_path` mutable, `anon` con `EXECUTE`).
- [ ] Supabase → Advisors → **Performance**: sin regresiones nuevas por las vistas/FKs (los advisors de FKs faltantes deben bajar).
- [ ] Logs de `analysis-svc` / `payment-svc`: sin 500 nuevos en los 10 min posteriores.
- [ ] **Smoke de dinero** (§5.6) con un **tenant de prueba**, nunca con datos de cliente real.

### 5.6 Smoke de dinero (tenant de prueba)

Reemplazar los UUID y ejecutar en la misma sesión `psql` (el rol `postgres` puede ejecutar las RPCs restringidas a `service_role`):

```sql
-- UUID del usuario del tenant de prueba y de dos análisis suyos.
-- Ojo: psql toma la línea completa como valor, así que el comentario va arriba.
\set test_user       '00000000-0000-0000-0000-000000000001'
\set analysis_id     '00000000-0000-0000-0000-000000000002'
\set analysis_await  '00000000-0000-0000-0000-000000000003'

-- a) charge + refund de crédito
SELECT public.charge_analysis_credit(:'analysis_id', NULL);  -- 'charged' | 'already' | 'no_credits'
SELECT total, used FROM public.credits WHERE user_id = :'test_user'::uuid AND company_id IS NULL;
SELECT public.refund_analysis_credit(:'analysis_id');        -- true; used vuelve al valor previo
SELECT total, used FROM public.credits WHERE user_id = :'test_user'::uuid AND company_id IS NULL;

-- b) mark_analysis_failed: solo desde pending/processing
BEGIN;
SELECT set_config('request.jwt.claims',
  json_build_object('sub', :'test_user', 'role', 'authenticated')::text, true);
SET LOCAL ROLE authenticated;
SELECT public.mark_analysis_failed(:'analysis_id');    -- true
SELECT public.mark_analysis_failed(:'analysis_await'); -- false (antes mataba awaiting_payment)
ROLLBACK;
```

- [ ] **Webhook de pago aprobado**: disparar un evento `payment` aprobado de MercadoPago contra `payment-svc` (sandbox o tenant de prueba) y confirmar: orden en `paid`, créditos acreditados **una sola vez**, fila en `payment_events` y respuesta 200.
- [ ] Repetir el mismo webhook (mismo id de evento): no debe reacreditar (idempotencia).

---

## 6) Rollback

No hay migraciones `DOWN`. Si algo falla:

1. **Detener escrituras**: pausar `analysis-svc` (HTTP + worker) y `payment-svc` para que no queden claims/credits a medias mientras se restaura.
2. **Decidir el alcance**:
   - `20261123` falló **dentro** de su `BEGIN/COMMIT` → con `ON_ERROR_STOP=1` `psql` corta y la transacción se revierte al cerrarse la sesión; los `CONCURRENTLY` posteriores no corrieron. No hace falta restaurar: corregir la causa y re-ejecutar (es idempotente).
   - `20261123` falló **después** de su `COMMIT` (en los índices `CONCURRENTLY`) → los cambios 1–8 ya están aplicados. Reparar el índice (`REINDEX INDEX CONCURRENTLY`) en vez de restaurar.
   - `20261208` falló → su `BEGIN/COMMIT` interno se aborta completo; el estado queda como lo dejó `20261123`. Corregir y re-ejecutar (idempotente).
   - Estado inconsistente, datos corruptos o no se puede explicar el fallo → **restaurar**.
3. **Restaurar** desde backup/PITR al timestamp anotado en §3 (Dashboard → Database → Backups → *Restore* / *Point in time*). Anotar hora de inicio y fin del restore.
4. **Validar tras restaurar**:
   - `scripts/verify-db-hardening.sql` debe **volver a fallar** con `FALTA:` (es el estado previo esperado).
   - Repetir §2.4–2.10 y comparar contra la línea base guardada (reloptions, policies, grants, CHECKs, RPCs).
   - `SELECT count(*) FROM public.analyses;` y `SELECT count(*), max(created_at) FROM public.payment_events;`: el restore puede haber perdido escrituras posteriores al punto elegido.
   - Reencolar/recuperar los análisis que quedaron en `pending`/`processing` y re-verificar los créditos del tenant de prueba.
5. **Reabrir tráfico** solo cuando §5.1–5.4 vuelvan a verde (o vuelvan al estado previo conocido si se decidió posponer la ventana).

---

## 7) Registro

```
Ventana hardening BD — <YYYY-MM-DD>
Ejecuta: <nombre>          Observa: <nombre>
DATABASE_URL: db.<ref>.supabase.co:5432 (directa)   Server: <version de 2.1>
Backup/PITR: <timestamp UTC del punto de restauración>

Pre (2.11): <FALTA: ...>                    /tmp/verify-before.log
20261123:   exit <0|N>   <mm:ss>            /tmp/mig-20261123.log
20261208:   exit <0|N>   <mm:ss>            /tmp/mig-20261208.log
Post (5.1): <OK 7 NOTICE | FALTA: ...>      /tmp/verify-after.log
Advisors:   security <nuevos?> / performance <nuevos?>
Smoke:      charge <...> / refund <...> / webhook <...> / idempotencia <...>
Incidencias: <ninguna | detalle + acción>
Rollback:   <no | restore a HH:MM UTC + validación>
Resultado:  <aplicado | aplicado con incidencias | revertido | pospuesto>
```

---

## Datos que este checklist no puede confirmar (verificar en la ventana)

- Si `20261123` ya está aplicada en la nube (el repo y prod van desfasados; §2.11 lo resuelve).
- Existencia de `internal`, `public.api_keys` y `digest(text,text)` en prod (§2.2–2.3).
- Backup/PITR disponibles y su retención (§3).
- Versión exacta del motor Postgres de prod (§2.1).
- Personas, fecha y duración real de la ventana.
