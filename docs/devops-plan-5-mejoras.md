# Plan DevOps: 5 mejoras sostenibles para cobro-detector

Alcance: solo documentación. Este plan no cambia código, CI, configuración de Vercel ni Supabase. Cada mejora se implementará en un PR aparte, con su propia prueba de aceptación.

Las rutas marcadas como **(NUEVO)** no existen en `main` y se crearían con la mejora. Cualquier otra ruta fue verificada contra `main` (commit `9f3f297`).

## Hechos verificados en main

Estos hechos condicionan el plan. Varios contradicen `knowledge/08-Gotchas.md`; ese archivo está desactualizado en esos puntos.

| Tema | Estado verificado en main | Fuente |
|---|---|---|
| Lighthouse CI | Ya es un step del job `test-frontend` de CI, con budgets. | `.github/workflows/ci.yml`, `frontend/lighthouserc.js` |
| PostHog | Opt-in: solo se inicializa si existe `NEXT_PUBLIC_POSTHOG_KEY`. | `frontend/src/components/analytics/posthog-provider.tsx`, `frontend/src/lib/posthog.ts`, `frontend/src/app/layout.tsx` |
| Sentry frontend | `@sentry/nextjs` **sí** está en `frontend/package.json` (`^11.27.0`). Gotcha 3 ("no está en package.json") está obsoleta. Se carga condicionalmente si hay DSN. | `frontend/package.json`, `frontend/next.config.js`, `frontend/src/instrumentation.ts`, `frontend/sentry.*.config.ts` |
| Versión de Next | `frontend/package.json` y `frontend/package-lock.json` fijan `next` **16.5.1**, no 14.2.35. Gotcha 2 (vuln crítica en 14.2.35) no aplica a la versión instalada. Antes de cerrar la mejora de seguridad hay que confirmarlo con `npm audit`. | `frontend/package-lock.json` |
| CORS | Los cinco servicios validan `CORS_ORIGINS` en producción y no arrancan sin él. | `api-svc/src/index.ts`, `analysis-svc/src/index.ts`, `payment-svc/src/index.ts`, `notification-svc/src/index.ts`, `admin-svc/src/index.ts` |
| CSP y headers | Definidos en `headers()` de `frontend/next.config.js`: CSP, HSTS, X-Frame-Options, nosniff, Referrer-Policy, Permissions-Policy. La CSP de prod sigue con `'unsafe-inline'` en `script-src`. Reporta a `/api/csp-report`. | `frontend/next.config.js`, `frontend/src/app/api/csp-report/route.ts` |
| Caché | Ninguna ruta de `frontend/src` define `revalidate` ni `Cache-Control` propio. Solo hay `dynamic = 'force-dynamic'` en las rutas `/api/storage/*` y `/api/csp-report`. `frontend/src/middleware.ts` llama a Supabase en rutas protegidas. | `frontend/src/app/api/**/route.ts`, `frontend/src/middleware.ts` |
| Rate limit | `api-svc` usa `@fastify/rate-limit` global (100 req/min) sin store externo, es decir, contadores en memoria por instancia. En serverless no es un límite global. | `api-svc/src/index.ts` |
| Health | Cada servicio expone `/health`. `docker-compose.yml` no define `healthcheck`. | `api-svc/src/routes/health.ts`, `analysis-svc/src/routes/health.ts`, `payment-svc/src/routes/health.ts`, `notification-svc/src/routes/health.ts`, `admin-svc/src/routes/health.ts`, `docker-compose.yml` |
| Secret scanning | No existe. El único `secrets.` en CI son `TEST_EMAIL` y `TEST_PASSWORD` para E2E. No hay configuración de Dependabot. | `.github/workflows/ci.yml` |
| Backups | `scripts/PROD-WINDOW-CHECKLIST.md` §3 exige confirmar backup y PITR a mano, pero no hay prueba de restore automatizada ni periódica. | `scripts/PROD-WINDOW-CHECKLIST.md` |
| Vercel | `vercel.json` solo define build, install y outputDirectory. Root Directory = `frontend`. No reintroducir `rootDirectory`. | `vercel.json`, `knowledge/08-Gotchas.md` |
| Carpeta .claude-flow (generada por herramientas locales) | Ya está ignorada en `.gitignore`. | `.gitignore` |

