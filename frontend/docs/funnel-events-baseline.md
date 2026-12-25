# Auditoría y cierre de instrumentación del funnel en `public.events`

- **Item:** 2 · plan 5.1 (`ux-frontend`)
- **Fecha:** 2026-12-25
- **Rama:** `ux-frontend/funnel-events-audit`
- **Base:** `origin/main` = `582c6d1fcc10413b8734a4ce19afe0458c1952ca` (árbol `frontend/` idéntico a `32cc06464e98759b8579185ac6d6cc63b249d4c7`, el HEAD de `main` al despachar: `git rev-parse 32cc064:frontend origin/main:frontend` → `216474ceed4294b828e55ea8aa68df85638334a4` en ambos).
- **Commit de código probado:** `9ce6282c989e912b67b32debe2f65535b91c2ef8` (sobre el rebase a `origin/main`).

---

## 1. Resumen ejecutivo

- **Tabla canónica:** `public.events` (columnas reales `id`, `user_id`, `event_type`, `metadata`, `created_at`; **sin CHECK/enum** sobre `event_type`). La vista `public.product_events` tiene `security_invoker = true` en `schema.sql` y en la migración `20261123000000`.
- **RLS/grants en SQL de `origin/main`:** `events_select_own` (SELECT), `events_insert_own` (INSERT `WITH CHECK ((SELECT auth.uid()) = user_id)`), `GRANT SELECT, INSERT ON public.events TO authenticated`, `REVOKE UPDATE, DELETE` a `anon/authenticated`, `REVOKE ALL` a `anon`. Un insert del frontend autenticado pasa RLS si la policy y el grant están aplicados en el entorno.
- **Cobertura KPI (11 nombres granulares del KPI 2):**
  - **ANTES:** 4/11 con nombre canónico emitido desde `frontend/` (`analysis_started`, `analysis_completed`, `analysis_failed`, `report_downloaded`) + 1 nombre legacy (`claim_status_changed` en lugar de `claim_marked`). Backend/DB: 0/11 automáticos.
  - **DESPUÉS:** 7/11 emitidos desde `frontend/` (`signup`, `upload`, `analysis_started`, `report_viewed`, `report_downloaded`, `claim_letter_generated`, `claim_marked`). Los 4 restantes (`analysis_completed`, `analysis_failed`, `payment_succeeded`, `credits_purchased`) **no se falsifican desde el browser**: quedan documentados como brechas con contrato exacto para `motor-analisis` / `pagos-plataforma` / `datos-supabase`.
  - **Agrupado (N=9, agrupando `report_viewed`/`report_downloaded` y `payment_succeeded`/`credits_purchased`):** ANTES 4/9 · DESPUÉS 6/9.
- **Hallazgo que bloqueaba `signup`:** en `origin/main` el formulario de registro no renderizaba el campo `confirm-password` (solo se mostraba en `mode === 'reset'`, `frontend/src/app/(auth)/login/page.tsx:611`), pero `registerSchema` exige `confirmPassword` (`frontend/src/lib/validation/auth.ts:67`). El registro siempre fallaba la validación del cliente. Se corrigió en `frontend/src/app/(auth)/login/page.tsx:617`.
- **No se midieron filas reales en Supabase cloud** (no hay `DATABASE_URL` ni credenciales en este entorno y está prohibido tocar producción). Ver sección 8 con la query SQL read-only exacta.

---

## 2. Inventario ejecutable y cómo correrlo

Comando reproducible (desde la raíz del repo o desde `frontend/`):

```bash
node frontend/scripts/audit-funnel-events.mjs
# o:
cd frontend && npm run audit:funnel-events
```

Para medir el estado anterior real sobre un ref de Git (read-only, sin checkout):

```bash
node frontend/scripts/audit-funnel-events.mjs --ref origin/main
```

Salida JSON (para tests/automatización):

```bash
node frontend/scripts/audit-funnel-events.mjs --json
```

Qué verifica el script:

1. El esquema real de `public.events` en `frontend/supabase/schema.sql`: columnas, RLS, policies SELECT/INSERT, grants/revokes, CHECK constraints y definición/`security_invoker` de `product_events`.
2. Todos los call sites de `trackEvent(...)` en `frontend/src` (excluyendo tests y la definición del helper): nombre de evento, archivo:línea y claves de propiedades.
3. Todos los accesos `.from('events')` / `.from('product_events')` en `frontend/src` y microservicios (`payment-svc`, `analysis-svc`, `api-svc`, `admin-svc`, `notification-svc`).
4. Call sites PostHog-only con nombre literal (informativos: no escriben en `events`).
5. Valida contra el catálogo `frontend/src/domain/funnel-events.catalog.json`:
   - el evento está en el catálogo de frontend y no es backend-only ni legacy;
   - cada propiedad está en la allowlist del evento y no en la lista de claves prohibidas (PII/dato de cartola);
   - no hay escrituras a `product_events` desde el frontend;
   - el catálogo coincide con las columnas de `events` en `schema.sql`;
   - el helper inserta `user_id`, `event_type`, `metadata` vía `buildEventRow()`.
6. Imprime la tabla de los 11 KPIs con emisor frontend, si RLS+GRANT permiten el INSERT a `authenticated` y el dueño si falta.
7. Sale con código 1 si hay violaciones, 0 si no.

Evidencia cruda guardada en:

