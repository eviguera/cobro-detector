# Eventos de conversión atómicos y robustos (`payment-svc`) — Item 19

Documento de trabajo de `pagos-plataforma`. **No aplica SQL**: todo lo marcado como
propuesta es para `datos-supabase` / `cto`. Los cambios de código de este PR están
exclusivamente dentro de `payment-svc/`.

## 1. Flujo real auditado (solo lectura)

| Etapa | Archivo:línea | Qué hace |
|---|---|---|
| Checkout (preferencia) | `payment-svc/src/application/create-payment.use-case.ts:23-70` | Crea `orders` (`pending`, `plan`, `credits_purchased`, `amount_clp`), crea preferencia MP con `externalReference: order.id`, guarda `mp_preference_id`. Devuelve `initPoint`/`init_point`. |
| Checkout Platino | `payment-svc/src/application/create-payment.use-case.ts:33-35` | Crea una orden `platino` pero **no** crea preferencia MP, **no** activa `success_plans` ni `orders.success_plan_active`; devuelve mensaje. |
| Checkout unlock | `payment-svc/src/application/create-payment.use-case.ts:74-114` | Crea preferencia MP con `externalReference: unlock_<analysisId>` y monto = 20% de `recoverable_amount` leído de DB (`routes/payments.ts:111-129`). No crea fila en `orders`. |
| Firma webhook | `payment-svc/src/application/process-webhook.use-case.ts:33-44` | `verifyWebhook(signature, rawBody, requestId)`; solo `type === 'payment'`; el `x-request-id` viene por header (`routes/payments.ts:80-82`). |
| Dedup previo | `process-webhook.use-case.ts:49-56` | `isProcessed(mp_payment_id)` antes de llamar a MP (RPC `is_payment_event_processed`). |
| Verificación pago | `process-webhook.use-case.ts:58-60` | `getPaymentStatus(paymentId)` → `externalRef`, `status`, monto/moneda. |
| Unlock (`unlock_*`) | `process-webhook.use-case.ts:62-84` | Solo `approved`; valida UUID; `markCompleted(analysisId)` (CAS `awaiting_payment → completed`); luego `record_payment_event`. |
| Orden normal | `process-webhook.use-case.ts:86-109` | Busca orden por `externalRef`; si `approved` valida moneda CLP y monto exacto (`:173-190`); `handleOrder` (`:123-171`). |
| Acreditación | `process-webhook.use-case.ts:139-160` | `confirmPaid(order.id, {...}, order.status)` → RPC `confirm_order_paid` (CAS `orders.status` + `add_credits` en una transacción; `supabase-order-repository.adapter.ts:86-103`). |
| Eventos conversión | `process-webhook.use-case.ts:97-108, 192-227` | **Después** del commit de la RPC: `emitPurchaseEvents` inserta `payment_succeeded` y, si `credits_purchased > 0`, `credits_purchased` en `events` vía `EventRepository.track`. Luego `record_payment_event`. |
| Persistencia eventos | `payment-svc/src/infrastructure/adapters/supabase-event-repository.adapter.ts:8-30` | Inserta en `events` y **traga** cualquier error (log + return). |
| Dedup pago | `supabase-payment-event-repository.adapter.ts:7-35` | `record_payment_event` (`ON CONFLICT (mp_payment_id) DO NOTHING`) / `is_payment_event_processed`. |
| Análisis del crédito | `analysis-svc/src/routes/analyze.ts:105-127` | `platino` no cobra crédito; si no, RPC `charge_analysis_credit`; `no_credits` → 402, `already` → 409. |
| Devolución crédito | `analysis-svc/src/infrastructure/analysis-job.processor.ts:191-221, 230-245`; `analysis-svc/src/routes/analyze.ts:145-161` | `refund_analysis_credit` en fallo terminal o fallo de encolado. |

## 2. Hallazgos

### 2.1 Corregido / mitigado en este PR (código dentro de `payment-svc/`, sin tocar archivos prohibidos)

