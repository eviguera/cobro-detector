# Plan de 5 mejoras sostenibles — Frontend cobro-detector (2026-12)

Rama: `eviguera/frontend-plan-mejoras` · Base: `9f3f297` (Next 16.5.1, React 19, ESLint 9 flat config).
Alcance: solo `frontend/`. Sin cambios a `supabase/`, `*-svc/`, `vercel.json`, `.github/`.

> Mejoras elegidas tras audit real: `impeccable` audit + axe-core (rutas públicas) + build report + recorrido responsive 375/768/1280. Supabase local no estuvo disponible, por lo que las rutas protegidas (`/dashboard`, `/historial`, `/admin`) no se pudieron auditar con axe ni capturar con sesión real; se documenta como candidata descartada para el área de a11y (ver §"Candidatas descartadas").

## Mejora 1 — Accesibilidad: foco en navegación SPA (RouteFocus)

1. **Nombre y descripción**: Gestor de foco en cambio de ruta. En una SPA, al navegar entre rutas el foco se queda en el link activado y el lector de pantalla no anuncia la nueva página. Se mueve el foco al contenedor principal (`#main-content`) en cada cambio de `pathname`.
2. **Estrategia**: Nuevo componente cliente `src/components/route-focus.tsx` que usa `usePathname` y, en su `useEffect`, enfoca `#main-content` (con `tabIndex={-1}`) y lleva el scroll al inicio. Se monta en el layout raíz y en el layout del dashboard. Se añade `tabIndex={-1}` a los `<main id="main-content">` de landing, login, seguridad y dashboard (ya existía en landing). Test unitario en jsdom con `next/navigation` mockeado.
3. **Pasos**:
   1. Crear `src/components/route-focus.tsx`.
   2. Añadir `tabIndex={-1}` + `outline-none` a los `<main>` de login, seguridad y dashboard layout.
   3. Montar `<RouteFocus />` en `src/app/layout.tsx` y `src/app/(dashboard)/layout.tsx`.
   4. Añadir `src/components/route-focus.test.tsx`.
4. **Screenshots**: no aplican (cambio de foco, no visual). Evidencia: test unitario + axe.
   - Antes: `docs/screenshots/before-landing-1280.png`, `before-landing-375.png`
   - Después: `docs/screenshots/after-landing-1280.png`, `after-landing-375.png`
5. **Impacto UX**: los usuarios de teclado y lectores de pantalla reciben el anuncio de la nueva página al navegar, en lugar de quedar en el link previo; cumple WCAG 2.4.3 (orden del foco) y 2.4.1 (saltar bloques).

## Mejora 2 — Responsive: overflow y densidad en móvil (admin + historial)

1. **Nombre y descripción**: Corrección de overflow en móvil. El panel de admin usaba `grid-cols-2` en 375px (tarjetas demasiado estrechas) y la lista "Últimos análisis" no envolvía en móvil; el `FilterBar` del historial podía desbordar. Se ajustan grids y se hace scroll horizontal del filtro.
2. **Estrategia**: `src/app/(dashboard)/admin/page.tsx` pasa a `grid-cols-1 sm:grid-cols-2 lg:grid-cols-4` y la lista de análisis recientes pasa a layout vertical en móvil (`flex-col` + `sm:flex-row`). `src/app/(dashboard)/historial/filter-bar.tsx` gana `overflow-x-auto` y `whitespace-nowrap` en los chips. Se añade `loading.tsx` al admin (skeleton) para evitar layout shift.
3. **Pasos**:
   1. Editar grid del admin.
   2. Editar lista de análisis recientes (flex-col en móvil).
   3. Editar FilterBar (overflow-x-auto + whitespace-nowrap).
   4. Crear `src/app/(dashboard)/admin/loading.tsx`.
4. **Screenshots**:
   - Antes: `docs/screenshots/before-landing-375.png` (referencia de densidad móvil).
   - Después: `docs/screenshots/after-landing-375.png`.
   - Admin/historial requieren sesión; no capturables sin Supabase local (ver candidatas descartadas).
5. **Impacto UX**: en 375px las tarjetas de métricas del admin se apilan (legibles) y los chips del filtro no se cortan; se evita scroll horizontal accidental.

## Mejora 3 — Performance: memoización y estados de carga

1. **Nombre y descripción**: Memoización de `StatCard` y skeletons de carga para `/precios`. `StatCard` se re-renderizaba en cada cambio de estado del dashboard; se envuelve en `React.memo`. Se añaden `loading.tsx` a `/precios` (faltaba) para mostrar skeleton mientras resuelve el server component.
2. **Estrategia**: `src/components/ui/stat-card.tsx` envuelve el componente en `memo()`. Nuevos `src/app/(dashboard)/precios/loading.tsx` y (en mejora 2) `src/app/(dashboard)/admin/loading.tsx`.
3. **Pasos**:
   1. Importar `memo` y envolver `StatCard`.
   2. Crear `src/app/(dashboard)/precios/loading.tsx`.