Referencias: [CI](../.github/workflows/ci.yml), [Gotchas](../knowledge/08-Gotchas.md), [Ideas DevOps/UX](../knowledge/11-DevOps-UX.md), [Checklist de ventana prod](../scripts/PROD-WINDOW-CHECKLIST.md), [Informe DevOps previo](devops-security-ux-report.md).

---

## Mejora 1: CI/CD con gates de calidad, Lighthouse CI y smoke post-deploy

**Descripción.** Endurecer el pipeline existente para que cada PR valide rendimiento web, E2E y un smoke contra el preview de Vercel, y para que ningún merge dependa de revisar logs a mano.

**Estrategia.** Lighthouse CI ya corre en `test-frontend`. Se amplía en lugar de reemplazar: más URLs, más corridas por URL para reducir ruido y un workflow de smoke que se ejecuta cuando Vercel publica el preview. Los E2E ya corren en el job `test-e2e`; se marcan como required check en la protección de `main`.

**Archivos que toca.**
- `frontend/lighthouserc.js`: añadir URLs (`/`, `/precios`) y subir `numberOfRuns` de 1 a 3.
- `.github/workflows/ci.yml`: la sección de Lighthouse ya existe; añadir `npm audit --omit=dev --audit-level=high` en `frontend` como step informativo y después como gate.
- `.github/workflows/post-deploy-smoke.yml` (NUEVO): `on: deployment_status`, o `repository_dispatch` desde Vercel, que hace `curl` a `/`, `/api/csp-report` (debe responder 405 a GET) y `/health` de los servicios si son públicos.
- Configuración de protección de rama en GitHub (manual, fuera del repo): exigir `test-frontend`, `test-microservices` y `test-e2e` antes de merge.

**Pasos.**
1. Confirmar en GitHub que la rama `main` tiene protección y listar los checks actuales en la UI.
2. En `frontend/lighthouserc.js`, cambiar `numberOfRuns` a `3` y añadir `http://localhost:3000/precios` a `collect.url`. Lighthouse toma la mediana de las corridas.
3. Ejecutar `cd frontend && npx lhci autorun` local con `npm run build` previo y guardar el reporte como línea base.
4. Añadir a `.github/workflows/ci.yml` un step `npm audit --omit=dev --audit-level=high` con `continue-on-error: true` durante una semana; después quitar `continue-on-error`.
5. Crear `.github/workflows/post-deploy-smoke.yml` (NUEVO) con los `curl` descritos; fallar si el código HTTP no coincide.
6. Marcar los jobs `test-frontend`, `test-microservices` y `test-e2e` como required en la protección de `main`.
7. Documentar en `frontend/lighthouserc.js` que `temporary-public-storage` publica reportes en un enlace público; decidir si se mantiene o se cambia a solo artefacto (`upload.target: 'filesystem'`).

**Impacto.**
- UX: detecta regresiones de LCP y CLS antes de llegar a producción.
- Seguridad: los reportes de Lighthouse no deberían exponer URLs internas; `temporary-public-storage` sí las publica, por lo que el paso 7 es necesario.
- Performance: sin coste de runtime. El tiempo de CI sube unos minutos por las corridas extra.

**Pruebas.**
- CI verde en el PR de la mejora, con los tres jobs required.
- Smoke: el workflow post-deploy devuelve 200 en `/` y 405 en `GET /api/csp-report` contra un preview.
- Monitoreo: el artefacto `lighthouse-report` existe en cada run y el budget de CLS (error) hace fallar el job si se rompe.

---