| Sev. | Hallazgo | `archivo:línea` | Mitigación en este PR |
|---|---|---|---|
| **Alta** | Eventos de conversión se emiten **después** del commit de `confirm_order_paid` y con `catch` silencioso: un crash/error entre la acreditación y `emitPurchaseEvents` (o entre el 1.º y 2.º evento) pierde `payment_succeeded`/`credits_purchased` para siempre. Un replay posterior ve `order.status === 'paid'` y no reemite (`process-webhook.use-case.ts:133-137`). | `process-webhook.use-case.ts:97-108, 143-150, 192-227` | `ResilientEventRepositoryAdapter` (retry exponencial + `idempotency_key` determinística) y `SupabaseStrictEventRepositoryAdapter` (propaga errores). La atomicidad real requiere la migración SQL de §4 (propuesta a `datos-supabase`). |
| **Alta** | El adapter histórico `SupabaseEventRepositoryAdapter` atrapa error y resuelve `undefined`: envolverlo con retry **nunca reintenta** (cubierto por test explícito). | `supabase-event-repository.adapter.ts:8-30` | Nuevo `SupabaseStrictEventRepositoryAdapter` que propaga errores (y trata `23505` como éxito idempotente). Documentado el cableado en §3. |
| **Media** | Sin `idempotency_key` en `events`: si los eventos se emiten desde SQL y desde JS (o hay reintentos manuales), nada impide duplicados a nivel DB. | `schema.sql:1059-1065` (`events` sin clave de idempotencia); `process-webhook.use-case.ts:197-218` | El wrapper agrega `metadata.idempotency_key = payment:<mp_payment_id>:<event_type>`; se propone índice único (§4) y clave equivalente en la RPC SQL. |

### 2.2 Escalado a `datos-supabase` (SQL/RPC; este PR no aplica migraciones)

| Sev. | Hallazgo | `archivo:línea` | Propuesta |
|---|---|---|---|
| **Alta** | `confirm_order_paid` no inserta `events`: la acreditación y los eventos de conversión no son atómicos. | `supabase/migrations/20261123000000_db_hardening_fixes.sql:122-154`; `frontend/supabase/schema.sql:743-775` | Mover inserts a la RPC (§4.2), con `ON CONFLICT ((metadata->>'idempotency_key')) DO NOTHING`. |
| **Media-alta** | `orders.mp_payment_id` no tiene índice único: dos órdenes distintas podrían quedar asociadas al mismo pago si se invoca la RPC directamente/por bug. | `frontend/supabase/schema.sql:144` (columna), `:328` (índice no único); sin migración que lo haga único | `CREATE UNIQUE INDEX CONCURRENTLY ... ON public.orders (mp_payment_id) WHERE mp_payment_id IS NOT NULL` + pre-check de duplicados (§4.1). |
| **Media** | `confirm_order_paid` permite `p_expected_status IS NULL` y cualquier `status <> 'paid'` (incluido `refunded` → `paid` con acreditación). | `20261123000000_db_hardening_fixes.sql:137-145`; `schema.sql:758-765` | Exigir `p_expected_status IS NOT NULL` y `status IN ('pending','failed') AND status = p_expected_status`; validar `p_mp_payment_id` no vacío (§4.2). |
| **Media** | Drift repo↔fresh install: `schema.sql` define `confirm_order_paid` con `SET search_path = 'public'`, mientras la migración `20261123` usa `search_path = ''`. Un fresh install no queda igual que la nube migrada. | `frontend/supabase/schema.sql:752` vs `20261123000000_db_hardening_fixes.sql:131` | Al aplicar §4, actualizar también `schema.sql` a `search_path = ''` + versión con eventos (misma fuente de verdad). |
| **Media (operativa)** | `scripts/apply-prod-migration.sh chain` omite `20261208000000_db_hardening2_p0.sql` (P0 ya en repo) y `20261213000000_db_improvements_security_ux.sql`; la nube puede quedar con versiones viejas de `add_credits`, `charge_analysis_credit`, `mark_analysis_failed`, `get_analysis_report`, etc. | `scripts/apply-prod-migration.sh:34-44` (termina en `20261123000000`) | Agregar ambos archivos al array `FILES` (§6) y verificar grants/`search_path` en prod (§5). |
| **Media** | Ruta `unlock_`: no valida monto/moneda del pago contra el 20% esperado ni deja orden/auditoría; ante fallo de `record_payment_event` tras `markCompleted`, el reintento hace `markCompleted=false` y responde 200 **sin registrar nunca** `payment_events` (gap de auditoría/dedup; no hay doble desbloqueo gracias al CAS). | `process-webhook.use-case.ts:62-84`; `supabase-analysis-repository.adapter.ts:13-21`; `schema.sql:1180-1201` | Requiere editar archivo prohibido (autorización CTO): validar `transactionAmount`≈`round(recoverable_amount*0.2)` y `currencyId=CLP` (cuando MP los entrega) y, si `markCompleted` devuelve false, comprobar estado `completed` y llamar igual a `record_payment_event` (idempotente). Alternativa: RPC SQL `confirm_unlock_paid` atómica (análogo a `confirm_order_paid`). |
| **Baja** | `process-webhook.use-case.ts:163-170` + `supabase-order-repository.adapter.ts:60-84`: `updateStatus` con `expectedStatus` permite mover una orden `refunded` a `pending`/`failed` con una notificación no aprobada. | citados | Restringir transiciones en adapter/SQL a `pending/failed` o agregar CHECK/trigger de transición. |
| **Baja (producto)** | No existe activación de Plan Platino: `success_plans` y `orders.success_plan_active` nunca se escriben; `createPayment` Platino crea orden sin preferencia. | `create-payment.use-case.ts:33-35`; `schema.sql:258-270`; `schema.sql:148` | RPC propuesta `activate_success_plan` (§7); requiere decisión de producto sobre momento/cobro. |
| **Baja** | Ruta `unlock_` no emite evento de conversión (`report_unlocked`/`payment_succeeded`); solo unlock orders emiten `payment_succeeded`/`credits_purchased`. | `process-webhook.use-case.ts:75-83` | Definir con producto si Platino/unlock debe emitir evento y con qué `idempotency_key` (`payment:<mp_payment_id>:report_unlocked`). |