- `frontend/docs/funnel-events-evidence/audit-before.txt` (`--ref origin/main`, exit 1: 19 violaciones contra el catálogo nuevo; incluye los call sites legacy/backend-only y la ausencia del helper nuevo).
- `frontend/docs/funnel-events-evidence/audit-after.txt` (working tree, exit 0: 0 violaciones, 11 KPIs auditados).
- Test Jest del inventario: `frontend/src/lib/funnel-events-audit.test.ts` (ejecuta el script real y valida su JSON y salida legible).

---

## 3. Esquema real de `public.events` verificado en SQL de `origin/main`

### 3.1 Tabla `public.events` — `frontend/supabase/schema.sql:1059-1099`

```sql
CREATE TABLE IF NOT EXISTS public.events (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID REFERENCES public.profiles(id) ON DELETE SET NULL,
  event_type TEXT NOT NULL,
  metadata JSONB DEFAULT '{}'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

ALTER TABLE public.events ENABLE ROW LEVEL SECURITY;

CREATE POLICY events_select_own ON public.events
  FOR SELECT TO authenticated
  USING ((SELECT auth.uid()) = user_id);

CREATE POLICY events_insert_own ON public.events
  FOR INSERT TO authenticated
  WITH CHECK ((SELECT auth.uid()) = user_id);

REVOKE UPDATE, DELETE ON public.events FROM anon, authenticated;

CREATE OR REPLACE VIEW public.product_events
WITH (security_invoker = true) AS
  SELECT id, user_id, event_type, metadata, created_at
  FROM public.events;

GRANT SELECT, INSERT ON public.events TO authenticated;
GRANT SELECT, INSERT ON public.product_events TO authenticated;
REVOKE ALL ON public.events FROM anon;
REVOKE ALL ON public.product_events FROM anon;
```

Puntos verificados:

- **Nombre de columna:** `event_type` (no `event` ni `type`). **Payload:** `metadata` (JSONB), no `properties`.
- **Defaults:** `id` `gen_random_uuid()`, `metadata` `'{}'::jsonb`, `created_at` `now()`. `user_id` es nullable con FK a `profiles(id) ON DELETE SET NULL` (`20261113000000_fase0_integridad.sql:20-26`, `20261119000000_reconcile_product_events.sql:20-55`).
- **CHECK constraint / enum:** **no existe** ninguno sobre `event_type` en `schema.sql` ni en migraciones. `event_type TEXT NOT NULL` acepta cualquier string; la validación de nombres es responsabilidad del catálogo de aplicación.
- **RLS:** habilitado. `events_select_own` y `events_insert_own` solo `TO authenticated`. La policy INSERT exige `auth.uid() = user_id`. Sin policy UPDATE/DELETE (append-only) y con `REVOKE UPDATE, DELETE` explícito.
- **Grants:** `authenticated` tiene `SELECT, INSERT`; `anon` tiene `ALL` revocado; `service_role` no tiene revokes (bypass de RLS por rol en Supabase, usado por `notification-svc`).
- **Cadena de migraciones:** `20261113000000_fase0_integridad.sql:20-38` crea `events` con RLS solo SELECT. `20261119000000_reconcile_product_events.sql:83-108` agrega `events_insert_own`, `GRANT SELECT, INSERT` a `authenticated` y crea `product_events` **sin** `security_invoker`. `20261123000000_db_hardening_fixes.sql:25-31` recrea `product_events` **con** `security_invoker = true`.
- **`product_events` en `origin/main`:** vista de compatibilidad con `security_invoker = true` (`schema.sql:1091-1094`). Las escrituras del frontend van a `events`; ningún archivo de `frontend/src` llama a `.from('product_events')` (verificado por el script y `src/lib/funnel-events-audit.test.ts`).

### 3.2 Advertencias de estado del entorno (no verificable en repo)

- El comentario de la migración del PR abierto **#25** (`supabase/migrations/20261214000000_cross_area_rls_upserts.sql:1-6` en la rama `eviguera/db-cross-area-rls-upserts`) afirma que `events_insert_own` **falta en producción** y que la migración `20261123` no está aplicada en nube. `docs/db-audit-2026-12-13.md:6-7,14` también documenta que `product_events` no existía en prod y faltaban migraciones. **Esto no se puede verificar desde este worktree sin acceso a la nube**; el estado de `origin/main` (SQL del repo) sí tiene la policy y el grant.
- PR abierto **#25** agrega `events_insert_own`, `GRANT SELECT, INSERT` a `authenticated` y reafirma `product_events` con `security_invoker=true` (`20261214000000_cross_area_rls_upserts.sql:113-133`), y crea `claim_tracking` con policies y `GRANT SELECT, INSERT, UPDATE, DELETE` a `authenticated` (`:9-62`).
- PR abierto **#27** (`20261214000000_hardening_p0_remaining.sql`) agrega retención para `events` y hardening P0; no cambia policies de INSERT de `events`.
- `claim_tracking` **no existe en ninguna migración de `origin/main`**: solo en `frontend/supabase/schema.sql:1106-1156`. Si un entorno se instaló solo por migraciones, `claim_tracking` (y por tanto `claim_marked`) no tiene tabla salvo que se aplique `schema.sql` o el PR #25.

---

## 4. Inventario por paso crítico del funnel (11 KPIs)

Leyenda: **EV** = `public.events`; `user_id` siempre proviene de `supabase.auth.getUser()` salvo indicación contraria. Las líneas `archivo:línea` de ANTES son las de `origin/main` (`582c6d1`, árbol frontend idéntico a `32cc064`); las de DESPUÉS son del commit de código `9ce6282`.

