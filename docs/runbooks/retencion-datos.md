# Runbook — Retención y crecimiento acotado de datos (Item 28)

Área: `datos-supabase` · Migración: `supabase/migrations/20261225000000_retencion_crecimiento_acotado.sql` · Paridad en `frontend/supabase/schema.sql`.

> Regla de oro: ningún bot aplica esta migración a producción/cloud. Solo `bot:cto` en ventana coordinada, con `DATABASE_URL` y backup/PITR verificado (`docs/db-backup-pitr.md`, `scripts/PROD-WINDOW-CHECKLIST.md`).

## 1. Matriz de retención y justificación

| Dato | Hot (`public`) | Archivo frío (`internal`) | ¿Se borra alguna vez? | Justificación y consumidor real |
|---|---|---|---|---|
| `api_logs` | **30 días** (`cleanup_old_api_logs()`) | No (logs operativos) | Sí: solo logs de `api_logs` >30 días, en lotes de 5.000 (máx. 50.000 por llamada, `FOR UPDATE SKIP LOCKED`). En `run_retention_maintenance` piso duro 30 días. | `api-svc` escribe logs ligeros sin `request_body` (`api-svc/src/infrastructure/supabase-api-key-repository.ts:62-71`). Son logs operativos de API keys, no comprobantes de pago. |
| `payment_events` | **Indefinida** | No automático (ver §5) | **NUNCA** por retención (0 `DELETE`, 0 `UPDATE`). | Evidencia de webhooks MercadoPago (`mp_payment_id`, `event_type`, `order_id`, `analysis_id`, `processed_at`): auditoría fiscal/contable a años vista (horizonte conservador >=6 años en Chile). Además es el dedup previo a llamar a MercadoPago en `payment-svc/src/application/process-webhook.use-case.ts:54` (`is_payment_event_processed`, RPC en `payment-svc/src/infrastructure/adapters/supabase-payment-event-repository.adapter.ts:63`). En el flujo actual `payload` se inserta como `NULL` (`process-webhook.use-case.ts:82,107`), así que el volumen es bajo y proporcional a pagos reales. Corrige el riesgo de `20261215000000` que borraba `processed_at < now() - 90 días`. |
| `events` (16 tipos KPI/revenue protegidos) | **Sin borrado por retención** | No aplica | **NUNCA** desde `public.events` por retención. | Son los 11 `kpiEvents` de `frontend/src/domain/funnel-events.catalog.json` (`signup`, `upload`, `analysis_started`, `analysis_completed`, `analysis_failed`, `report_viewed`, `report_downloaded`, `claim_letter_generated`, `payment_succeeded`, `credits_purchased`, `claim_marked`) + 5 `legacyAliases` (`claim_status_changed`, `payment_success`, `payment_received`, `credit_purchased`, `user_registered`). `admin-svc` calcula North-star (`report_downloaded`, `claim_letter_generated`, `claim_marked`) leyendo **`public.events` all-time** (`admin-svc/src/infrastructure/adapters/supabase-metrics.repository.ts:79-86`) y asignando cada análisis a su **PRIMER** evento de acción (`admin-svc/src/domain/north-star.ts:1-25`). Borrar o mover esos eventos fuera de `public.events` reescribiría o borraría meses históricos de North-star y rompería el embudo KPI completo. Su volumen está acotado por acciones reales del ciclo de vida del usuario. |
| `events` (NO KPI: p.ej. `report_shared`, `payment_initiated`, o cualquier `eventType` string aceptado por `POST /v1/events` en `notification-svc/src/routes/notifications.ts:66`) | **180 días** (piso duro 180) | **`internal.events_archive`**: copia íntegra hasta que el evento cumpla **730 días** desde `created_at` | Hot: solo tras copia verificada en archivo, en lotes acotados (`SKIP LOCKED`). Frío: solo filas con `created_at` original >730 días. **Retención total acotada: 730 días.** | Telemetría de producto no crítica (incluye strings libres enviados a `/v1/events`). Se archiva íntegro antes de borrar en caliente (misma transacción: nunca hay `DELETE` de fila no archivada). Horizonte total de 2 años permite análisis de funnel estacional sin crecimiento ilimitado. |
| `analyses.raw_data` (array completo de transacciones bancarias parseadas) | **365 días** completos (piso duro 365); luego se conservan solo las transacciones marcadas por hallazgos | **`internal.analyses_raw_data_archive`**: array original completo durante **5 años** (`1825 días`) tras `archived_at` | La fila de `analyses` **NUNCA se borra**. `raw_data` nunca se pone en `NULL` (se compacta a subconjunto de arrays JSON). La copia fría solo se purga tras 5 años en archivo (**>=6 años totales** desde `analyses.created_at`), conservando siempre `anomalies` (tabla y JSONB), `ai_summary` e importes en `analyses`. | Solo se compactan análisis con `status = 'completed'`, `jsonb_array_length(raw_data) > 50` y no compactados antes. **`awaiting_payment`/`pending`/`processing` jamás se tocan** (el usuario aún debe desbloquear/ver el reporte completo; `get_analysis_report` solo entrega `raw_data` cuando `status='completed'`, `supabase/migrations/20261208000000_db_hardening2_p0.sql:192-200`). En `raw_data` caliente quedan exactamente las transacciones cuyo `id` aparece en `public.anomalies.transaction_refs` (JSONB) o `analyses.anomalies` (`transactionRefs`/`transaction_refs`), que son las que `download-report-button.tsx:34-41,144` usa para renderizar la evidencia de cada cobro en la carta. |