### 2.3 Verificado sin defecto (evidencia en §8)

- `confirm_order_paid` concurrente (mismo `mp_payment_id`, misma orden): **exactamente uno** devuelve `true`, créditos una vez, 2 eventos una vez. El `UPDATE` condicional serializa por lock de fila.
- `markCompleted` (CAS `analyses.status='awaiting_payment'`): concurrente, **solo uno** actualiza la fila; el otro 0 filas. Idempotente.
- `record_payment_event`: primera llamada `true`, duplicado `false` (`ON CONFLICT (mp_payment_id) DO NOTHING`); corta reintentos correctamente en la ruta de orden. `GET DIAGNOSTICS inserted = ROW_COUNT` con variable `BOOLEAN` funciona en PostgreSQL (1→`t`, 0→`f`; probado en PG local).
- `add_credits`: advisory xact lock por usuario + `UPDATE` atómico; `credits_user_company_unique` evita filas personales duplicadas.
- `charge_analysis_credit`: claim atómico con `UPDATE ... WHERE credit_consumed_at IS NULL`; concurrente devuelve `already`; si `consume_credit` falla revierte el flag y devuelve `no_credits`.
- `refund_analysis_credit`: `SELECT ... FOR UPDATE` sobre `analyses WHERE credit_consumed_at IS NOT NULL`; concurrente devuelve `false` al segundo; rama empresa (`company_id`) descuenta `used` solo si `used > 0` y no limpia el flag si no pudo.
- `internal.consume_credit`: `FOR UPDATE` sobre `credits` + `used = used + 1`; el grant está solo en `service_role` (`20261208000000_db_hardening2_p0.sql:347-348`).

## 3. Cambios en `payment-svc/` y cableado pendiente

Archivos nuevos:

- `src/infrastructure/adapters/resilient-event-repository.adapter.ts`
  - `withEventIdempotencyKey` / `buildEventIdempotencyKey`: agrega
    `metadata.idempotency_key = payment:<mp_payment_id>:<event_type>` (respeta
    una clave explícita; no toca eventos sin `mp_payment_id`).
  - `ResilientEventRepositoryAdapter`: envuelve un `EventRepository`, reintenta
    con backoff exponencial (`baseDelayMs * 2^(intento-1)`, tope `maxDelayMs`;
    defaults: 3 intentos, 100 ms base, 2000 ms tope), loguea/`onExhausted` al
    agotar y por defecto NO lanza (best-effort). Opción `throwOnExhausted`,
    `sleep` inyectable.
- `src/infrastructure/adapters/supabase-strict-event-repository.adapter.ts`
  - Inserta en `events` y **lanza** en error para habilitar retry; `23505`
    (violación del índice único de idempotencia) = éxito idempotente.
- Tests nuevos:
  - `src/infrastructure/adapters/resilient-event-repository.adapter.test.ts`
  - `src/application/process-webhook-event-delivery.test.ts`

### Cableado recomendado (REQUIERE autorización de CTO: `routes/payments.ts` es archivo prohibido)

En `payment-svc/src/routes/payments.ts`, reemplazar la construcción del adapter
(actual línea 20) por:

