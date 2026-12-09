# Plan de Mejora Visual y Funcional — CobroDetector

> Fecha: 2026-12-08 · Rama de referencia: `incubadora` (b727965)
> Base: auditoría visual de `frontend/src`, auditoría funcional de los 5 microservicios, y benchmark de repos open-source (200k+★ y alta relevancia).
> Naturaleza: **plan** (no implementación). Cada ítem referencia archivos verificables y una dependencia concreta.

---

## 1. Resumen ejecutivo

CobroDetector tiene un **núcleo de producto sólido y bien pulido** (landing, login, dashboard, análisis, historial, detalle v2, analytics, precios) y una **arquitectura hexagonal correcta**. Pero el diagnóstico revela dos deudas que frenan la percepción de "app profesional":

1. **Deuda visual por adopción parcial del design system "ledger".** El DS v2 (`globals.css`) es maduro, pero ~10 páginas/componentes siguen con la paleta legacy azul/gris/`bg-white` (blog, admin, referidos, pago/*, security-badge, buy-button…), hay 3 componentes huérfanos, un bug de contraste en dark mode, y estados de carga/error faltantes fuera del flujo de negocio.

2. **Deuda funcional por "construido pero no cableado".** `notification-svc` está completo pero huérfano (el email "análisis listo" nunca se dispara); `admin-svc` devuelve métricas hardcodeadas y no lo consume el frontend; `api-svc` es un API-key service mínimo sin rol claro; **Sentry funciona en backend pero la dependencia `@sentry/nextjs` del frontend es código muerto**; no hay métricas (Prometheus/OTel) ni log centralizado; y `next@14.2.35` arrastra una vulnerabilidad crítica sin decisión tomada.

El plan ataca primero lo barato y de alto impacto visual (quick wins), luego la unificación del DS, luego la capa de datos/estado con las librerías de mayor tracción, y por último observabilidad y consolidación de microservicios.

---

## 2. Principios rectores

- **No romper el núcleo.** El flujo de negocio (upload → análisis → carta) ya está verificado E2E con 0 violaciones axe; las mejoras no deben regresionarlo.
- **Tokens sobre hex.** Regla de PR ya existente: nada de `text-gray-*`, `bg-white`, `bg-blue-600`. Todo a tokens semánticos (`--foreground`, `--muted-foreground`, `--success-*`, `--brand-*`, etc.).
- **Server-state vs UI-state separados** (TanStack Query para datos de microservicios; Zustand para filtros/selección/columnas).
- **Accesible por defecto** (WCAG 2.2 AA): contraste, target 24px, `prefers-reduced-motion`, `aria-live` en cambios de dinero.
- **Verificar contra código ejecutable**, no contra docs (el drift docs↔código es endémico en este repo).

---

## 3. Olas de trabajo (prioridad + esfuerzo)

| Ola | Foco | Esfuerzo | Riesgo |
|-----|------|----------|--------|
| **Ola 0 — Quick wins visuales** | Bugs puntuales, dark mode, a11y, huérfanos | 1–2 días | Bajo |
| **Ola 1 — Unificación del design system** | Re-tematizar páginas legacy, estados de carga/error | 1–2 semanas | Bajo-Medio |
| **Ola 2 — Capa de datos y experiencia** | TanStack Query + Zustand, tablas + virtualización, shadcn/chart, formularios | 2–3 semanas | Medio |
| **Ola 3 — Observabilidad y consolidación** | Sentry frontend, métricas, cablear notification-svc, admin-svc real, Next 15/16 | 3–4 semanas | Medio-Alto |

---

## 4. Ola 0 — Quick wins visuales (días)

Ordenados por impacto/riesgo. Todos verificables con `npm run typecheck:ci` + `npm test`.

1. **Fix bug de contraste en dark mode (hero del dashboard).**
   `frontend/src/app/(dashboard)/dashboard/page.tsx` (~líneas 186-187): el hero es siempre oscuro (`bg-[#0d1220]`) pero usa `border-t border-background/10` y `text-background/55`. En dark, `--background` es casi negro → texto oscuro sobre panel oscuro. Cambiar a `border-white/10` / `text-white/55`.

2. **Cerrar el gap de accesibilidad allowlisteado.**
   `frontend/src/app/page.tsx` (hero stats) usa `.text-muted-foreground/80` = 3.96:1 (< 4.5:1), hoy allowlisteado en `frontend/e2e/accessibility.spec.ts:41-51`. Subir a `/90` o usar `--foreground/70` y **quitar la entrada del allowlist**.

3. **Eliminar componentes huérfanos legacy.**
   - `frontend/src/components/savings-chart.tsx` (no importado; paleta vieja).
   - `frontend/src/components/ui/line-chart.tsx` (no importado).
   - `frontend/src/components/anomaly-card.tsx` (no usado; duplica `getClaimInstructions` que vive en `download-report-button.tsx`).
   Verificar con grep antes de borrar; si se conserva alguno, re-tematizarlo.

4. **Completar tokens faltantes en dark mode** (`frontend/src/app/globals.css` `.dark`):
   `--success-200`, `--warning-200`, `--danger-200` y toda la escala `--accent-gold-*` hoy caen a los valores light.

5. **Hex fijos → tokens** en `frontend/src/components/analysis/type-breakdown-inner.tsx:20`
   (`COLORS = ['#ef4444', …]`): ligar a `--danger/--warning/--brand/--success`.

6. **Registrar `@radix-ui/react-dialog` o quitarlo.** No existe `ui/dialog.tsx` ni se usa, pese a estar en `frontend/AGENTS.md` y en deps. Decidir: usarlo (Ola 1, para confirmaciones de borrado/descarga) o eliminarlo de `package.json`.

---

## 5. Ola 1 — Unificación del design system (1–2 semanas)

### 5.1 Re-tematizar páginas legacy al ledger

| Archivo | Problema actual | Acción |
|---------|-----------------|--------|
| `src/app/blog/page.tsx` | DS "Apple/blue" completo (`bg-[#f5f5f7]`, `bg-blue-600`) | Migrar a tokens ledger; usar `mdx-components.tsx` (ya existe en raíz) en vez del parser ad-hoc |
| `src/app/blog/[slug]/page.tsx` | idem + parser markdown propio | idem |
| `src/app/(dashboard)/admin/page.tsx` | `bg-white dark:bg-gray-900/60`, `text-2xl font-bold` sans | Tokens + `font-display` + `PageHeader` |
| `src/app/(dashboard)/referidos/page.tsx` | colores `blue/emerald/purple` duros | Tokens `--success/--brand/--accent-gold` |
| `src/app/(dashboard)/pago/fallido/page.tsx` | `bg-red-100 text-red-600`, `bg-blue-600` | Tokens `--danger-*`, `--brand` |
| `src/app/(dashboard)/pago/exitoso/page.tsx` | `bg-amber-100`, `bg-green-100`, `bg-blue-600` | Tokens `--success-*`, `--warning-*` |

### 5.2 Sustituir paleta hardcodeada por tokens (componentes en uso)

`security-badge.tsx`, `theme-toggle.tsx` (hover `gray-*` sobre sidebar oscuro), `logout-button.tsx`, `historial/filter-bar.tsx`, `historial/delete-button.tsx`, `precios/buy-button.tsx` (`bg-blue-600`), `historial/[id]/paywall-button.tsx` (`bg-amber-500` → `--warning-500`), `referidos/copy-referral-button.tsx`, `onboarding-tour.tsx` (`ring-blue-500`), `mobile-sidebar.tsx` (`text-white`).

### 5.3 Estados de carga y error

- Añadir `loading.tsx` a: `precios`, `dashboard/analytics`, `referidos`, `admin` (hacen fetch de Supabase sin skeleton).
- Añadir `error.tsx` a raíz `src/app/` (landing) y a `(auth)` (hoy un error de render no tiene boundary fuera de `(dashboard)`).
- Borde: en `analytics/page.tsx`, si `bankStats` está vacío con `hasData=true`, mostrar empty state en "Hallazgos por banco".

### 5.4 Consistencia de jerarquía y radio

- Cabeceras legacy (`admin`, `referidos`, `pago/*`) → `font-display` + `PageHeader` (patrón eyebrow+dot), igual que dashboard/historial/analytics.
- Unificar radios: `Card` `rounded-xl` vs `surface`/`dossier`/`stat-card` `rounded-2xl` vs botones. Definir una escala única (p.ej. `--radius` 0.75rem para tarjetas, `rounded-lg` para botones) y aplicarla.

---

## 6. Ola 2 — Capa de datos y experiencia (2–3 semanas)

### 6.1 Estado del servidor: TanStack Query + optimistic updates

Hoy el frontend usa fetching manual contra microservicios. Migrar a `@tanstack/react-query`:

- **Query keys tipadas** por entidad (`['analysis', id]`, `['analyses', filters]`).
- **Mutaciones de dinero con `onMutate` + rollback + `invalidateQueries` dirigido** (feedback instantáneo en reembolso/cambio de estado; crítico en fintech).
- **`placeholderData: keepPreviousData`** en el historial paginado (cero parpadeo).
- **`prefetchQuery` al hover** de una fila de expediente (apertura instantánea del detalle).
- **`useTransition`/`useDeferredValue`** en el buscador y filtros pesados del historial.

### 6.2 Estado de UI: Zustand + persist

- Filtros de historial, columnas visibles, rango de fechas, selección de expediente → `zustand` con `persist` (sobrevive reload).
- Regla: **nunca** datos de negocio en Zustand; solo estado de UI.

### 6.3 Tablas: TanStack Table + Virtual (headless)

- El historial y la tabla de movimientos usan `TanStack/table` (sort, filter, pagination, column pinning, row selection) presentado con un shell propio sobre `.ledger-table`.
- **`@tanstack/react-virtual`** para el detalle de movimientos cuando crezca a miles de filas (hoy `transactions-table` renderiza todo).
- Columnas numéricas con `tabular-nums` + alineación derecha + `Intl.NumberFormat` CLP consistente.

### 6.4 Gráficos: shadcn/chart sobre recharts

- Reemplazar el uso directo de recharts por los componentes **shadcn/chart** (`ChartContainer`, `ChartTooltip`, `ChartLegend`, `ChartStyle`) — están construidos sobre recharts, así que la migración es de baja fricción y ya dependemos de recharts.
- Aporta: tooltips accesibles por teclado/focus, leyendas consistentes, theming por tokens CSS `--color-*`, y tipografía correcta de tooltip.
- **Sparklines** en las KPI cards (tendencia a un vistazo).
- **Empty state de gráfico** con CTA, no un chart vacío.

### 6.5 Formularios y validación: react-hook-form + zod

- `useForm` + `zodResolver` para onboarding, alta de cuentas y filtros; `useFieldArray` para listas dinámicas de cargos.
- Un único schema `zod` compartido front/back para payloads de API (ya usan `zod@4` en microservicios).

### 6.6 Micro-interacciones: Motion

- `AnimatePresence` + `layout` para modales, toasts y reordenado de filas; contadores de saldo con `useSpring`/`useTransform`.
- **Siempre** respetar `useReducedMotion`.

---

## 7. Ola 3 — Observabilidad y consolidación (3–4 semanas)

### 7.1 Sentry en frontend (hoy es código muerto)

`@sentry/nextjs@11.11.0` está en `frontend/package.json` pero **no cableado**: falta `instrumentation.ts`, `sentry.client.config.ts`/`sentry.server.config.ts` y `withSentryConfig` en `next.config.js`. Añadir los tres y un `SENTRY_DSN` real en Vercel. (Backend ya inicializa `@sentry/node` condicionalmente en los 5 servicios.)

### 7.2 Métricas y log centralizado

- No hay Prometheus/OTel ni `/metrics` en ningún servicio. Añadir métricas básicas (latencia, errores, profundidad de cola) con OpenTelemetry o Prometheus, y alerting.
- Reemplazar `getSystemHealth()` hardcodeado de `admin-svc` (`infrastructure/adapters/supabase-metrics.repository.ts:35-53`, devuelve `groqStatus: 'operational'` literal) por un health multi-servicio real.
- Correlación de `request-id` entre servicios (hoy solo `pino` en `analysis-svc/worker.ts`).

### 7.3 Cablear notification-svc (hoy huérfano)

- `SendAnalysisNotificationUseCase` no tiene ningún caller → **el email "análisis listo" nunca se dispara**. Dispararlo desde `analysis-svc/src/worker.ts` al completar un job.
- Decidir si el frontend usa `notification-svc /v1/events` o sigue escribiendo directo a `product_events` (hoy duplicado: `frontend/src/lib/product-events.ts` inserta directo).
- Rescatar o borrar código muerto: `frontend/src/lib/notifications.ts` (no importado).

### 7.4 admin-svc real + panel admin

- El panel `/admin` del frontend consulta Supabase **directo**, no `admin-svc`. Reconciliar interfaces: frontend `Metrics` (`totalAnalyses, totalAnomalies, totalRecoverable, conversionRate`) vs admin-svc `DashboardMetrics` (`totalUsers, …, revenue, activeUsers`).
- `GET /v1/health` de admin-svc **sin auth** y con datos de juguete → proteger y hacerlo real.
- El `getDashboardMetrics()` hace full-scan de `analyses`/`orders` → materializar rollups.

### 7.5 api-svc: decidir rol

Hoy es un API-key service mínimo (`POST /v1/verify`, `GET /v1/keys/:userId`) sin create/rotate/revoke y **sin script `test`**. Pero `frontend/src/infrastructure/http/client.ts` lo trata como `API_GATEWAY` fallback universal. Decidir: (a) es un gateway y hay que añadirle proxy, o (b) es un API-key service y hay que quitar el fallback `NEXT_PUBLIC_API_URL` como gateway. Añadir tests en ambos casos.

### 7.6 Upgrade Next.js 14 → 15/16

`next@14.2.35` arrastra vulnerabilidad crítica (anotada en `.opencode/todo.md`). Migrar a Next 15 primero (menor fricción con React 18), evaluar 16 después. Seguir la guía oficial de migración y re-verificar `typecheck:ci` (el gate estable) sin relajar `ignoreBuildErrors: false`.

---

## 8. Referencias open-source (qué extraer de cada repo)

> Nota de transparencia: en el ecosistema React/Next fintech solo **`facebook/react` (252k★)** cruza las 200.000 estrellas. El resto de librerías que mueven la aguja vive en 20k–150k. Incluimos React como único "200k+", y después por relevancia real, no por conteo.

| Repo | ★ (dic 2026) | Qué aporta a CobroDetector |
|------|-------------|---------------------------|
| **facebook/react** | **252.536** | React Compiler (auto-memoización), `useTransition`/`useDeferredValue`, Suspense/streaming → mayor ganancia de performance percibida en el dashboard |
| vercel/next.js | 144.049 | RSC boundaries, `loading.tsx`/`error.tsx` por segmento, `next/font`, streaming granular |
| shadcn-ui/ui | 130.270 | **Pieza central del plan visual**: componentes copy-paste sobre Radix + Tailwind, y `charts` (sobre recharts) con tooltips accesibles y theming por tokens |
| tailwindlabs/tailwindcss | 99.229 | Tailwind v4 CSS-first, colores OKLCH (contraste uniforme de la paleta tinta/papel), container queries |
| pmndrs/zustand | 59.257 | Estado de UI ligero + `persist` para filtros/columnas/selección |
| TanStack/query | 50.895 | Server-state + optimistic updates + `keepPreviousData` + prefetch |
| react-hook-form | 44.936 | Formularios sin re-render por tecla + `zodResolver` |
| colinhacks/zod | 44.667 | Schemas compartidos front/back; validación de webhooks MercadoPago |
| motiondivision/motion | 36.213 | `AnimatePresence`, `layout`, `useReducedMotion`, contadores animados |
| TanStack/table | 28.771 | Tabla headless (sort/filter/pin/select) para expedientes |
| recharts/recharts | 27.901 | Ya en uso; consumirlo vía shadcn/chart |
| lucide-icons/lucide | 26.377 | Iconografía consistente 1px stroke |
| airbnb/visx | 21.134 | Sparklines, gradientes de área, brush temporal para series de pagos |
| TanStack/virtual | ~7.231 | Virtualización de listas largas de movimientos |

**Dirección estética "ledger editorial"** (refinar lo ya existente):
- Display serif `Instrument Serif` + sans `Archivo` (ya cargadas self-hosted) + mono `JetBrains Mono` para cifras.
- Papel cálido (`--background` 40 32% 95%), tinta profunda (`--foreground`), `tabular-nums`, bordes `hairline`, y badge "sello de tinta" para estados de pago.
- En OKLCH (Tailwind v4) para contraste uniforme.

---

## 9. Métricas de éxito

- **Visual:** 0 archivos con paleta legacy (`gray-*`/`bg-white`/`bg-blue-600`) en `frontend/src`; 0 violaciones axe WCAG 2.2 AA en todas las rutas (sin allowlist).
- **Performance:** LCP < 2.5s, INP < 200ms, CLS < 0.1 en `/dashboard` y `/historial`; cero parpadeo en paginación y filtros.
- **Observabilidad:** Sentry reportando errores frontend y backend; métricas de embudo (`analysis_started → completed → report_downloaded → claim_sent`) visibles en un dashboard.
- **Producto:** email "análisis listo" disparándose al completar el worker; panel admin consumiendo `admin-svc` (no Supabase directo).
- **Deuda:** `notification-svc` y `admin-svc` con consumidores reales; `api-svc` con rol definido y tests.

---

## 10. Riesgos y dependencias

| Riesgo | Mitigación |
|--------|-----------|
| Regresión del flujo core al re-tematizar | Ejecutar `npm run test:e2e` + `test:e2e` de accesibilidad tras cada ola; trabajar página a página |
| Migración a TanStack Query altera comportamiento de auth/fetch | Empezar por una entidad de solo lectura (historial) y validar con los tests E2E existentes |
| Next 15/16 rompe `@supabase/ssr` o tipos | Mantener `typecheck:ci` como gate estable; migrar en rama aislada con guía oficial |
| `notification-svc` dispara emails en prod sin probar | Activar con feature flag / proveedor de correo en sandbox primero |
| Drift docs↔código vuelve a confundir | Cerrar cada PR actualizando `AGENTS.md` y el skill `cobro-detector` |

---

## 11. Definición de hecho (DoD) por ola

- **Ola 0:** `typecheck:ci` + `npm test` verdes; contraste del hero corregido; allowlist de a11y vacío.
- **Ola 1:** 0 paleta legacy en `src/`; `loading.tsx`/`error.tsx` presentes; radios y jerarquía unificados; E2E verde.
- **Ola 2:** capa de datos migrada a Query; estado UI en Zustand; tablas virtualizadas; gráficos vía shadcn/chart; performance KPI medido.
- **Ola 3:** Sentry activo en prod; métricas/alerting; email cableado; admin-svc real; Next 15/16 migrado; `api-svc` con rol definido.

---

## 12. Referencias internas a no duplicar

- `frontend/AGENTS.md` — quirks UI/TS/React (factory pattern prohibido, `tables(client)`, CSP).
- `AGENTS.md` (raíz) — gates por paquete y arquitectura no obvia.
- `SECURITY.md` — orden de migraciones y rotación de credenciales.
- Skill `cobro-detector-db` — schema autoritativo.
- `frontend/docs/superpowers/specs/2026-05-26-ui-ux.md` y `…-plan-implementacion.md` — specs de referencia (nota: el skill hub apunta a `docs/superpowers/specs/` pero la ruta real es `frontend/docs/superpowers/specs/`).