| # | Paso canónico | ANTES — nombre real / emisor / archivo:línea | ANTES ¿emite? | DESPUÉS — nombre real / emisor / archivo:línea | DESPUÉS ¿emite? | ¿Escribe en `events` y pasa RLS/grants en `main`? | Propiedades (PII / `user_id`) | Brecha y dueño |
|---|---|---|---|---|---|---|---|---|
| 1 | `signup` | — (no había emisión; además faltaba input `confirm-password` en registro: `frontend/src/app/(auth)/login/page.tsx:611` vs `frontend/src/lib/validation/auth.ts:67`) | No | `signup` · browser Next · `frontend/src/app/(auth)/login/page.tsx:236` (con sesión) y `:244` (confirmación email pendiente); campo agregado en `:617` | Sí (parcial: con confirmación de email pendiente no hay sesión y no puede insertar en `events`) | Sí: `.from('events').insert()` vía `frontend/src/lib/product-events.ts:60-62`; policy `events_insert_own` + `GRANT INSERT` a `authenticated` en `schema.sql:1081-1084,1096` | `{ method: 'email', email_confirmation_pending }`; `user_id` de sesión; sin PII | Emisión con sesión: cerrada en frontend. Si el proyecto exige confirmar email, `events` requiere trigger/auth hook en `handle_new_user()` (`datos-supabase`) para atribuir el signup al crearse `auth.users`/`profiles`. |
| 2 | `upload` | — | No | `upload` · browser Next · `frontend/src/app/(dashboard)/analisis/page.tsx:236` (callback `onUploaded` invocado en `frontend/src/application/submit-analysis.ts:69`, tras `uploadFileToStorage` + `createAnalysisRecord`) | Sí | Sí: mismo helper `product-events.ts:60-62`; RLS INSERT propia | `{ analysis_id, format }` + `plan: 'credits' \| 'platino'`; formato normalizado (`pdf`/`csv`/`xlsx`/`xls`/`other`), sin nombre de archivo; `user_id` de sesión | Sin brecha en frontend. Si el encolado falla con 402, la fila de `analyses` se borra pero el upload ocurrió; el evento `upload` queda con el id interno. |
| 3 | `analysis_started` | `analysis_started` · browser Next · `frontend/src/app/(dashboard)/analisis/page.tsx:200` — se emitía **antes** de validar sesión, subir o encolar (`{ file_type, plan: 'creditos' }`) | Sí, pero **intención**, no encolado real | `analysis_started` · browser Next · `frontend/src/app/(dashboard)/analisis/page.tsx:240` (callback `onQueued` invocado en `frontend/src/infrastructure/http/analysis-api.ts:41-47`, solo tras POST `/v1/analyze` aceptado) | Sí (éxito real de encolado) | Sí: mismo helper; RLS INSERT propia | `{ analysis_id, format, plan }`; `plan` ahora `'credits' \| 'platino'` (antes `'creditos'`); sin MIME ni PII; `user_id` de sesión | Sin brecha en frontend. El reintento desde `/historial/[id]` (`retry-analysis-button.tsx`) no emite `analysis_started` (es reintento, no inicio de funnel). |
| 4 | `analysis_completed` | `analysis_completed` · browser Next · `frontend/src/app/(dashboard)/analisis/page.tsx:260` — tras polling, para `completed` **y** `awaiting_payment`; propiedades `{ analysis_id, findings, recoverable, bank, awaiting_payment }` | Sí, pero desde browser (no es verdad de servidor; `recoverable` estaba prohibido como propiedad sensible) | — (eliminado del browser en `analisis/page.tsx:267-268`) | No | No aplica hasta que el backend emita. Cuando `analysis-svc` lo haga con `service_role`, bypass de RLS por rol. | Antes: incluía `recoverable` y `bank`. Propuesta: `{ analysis_id, findings_count, awaiting_payment, duration_ms }`; sin PII. | **Brecha fuera de alcance:** `motor-analisis` debe emitir `analysis_completed` en `analysis-svc/src/infrastructure/adapters/supabase-analysis.repository.ts:44-67` (`storeResults`, tras UPDATE a `completed`/`awaiting_payment`) o en `analysis-job.processor.ts:178`; insertar en `public.events` con `service_role` (`user_id` = dueño del análisis). |
| 5 | `analysis_failed` | `analysis_failed` · browser Next · `frontend/src/app/(dashboard)/analisis/page.tsx:276,285,312` — razones cliente `no_credits`, `timeout`, `service_error`, `unexpected` | Sí, pero desde browser y por errores de la llamada cliente, no por fallo terminal del worker | — (eliminado del browser) | No | No aplica hasta que el backend emita; con `service_role` sería bypass de RLS. | Antes: `{ reason }` y a veces `{ reason, analysis_id }`. Propuesta: `{ analysis_id, reason_code }` (código acotado, sin mensajes crudos ni PII). | **Brecha fuera de alcance:** `motor-analisis` en `analysis-svc/src/infrastructure/analysis-job.processor.ts:155-221` (fallo de negocio → `markError`) y `:230-245` (`failTerminal` por DLQ/bug), junto con `supabase-analysis.repository.ts:87-99`. Diferenciar `reason_code` sin volcar mensajes/archivo. |
| 6 | `report_viewed` | — | No | `report_viewed` · browser Next · `frontend/src/components/analytics/report-viewed-tracker.tsx:33`, montado en `frontend/src/app/(dashboard)/historial/[id]/page.tsx:222` cuando el reporte está desbloqueado | Sí | Sí: mismo helper; RLS INSERT propia | `{ analysis_id }`; `user_id` de sesión; sin PII | Sin brecha. Evento de VISTA: guarda con `useRef` (evita doble efecto de StrictMode) + `sessionStorage` por `analysisId` (una vez por análisis y pestaña). |
| 7 | `report_downloaded` | `report_downloaded` · browser Next · `frontend/src/app/(dashboard)/historial/[id]/download-report-button.tsx:312` — tras generar y hacer click en el anchor de descarga | Sí | `report_downloaded` · browser Next · `frontend/src/app/(dashboard)/historial/[id]/download-report-button.tsx:315` — misma ubicación tras la descarga real; se agregó `catch` en `:321-323` para no dejar rechazo sin manejar si falla la generación | Sí | Sí: mismo helper; RLS INSERT propia | `{ analysis_id, format }` (`pdf`/`docx`/`html`); sin PII; `user_id` de sesión | Sin brecha. Si la generación lanza, no se emite ningún evento de éxito. |
| 8 | `claim_letter_generated` | — (la misma acción solo emitía `report_downloaded`) | No | `claim_letter_generated` · browser Next · `frontend/src/app/(dashboard)/historial/[id]/download-report-button.tsx:316` — tras generar el documento y disparar la descarga | Sí | Sí: mismo helper; RLS INSERT propia | `{ analysis_id, format, findings }` (conteo agregado de hallazgos); sin PII; `user_id` de sesión | Sin brecha. En este producto la carta de reclamo es el reporte descargable (PDF/DOCX/HTML), por eso se emite junto a `report_downloaded` en el mismo punto de éxito real. |
| 9 | `payment_succeeded` | No en `events`. Solo PostHog `payment_success`/`payment_pending` desde `frontend/src/components/analytics/payment-success-tracker.tsx:42` (cliente, página `/pago/exitoso`, basado en query param, no en `order.status`) | No | No en `events` (sin cambio; el PostHog-only sigue siendo señal UI informativa, no verdad de `events`) | No | No aplica; cuando lo emita el webhook/servicio con `service_role`, bypass de RLS. | Propuesta: `{ order_id, analysis_id?, provider: 'mercadopago', kind: 'order' \| 'unlock' }`; sin datos de tarjeta ni PII. | **Brecha fuera de alcance:** `pagos-plataforma` debe emitir `payment_succeeded` desde `payment-svc/src/application/process-webhook.use-case.ts` tras el CAS aplicado: unlock en `:58-66` (`markCompleted` true) y orden aprobada en `:107-116` (`confirmPaid` true). Insertar en `public.events` con `service_role`. |
| 10 | `credits_purchased` | — | No | — | No | No aplica; con `service_role` sería bypass de RLS. | Propuesta: `{ order_id, plan, credits }` (conteos agregados); sin PII. | **Brecha fuera de alcance:** `pagos-plataforma` (+ `datos-supabase` si se hace atómico en SQL) tras `confirm_order_paid` (`frontend/supabase/schema.sql:743-778`, invocado en `payment-svc/src/infrastructure/adapters/supabase-order-repository.adapter.ts:86-103`). Insertar `credits_purchased` solo si la RPC devolvió `true`. |
| 11 | `claim_marked` | `claim_status_changed` · browser Next · `frontend/src/components/analysis/claim-tracker.tsx:152` — tras upsert exitoso en `claim_tracking` | Parcial (nombre legacy) | `claim_marked` · browser Next · `frontend/src/components/analysis/claim-tracker.tsx:152` — tras upsert exitoso; props `{ analysis_id, status }` | Sí | En `schema.sql` la tabla `claim_tracking` tiene RLS SELECT/INSERT/UPDATE/DELETE (`schema.sql:1122-1143`), pero **no** tiene `GRANT` explícito en `schema.sql`; el PR #25 agrega `GRANT SELECT, INSERT, UPDATE, DELETE ... TO authenticated` (`20261214000000_cross_area_rls_upserts.sql:61-62`) y crea la tabla en la cadena de migraciones. En `main`, la tabla solo existe vía `schema.sql`. | `{ analysis_id, status }` (`draft`/`sent`/`responded`/`escalated`); sin PII (no envía `notes`); `user_id` de sesión | Dependencia `datos-supabase`: aplicar `claim_tracking` + policies/grants de `schema.sql`/PR #25 en todos los entornos. `events` en sí ya tiene RLS INSERT propia. |