### Por qué archivo frío y no particionado mensual in-place para `events`

Convertir `public.events` a `PARTITION BY RANGE (created_at)` exige:

1. Reescritura completa bajo lock `ACCESS EXCLUSIVE` (bloquea inserts de frontend y servicios).
2. Cambiar la PK de `(id)` a `(id, created_at)` (Postgres exige incluir la clave de partición en toda PK), lo que rompe `ON CONFLICT (id)` e identidad de fila por `id` solo.
3. Rehacer/recuperar la vista `public.product_events` y sus policies/grants con coordinación multi-paquete.

La política de archivo frío es **expand/contract**: no cambia tablas ni PK de negocio, no toca policies RLS existentes, no toca `product_events`, es idempotente y reversible.

## 2. Programación segura (`pg_cron` primario, fallback `CRON_SECRET` coordinado)

### 2.1 `pg_cron` (mecanismo primario programado por la migración)

- La migración intenta `CREATE EXTENSION IF NOT EXISTS pg_cron` dentro de subtransacción PL/pgSQL. En Supabase (local y cloud) `pg_cron` está en `shared_preload_libraries` (verificado en local: `pg_cron` 1.6.4, Postgres 17.11). Si el entorno no lo tiene preloaded o falla la creación, **no aborta la migración**: emite `RAISE WARNING` explícito y deja documentado el fallback (§2.2).
- Si `pg_cron` está instalado, programa 2 jobs **únicos** usando `cron.schedule(jobname, schedule, command)`, que en `pg_cron >= 1.4` hace UPSERT por `(jobname, username)` (verificado en 1.6.4: re-ejecutar devuelve el mismo `jobid` y no duplica filas). Además elimina homónimos bajo otros `username` vía `cron.unschedule(jobid)` sobre filas existentes (no se llama `unschedule(text)` a ciegas porque lanza error si el nombre no existe — verificado en 1.6.4).
- Horarios en **GMT/UTC** (`cron.timezone` por defecto en Supabase local: `GMT`):
  - `cleanup-old-api-logs` → `15 3 * * *` → `SELECT public.cleanup_old_api_logs();`
  - `cleanup-append-only-tables` → `45 3 * * *` → `SELECT public.cleanup_append_only_tables(90);` (wrapper seguro; aunque reciba `90` aplica pisos duros: `api_logs` >=30d, `events` hot >=180d, `raw_data` >=365d, `payment_events` jamás).