## Mejora 2: Monitoreo de errores, producto y disponibilidad

**Descripción.** Unificar la observabilidad en tres capas: Sentry para errores (frontend y servicios), PostHog para uso y flags, y chequeos de uptime externos sobre los `/health`.

**Estrategia.** Sentry frontend ya está instalado, pero solo se activa si hay DSN. Los backends usan `@sentry/node`. Falta confirmar que el frontend reporta en producción y que los servicios Fastify reportan errores no capturados. PostHog ya es opt-in. Uptime no existe: se agrega un monitor externo porque un health interno no detecta una caída del propio host.

**Archivos que toca.**
- `frontend/next.config.js` y `frontend/src/instrumentation.ts`: verificar que `SENTRY_DSN` o `NEXT_PUBLIC_SENTRY_DSN` llegan a Vercel. Corregir el comentario que dice "Next 14" (el proyecto usa Next 16.5.1).
- `frontend/sentry.client.config.ts`, `frontend/sentry.server.config.ts`, `frontend/sentry.edge.config.ts`: revisar `tracesSampleRate` y que no envíen PII.
- `frontend/src/lib/posthog.ts`, `frontend/src/components/analytics/posthog-provider.tsx`: revisar que el session replay enmascara inputs.
- `scripts/uptime-check.sh` (NUEVO): recorre `/health` de `api-svc`, `analysis-svc`, `payment-svc`, `notification-svc` y `admin-svc`, y devuelve código != 0 si alguno responde 503 o no responde en 5 s.
- `.github/workflows/uptime.yml` (NUEVO): `schedule` cada 5 minutos que ejecuta el script; alternativa: monitor externo (UptimeRobot o Better Stack) apuntando a los mismos endpoints.
- `docker-compose.yml`: añadir `healthcheck` por servicio usando `/health`.
- `knowledge/08-Gotchas.md`: corregir gotchas 2 y 3, que están obsoletas.

**Pasos.**
1. Confirmar en Vercel (Project → Environment Variables) que `NEXT_PUBLIC_SENTRY_DSN` y `NEXT_PUBLIC_POSTHOG_KEY` existen en Production. No copiar valores en el PR.
2. Provocar un error de prueba en un preview (ruta de prueba temporal o botón de debug) y verificar que aparece en Sentry con source maps. Eliminar la ruta de prueba antes de mergear.
3. Revisar `tracesSampleRate` en los tres archivos `sentry.*.config.ts`; dejar 0.1 en prod si el volumen lo requiere.
4. Revisar en `frontend/src/lib/posthog.ts` la configuración de session replay: `maskAllInputs: true` y bloqueo de campos de RUT o montos.
5. Crear `scripts/uptime-check.sh` (NUEVO) y el workflow `.github/workflows/uptime.yml` (NUEVO) con `schedule: cron '*/5 * * * *'`. Notificar fallos con un issue o webhook de Slack, sin imprimir URLs con tokens.
6. Añadir `healthcheck` en `docker-compose.yml` para cada servicio con `wget -qO- http://localhost:PORT/health`.
7. Crear alertas en Sentry: error nuevo en `release` de producción y ratio de errores > 1%.
8. Actualizar `knowledge/08-Gotchas.md` gotchas 2 y 3 con la versión verificada.

**Impacto.**
- UX: detección de errores de usuario antes de que lleguen por soporte. PostHog permite medir fricción real (feature flags para rollouts graduales, según `knowledge/11-DevOps-UX.md`).
- Seguridad: enmascarar inputs en session replay evita capturar datos personales. Sentry debe filtrar cabeceras `Authorization` y cookies.
- Performance: sample rate bajo mantiene el coste de Sentry y PostHog acotado. El healthcheck de Docker no añade carga relevante con 5 minutos de intervalo.