### Call sites totales y chequeos estáticos

- **ANTES (`origin/main`):** 10 llamadas `trackEvent(...)` en 5 archivos (`analisis/page.tsx` 5, `share-report-button.tsx` 2, `download-report-button.tsx` 1, `buy-button.tsx` 1, `claim-tracker.tsx` 1). 1 escritura a `events` desde frontend (`frontend/src/lib/product-events.ts:35`). 0 escrituras a `product_events`.
- **DESPUÉS:** 11 llamadas `trackEvent(...)` en 7 archivos (`login/page.tsx` 2, `analisis/page.tsx` 2, `download-report-button.tsx` 2, `share-report-button.tsx` 2, `buy-button.tsx` 1, `claim-tracker.tsx` 1, `report-viewed-tracker.tsx` 1). 1 escritura a `events` desde frontend (`frontend/src/lib/product-events.ts:61-62`). 0 escrituras a `product_events`. Se eliminaron los 3 `analysis_failed` y el `analysis_completed` del browser.
- **Chequeo estático de columnas/propiedades:** el script compara el catálogo (`eventsColumns`) contra `schema.sql` y valida `buildEventRow()` (columnas `user_id`, `event_type`, `metadata`); valida allowlist por evento y lista de claves prohibidas. ANTES: 19 violaciones contra el catálogo nuevo (17 de emisiones existentes + 2 por no existir aún el helper nuevo). DESPUÉS: 0 violaciones.