- Ejecutan como `postgres` (owner, `rolbypassrls`), en la base `current_database()` (`postgres`). No requieren `CRON_SECRET` ni `service_role` en SQL ni en `cron.job.command`, ni dependen de red ni de un microservicio desplegado.
- Permisos `cron` (verificado local): `cron` schema solo tiene `USAGE` para `postgres`/`supabase_admin`. `anon`, `authenticated` y `service_role` reciben `ERROR: permission denied for schema cron` (SQLSTATE `42501`) aunque `has_function_privilege` reporte `true` por `EXECUTE` de `PUBLIC` (que no mira `USAGE` de schema). `scripts/verify-db-hardening.sql` chequea `USAGE` denegado para `anon`/`authenticated` y jobs únicos/activos con schedule y comando exactos.

Monitoreo read-only de jobs (operador con `DATABASE_URL`):

```sql
SELECT jobid, jobname, schedule, command, active, database, username
  FROM cron.job
 WHERE jobname IN ('cleanup-old-api-logs', 'cleanup-append-only-tables');

SELECT j.jobname, d.status, d.return_message, d.start_time, d.end_time
  FROM cron.job_run_details d
  JOIN cron.job j ON j.jobid = d.jobid
 WHERE j.jobname IN ('cleanup-old-api-logs', 'cleanup-append-only-tables')
 ORDER BY d.runid DESC
 LIMIT 20;
```

### 2.2 Fallback externo sin `pg_cron` (NO implementado como endpoint nuevo: requiere coordinación)

**No se agregó ningún endpoint HTTP nuevo en este PR** (especificación: no inventar endpoints sin acuerdo). Para entornos donde `pg_cron` no esté disponible:

- Patrón existente en el repo: `notification-svc/src/routes/claim-reminders.ts:14-25,42-49` (`claim-reminderRoutes`):
  - Responde `503` si `process.env.CRON_SECRET` no está configurado.
  - Autentica comparando el header **`x-cron-secret`** (valor directo del secreto, **NO** `Authorization: Bearer`) con `CRON_SECRET` usando `timingSafeEqual` (`safeEqual`, líneas 14-19), responde `401` si no calza.
  - Registro de rutas: `notification-svc/src/index.ts:88` (`claimReminderRoutes`) y `notification-svc/src/index.ts:80` (`rateLimit` global del servicio: tener en cuenta límite de requests por IP al programar el scheduler).
  - `CRON_SECRET` ya se inyecta en compose: `docker-compose.yml:143` (`CRON_SECRET: ${CRON_SECRET:-}`) y está documentado en `docs/runbooks/produccion.md:574,709`.
- **Bloqueo real en producción hoy:** `notification-svc` **NO está desplegado en producción** (`docs/runbooks/produccion.md:680`; solo frontend `cobro-detector` y `api-svc` tienen deploy automático en Vercel — `PLAN_EQUIPO_24-7.md` §4). Un job externo HTTP contra `notification-svc` no ejecutaría nada en prod hasta que se despliegue ese servicio.
- Alternativa de despliegue externo a coordinar con **`pagos-plataforma` vía CTO**: exponer un endpoint interno de mantenimiento en `api-svc` (único backend desplegado en Vercel; rutas registradas en `api-svc/src/index.ts:87-89`) o programar job en `notification-svc` solo tras su despliegue, autenticado con el mismo patrón `x-cron-secret` + `timingSafeEqual` + rate-limit, y que invoque con cliente `service_role` (`createServiceClient()`) las RPCs:
  - `rpc('cleanup_old_api_logs')`
  - `rpc('run_retention_maintenance', { p_dry_run: false })` (o `rpc('cleanup_append_only_tables', { p_retention_days: 90 })`)
- **No** usar `pg_net` desde `pg_cron` para llamar a HTTP con secretos incrustados en el comando del job: `cron.job.command` y logs de Postgres (`log_statement`/`pg_stat_statements`) dejarían el secreto en claro en catálogo/logs.

## 3. Seguridad, RLS y aislamiento cross-tenant

- Tablas `internal.events_archive` e `internal.analyses_raw_data_archive`:
  - Viven en schema `internal`, que **no** está en `db.schemas` de PostgREST (`["public", "graphql_public"]`) → inalcanzables por `/rest/v1/...`.
  - `ENABLE ROW LEVEL SECURITY` y **sin policies** para roles de usuario (patrón idéntico a `public.payment_events` en `20261113100000_payment_webhook_idempotency.sql:19-25`).
  - `REVOKE ALL ... FROM PUBLIC, anon, authenticated, service_role` → ni siquiera `service_role` las lee directamente por tabla (acceso solo desde las funciones `SECURITY DEFINER` de `postgres`); tampoco `TRUNCATE`/`TRIGGER`/`REFERENCES` para nadie salvo owner/superuser.
