# Reporte — Mejoras UX/DevOps (PostHog + Sentry frontend + Lighthouse CI)

Rama: `eviguera/devops-ux-observability` (base: `83fa2d4`, HEAD de `eviguera/ruflo-improvements-20261213`).
No se hizo merge ni push. Nada se aplicó a `main`.

Referencias: `knowledge/11-DevOps-UX.md`, `knowledge/03-Conventions.md`, `knowledge/08-Gotchas.md`.

## 1. PostHog (analytics + session replay + feature flags)

Es **opcional por diseño**: sin `NEXT_PUBLIC_POSTHOG_KEY` el SDK no se descarga (import
dinámico) y la app se comporta exactamente igual. Así CI/local no dependen de una cuenta
externa y se respeta la regla de "probar antes de main".

Archivos nuevos:

- `frontend/src/lib/posthog.ts` — init perezoso, `capturePostHogEvent`,
  `capturePostHogPageView`, `identifyPostHogUser`, `resetPostHogUser`, lectura de flags y
  suscripción a cambios. Session replay con `maskAllInputs: true` y
  `maskTextSelector: '[data-ph-mask]'` (datos financieros).
- `frontend/src/components/analytics/posthog-provider.tsx` — montado en `src/app/layout.tsx`.
  Page views con `usePathname` (`capture_pageview: false` evita duplicados), identifica al
  usuario de Supabase y hace `reset()` en `SIGNED_OUT`.
- `frontend/src/lib/feature-flags.ts` — nombres canónicos (`onboarding-tour`).
- `frontend/src/lib/use-feature-flag.ts` — hook con `useSyncExternalStore` (sin mismatch de
  hidratación).
- `frontend/src/components/feature-flag.tsx` — `<FeatureFlag flag fallback defaultValue>`.
- `frontend/src/components/analytics/payment-success-tracker.tsx` — `payment_success` /
  `payment_pending`, deduplicado por orden + `sessionStorage` (el retorno de MercadoPago se
  puede recargar).
- `frontend/src/components/analytics/error-tracker.tsx` — evento `error` a PostHog y
  `captureException` a Sentry (import dinámico).

Eventos clave:

| Evento | Dónde |
| --- | --- |
| `$pageview` | `PostHogProvider` (todas las rutas) |
| `analysis_started`, `analysis_completed`, `analysis_failed` | `trackEvent` existente; ahora también a PostHog |
| `report_downloaded`, `claim_status_changed` | idem |
| `payment_initiated` | `precios/buy-button.tsx` (nuevo) |
| `payment_success` / `payment_pending` | `pago/exitoso/page.tsx` (nuevo) |
| `error` | `app/error.tsx`, `app/global-error.tsx`, `(dashboard)/error.tsx` |

`frontend/src/lib/product-events.ts` conserva el insert en Supabase (`events`/`product_events`)
y emite primero a PostHog (best-effort; no depende de la sesión).

Rollout gradual: `OnboardingTour` está envuelto en
`<FeatureFlag flag={FEATURE_FLAGS.ONBOARDING_TOUR} defaultValue>`, con
`fallback={<>{children}</>}` para que apagar el flag quite solo el tour, no el dashboard.
Sin PostHog o sin el flag definido, el default es `true` → comportamiento actual intacto.

CSP (`frontend/next.config.js`): `connect-src` con `https://*.posthog.com` y
`https://*.sentry.io`; `script-src` con `https://*.posthog.com` (assets del SDK). Sin esto el
navegador bloquea la telemetría.

## 2. Sentry frontend

- Dep: `@sentry/nextjs@^11.27.0` (compatible con `@sentry/node ^11` del backend y con Next 14).
- `frontend/sentry.client.config.ts`, `sentry.server.config.ts`, `sentry.edge.config.ts`:
  `Sentry.init` condicional al DSN; sin DSN no se inicializa nada.
- `frontend/src/instrumentation.ts`: hook de Next 14 (`experimental.instrumentationHook: true`),
  carga la config según runtime y expone `onRequestError = Sentry.captureRequestError`.