---

## 5. Métricas ANTES / DESPUÉS

### 5.1 Conteos (medidos sobre código, no estimados)

| Métrica | ANTES (`origin/main`) | DESPUÉS (PR) |
|---|---|---|
| Pasos KPI definidos | 11 | 11 |
| Emitidos desde `frontend/` con nombre canónico (N=11) | 4/11 (`analysis_started`, `analysis_completed`, `analysis_failed`, `report_downloaded`) | 7/11 (`signup`, `upload`, `analysis_started`, `report_viewed`, `report_downloaded`, `claim_letter_generated`, `claim_marked`) |
| Emitidos con nombre legacy (no cuentan en 4/11) | 1 (`claim_status_changed` → `claim_marked`) | 0 |
| Emitidos solo con verdad backend (fuera de alcance, sin cambio) | 0/4 (`analysis_completed`, `analysis_failed`, `payment_succeeded`, `credits_purchased`) | 0/4 (documentados como brecha) |
| Emitidos desde frontend que pasan RLS+GRANT en `origin/main` | 4/4 (vía `events_insert_own` + `GRANT INSERT` a `authenticated`) | 7/7 (vía `events_insert_own` + `GRANT INSERT` a `authenticated`) |
| Call sites `trackEvent` en `frontend/src` | 10 | 11 |
| Escrituras de frontend a `product_events` | 0 | 0 |
| Violaciones del inventario ejecutable | 19 (contra catálogo nuevo) | 0 |
| Granular N=11 cubierto | 4/11 (36%) | 7/11 (64%) |
| Agrupado N=9 cubierto | 4/9 (44%) | 6/9 (67%) |

Grupos del conteo agrupado (N=9): `signup`, `upload`, `analysis_started`, `analysis_completed`, `analysis_failed`, `report` (`report_viewed` + `report_downloaded`), `claim_letter_generated`, `payment` (`payment_succeeded` + `credits_purchased`), `claim_marked`.

- **ANTES:** `analysis_started`, `analysis_completed`, `analysis_failed`, `report` (por `report_downloaded`) = 4/9.
- **DESPUÉS:** `signup`, `upload`, `analysis_started`, `report`, `claim_letter_generated`, `claim_marked` = 6/9. Faltan 3 grupos: `analysis_completed`, `analysis_failed`, `payment`.

### 5.2 Cambios concretos en el helper y call sites

- Nuevo catálogo tipado y whitelist: `frontend/src/domain/funnel-events.catalog.json` + `frontend/src/domain/funnel-events.ts`.
  - Los 11 nombres canónicos del KPI; 7 permitidos desde frontend; 4 declarados como backend-only.
  - `sanitizeEventProperties()` descarta cualquier propiedad fuera de la allowlist, claves prohibidas de PII/datos de cartola, objetos/arrays y valores no finitos.
  - `buildEventRow()` produce exactamente `{ user_id, event_type, metadata }` para `public.events`.
  - `statementFormatFromFile()` normaliza el formato sin exponer el nombre del archivo.
- `frontend/src/lib/product-events.ts`:
  - Rechaza en runtime eventos fuera del catálogo (nunca escribe nombres legacy ni backend-only).
  - Reemplaza `metadata: metadata ?? null` por metadata sanitizada.
  - Inserta en `public.events` (`.from('events').insert(...)`) con `user_id` de `supabase.auth.getUser()`.
  - Maneja el `{ error }` de PostgREST (un error de RLS se loguea como `{ event, code }` sin PII) y captura cualquier excepción/red; nunca lanza.
- `frontend/src/application/submit-analysis.ts` + `frontend/src/infrastructure/http/analysis-api.ts`: callbacks opcionales `onUploaded` (tras crear la fila) y `onQueued` (tras 202 de `/v1/analyze`), ejecutados con `try/catch` para que analytics no rompa el flujo.
- `frontend/src/app/(dashboard)/analisis/page.tsx`: mueve `analysis_started` al encolado real, agrega `upload`, elimina `analysis_completed`/`analysis_failed` del browser.
- `frontend/src/components/analytics/report-viewed-tracker.tsx`: `report_viewed` una vez por análisis y sesión de navegador (guarda `useRef` + `sessionStorage` para StrictMode).
- `frontend/src/app/(dashboard)/historial/[id]/download-report-button.tsx`: emite `report_downloaded` y `claim_letter_generated` solo tras generar y disparar la descarga; agrega `catch` + toast si la generación falla.
- `frontend/src/components/analysis/claim-tracker.tsx`: `claim_status_changed` → `claim_marked` con `{ analysis_id, status }`.
- `frontend/src/app/(auth)/login/page.tsx`: `signup` tras `signUp` exitoso (sin error y tras validación zod); corrige el campo `confirm-password` en modo registro.

---

## 6. Brechas fuera de `frontend/` (para escalar a CTO)

### 6.1 `datos-supabase`