- Funciones públicas (`EXECUTE` revocado a `PUBLIC, anon, authenticated`, otorgado solo a `service_role`; pg_cron corre como `postgres` owner):
  - `public.cleanup_old_api_logs()` (`SECURITY INVOKER`, `search_path=''` — igual que antes, para no elevar privilegios innecesariamente).
  - `public.cleanup_append_only_tables(INTEGER DEFAULT 90)` (`SECURITY DEFINER`, `search_path=''` — firma y retorno `JSONB` sin cambios).
  - `public.run_retention_maintenance(INTEGER,INTEGER,INTEGER,INTEGER,INTEGER,INTEGER,INTEGER,BOOLEAN)` (`SECURITY DEFINER`, `search_path=''`, defaults en todos los args).
  - `public.restore_analysis_raw_data(UUID)` (`SECURITY DEFINER`, `search_path=''`).
- `public.events`, `public.api_logs`, `public.payment_events`, `public.analyses` mantienen RLS activa, sus policies intactas y `product_events` con `security_invoker=true` (verificado por `scripts/verify-db-hardening.sql` checks 16-18 y `scripts/verify-rls-cross-tenant.sql`).

## 4. Privacidad y retención de datos personales (Ley 19.628)

- `analyses.raw_data` archivado tiene FK `analysis_id REFERENCES public.analyses(id) ON DELETE CASCADE`: si el usuario borra su análisis (policy `analyses_delete_own`), su copia fría de transacciones también se borra automáticamente.
- `internal.events_archive` no tiene FK en `user_id` (evita bloquear borrados de cuentas por locks/FK sobre archivo frío). El borrado de cuenta limpia `user_id` en `events` caliente por `ON DELETE SET NULL` (FK a `profiles`). Para ejercer derecho de eliminación sobre lo ya archivado, un operador autorizado ejecuta (transaccional):

En `public.events` caliente el borrado de la cuenta ya deja `user_id = NULL` (`ON DELETE SET NULL`). Para purgar también el archivo frío de eventos no KPI de ese titular:

```sql
DELETE FROM internal.events_archive WHERE user_id = '<USER_UUID>';
```

> Nota legal: `payment_events` y `analyses` (con `anomalies` e importes) se conservan por obligación/evidencia contractual, contable y de defensa ante reclamos ante CMF/banco; si hubiera orden de eliminación total de cuenta, `payment_events` no tiene FK `user_id` (solo `order_id`/`analysis_id`) y su retención indefinida evita además doble procesamiento de webhooks.

## 5. Operación manual (solo operador con `service_role` o `DATABASE_URL`)

1. **Previsualizar candidatos sin escribir nada (`dry_run`):**
   ```sql
   SELECT public.run_retention_maintenance(p_dry_run => true);
   ```
   Devuelve los mismos campos que la corrida real (en dry-run cada conteo es el número de candidatos elegibles y no se ejecuta ningún DML), además de `cutoffs` y `retention_days_effective` ya con los pisos aplicados.
2. **Ejecutar mantenimiento real manual:**
   ```sql
   SELECT public.cleanup_old_api_logs();          -- api_logs >30 días (máx 50.000 por corrida)
   SELECT public.cleanup_append_only_tables(90);  -- wrapper seguro diario (usa pisos)
   -- o explícito con límites controlados:
   SELECT public.run_retention_maintenance(
     p_api_logs_days => 30,
     p_events_hot_days => 180,
     p_events_archive_days => 730,
     p_raw_data_hot_days => 365,
     p_raw_data_archive_keep_days => 1825,
     p_batch_size => 5000,
     p_max_batches => 10,
     p_dry_run => false
   );
   ```