- `frontend/next.config.js`: `withOptionalSentry()` solo envuelve la config si hay
  `SENTRY_DSN` o `NEXT_PUBLIC_SENTRY_DSN`, dentro de `try/catch` (un checkout sin la dep sigue
  compilando). Source maps deshabilitados sin `SENTRY_AUTH_TOKEN`.
- Variables documentadas en `frontend/.env.example` y en `.env.example` de la raíz.

## 3. Lighthouse CI + budgets de Core Web Vitals

- `frontend/lighthouserc.js`: audita `http://localhost:3000/` contra `npm run start`.
  Budgets: LCP 2500 ms (warn), CLS 0.25 (error), TBT 200 ms (warn; proxy de INP en
  laboratorio), FCP 1800 ms (warn), scores performance/a11y/best-practices/SEO (warn).
  Solo CLS rompe el job (umbral "poor") para no bloquear PRs por ruido del runner.
- `frontend/package.json`: script `"lighthouse": "lhci autorun"` y `@lhci/cli@^0.17.0` en
  devDependencies.
- `.github/workflows/ci.yml`: el job `test-frontend` declara las env dummy a nivel job, ejecuta
  `npx lhci autorun` después del build y sube `frontend/.lighthouseci/` como artefacto.
- `frontend/.gitignore`: `.lighthouseci/`.

## 4. Tests y gates

Tests unitarios nuevos (Jest, node env):

- `frontend/src/lib/posthog.test.ts` — sin key el módulo es no-op seguro: captures, identidad,
  page view y flags no lanzan y caen al default.
- `frontend/src/lib/lighthouse-budget.test.ts` — guard de configuración: existen budgets de
  LCP/CLS/TBT, CLS falla en 0.25 y el collect arranca el build de Next.

Evidencia (ejecutado en local):

```
cd frontend && npx tsc --noEmit -p tsconfig.check.json
  → typecheck_exit=0

cd frontend && npx jest --silent
  → Test Suites: 1 skipped, 12 passed, 12 of 13 total
  → Tests: 4 skipped, 78 passed, 82 total
  → jest_exit=0

cd frontend && NEXT_PUBLIC_SUPABASE_URL=http://127.0.0.1:54321 \
  NEXT_PUBLIC_SUPABASE_ANON_KEY=dummy-anon-key npx next build
  → ✓ Compiled successfully
  → ✓ Generating static pages (22/22)
  → build_exit=0
```

También se validó: `lighthouserc.js` carga y expone los budgets (`node -e require(...)`), y
`.github/workflows/ci.yml` parsea como YAML (`python3 yaml.safe_load`) con 8 steps en
`test-frontend`.

## 5. Decisiones y riesgos

- **Todo condicional a claves**: PostHog y Sentry no se inicializan sin sus variables. Evita
  romper build/CI y permite activarlos solo en Vercel.
- **Sentry sigue sin ser requisito de build**: se respeta el gotcha #3 (TS2307 por configs sin
  dep); ahora la dep está y la config es condicional, pero un checkout sin `@sentry/nextjs`
  sigue compilando por el `try/catch`.
- **CSP**: se agregaron solo los dominios necesarios; no se relajó `script-src` con `unsafe-eval`
  en producción.
- **Lighthouse**: el único budget que falla el job es CLS (0.25). Si en CI el runner resulta
  inestable en performance, los warnings no bloquean.
- **Next 14.2.35**: persiste la vulnerabilidad crítica conocida (gotcha #2). Esta rama no
  migra Next.

## 6. Cómo activar (sin merge)

1. Definir en Vercel (frontend): `NEXT_PUBLIC_POSTHOG_KEY`, opcional
   `NEXT_PUBLIC_POSTHOG_HOST`, `NEXT_PUBLIC_POSTHOG_SESSION_REPLAY`.
2. Crear el flag `onboarding-tour` en PostHog cuando se quiera controlar el tour.
3. Definir `NEXT_PUBLIC_SENTRY_DSN` + `SENTRY_DSN` (y `SENTRY_AUTH_TOKEN` solo para source maps).
4. Abrir PR desde `eviguera/devops-ux-observability` y esperar CI (incluye Lighthouse).