1. **Verificar/aplicar `events_insert_own` y `GRANT INSERT` en nube.** SQL en `origin/main`: `frontend/supabase/schema.sql:1081-1084,1096`, migración `supabase/migrations/20261119000000_reconcile_product_events.sql:91-108`. El PR abierto #25 afirma que falta en prod (`20261214000000_cross_area_rls_upserts.sql:113-133`). Sin esto, los 7 eventos de frontend fallan RLS silenciosamente (log de código `42501`).
2. **`product_events` con `security_invoker = true` en todos los entornos.** `frontend/supabase/schema.sql:1091-1094` y `supabase/migrations/20261123000000_db_hardening_fixes.sql:25-31`. `docs/db-audit-2026-12-13.md:6-7,28` reporta que la vista no existía en prod y que migraciones hasta `20261123` estaban pendientes; verificar en `pg_class.reloptions`.
3. **`claim_tracking` en la cadena de migraciones.** Solo existe en `frontend/supabase/schema.sql:1106-1156`; no hay migración de `claim_tracking` en `origin/main`. El PR #25 la agrega con policies y grants (`20261214000000_cross_area_rls_upserts.sql:9-62`). Sin tabla/policies/grants en el entorno, `claim_marked` (y el seguimiento de reclamo) falla.
4. **CHECK/allowlist de `event_type`:** no existe ninguno en el repo. Si se decide cerrar el vocabulario, debe hacerse con patrón expand/contract para no bloquear eventos de backend; el catálogo de aplicación ya restringe el frontend.

### 6.2 `motor-analisis`

Contrato propuesto (ambos con `service_role` contra `public.events`, columnas `user_id`, `event_type`, `metadata`; `user_id` = dueño de `analyses`; nunca PII/texto de cartola):

1. **`analysis_completed`** — emitir tras el UPDATE exitoso de `storeResults` en `analysis-svc/src/infrastructure/adapters/supabase-analysis.repository.ts:44-67` (o en el worker `analysis-svc/src/infrastructure/analysis-job.processor.ts:178`).
   - `event_type`: `'analysis_completed'`
   - `metadata`: `{ analysis_id, findings_count, awaiting_payment, duration_ms }` (conteos/booleanos/IDs; sin montos detallados, sin banco/nombre de archivo, sin PII).
   - `user_id`: el usuario del `analyses` (ya disponible en `job.userId`).
2. **`analysis_failed`** — emitir en `analysis-job.processor.ts:155-221` (fallo de negocio tras `markError`) y `:230-245` (`failTerminal`), con:
   - `event_type`: `'analysis_failed'`
   - `metadata`: `{ analysis_id, reason_code }` con `reason_code` acotado (`unreadable_file`, `pipeline_error`, `worker_exhausted`, `dlq`) — no el mensaje crudo del error.
   - `user_id`: `job.userId`.

### 6.3 `pagos-plataforma`

Contrato propuesto (mismo formato de fila; `service_role`):

1. **`payment_succeeded`** — emitir en `payment-svc/src/application/process-webhook.use-case.ts`:
   - tras `markCompleted` true (`:58-66`) con `metadata: { analysis_id, kind: 'unlock', provider: 'mercadopago' }`;
   - tras `confirmPaid` true (`:107-116`) con `metadata: { order_id, kind: 'order', provider: 'mercadopago' }`.
   - `user_id`: `order.user_id` o el dueño del `analysis` (resolver server-side).
2. **`credits_purchased`** — emitir solo cuando `confirm_order_paid` devolvió `true` (`frontend/supabase/schema.sql:743-778`; call site `payment-svc/src/infrastructure/adapters/supabase-order-repository.adapter.ts:86-103`), con `metadata: { order_id, plan, credits }` y `user_id` del dueño de la orden.
3. **Alineación de `notification-svc`:** `notification-svc/src/domain/event.entity.ts:1-9` tipa nombres legacy (`credit_purchased`, `user_registered`, `payment_received`, `plan_viewed`) y `POST /v1/events` (`notification-svc/src/routes/notifications.ts:66-80`) acepta cualquier string con `as never`. No hay llamadas a `/v1/events` en el repo. Alinear a los nombres canónicos (`credits_purchased`, `signup`, `payment_succeeded`, `report_viewed`, etc.) o retirar el endpoint muerto para no crear un segundo vocabulario.

### 6.4 `qa-seguridad` / E2E

- `cd frontend && npm run test:e2e` no se ejecutó localmente (ver sección 9); CI `test-e2e` debe confirmarlo.
- Sugerencia de cobertura E2E futura: registro real (el formulario ahora incluye `#confirm-password` en modo registro), assert de filas en `events` para `signup`, `upload`, `analysis_started`, `report_viewed`, `report_downloaded`, `claim_letter_generated`, `claim_marked`.

---

## 7. TTFV y conversión a reporte: qué se puede medir

- **Disponible desde este PR (frontend):**
  - `upload` y `analysis_started` con `analysis_id` y `created_at`: permiten tiempo entre subida y encolado real.
  - `report_viewed`, `report_downloaded`, `claim_letter_generated` con `analysis_id`: permiten medir tiempo desde `upload`/`analysis_started` hasta primera vista/descarga de carta por `analysis_id` (join por `analysis_id` en `metadata`).
  - `claim_marked` con `analysis_id` y `status`: permite medir progreso de reclamo (`sent`/`responded`/`escalated`).
  - `signup`: permite cohortes por `user_id` cuando hay sesión al registrarse.