**Pruebas.**
- Smoke: `scripts/uptime-check.sh` devuelve 0 contra producción y != 0 si se apunta a un puerto cerrado.
- Monitoreo: el error de prueba aparece en Sentry con el release correcto; PostHog recibe `$pageview` solo con consentimiento.
- CI: el workflow `.github/workflows/uptime.yml` se ejecuta una vez manualmente (`workflow_dispatch`) y queda verde.

---

## Mejora 3: Backups, PITR y prueba de restore

**Descripción.** Pasar de "el backup existe según el dashboard" a "un restore se ha probado en los últimos 90 días", con un procedimiento repetible y registrado.

**Estrategia.** Supabase hace backups diarios en plan Free y Pro; el PITR es un add-on con ventana de retención. `scripts/PROD-WINDOW-CHECKLIST.md` §3 ya pide confirmarlo manualmente. Lo que falta es una prueba de restore periódica en un proyecto separado (nunca sobre producción), y un registro de su resultado. Las tablas append-only (`events`, `api_logs`, `payment_events`) crecen sin retención (`knowledge/08-Gotchas.md`, gotcha 7), y eso afecta el tamaño y el tiempo de restore.

**Archivos que toca.**
- `scripts/PROD-WINDOW-CHECKLIST.md`: añadir una sección "Prueba de restore" que enlace al nuevo procedimiento; conservar §3 y §6 como están.
- `scripts/restore-drill.sh` (NUEVO): exporta conteos de tablas clave (`analyses`, `payment_events`, `events`) del origen y del restaurado, y los compara.
- `scripts/verify-db-hardening.sql`: reutilizar para validar el restaurado.
- `docs/restore-drill-log.md` (NUEVO): registro trimestral con fecha, punto de restauración, duración y resultado.
- `supabase/migrations/20261213000000_db_improvements_security_ux.sql`: revisar si ya programa `cleanup_old_api_logs()`; si no, la retención queda fuera de esta mejora.

**Pasos.**
1. Confirmar en el dashboard de Supabase el plan vigente y si PITR está activo. Anotar la ventana de retención en `scripts/PROD-WINDOW-CHECKLIST.md` §3.
2. Definir un proyecto Supabase de pruebas (o una branch) con las mismas migraciones aplicadas, sin datos reales de clientes.
3. Crear `scripts/restore-drill.sh` (NUEVO) que reciba `SOURCE_DATABASE_URL` y `RESTORE_DATABASE_URL` por variables de entorno, nunca por argumento, y compare conteos y `max(created_at)` de las tablas críticas.
4. Ejecutar el drill una vez en el proyecto de pruebas, registrar el resultado en `docs/restore-drill-log.md` y comprobar que `scripts/verify-db-hardening.sql` pasa.
5. Asignar un responsable y una fecha de repetición trimestral en el log.
6. Enlazar el procedimiento desde `scripts/PROD-WINDOW-CHECKLIST.md` §6 (Rollback).

**Impacto.**
- UX: menor tiempo de recuperación si un error de datos afecta a usuarios.
- Seguridad: el restore contiene datos reales de clientes. El drill debe usar un destino sin acceso público, y las URLs de conexión no deben quedar en el log ni en el PR.
- Performance: el restore completo puede tardar según el tamaño de las tablas append-only; por eso la retención es una dependencia.

**Pruebas.**
- Smoke: `scripts/restore-drill.sh` devuelve 0 cuando los conteos coinciden y != 0 cuando se altera un conteo a propósito en el destino.
- Monitoreo: el log tiene una entrada con fecha de los últimos 90 días; la ausencia de entrada es la alarma.
- CI: `bash -n scripts/restore-drill.sh` y `shellcheck` en el job de lint (opcional).

---

## Mejora 4: Estrategia explícita de caché y CDN

**Descripción.** Definir qué rutas son estáticas, cuáles se revalidan y cuáles nunca se cachean, y dejar esas reglas en código y no en el comportamiento por defecto de Next.js.