3. **Restaurar `raw_data` completo de un análisis compactado** (p. ej. usuario necesita ver todos los movimientos en pantalla):
   ```sql
   SELECT public.restore_analysis_raw_data('<ANALYSIS_UUID>');
   -- {"restored": true, "restored_bytes": ..., "archive_rows_deleted": 1, "analysis_id": ...}
   ```
   Restaura el array íntegro en `public.analyses.raw_data` y elimina la fila del archivo en la misma transacción (queda disponible para futuras compactaciones, que volverán a ser idempotentes).

## 6. Coordinación con consumidores (hallazgos para CTO — NO editados en este PR)

| Archivo:línea | Dueño | Hallazgo / acción sugerida | ¿Bloquea este PR? |
|---|---|---|---|
| `notification-svc/src/routes/claim-reminders.ts:14-25,42-49` y `notification-svc/src/index.ts:88` | `pagos-plataforma` | Patrón existente `x-cron-secret` + `timingSafeEqual`. Solo si `pg_cron` no estuviera disponible en cloud, `pagos-plataforma` decide vía CTO dónde alojar job HTTP (nota: `notification-svc` no está desplegado en prod, `docs/runbooks/produccion.md:680`; `api-svc` sí, registro de rutas en `api-svc/src/index.ts:87-89`). | No (`pg_cron` es primario). |
| `admin-svc/src/infrastructure/adapters/supabase-metrics.repository.ts:79-86` y `admin-svc/src/domain/north-star.ts:1-25` | `pagos-plataforma` | North-star lee solo `public.events` all-time y usa PRIMER evento de acción. Por eso este PR nunca borra de `public.events` los tipos `report_downloaded`, `claim_letter_generated`, `claim_marked` (ni los demás KPI). Si en el futuro `admin-svc` uniera `events` + archivo/rollup histórico, se podría archivar también KPI viejos — coordinar cambio TS antes. | No. |
| `frontend/src/app/(dashboard)/historial/[id]/page.tsx:90,385,443-447` y `download-report-button.tsx:34-41,144` | `ux-frontend` | Tras compactar (>365 días), la carta descargable conserva intactas las transacciones de cada hallazgo (están en `raw_data` hot), `anomalies` e importes; el tab `Movimientos` mostrará solo las marcadas (o el mensaje "No hay movimientos guardados..." si no hubo marcadas). Mejora UX opcional futura: si el equipo quiere distinguir "movimientos archivados" de "sin movimientos", pedir vía CTO un RPC de lectura del conteo de archivo (este PR no toca TS ni `get_analysis_report`). Soporte ya puede restaurar con `restore_analysis_raw_data`. | No. |
| `scripts/verify-cloud-drift.sql:21-42` | `datos-supabase` | `local_versions` es una lista estática (`VALUES`) congelada en commit `c79b592` (comentario líneas 21-22 explica cómo refrescarla). Este archivo NO estaba en el alcance editable de Item 28, así que tras el merge habrá que añadir `('20261225000000')` a esa lista para que el script read-only no lo reporte como `local_only` residual. | No. |
| `AGENTS.md:24` | `cto` / `devops-release` (según propiedad) | El texto raíz aún dice "`cleanup_old_api_logs()` existe pero no está programado" y tablas "sin retención". Con este PR queda superado; fuera del alcance editable de Item 28 para no tocar `AGENTS.md`. | No. |
| `scripts/PROD-WINDOW-CHECKLIST.md` | `cto` / `devops-release` | Añadir paso de ventana: `verify-db-hardening.sql` ahora espera también `20261225000000` (o `schema.sql` equivalente); aplicar `20261225000000` en la misma ventana (o antes) que `20261215` si aún no se aplicó `20261215` en cloud. | No. |

## 7. Riesgo, despliegue y rollback