4. **Screenshots**: no visuales (perf). Evidencia: build OK, typecheck OK.
5. **Impacto UX**: menos re-renders en el dashboard (interacciones más fluidas) y el usuario ve un skeleton en `/precios` en lugar de pantalla en blanco.

## Mejora 4 — UX flows: empty states consistentes

1. **Nombre y descripción**: Unificación de empty states. Existía un componente `EmptyState` (`src/components/ui/empty-state.tsx`) que no se usaba; las páginas tenían marcado inline duplicado. Se refactorizan `/dashboard` y `/historial` para usar `EmptyState`, eliminando duplicación y unificando tono/espaciado/CTA.
2. **Estrategia**: Importar `EmptyState` en `src/app/(dashboard)/dashboard/page.tsx` y `src/app/(dashboard)/historial/page.tsx` y sustituir los bloques inline por `<EmptyState icon title description action />`.
3. **Pasos**:
   1. Refactor dashboard (emptyState prop).
   2. Refactor historial (analyses.length === 0).
4. **Screenshots**: requieren sesión (no capturables). Evidencia: build + tests.
5. **Impacto UX**: empty states con el mismo espaciado, icono y CTA en todo el panel; reduce sorpresa y mejora la guía al usuario nuevo.

## Mejora 5 — Componentes: EmptyState accesible y testeado

1. **Nombre y descripción**: Accesibilidad y cobertura de `EmptyState`. Se añade `role="status"` y `aria-live="polite"` al contenedor para que los lectores de pantalla anuncien el estado vacío, y se añaden tests de render (título, descripción, acción, role/aria-live).
2. **Estrategia**: Editar `src/components/ui/empty-state.tsx`. Nuevo test `src/components/ui/empty-state.test.tsx`.
3. **Pasos**:
   1. Añadir `role="status"` y `aria-live="polite"` al div raíz.
   2. Añadir tests.
4. **Screenshots**: no visuales. Evidencia: tests nuevos (3 casos) pasan.
5. **Impacto UX**: cuando una lista queda vacía tras un filtro o al entrar por primera vez, el lector de pantalla anuncia el estado y el CTA, en lugar de silencio.

---

## Evidencia de gates (ejecutados en este entorno)

- `npm run typecheck:ci` → 0 errores.
- `npm run lint` (`eslint .`) → 0 errores, 54 warnings (preexistentes; sin nuevos).
- `npm test` → 20 suites, 124 tests, 4 skipped (128 total). +2 suites y +4 tests nuevos.
- `npm run build` (dummy env `NEXT_PUBLIC_SUPABASE_URL=http://127.0.0.1:54321`, `NEXT_PUBLIC_SUPABASE_ANON_KEY=dummy-anon-key`) → build OK, todas las rutas generadas.
- `npx playwright test e2e/accessibility.spec.ts` → 12 passed, 12 skipped (rutas protegidas gated a `TEST_EMAIL`/`TEST_PASSWORD`).

## Candidatas descartadas

- **A11y rutas protegidas (destapar axe gated)**: requiere Supabase local (`TEST_EMAIL`/`TEST_PASSWORD`). No disponible en este entorno (CLI Supabase/Docker no configurados; puerto 54327 en conflicto con OrbStack). Sustituida por la Mejora 1 (foco SPA) + Mejora 5 (EmptyState anunciado).
- **Bundle de `/historial/[id]` y `/analisis` (<250kB First Load)**: Next 16 eliminó la métrica "First Load JS" del build; recharts ya está lazy-loaded (dynamic import con `ssr:false`) en `type-breakdown`, `recovery-trend` y `dashboard-charts`. No se pudo medir con las herramientas disponibles; se deja como trabajo futuro con `@next/bundle-analyzer`.
- **Empty states/skeletons ya implementados parcialmente**: `EmptyState` y skeletons existían; la mejora fue unificar su uso (Mejora 4), no recrearlos.
- **Hardening de interacción (command palette, onboarding tour)**: ya cuentan con focus trap y `aria-modal`; no se modificaron para evitar regresiones. Candidatos para una iteración posterior.

## Archivos modificados

- `frontend/src/components/route-focus.tsx` (nuevo)
- `frontend/src/components/route-focus.test.tsx` (nuevo)
- `frontend/src/components/ui/empty-state.tsx`
- `frontend/src/components/ui/empty-state.test.tsx` (nuevo)
- `frontend/src/components/ui/stat-card.tsx`
- `frontend/src/app/layout.tsx`
- `frontend/src/app/(dashboard)/layout.tsx`
- `frontend/src/app/(dashboard)/admin/page.tsx`
- `frontend/src/app/(dashboard)/admin/loading.tsx` (nuevo)
- `frontend/src/app/(dashboard)/precios/loading.tsx` (nuevo)
- `frontend/src/app/(dashboard)/historial/page.tsx`
- `frontend/src/app/(dashboard)/historial/filter-bar.tsx`
- `frontend/src/app/(dashboard)/dashboard/page.tsx`
- `frontend/src/app/(auth)/login/page.tsx`
- `frontend/src/app/seguridad/page.tsx`

Screenshots: `docs/screenshots/before|after-{landing,login}-{1280,375}.png`.