- **Falta para medir sin ambigüedad:**
  - `analysis_completed` / `analysis_failed` con verdad del worker (`motor-analisis`): sin ellos no se puede separar "análisis terminado" de "usuario descargó" ni calcular TTFV upload → primer hallazgo de forma fiable (hoy se aproximaría con `report_viewed`/`report_downloaded`, que incluye tiempo de lectura).
  - `payment_succeeded` / `credits_purchased` (`pagos-plataforma`): sin ellos no se puede medir conversión free → pago desde `events` (se puede aproximar con `orders.status = 'paid'`, pero no atribuirla al evento canónico).
  - Conteo de hallazgos al completar (`analysis_completed.metadata.findings_count`): `analyses.anomalies_count` existe como fuente de verdad y se usa en la query SQL de la sección 8.
- **Definiciones sugeridas cuando las brechas se cierren:** TTFV = `min(created_at de analysis_completed por analysis_id) - min(created_at de analysis_started por analysis_id)`; conversión a reporte = `report_downloaded` / `analysis_completed` con `findings_count > 0`; conversión a pago = `credits_purchased` / `signup` por `user_id`.

---

## 8. Medición de datos reales en Supabase cloud

**No se midieron filas reales en Supabase cloud.** En este entorno no existe `DATABASE_URL` ni credenciales de acceso a la nube, y las reglas prohíben ejecutar SQL contra producción/cloud. Todo conteo de esta auditoría es sobre código/SQL de `origin/main` y tests ejecutados localmente; cualquier cifra de filas reales queda **pendiente de medir** por `cto`/`datos-supabase`.

Query read-only exacta para ejecutar con `service_role` (entorno seguro con `psql "$DATABASE_URL"`), agrupando por `event_type` y día, calculando el embudo y TTFV:

```sql
-- 0) Inventario de eventos reales por día y tipo (últimos 30 días).
SELECT date_trunc('day', e.created_at) AS day,
       e.event_type,
       count(*) AS events,
       count(DISTINCT e.user_id) AS users
FROM public.events e
WHERE e.created_at >= now() - interval '30 days'
GROUP BY 1, 2
ORDER BY 1 DESC, 2;

-- 1) Embudo por usuario (conversión paso a paso; 11 KPIs granulares).
WITH per_user AS (
  SELECT user_id,
         bool_or(event_type = 'signup')              AS signup,
         bool_or(event_type = 'upload')              AS upload,
         bool_or(event_type = 'analysis_started')    AS analysis_started,
         bool_or(event_type = 'analysis_completed')  AS analysis_completed,
         bool_or(event_type = 'analysis_failed')     AS analysis_failed,
         bool_or(event_type = 'report_viewed')       AS report_viewed,
         bool_or(event_type = 'report_downloaded')   AS report_downloaded,
         bool_or(event_type = 'claim_letter_generated') AS claim_letter_generated,
         bool_or(event_type = 'payment_succeeded')   AS payment_succeeded,
         bool_or(event_type = 'credits_purchased')   AS credits_purchased,
         bool_or(event_type = 'claim_marked')        AS claim_marked
  FROM public.events
  WHERE created_at >= now() - interval '30 days'
    AND user_id IS NOT NULL
  GROUP BY user_id
)
SELECT count(*) FILTER (WHERE signup)              AS signup,
       count(*) FILTER (WHERE upload)              AS upload,
       count(*) FILTER (WHERE analysis_started)    AS analysis_started,
       count(*) FILTER (WHERE analysis_completed)  AS analysis_completed,
       count(*) FILTER (WHERE analysis_failed)     AS analysis_failed,
       count(*) FILTER (WHERE report_viewed)       AS report_viewed,
       count(*) FILTER (WHERE report_downloaded)   AS report_downloaded,
       count(*) FILTER (WHERE claim_letter_generated) AS claim_letter_generated,
       count(*) FILTER (WHERE payment_succeeded)   AS payment_succeeded,
       count(*) FILTER (WHERE credits_purchased)   AS credits_purchased,
       count(*) FILTER (WHERE claim_marked)        AS claim_marked
FROM per_user;

-- 2) TTFV granular: upload/analysis_started -> analysis_completed y -> primer report_viewed/report_downloaded.
--    (analysis_completed estará en 0 mientras no se cierre la brecha de motor-analisis).
WITH firsts AS (
  SELECT user_id,
         min(created_at) FILTER (WHERE event_type = 'upload') AS uploaded_at,
         min(created_at) FILTER (WHERE event_type = 'analysis_started') AS started_at,
         min(created_at) FILTER (WHERE event_type = 'analysis_completed') AS completed_at,
         min(created_at) FILTER (WHERE event_type IN ('report_viewed', 'report_downloaded')) AS report_at
  FROM public.events
  WHERE user_id IS NOT NULL
  GROUP BY user_id
)
SELECT count(*) AS users,
       percentile_cont(0.5) WITHIN GROUP (
         ORDER BY EXTRACT(EPOCH FROM (completed_at - COALESCE(started_at, uploaded_at))) / 60.0
       ) AS p50_min_to_completed,
       percentile_cont(0.5) WITHIN GROUP (
         ORDER BY EXTRACT(EPOCH FROM (report_at - COALESCE(started_at, uploaded_at))) / 60.0
       ) AS p50_min_to_report
FROM firsts
WHERE COALESCE(started_at, uploaded_at) IS NOT NULL;

-- 3) Conversión a reporte usando analyses como fuente de verdad de hallazgos
--    (útil mientras analysis_completed no exista en events).
SELECT count(*) AS analyses_completed_with_findings,
       count(*) FILTER (
         WHERE EXISTS (
           SELECT 1
           FROM public.events e
           WHERE e.user_id = a.user_id
             AND e.event_type IN ('report_viewed', 'report_downloaded')
             AND e.created_at >= a.created_at
         )
       ) AS with_report_event
FROM public.analyses a
WHERE a.status = 'completed'
  AND a.anomalies_count > 0;
```