```ts
import { ResilientEventRepositoryAdapter } from '../infrastructure/adapters/resilient-event-repository.adapter.js'
import { SupabaseStrictEventRepositoryAdapter } from '../infrastructure/adapters/supabase-strict-event-repository.adapter.js'

// Antes: const eventRepo = new SupabaseEventRepositoryAdapter(supabase)
const eventRepo = new ResilientEventRepositoryAdapter(
  new SupabaseStrictEventRepositoryAdapter(supabase),
  { maxAttempts: 3, baseDelayMs: 100, maxDelayMs: 2000 },
)
```

> No envolver `SupabaseEventRepositoryAdapter`: atrapa el error internamente y
> el retry nunca se ejecuta (test explícito en
> `resilient-event-repository.adapter.test.ts`).

El `ProcessWebhookUseCase` existente no cambia: sigue llamando `track()` para
ambos eventos y `emitPurchaseEvents` conserva su `catch`. Con el wrapper
cableado, cada `track()` reintenta y adjunta la `idempotency_key`.

## 4. Migración SQL propuesta para `datos-supabase` (NO APLICADA)

Archivo sugerido: `supabase/migrations/20261226000000_payment_events_atomicity.sql`.
Orden: primero **pre-checks** (si devuelven filas, resolver antes); luego
índices `CONCURRENTLY` **fuera de transacción**; luego `BEGIN/COMMIT` con las
funciones; finalmente actualizar `frontend/supabase/schema.sql` al mismo estado.

### 4.1 Pre-checks (solo lectura)

```sql
-- Debe devolver 0 filas antes de crear orders_mp_payment_id_unique
SELECT mp_payment_id, COUNT(*) AS n, array_agg(id) AS order_ids
  FROM public.orders
 WHERE mp_payment_id IS NOT NULL
 GROUP BY mp_payment_id
HAVING COUNT(*) > 1;

-- Debe devolver 0 filas antes de crear events_idempotency_key_unique
SELECT metadata->>'idempotency_key' AS idempotency_key, COUNT(*) AS n
  FROM public.events
 WHERE metadata ? 'idempotency_key'
 GROUP BY 1
HAVING COUNT(*) > 1;
```

### 4.2 SQL exacto

```sql
-- ============================================================
-- Item 19 — eventos de conversión atómicos + integridad de pagos
-- 1) Índices únicos CONCURRENTLY (fuera de transacción)
-- ============================================================

CREATE UNIQUE INDEX CONCURRENTLY IF NOT EXISTS orders_mp_payment_id_unique
  ON public.orders (mp_payment_id)
  WHERE mp_payment_id IS NOT NULL;

-- clave de idempotencia en metadata (NULL/múltiples sin clave permitidos:
-- en Postgres los NULL no chocan en un índice único)
CREATE UNIQUE INDEX CONCURRENTLY IF NOT EXISTS events_idempotency_key_unique
  ON public.events ((metadata->>'idempotency_key'));

-- ============================================================
-- 2) confirm_order_paid: orden + créditos + eventos en UNA transacción,
--    CAS estricto y p_mp_payment_id obligatorio.
-- ============================================================
BEGIN;

CREATE OR REPLACE FUNCTION public.confirm_order_paid(
  p_order_id UUID,
  p_mp_payment_id TEXT,
  p_mp_status TEXT DEFAULT NULL,
  p_mp_detail TEXT DEFAULT NULL,
  p_expected_status TEXT DEFAULT NULL
) RETURNS BOOLEAN
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_user UUID;
  v_credits INTEGER;
  v_plan TEXT;
  v_amount INTEGER;
  v_metadata JSONB;
BEGIN
  IF p_mp_payment_id IS NULL OR pg_catalog.btrim(p_mp_payment_id) = '' THEN
    RAISE EXCEPTION 'confirm_order_paid: p_mp_payment_id requerido';
  END IF;

  UPDATE public.orders
     SET status = 'paid',
         mp_payment_id = p_mp_payment_id,
         mp_status = p_mp_status,
         mp_detail = p_mp_detail
   WHERE id = p_order_id
     AND status IN ('pending', 'failed')
     AND p_expected_status IS NOT NULL
     AND status = p_expected_status
  RETURNING user_id, credits_purchased, plan, amount_clp
       INTO v_user, v_credits, v_plan, v_amount;

  IF NOT FOUND THEN
    RETURN FALSE;
  END IF;

  PERFORM public.add_credits(v_user, v_credits);

  v_metadata := pg_catalog.jsonb_build_object(
    'order_id', p_order_id,
    'plan', v_plan,
    'credits', v_credits,
    'amount_clp', v_amount,
    'mp_payment_id', p_mp_payment_id,
    'source', 'payment-svc'
  );

  INSERT INTO public.events (user_id, event_type, metadata)
  VALUES (
    v_user,
    'payment_succeeded',
    v_metadata || pg_catalog.jsonb_build_object(
      'idempotency_key', 'payment:' || p_mp_payment_id || ':payment_succeeded'
    )
  )
  ON CONFLICT ((metadata->>'idempotency_key')) DO NOTHING;

  IF v_credits > 0 THEN
    INSERT INTO public.events (user_id, event_type, metadata)
    VALUES (
      v_user,
      'credits_purchased',
      v_metadata || pg_catalog.jsonb_build_object(
        'idempotency_key', 'payment:' || p_mp_payment_id || ':credits_purchased'
      )
    )
    ON CONFLICT ((metadata->>'idempotency_key')) DO NOTHING;
  END IF;

  RETURN TRUE;
END;
$$;

REVOKE EXECUTE ON FUNCTION public.confirm_order_paid(UUID, TEXT, TEXT, TEXT, TEXT)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.confirm_order_paid(UUID, TEXT, TEXT, TEXT, TEXT)
  TO service_role;

COMMIT;
```