**Estrategia.** Hoy el frontend no declara caché: las páginas públicas dependen del comportamiento por defecto y las rutas protegidas dependen del middleware. La propuesta es declarar `Cache-Control` en `headers()` de `frontend/next.config.js` para las rutas públicas, usar `revalidate` en las páginas que lo necesiten, y mantener `no-store` para cualquier respuesta con datos de usuario. Antes de implementar, leer la documentación de Next incluida en el paquete instalado (la carpeta node_modules/next/dist/docs dentro de frontend, disponible tras `npm ci`; la versión fijada es 16.5.1).

**Archivos que toca.**
- `frontend/next.config.js`: añadir reglas de `Cache-Control` en `headers()` para rutas públicas y `no-store` para `/api/storage/*`.
- `frontend/src/app/` (páginas públicas): declarar `export const revalidate = N` solo en páginas sin datos de usuario.
- `frontend/src/middleware.ts`: no cambiar la lógica de auth; verificar que las rutas protegidas no reciben `s-maxage`.
- `vercel.json`: no tocar salvo que sea necesario (ver regla de Root Directory).

**Pasos.**
1. Listar las páginas públicas de `frontend/src/app/` y clasificarlas en estáticas, revalidables o dinámicas.
2. En `frontend/next.config.js`, añadir en `headers()` `Cache-Control: public, s-maxage=3600, stale-while-revalidate=86400` para las páginas públicas estáticas.
3. Añadir `Cache-Control: private, no-store` para `/dashboard`, `/analisis`, `/historial`, `/admin`, `/referidos` y `/api/storage/*`.
4. Declarar `revalidate` en páginas que muestren contenido editorial (por ejemplo, precios) solo si no dependen de sesión.
5. Verificar en un preview con `curl -sI https://<preview>/precios | grep -i cache-control` y con `x-vercel-cache` (HIT/MISS).
6. Verificar que `/dashboard` responde `no-store` sin cookie y con cookie.

**Impacto.**
- UX: páginas públicas más rápidas (LCP) sin riesgo de mostrar datos de otro usuario.
- Seguridad: el riesgo principal es cachear una respuesta personalizada. La regla `no-store` para rutas autenticadas evita ese caso; debe revisarse en cada cambio de rutas.
- Performance: menos llamadas a funciones serverless en páginas públicas; los CDN de Vercel sirven los HIT.

**Pruebas.**
- CI: Lighthouse (mejora 1) confirma que LCP no empeora.
- Smoke: `curl -I` contra preview para una ruta pública (cache-control con `s-maxage`) y una protegida (`no-store`).
- Monitoreo: en Vercel Observability, comparar tasa de invocaciones de funciones antes y después de desplegar.

---

## Mejora 5: Gate de seguridad: secretos, CORS, headers, firewall y rate limit

**Descripción.** Añadir un escaneo de secretos en CI, validar en cada preview los headers de seguridad y CORS, y sustituir el rate limit en memoria por uno compartido entre instancias.

**Estrategia.** Cuatro frentes, de menor a mayor impacto:
1. **Secretos:** no existe escaneo. Se añade `gitleaks` en un workflow de PR. Antes de activarlo, se ejecuta sobre todo el historial, porque un secreto antiguo también debe rotarse.
2. **CORS:** ya está validado en los cinco servicios. Falta una prueba automatizada que compruebe que un origen no permitido no recibe `Access-Control-Allow-Origin`.
3. **Headers y CSP:** están en `frontend/next.config.js`. La CSP de prod mantiene `'unsafe-inline'` en `script-src`; el plan es medir los reportes de `/api/csp-report` antes de endurecerla.
4. **Rate limit y firewall:** `api-svc` tiene `@fastify/rate-limit` con contadores en memoria. Para un límite global hay que usar un store compartido (Redis, que ya existe en `docker-compose.yml`) o reglas de rate limiting en Vercel Firewall (ver skill `vercel-firewall`).