### Riesgos y mitigaciones
- **Riesgo preexistente en `main`:** `20261215000000_hardening_p0_remaining.sql` ya programa `cleanup-append-only-tables` (`30 3 * * *`) llamando a `cleanup_append_only_tables(90)` que borra `payment_events` >90 días y pone `analyses.raw_data = NULL` >90 días **si `pg_cron` está habilitado en el entorno**.
  - Hoy cloud está por detrás del repo (`docs/db-audit-2026-12-13.md`: migraciones aplicadas hasta `20261110002402`), así que `20261215` no debería estar aplicado aún — pero debe verificarse en ventana con `scripts/verify-cloud-drift.sql` y `SELECT jobname, schedule, command, active FROM cron.job` (si `pg_cron` está instalado).
  - **Orden recomendado en ventana:** aplicar `20261225000000_retencion_crecimiento_acotado.sql` **en la misma ventana y preferentemente antes/junto a `20261215`** (si `20261215` ya está aplicada, aplicar `20261225000000` inmediatamente reemplaza la función destructiva por el wrapper seguro y reprograma el job de `03:30` a `45 3 * * *`). Nunca programar `cleanup-append-only-tables` corriendo la versión de `20261215` en `pg_cron` sobre datos reales sin aplicar este fix antes de las 03:30 UTC.
- **Compatibilidad app en ejecución:** 100% expand-only. Sin `DROP` de tablas/columnas, sin cambio de firmas previas, sin tocar `get_analysis_report`, sin requerir deploy de código TS antes ni después (se puede aplicar antes o después del deploy de `main`).
- **Bloqueos de escritura:** todas las operaciones de borrado/compacción van en lotes acotados con `FOR UPDATE SKIP LOCKED` y topes (`p_batch_size` entre 1 y 50.000, `p_max_batches` entre 1 y 100, `raw_data` máx. 500 análisis por lote). En ejecución diaria normal el volumen diario elegible es pequeño. Índices `created_at` creados con `CONCURRENTLY` fuera de transacción.

### Rollback (no destructivo)
1. **Detener toda retención programada de inmediato (sin revertir datos ni tocar app):**
   ```sql
   SELECT cron.unschedule('cleanup-append-only-tables') FROM cron.job WHERE jobname = 'cleanup-append-only-tables';
   SELECT cron.unschedule('cleanup-old-api-logs') FROM cron.job WHERE jobname = 'cleanup-old-api-logs';
   -- o pausar sin borrar la definición:
   -- UPDATE cron.job SET active = false WHERE jobname IN ('cleanup-append-only-tables', 'cleanup-old-api-logs');
   ```
2. **Restaurar `analyses.raw_data` compactados desde el archivo frío** (bulk idempotente por operador con acceso DB):
   ```sql
   UPDATE public.analyses a
      SET raw_data = ar.raw_data
     FROM internal.analyses_raw_data_archive ar
    WHERE a.id = ar.analysis_id
      AND a.raw_data IS DISTINCT FROM ar.raw_data;
   -- Las filas restauradas pueden quedar en el archivo como respaldo (no estorban ni
   -- se vuelven a compactar mientras sigan en archive), o purgarse de forma selectiva
   -- solo tras verificarlas con DELETE acotado por analysis_id en el mismo tx.
   ```
   Para uno solo (restaura y además elimina su fila del archivo atómicamente) basta `SELECT public.restore_analysis_raw_data('<uuid>');`.
3. **Restaurar `events` archivados a `public.events`** (mientras no hayan superado los 730 días en archivo):
   ```sql
   INSERT INTO public.events (id, user_id, event_type, metadata, created_at)
   SELECT a.id, a.user_id, a.event_type, a.metadata, a.created_at
     FROM internal.events_archive a
    WHERE a.created_at >= now() - interval '180 days' -- o sin filtro para todo el archivo
   ON CONFLICT (id) DO NOTHING;
   ```
   (La vista `product_events` y las policies RLS ya apuntan a `public.events`, por lo que quedan visibles de inmediato.)
4. **NO hacer rollback a la definición de `20261215`** de `cleanup_append_only_tables` (reintroduce borrado de `payment_events` y `raw_data=NULL`). Si se revirtiera el PR en Git, aplicar una migración correctiva que mantenga los pisos no destructivos.
5. **Backup/PITR:** solo necesario para pérdidas previas (p. ej. si `20261215` ya hubiera corrido destructivamente en algún entorno). Ver `docs/db-backup-pitr.md`.

### Verificación post-aplicación en ventana (read-only)

```bash
psql "$DATABASE_URL" -X -v ON_ERROR_STOP=1 -f scripts/verify-db-hardening.sql
# En el checkout del merge se espera EXIT=0 y 18 NOTICE OK (incluye checks de retención y pg_cron).
```