Notas de coordinación:

- El `ON CONFLICT` exige que `events_idempotency_key_unique` exista antes de
  invocar la función: respetar el orden índices → funciones.
- Al desplegar esta migración, el `emitPurchaseEvents` actual (JS) puede
  mantenerse como redundancia: sus inserts repetidos chocan con el índice único
  (`23505`) y `SupabaseStrictEventRepositoryAdapter` los trata como éxito. Una
  vez cableado el wrapper, se recomienda autorizar a `pagos-plataforma` para
  retirar `emitPurchaseEvents` de `process-webhook.use-case.ts` y eliminar
  ruido de warnings.
- Rollback de funciones: reaplicar la definición de
  `20261123000000_db_hardening_fixes.sql:122-157`. Los índices únicos no se
  borran automáticamente; si hay que revertirlos: `DROP INDEX CONCURRENTLY
  public.orders_mp_payment_id_unique; DROP INDEX CONCURRENTLY
  public.events_idempotency_key_unique;` (evaluar impacto en dedup de eventos).

## 5. Verificación de grants y hardening en producción (solo lectura)

```sql
SELECT p.proname,
       pg_get_function_identity_arguments(p.oid) AS args,
       has_function_privilege('anon',          p.oid, 'EXECUTE') AS anon_exec,
       has_function_privilege('authenticated', p.oid, 'EXECUTE') AS authenticated_exec,
       has_function_privilege('service_role',  p.oid, 'EXECUTE') AS service_role_exec,
       p.prosecdef AS security_definer,
       p.proconfig AS config
  FROM pg_proc p
  JOIN pg_namespace n ON n.oid = p.pronamespace
 WHERE n.nspname = 'public'
   AND p.proname IN (
     'confirm_order_paid', 'add_credits', 'record_payment_event',
     'is_payment_event_processed', 'charge_analysis_credit',
     'refund_analysis_credit', 'mark_analysis_failed', 'get_analysis_report'
   )
 ORDER BY 1, 2;
```

Esperado:

| Función | anon | authenticated | service_role | `search_path` |
|---|---|---|---|---|
| `confirm_order_paid` | `f` | `f` | `t` | `""` |
| `add_credits` | `f` | `f` | `t` | `""` |
| `record_payment_event` | `f` | `f` | `t` | `""` |
| `is_payment_event_processed` | `f` | `f` | `t` | `""` |
| `charge_analysis_credit` | `f` | `f` | `t` | `""` |
| `refund_analysis_credit` | `f` | `f` | `t` | `""` |
| `mark_analysis_failed` | `f` | `t` (intencional) | `t` | `""` |
| `get_analysis_report` | `f` | `t` (intencional) | `t` | `""` |

Si alguna aparece con `authenticated_exec = t` (salvo las dos intencionales) o
`search_path = public`, probablemente falte aplicar `20261208` (ver §6).

```sql
-- Extra: privilegios de tabla usados por el flujo
SELECT has_table_privilege('service_role', 'public.events', 'INSERT') AS events_insert_sr,
       has_table_privilege('service_role', 'public.payment_events', 'INSERT') AS payment_events_insert_sr;
```

## 6. Cambio propuesto a `scripts/apply-prod-migration.sh` (para `datos-supabase`/devops)