---

## 9. Tests y gates ejecutados

Todos los comandos se ejecutaron en este worktree aislado sobre el árbol de código del commit `9ce6282c989e912b67b32debe2f65535b91c2ef8`; el commit posterior que agrega este documento y la carpeta de evidencia no modifica código ejecutable. Salidas completas en `frontend/docs/funnel-events-evidence/`.

### 9.1 `npm ci`

```bash
cd frontend && npm ci
```

Resultado: exit 0 (`added 1359 packages, and audited 1360 packages in 48s`).

### 9.2 `npm run typecheck:ci`

```bash
cd frontend && npm run typecheck:ci
```

Resultado: exit 0, 0 errores (`tsc --noEmit -p tsconfig.check.json`).

### 9.3 `npm test`

```bash
cd frontend && npm test
```

Resultado real: exit 0, **27 suites passed, 1 suite skipped** (28 total); **165 tests passed, 4 skipped**, 0 failed. Suites nuevas relevantes: `src/domain/funnel-events.test.ts`, `src/lib/product-events.test.ts`, `src/lib/funnel-events-audit.test.ts`, `src/infrastructure/http/analysis-api.test.ts`, `src/app/(auth)/login/page.test.tsx`, `src/app/(dashboard)/historial/[id]/download-report-button.test.tsx`, `src/components/analytics/report-viewed-tracker.test.tsx`, y ampliaciones en `src/application/__tests__/submit-analysis.test.ts` y `src/components/analysis/claim-tracker.test.tsx`.

Los tests verifican: tabla `events`, columnas exactas `user_id`/`event_type`/`metadata`, `user_id` de sesión, descarte de PII, no-lanzamiento ante error RLS/red/PostHog, no emisión de eventos backend-only desde el browser, no duplicación por StrictMode/re-render, y el inventario ejecutable.

### 9.4 `npm run lint`

```bash
cd frontend && npm run lint
```

Resultado: exit 0, **0 errors**, 52 warnings preexistentes (console en e2e/scripts, `window.location.href`, `eslint-disable` sin uso). No quedan errores en archivos nuevos/modificados.

### 9.5 `npm run build`

```bash
cd frontend && NEXT_PUBLIC_SUPABASE_URL=http://127.0.0.1:54321 \
  NEXT_PUBLIC_SUPABASE_ANON_KEY=dummy-anon-key npm run build
```

Resultado: exit 0 (`✓ Compiled successfully`, TypeScript OK, 21 páginas generadas). Nota: el build reescribió `frontend/tsconfig.json` (Next 16 agregó `.next/dev/types/**/*.ts`, `target ES2017`, `jsx react-jsx`); se revirtió con `git checkout -- frontend/tsconfig.json` para no mezclar config en este PR (misma advertencia documentada en `AGENTS.md`).

### 9.6 E2E / axe — NO ejecutados localmente (honestidad)

Comando exacto que debería correr CI:

```bash
cd frontend && TEST_EMAIL=... TEST_PASSWORD=... npm run test:e2e
```

Por qué no se ejecutó aquí:

1. No hay `TEST_EMAIL`/`TEST_PASSWORD` configurados en este entorno.
2. En el momento de la verificación hay otro bot del equipo ejecutando `supabase db reset` sobre el stack Supabase/Docker local compartido del Mac (`ps aux` mostró `supabase db reset` bajo `/Users/eduardoviguera/.orca/bots/datos-supabase/reportes/item8/...`). La instrucción de esta tarea prohíbe arrancar/collisionar con Supabase/Docker local compartido.
3. No se modificaron selectores ni flujos usados por `frontend/e2e/`; el único cambio de UI es el campo `confirm-password` adicional en modo registro, no referenciado por los specs existentes. CI `test-e2e` (ubuntu-24.04) debe confirmarlo.

### 9.7 Auditoría ejecutable

```bash
node frontend/scripts/audit-funnel-events.mjs
# exit 0
# RESULTADO: OK (0 violaciones, 11 KPIs auditados)

node frontend/scripts/audit-funnel-events.mjs --ref origin/main
# exit 1 (estado anterior real)
# RESULTADO: FALLA (19 violaciones, 11 KPIs auditados)
```

---

## 10. Riesgo y rollback

- **Riesgo: bajo.** Todos los cambios viven en `frontend/`, el helper de analytics es best-effort (try/catch, nunca lanza ni bloquea), no se agregan dependencias, y las escrituras van a `public.events` (tabla canónica) con RLS propia existente en `main`. El único cambio funcional fuera de analytics es hacer visible el campo `confirm-password` en el registro (necesario para que el registro funcione con `registerSchema`) y capturar el error de generación de la carta con un toast.
- **Rollback:** revertir este PR (o el commit) devuelve el helper y call sites anteriores; no hay migración SQL ni cambios de esquema. Los eventos ya insertados son append-only y no afectan la aplicación.
