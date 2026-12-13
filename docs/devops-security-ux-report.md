# Reporte — DevOps: seguridad, UX y visuales (cobro-detector)

Rama: `eviguera/feat-devops-security-ux` (base: `main`). No se hizo merge ni push a `main`.

Referencias: `knowledge/11-DevOps-UX.md`, `knowledge/08-Gotchas.md`, `docs/ux-devops-implementation-report.md`.

## 1. Mejoras implementadas

### Seguridad
- `.gitignore` (raíz): se ignoró el directorio completo `.claude-flow/` (antes solo subdirectorios `data/`, `logs/`, `sessions/`). Se desindexaron los archivos ya trackeados (`git rm -r --cached .claude-flow`), sin borrarlos del working tree.
- Revisión de CI (`/.github/workflows/ci.yml`): la matriz de microservicios instala, compila y testea cada servicio con Redis para los tests de cola de `analysis-svc`, ejecuta el benchmark del motor de análisis (`--strict`), build de Dockerfiles (`docker-build-check`), E2E con Playwright en `ubuntu-24.04` y Lighthouse CI en `test-frontend`.
- Revisión de migraciones/advisors: scripts `scripts/apply-prod-migration.sh` (cadena ordenada, por defecto solo hardening 2026-11-09; `chain` aplica las 9 migraciones) y `scripts/verify-db-hardening.sql` (gates de RLS/grants/RPCs/FKs). Checklist operativo en `scripts/PROD-WINDOW-CHECKLIST.md` (backup/PITR, advisors Security/Performance, rollback).
- Vercel env para DB/KEK documentados en `.env.example` (raíz y `frontend/`): `SUPABASE_SERVICE_ROLE_KEY`, `ANALYSIS_KEY_ENCRYPTION_KEY`, `STORAGE_DRIVER`, S3, etc. (la KEK debe ser idéntica en frontend server y `analysis-svc`).
- Monitoreo: Sentry backend ya integrado en `payment-svc`, `notification-svc`, `api-svc`, `admin-svc`; Sentry frontend agregado de forma condicional (ver UX).

### UX
- PostHog (analytics + session replay + feature flags) opt-in: sin `NEXT_PUBLIC_POSTHOG_KEY` el SDK no se descarga. Provider en `src/app/layout.tsx`, page views, identificación de usuario Supabase, `reset()` en `SIGNED_OUT`. Eventos clave (`analysis_*`, `payment_*`, `error`, etc.). Feature flag `onboarding-tour` con fallback.
- Sentry frontend: `@sentry/nextjs` + configs condicionales al DSN, `instrumentation.ts`, `withOptionalSentry()` con `try/catch` (build sin dep sigue compilando). CSP actualizada en `next.config.js`.
- Lighthouse CI: `frontend/lighthouserc.js` con budgets (LCP 2500 warn, CLS 0.25 error, TBT 200 warn, FCP 1800 warn, scores warn). Job en CI después del build; artefacto `.lighthouseci/`.

### Visuales / Docker (OrbStack)
- Daemon disponible. Estado revisado: stack de microservicios (`cobro-detector-*`) y Redis principal arriba (puertos 3001–3005, 6379). Supabase local parcialmente degradado: `supabase_auth`, `supabase_realtime`, `supabase_analytics` en restart loop; `supabase_vector` unhealthy; `redis-local` y `supabase_edge_runtime` detenidos. Health de servicios: `analysis-svc` sin respuesta (timeout), `payment-svc`/`notification-svc` down (Supabase down / misconfigured), `api-svc`/`admin-svc` degraded (Supabase degraded). No se modificó infraestructura local; queda pendiente levantar/reparar Supabase local antes de E2E.

### Ruflo
- `npx ruflo@latest swarm start` ejecutado: swarm `swarm-mxmdiofn` inicializado (8 agent slots: coordinator, architect, 3 coders, 2 testers, reviewer) con objetivo DevOps.

## 2. Riesgos
- Supabase local degradado impide validar E2E/health completo en esta máquina; no afecta CI (usa servicios efímeros).
- Next.js 14.2.35 mantiene vulnerabilidad crítica conocida (gotcha #2); no se migró en esta rama.
- Lighthouse: solo CLS rompe el job; performance puede variar por runner (warnings no bloquean).
- Sentry/PostHog siguen siendo opcionales: sin claves no se inicializan (comportamiento idéntico al actual).
- `.claude-flow/` desindexado: los entornos que esperaban esos archivos en el repo deben regenerarlos localmente.
- `pnpm-lock.yaml` permanece sin trackear (preexistente); no se incluyó en esta rama.

## 3. Tests ejecutados
- `cd frontend && npm run typecheck:ci` → exit 0.
- `cd frontend && npm test` → 12 suites pasadas, 1 skipped; 78 tests pasados, 4 skipped (82 total).
- `cd frontend && next build` (env dummy Supabase) → compilación exitosa, 22/22 páginas estáticas.
- `cd admin-svc && npm run build && npm test` → build OK; 4 suites, 24 tests pasados.
- `node -e require('./lighthouserc.js')` → budgets LCP/CLS/TBT/FCP y scores presentes; CLS en modo error a 0.25.
- `git check-ignore .claude-flow/config.yaml` → ignorado por `.gitignore:25`.
- Docker/health revisado manualmente (curl a :3001–:3005).

## 4. PR link
Pendiente de push/PR por el coordinador. Rama lista: `eviguera/feat-devops-security-ux`. No se hizo merge a `main`.