En el array `FILES` de la rama `chain` (`scripts/apply-prod-migration.sh:34-44`),
después de `20261123000000_db_hardening_fixes.sql`, agregar:

```bash
    "$MIGRATIONS_DIR/20261208000000_db_hardening2_p0.sql"
    "$MIGRATIONS_DIR/20261213000000_db_improvements_security_ux.sql"
```

Ambas ya existen en `main` y están documentadas en
`scripts/PROD-WINDOW-CHECKLIST.md`; el script quedó con la cadena vieja de 9
migraciones. `20261208` es P0 (incluye versión hardened de `add_credits`,
`charge_analysis_credit`, `refund_analysis_credit`, `mark_analysis_failed`,
`get_analysis_report` con `search_path=''`).

## 7. RPC propuesta de activación de Plan Platino (requiere decisión de producto)

`createPayment` para `platino` (`create-payment.use-case.ts:33-35`) devuelve la
orden sin preferencia; hoy **nada** escribe `success_plans` ni
`orders.success_plan_active`. Propuesta mínima idempotente y con lock por
usuario (semántica de billing success-fee queda a decisión de producto):

```sql
CREATE OR REPLACE FUNCTION public.activate_success_plan(
  p_order_id UUID,
  p_expected_status TEXT DEFAULT 'pending'
) RETURNS BOOLEAN
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_user UUID;
  v_plan TEXT;
  v_company UUID;
  v_plan_id UUID;
BEGIN
  IF p_expected_status IS NULL OR p_expected_status NOT IN ('pending', 'failed') THEN
    RETURN FALSE;
  END IF;

  SELECT o.user_id, o.plan, o.company_id
    INTO v_user, v_plan, v_company
    FROM public.orders o
   WHERE o.id = p_order_id
     AND o.plan = 'platino'
     AND o.status = p_expected_status
   FOR UPDATE;

  IF NOT FOUND THEN
    RETURN FALSE;
  END IF;

  PERFORM pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(v_user::text, 0));

  SELECT sp.id INTO v_plan_id
    FROM public.success_plans sp
   WHERE sp.user_id = v_user
     AND sp.company_id IS NOT DISTINCT FROM v_company
     AND sp.is_active = true
     AND sp.plan_type = 'platino'
     AND (sp.ends_at IS NULL OR sp.ends_at > pg_catalog.now())
   ORDER BY sp.created_at DESC
   LIMIT 1;

  IF v_plan_id IS NULL THEN
    INSERT INTO public.success_plans (user_id, company_id, plan_type, starts_at, is_active)
    VALUES (v_user, v_company, 'platino', pg_catalog.now(), true)
    RETURNING id INTO v_plan_id;
  END IF;

  UPDATE public.orders
     SET success_plan_active = true
   WHERE id = p_order_id;

  RETURN TRUE;
END;
$$;

REVOKE EXECUTE ON FUNCTION public.activate_success_plan(UUID, TEXT)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.activate_success_plan(UUID, TEXT) TO service_role;
```

Pendiente de producto: cuándo invocarla (al crear orden Platino, al completar el
análisis o al cobrar el success fee), si debe crear/cobrar `success_charges`, y
si requiere evento de embudo (`success_plan_activated`).

## 8. Evidencia de pruebas SQL (cluster temporal propio, ya eliminado)

- Esquema mínimo + funciones propuestas de §4.2 y §7 creadas sin error.
- `confirm_order_paid` 2 llamadas secuenciales mismo `mp_payment_id`: `true` →
  `false`; `orders.status='paid'`; `credits.total=5` una sola vez; `events` = 2
  (`payment_succeeded`, `credits_purchased`) con claves
  `payment:pay-1:payment_succeeded` / `payment:pay-1:credits_purchased`.
- 5 rondas de 2 sesiones concurrentes (`pg_sleep(0.2)` + misma orden/pago):
  siempre exactamente una `true` y una `false`; 5 créditos, 2 eventos,
  `payment_succeeded` = 1.
- `markCompleted` CAS: 2 sesiones concurrentes → 1 fila actualizada, la otra 0;
  estado final `completed`.
- `record_payment_event`: `true` → `false` en duplicado.
- Índices únicos: `orders_mp_payment_id_unique` rechaza 2.ª orden con mismo
  `mp_payment_id`; `events_idempotency_key_unique` rechaza 2.º evento con misma
  `metadata->>'idempotency_key'`; dos eventos sin clave conviven.
