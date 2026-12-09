# DevOps Tools para Mejorar UX

## Contexto
CobroDetector es un SaaS (Next.js 14 + Fastify microservicios + Supabase). El owner quiere mejorar la experiencia de usuario. Estas herramientas permiten entender cómo usan la app, detectar errores, reproducir sesiones, hacer rollouts seguros y monitorear performance.

## Recomendadas (por prioridad)

### 1. PostHog — All-in-one (RECOMENDADO PRIMERO)
- **Repo**: `PostHog/posthog` (MIT, 41k+ stars)
- **Qué hace**: Product analytics, session replay, feature flags, A/B testing, surveys, heatmaps.
- **Por qué para nosotros**: Una sola herramienta para entender uso real, hacer rollouts graduales (feature flags) y detectar friction. Free tier generoso (5k sessions/mo, 1M events/mo). MCP server disponible (integración con agentes). Self-hostable.
- **Integración**: SDK en frontend (`posthog-js`), backend vía API. Feature flags para rollouts graduales de mejoras.
- **URL**: https://github.com/PostHog/posthog

### 2. Sentry — Error tracking + Performance
- **Repo**: `getsentry/sentry` (FSL, 45k+ stars)
- **Qué hace**: Error tracking, performance monitoring (APM), session replay, distributed tracing.
- **Por qué para nosotros**: Ya usado en backend (`@sentry/node` en payment-svc, notification-svc, api-svc, admin-svc). Frontend pendiente: agregar `@sentry/nextjs` a deps (se quitó por P0 typecheck). Self-hostable.
- **Integración**: `@sentry/nextjs` en frontend (agregar dep), ya integrado en backend.
- **URL**: https://github.com/getsentry/sentry

### 3. OpenReplay — Session replay dedicado
- **Repo**: `openreplay/openreplay` (AGPLv3, 12k+ stars)
- **Qué hace**: Session replay, co-browsing (soporte en vivo), network inspector, Redux state tracking.
- **Por qué para nosotros**: Si se quiere replay profundo sin analytics completo. Co-browsing permite soporte en vivo. Self-hosted.
- **Integración**: SDK JavaScript (~26KB). Self-host en Docker.
- **URL**: https://github.com/openreplay/openreplay

### 4. HyperDX — Observabilidad unificada
- **Repo**: `hyperdxio/hyperdx` (open source, 9-10k stars)
- **Qué hace**: Unifica session replays + logs + metrics + traces (OpenTelemetry). Frontend monitoring + backend observability.
- **Por qué para nosotros**: Si se quiere observabilidad end-to-end (browser → microservicios). OpenTelemetry native.
- **Integración**: SDK frontend + OpenTelemetry en backend.
- **URL**: https://github.com/hyperdxio/hyperdx

### 5. Lighthouse CI — Performance monitoring
- **Repo**: `GoogleChrome/lighthouse-ci` (Apache 2.0)
- **Qué hace**: Performance monitoring continuo (Core Web Vitals, LCP, INP, CLS). Integrable en CI.
- **Por qué para nosotros**: Ya hay k6 para carga. Lighthouse CI agrega monitoreo de performance web en cada PR.
- **Integración**: GitHub Action en CI workflow.
- **URL**: https://github.com/GoogleChrome/lighthouse-ci

### 6. axe-core — Accesibilidad (ya integrado)
- **Repo**: `dequelabs/axe-core` (MPL 2.0)
- **Qué hace**: Testing de accesibilidad automatizado (WCAG 2.2 AA).
- **Por qué para nosotros**: Ya en tests E2E (1 test falla en landing). Mantener y ampliar.
- **URL**: https://github.com/dequelabs/axe-core

## Plan de implementación sugerido (orden)
1. **PostHog** primero: analytics + session replay + feature flags. Free tier. Impacto inmediato en entender uso.
2. **Sentry frontend**: agregar `@sentry/nextjs` a deps, re-habilitar configs. Error tracking completo.
3. **Lighthouse CI**: agregar al workflow de CI para monitorear performance por PR.
4. **OpenReplay o HyperDX**: si se necesita replay más profundo o observabilidad end-to-end.

## Notas
- PostHog y Sentry tienen MCP servers → integración con los agentes (consultar datos desde Jefe).
- Feature flags de PostHog permiten rollouts graduales de mejoras (alineado con la regla innegociable: probar antes de aplicar a main).
- OpenReplay es AGPLv3 (considerar licencia si se redistribuye).
- Sentry FSL (source-available, no fully open source).

Ver [[02-Architecture]], [[03-Conventions]].
Tags: #devops #ux #observability #monitoring #feature-flags