**Archivos que toca.**
- `.github/workflows/secret-scan.yml` (NUEVO): `gitleaks/gitleaks-action` en `pull_request` y `push` a `main`, con `fetch-depth: 0`.
- `.gitleaks.toml` (NUEVO): allowlist para fixtures sin secretos reales. Revisar `frontend/test-3000-transacciones.csv` y `scripts/load/`.
- `api-svc/src/index.ts`: configurar `@fastify/rate-limit` con store Redis (`redis` como `REDIS_URL` ya está en el compose) o documentar que el límite es por instancia.
- `frontend/next.config.js`: mantener `headers()`; añadir la verificación en el smoke de la mejora 1.
- `frontend/src/app/api/csp-report/route.ts`: revisar qué guarda y que no registra cookies ni tokens.
- `.github/dependabot.yml` (NUEVO): actualizaciones semanales de npm y GitHub Actions.

**Pasos.**
1. Ejecutar localmente `gitleaks detect --source . --log-opts="--all"` (instalar con `brew install gitleaks`). Si hay hallazgos reales, rotar la credencial en el proveedor antes de cualquier otro cambio.
2. Crear `.gitleaks.toml` (NUEVO) con allowlist mínima, y `.github/workflows/secret-scan.yml` (NUEVO) que falle si hay hallazgos.
3. Añadir en `.github/workflows/post-deploy-smoke.yml` (mejora 1) un `curl -sI` que compruebe `Strict-Transport-Security`, `X-Frame-Options: DENY` y `Content-Security-Policy` en `/`.
4. Añadir un test en `api-svc` (o script `curl`) que envíe `Origin: https://evil.example` y compruebe que la respuesta no incluye `Access-Control-Allow-Origin` con ese valor.
5. Revisar en `/api/csp-report` los reportes de la última semana en Sentry o en logs de Vercel, y decidir si se elimina `'unsafe-inline'` de `script-src` o se usa nonce.
6. Decidir el rate limit: Redis store en `api-svc` (cambio de código, PR aparte) o reglas de Vercel Firewall para `/api/*`. Documentar la decisión en `knowledge/09-Decisions.md`.
7. Crear `.github/dependabot.yml` (NUEVO) con ecosistemas `npm` (directorios `frontend`, `api-svc`, `analysis-svc`, `payment-svc`, `notification-svc`, `admin-svc`) y `github-actions`.

**Impacto.**
- UX: sin impacto visible salvo que un rate limit mal configurado bloquee a un usuario legítimo; por eso la regla de rate limit debe probarse en preview.
- Seguridad: principal beneficio. Detecta secretos antes de merge, evita exposición por CORS y reduce el riesgo de fuerza bruta en login.
- Performance: gitleaks añade segundos al CI; un store Redis añade una ida y vuelta por request en `api-svc`.

**Pruebas.**
- CI: `.github/workflows/secret-scan.yml` verde en el PR; un commit de prueba con un patrón falso (no real) debe hacerlo fallar y luego se revierte.
- Smoke: headers presentes en preview; CORS con origen no permitido sin `Access-Control-Allow-Origin`; 101 peticiones en un minuto desde la misma IP devuelven 429.
- Monitoreo: alerta de Sentry o de Vercel Firewall en eventos de 429 y de CSP violations.

---

## Orden recomendado

1. Mejora 5, paso 1 (escaneo de historial con gitleaks): es urgente y no depende de otras mejoras.
2. Mejora 1 (CI gates): sirve de base para validar las demás.
3. Mejora 2 (monitoreo): necesaria antes de cambios de caché.
4. Mejora 4 (caché): medible con Lighthouse y monitoreo.
5. Mejora 3 (restore drill): puede ejecutarse en paralelo, pero requiere acceso al dashboard de Supabase.

## Fuera de alcance

- Migrar de Next.js 16.5.1 a otra versión mayor.
- Cambios en el esquema de base de datos o en las migraciones.
- Cambios de configuración en producción, dashboards o Supabase: este plan solo los describe.
