# UX de reporte/carta y TTFV percibido — métricas y medición (Item 17)

Alcance: **solo `frontend/`**. No se modificaron `src/lib/product-events.ts`, `src/domain/funnel-events.*`, `playwright.config.*`, helpers E2E ni specs E2E preexistentes, ni SQL/microservicios. No se agregaron dependencias ni `trackEvent` nuevos.

Base ANTES medida: `origin/main` en `b4e660018cedb545c9047cf126d3cacefd138180` (incluye PR #33 instrumentación en `public.events`, PR #39 subida/demo y PR #41 eventos de pago en backend).

## 1. Hallazgos de investigación verificados en código (ANTES)

### Vista de reporte (`src/app/(dashboard)/historial/[id]/page.tsx`)
- `ReportViewedTracker` estaba montado solo en el return desbloqueado (`completed` o `awaiting_payment` con `recoverable_amount <= 0`), detrás de los early returns de `pending/processing`, `error/failed` y `awaiting_payment` con monto > 0. Se conserva esa condición (`{reportUnlocked ? <ReportViewedTracker .../> : null}`).
- En móvil (`< 768px`) el CTA del header era `hidden md:block` y el CTA dependía de una barra fija `fixed bottom-0 z-40`. En `(dashboard)/layout.tsx` se monta después `<BottomNav />` (`src/components/bottom-nav.tsx`, `fixed bottom-0 z-40 lg:hidden`), que se pinta encima y **tapa los botones de las barras fijas de reporte, paywall y error**.
- El diagnóstico (`ai_summary` / fallback) estaba dentro de la tab `Resumen`, debajo de dos tarjetas grandes: en móvil 375×667 su etiqueta `Diagnóstico` caía en `top: 1123px` (muy fuera del fold). En paywall las 3 métricas eran `grid-cols-1 sm:grid-cols-3` (apiladas en móvil) y empujaban el botón de pago a `top: 685px` en una pantalla de 667px.
- Errores solo en toast:
  - `DownloadReportButton`: `catch { toast.error(...) }` sin `role="alert"` inline ni reintento dedicado; sin feedback visible de carga (`role="status"`) ni de éxito; botón deshabilitado sin explicación al deseleccionar todos los hallazgos.
  - `PaywallButton`: 4 caminos de fallo solo con `toast.error`.
  - `ShareReportButton`: fallo de portapapeles solo con `toast.error` sin alternativa manual.
  - `RetryAnalysisButton` en detalle: en fallo mostraba toast y navegaba fuera a `/analisis` (perdía contexto).
- **Fallo real de PDF en navegador (verificado en Chromium):** `src/lib/document-generator.ts` pasaba textos sin sanear a `pdf-lib` Helvetica (WinAnsi). Con caracteres como `→`, `✅` o `≤` lanzaba `WinAnsi cannot encode "→" (0x2192)` y la descarga fallaba. Además usaba `escapeXml` en strings de PDF/DOCX (se mostraba `&amp;` literal o doble escape en Word; `docx` ya escapa internamente) y decrementaba `yPosition` fijo (`-12`) tras líneas envueltas con `maxWidth`, solapando texto.
- **Violaciones axe medidas en ANTES (Chromium real):** `BottomNav` tenía `aria-label="Abrir menu"` con texto visible `Mas` → `label-content-name-mismatch` (`serious`, WCAG 2.5.3) en móvil. En `/analisis` el input `#analysis-file` no tenía label accesible → `label` (`critical`). Además `<Toaster richColors>` de sonner usaba título `#008a2e` sobre `#ecfdf3` (4.25:1 < 4.5:1) provocando `color-contrast` (`serious`) en pantallas con toast activo.

### TTFV en `/analisis` (`src/app/(dashboard)/analisis/page.tsx`, `src/application/submit-analysis.ts`, `src/infrastructure/http/analysis-api.ts`)
- Mostraba 7 pasos hardcodeados (`Leyendo el archivo` … `Consultando IA para cargos desconocidos` … `Generando reporte final`) que avanzaban por `setInterval` cada **900 ms** independientemente del backend, con porcentaje simulado hasta 92% y pie «El porcentaje es estimado». Existían pasos que no reflejan una observación real (la IA es opcional y corre dentro del worker junto con reglas determinísticas).
- Flujo real verificado (`submitAnalysis` + `analysis-api` + `analysis-svc`):
  1. Cifrado AES-GCM + subida a Storage (`uploadFileToStorage`).
  2. Insert en `analyses` (`createAnalysisRecord`) → callback `onUploaded`.
  3. `POST /v1/analyze` → 202 (encolado Redis) → callback `onQueued`.
  4. Polling `GET /v1/analyses/:id` cada 3s → `analysis.status` real en DB: `pending` (en cola), `processing` (worker activo), `completed`, `awaiting_payment`, `error`.
- **Bug de estado en timeout:** polling corta a `MAX_ELAPSED_MS = 110_000` lanzando `AnalysisApiError(code='timeout')`, pero `submitAnalysis` solo eximía a `isAbortError` de llamar a `markAnalysisFailed`. Como el RPC `mark_analysis_failed` actualiza a `error` todo `status <> 'completed'`, el timeout del cliente **marcaba `error` en DB un análisis `pending`/`processing` que el worker podía estar completando** (en worker, visibilidad de cola por defecto 10 min).
- Pantalla de fallo (`result.syncError`):
  - Sin `role="alert"` (0 alertas inline post-acción).
  - Texto fijo «El archivo se subió correctamente, pero el servicio no respondió» también para timeouts o archivo ilegible.
  - Botón `Intentar de nuevo` ejecutaba `resetForm()` que hacía `setFile(null)` (borraba el archivo seleccionado y obligaba a elegirlo de nuevo).

## 2. Métricas ANTES / DESPUÉS medidas

### A. Código, tests, eventos y auditoría

| Métrica | ANTES (`b4e6600`) | DESPUÉS | Cómo se verifica |
|---|---|---|---|
| Call sites `trackEvent` en frontend (total) | 11 | 11 (sin cambios) | `node scripts/audit-funnel-events.mjs --json` → `frontendTrackCalls` |
| Call sites de `report_viewed` / `report_downloaded` / `claim_letter_generated` | 1 / 1 / 1 | 1 / 1 / 1 (sin cambios) | Mismo script (`kpiRows` / `frontendTrackCalls`) |
| Violaciones de `audit:funnel-events` | 0 | 0 (exit 0) | `npm run audit:funnel-events` |
| `product-events.ts` y `funnel-events.*` modificados | — | No (`git diff` vacío) | `git diff --stat origin/main -- ...` |
| Suites Jest pass / skip / total | 35 / 1 / 36 | 45 / 1 / 46 | `npm test` |
| Tests Jest pass / fail / skip / total | 273 / 0 / 4 / 277 | 324 / 0 / 4 / 328 | `npm test` |
| Specs E2E `ux-frontend-*` nuevos (tests únicos por archivo) | 0 | 9 (4 reporte + 5 TTFV); 18 instancias en 2 proyectos | `npx playwright test --list` |

### B. UX de reporte y accesibilidad medida en Chromium real
Método reproducible: se renderizó el `page.tsx` real (SSR de React) de ANTES (`git show origin/main:...`) y de DESPUÉS con datos sintéticos, dentro del `<main>` con las clases exactas de `(dashboard)/layout.tsx` y los componentes reales `MobileSidebar` y `BottomNav`, sirviendo el CSS compilado de Tailwind y fuentes self-hosted. Un CTA cuenta como **usable sin scroll** solo si es visible CSS, su rectángulo completo está dentro del viewport y por encima de barras fijas, y `document.elementFromPoint(x_centro, y_centro)` cae sobre el propio botón (o su hijo). axe se ejecutó tras 600–700 ms de espera (fin de `fade-in`) con tags `wcag2a, wcag2aa, wcag21a, wcag21aa, wcag22a, wcag22aa`.

| Métrica (mismo método en ANTES y DESPUÉS) | ANTES | DESPUÉS |
|---|---|---|
| CTAs primarios usables sin scroll en móvil 375×667 (descargar en reporte / pagar en paywall / reintentar en error) | **0/3** | **3/3** |
| Posición del CTA de descarga en móvil 375×667 (`top`–`bottom`, `BottomNav` inicia en 610px) | `615–655px` (tapado; `hitTag` = `SPAN` de BottomNav) | `444–492px` (libre; `hitTag` = propio `BUTTON`) |
| Posición del CTA de paywall en móvil 375×667 | `685–725px` (fuera de viewport) | `391–439px` (libre) |
| Posición del botón Reintentar en error en móvil 375×667 | `611–655px` (barra fija tapada; botón del card oculto) | `395–439px` (dentro del card, libre) |
| CTAs primarios usables sin scroll en desktop 1280×720 | 3/3 | 3/3 |
| Etiqueta `Diagnóstico` visible arriba del fold en móvil | No (`top: 1123px`) | Sí (`top: 569px`; monto, hallazgos, prioridad y CTA todos por encima de 500px) |
| Etiqueta `Diagnóstico` arriba del fold en desktop (`top`) | `613px` (borde de 720px) | `339px` |
| Configuraciones de reporte (unlocked/paywall/error × desktop/móvil × light/dark = 12) con 0 violaciones axe critical/serious | 6/12 (las 6 móviles con `label-content-name-mismatch` serious) | **12/12** (0 critical/serious) |
| `/analisis` inicial (light/dark × desktop/móvil = 4 configuraciones) con 0 violaciones axe critical/serious | **0/4** (`label` critical en `#analysis-file` en las 4) | **4/4** (0 critical/serious) |
| Componentes de reporte/carta/paywall/compartir/reintento-detalle con error inline `role="alert"` post-acción (de 4) | **0/4** (solo toast) | **4/4** (inline persistente + guía + reintento sin redirigir) |
| Estados post-inicio en `/analisis` (fallo definitivo y timeout) con `role="alert"` y copy diferenciado (de 2) | **0/2** (bloque único sin `role="alert"`) | **2/2** (timeout ≠ fallo, guía específica por código) |
| Reintento de análisis fallido que conserva el `File` en memoria sin re-seleccionar (de 1) | **0/1** (`resetForm` hacía `setFile(null)`) | **1/1** (`runAnalysis` reutiliza `file` estado) |

### C. TTFV percibido y generación de carta

| Métrica | ANTES | DESPUÉS |
|---|---|---|
| Pasos de progreso avanzados por `setInterval` simulado en `/analisis` | 7 pasos cada 900 ms (0 reales) | **0** intervalos de progreso (test con spy `setInterval`: ninguno creado en `analyzing`) |
| Macro-etapas mostradas con `aria-current="step"` ligadas a hechos reales | 0 (índice numérico falso) | **3** (`Subiendo archivo` → `Analizando movimientos` → `Listo`) |
| Sub-estados reales con mensaje en `role="status"` (`aria-live="polite"`) | 1 bloque con los 7 ítems en `aria-live` y reloj cada 1s | **5** etapas reales deduplicadas (`uploading`, `creating_record`, `queueing`, `queued`, `processing`), reloj fuera de live region |
| Barra de progreso con `aria-valuenow` inventado | Sí (14%→92% falso) | **No** (`Progress indeterminate`, sin `aria-valuenow`) |
| Timeout de polling llama a `markAnalysisFailed` (pisa `pending/processing` en DB) | Sí (`submit-analysis.ts`) | **No** (test unitario `submit-analysis-progress.test.ts`: `markAnalysisFailed` no llamado en timeout/abort) |
| Descarga PDF real en Chromium con `→`, `≤`, `✅`, `&`, `<` | Falla (`WinAnsi cannot encode "→"`) | **OK**: archivo `.pdf` cabecera `%PDF-` descargado y confirmación inline |
| Eventos emitidos por intento fallido de descarga (verificado en navegador) | 0 (ya era 0 por orden del código) | **0** (reconfirmado; y éxito emite exactamente `report_downloaded` + `claim_letter_generated`) |

### D. Verificación interactiva local en Chromium real (aislada, sin créditos ni IA)
Con `next dev` aislado en puerto libre (`3199`, fuera de `3000` que usa otro proceso del dueño), `NEXT_PUBLIC_SUPABASE_URL=http://127.0.0.1:9` (puerto local sin servicio, nunca Supabase compartido `:54321` ni cloud) y Playwright `page.route` respondiendo en memoria todas las llamadas a Supabase/Storage/REST/`/v1/analyze`/polling:
- **11/11** comprobaciones funcionales de navegador en PASS (descarga PDF/DOCX reales, fallo forzado → `role="alert"` sin cambio de URL → reintentar OK, conteo exacto de eventos `[1 report_viewed + 3 report_downloaded + 3 claim_letter_generated]` y 0 en el intento fallido, progresión `Subiendo` → `Encolado` → `Motor analizando` → `Resultado` con polling mockeado, error 503 inline conservando archivo, timeout real de polling en móvil 375×667 con CTA de historial).
- **8/8** auditorías axe en estados interactivos reales (widget descarga, error inline descarga, `/analisis` inicial, etapa subiendo, etapa analizando, resultado, error 503 inline, timeout en 375×667): **0 violaciones critical/serious** (0 violaciones totales).

## 3. Cómo medir la conversión a reporte descargado con los eventos ya instrumentados

Eventos disponibles en `public.events` (tabla canónica; no usar la vista `product_events`):
- `upload` (`metadata.analysis_id`, `format`, `plan`) — cliente tras subir + crear fila.
- `analysis_started` (`analysis_id`, `format`, `plan`) — cliente tras 202 real de `/v1/analyze`.
- `report_viewed` (`analysis_id`) — cliente al montar expediente desbloqueado (máx. 1 por análisis y sesión de pestaña por `sessionStorage` + guarda `useRef`).
- `report_downloaded` (`analysis_id`, `format` en `pdf`/`docx`/`html`) — tras disparar descarga real.
- `claim_letter_generated` (`analysis_id`, `format`, `findings`) — junto a descarga exitosa de carta (en este PR los informes de respaldo sin hallazgos emiten solo `report_downloaded`, nunca `claim_letter_generated`, por lo que `findings` de carta real es siempre > 0).

Notas de ejecución SQL:
- Ejecutar en entorno autorizado (service_role / read-only replica, nunca SQL a producción desde workers; el acceso cloud requiere `DATABASE_URL` del dueño/CTO). Con RLS de usuario, `authenticated` solo ve sus filas (`events_select_own`).
- El join por `metadata->>'analysis_id' = a.id::text` es exacto por análisis (evita falsos positivos de joins solo por `user_id` entre análisis distintos del mismo usuario). Agrupar antes `events` por `(analysis_id, event_type)` evita fan-out en los conteos.

### 3.1 Conversión de análisis con hallazgos a reporte visto y descargado (30 días)
Usa `public.analyses` (`status = 'completed'`, `anomalies_count > 0`) como denominador exacto de análisis completados con hallazgos (no depende del evento `analysis_completed` que hoy falta en backend):

```sql
WITH completed_with_findings AS (
  SELECT a.id AS analysis_id, a.user_id, a.bank, a.created_at
  FROM public.analyses a
  WHERE a.status = 'completed'
    AND a.anomalies_count > 0
    AND a.created_at >= now() - interval '30 days'
),
report_events AS (
  SELECT metadata->>'analysis_id' AS analysis_id,
         event_type,
         min(created_at) AS first_at
  FROM public.events
  WHERE event_type IN ('report_viewed', 'report_downloaded', 'claim_letter_generated')
  GROUP BY 1, 2
)
SELECT count(*) AS analisis_con_hallazgos,
       count(v.analysis_id) AS con_report_viewed,
       count(d.analysis_id) AS con_report_downloaded,
       count(c.analysis_id) AS con_carta_generada,
       round(100.0 * count(v.analysis_id) / NULLIF(count(*), 0), 1) AS pct_reporte_visto,
       round(100.0 * count(d.analysis_id) / NULLIF(count(*), 0), 1) AS pct_reporte_descargado
FROM completed_with_findings a
LEFT JOIN report_events v
  ON v.analysis_id = a.analysis_id::text AND v.event_type = 'report_viewed'
LEFT JOIN report_events d
  ON d.analysis_id = a.analysis_id::text AND d.event_type = 'report_downloaded'
LEFT JOIN report_events c
  ON c.analysis_id = a.analysis_id::text AND c.event_type = 'claim_letter_generated';
```

Por banco o por semana: añadir `date_trunc('week', a.created_at)` o `a.bank` al `SELECT` y al `GROUP BY`.

### 3.2 Formato elegido en la descarga (efecto del selector visible en el panel de acción)

```sql
SELECT metadata->>'format' AS formato, count(*) AS descargas,
       count(DISTINCT metadata->>'analysis_id') AS analisis_unicos
FROM public.events
WHERE event_type = 'report_downloaded'
  AND created_at >= now() - interval '30 days'
GROUP BY 1
ORDER BY descargas DESC;
```

### 3.3 TTFV percibido medible hoy: `analysis_started` → primer hallazgo visto (`report_viewed`) y → carta descargada

Proxy honesto mientras `analysis_completed` no llegue a `events`: mide desde encolado confirmado (`analysis_started`) hasta primera vista de expediente desbloqueado y hasta primera descarga. No incluye la espera de la cola antes de `analysis_started` (si se quiere desde subida, usar `upload`).

```sql
WITH times AS (
  SELECT metadata->>'analysis_id' AS analysis_id,
         min(created_at) FILTER (WHERE event_type = 'analysis_started') AS started_at,
         min(created_at) FILTER (WHERE event_type = 'upload') AS uploaded_at,
         min(created_at) FILTER (WHERE event_type = 'report_viewed') AS viewed_at,
         min(created_at) FILTER (WHERE event_type = 'report_downloaded') AS downloaded_at
  FROM public.events
  WHERE event_type IN ('analysis_started', 'upload', 'report_viewed', 'report_downloaded')
  GROUP BY 1
)
SELECT count(*) AS analisis_medidos,
       percentile_cont(0.5) WITHIN GROUP (
         ORDER BY EXTRACT(EPOCH FROM (viewed_at - started_at))
       ) AS p50_seg_started_a_reporte_visto,
       percentile_cont(0.5) WITHIN GROUP (
         ORDER BY EXTRACT(EPOCH FROM (downloaded_at - started_at))
       ) AS p50_seg_started_a_descarga,
       percentile_cont(0.5) WITHIN GROUP (
         ORDER BY EXTRACT(EPOCH FROM (viewed_at - uploaded_at))
       ) AS p50_seg_upload_a_reporte_visto
FROM times
WHERE started_at IS NOT NULL
  AND viewed_at >= started_at;
```

## 4. Brechas externas (fuera de `frontend/`, no bloquean este PR)

1. **`analysis_completed` y `analysis_failed` sin emisor en `analysis-svc`** (verificado con grep en `analysis-svc/src` y tabla de `audit:funnel-events`: «pendiente backend», dueño sugerido `motor-analisis`). Sin ellos el TTFV exacto `analysis_started → analysis_completed` y `% descargado` calculado solo desde `events` requieren cruzar con `analyses` (solución aplicada en la SQL de 3.1). Nota: `payment_succeeded` y `credits_purchased` **sí** se escriben en `payment-svc/src/application/process-webhook.use-case.ts:209,215` (PR #41), aunque la tabla informativa del script auditor los muestre como `pendiente backend` por su heurística de búsqueda de call sites.
2. **CI `test-e2e` sin credenciales configuradas en GitHub Secrets:** `gh secret list -R eviguera/cobro-detector` devuelve solo `OPENCODE_API_KEY`. En `.github/workflows/ci.yml` `test-e2e` pasa `TEST_EMAIL: ${{ secrets.TEST_EMAIL }}` y `TEST_PASSWORD: ${{ secrets.TEST_PASSWORD }}` y `NEXT_PUBLIC_SUPABASE_URL: http://127.0.0.1:54321` sin levantar Supabase en ese job → en CI los specs autenticados (existentes y los nuevos de `ux-frontend`) hacen `test.skip` limpio (exit 0). Para ejecución autenticada real en CI hace falta trabajo de `qa-seguridad` / `devops-release` (fuera de propiedad de este frente). Nuestros specs además mockean en navegador Storage/analyses/RPC/`events`/`/v1/analyze`/`/v1/unlock` para poder correr con credenciales sin consumir créditos, llamar IA, tocar MercadoPago ni contaminar `public.events`.
3. **Refund en marcado de fallo por browser (observación de DB para `datos-supabase` vía CTO):** la RPC `mark_analysis_failed` (`schema.sql`) cambia `status` a `'error'` pero no llama a `refund_analysis_credit` (que solo hace service_role en `analysis-svc`). Este PR ya evita llamarla en timeout/abort (donde más riesgo había de pisar trabajos vivos), pero mantiene la llamada en errores 5xx/no-timeout para conservar el contrato y tests existentes de `submit-analysis.test.ts`. Conviene evaluar una RPC atómica de fallo+cancelación con refund para errores pre-encolado post-`analyses`.
