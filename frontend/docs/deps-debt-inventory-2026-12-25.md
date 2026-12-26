# Inventario y plan de deuda de dependencias frontend — Item 26

- **Fecha:** 2026-12-25
- **Autor:** worker `ux-frontend` (`Origen: bot:ux-frontend`, Item 26)
- **Base verificada:** `origin/main` @ `0f8d6392b9dd5ad7bc995802486ebe43a6aa3a63` (`git merge-base --is-ancestor 0f8d6392b9dd5ad7bc995802486ebe43a6aa3a63 HEAD` = true; PR #50 ya incluido).
- **Rama:** `ux-frontend/deps-debt-verify`
- **Entorno local de medición:** Node `v24.21.0`, npm `11.19.0`, macOS (worktree Git aislado `ux-frontend-deps-debt`). CI usa `node-version: '22'` (`.github/workflows/ci.yml:43,86,137,208`).
- **Alcance de este PR:** **solo este documento** (`frontend/docs/deps-debt-inventory-2026-12-25.md`). **No se modificó** `frontend/package.json`, `frontend/package-lock.json`, `next.config.js`, configs de Sentry ni código de aplicación.
- **Restricciones respetadas:** no se accedió a `/Users/eduardoviguera/orca/cobro-detector`; no se tocaron `supabase/**`, `frontend/supabase/**`, microservicios, `.github/**`, `frontend/scripts/qa-check.ts`, `playwright.config.*`, specs E2E, `src/lib/product-events.ts` ni `src/domain/funnel-events.*`. Sin dependencias nuevas, sin créditos ni IA.

---

## 1. Resumen ejecutivo y tabla maestra

`origin/main` **ya está en Next.js 16.5.1 + React 19.3.1** desde `07aa6b5` (2026-12-14, confirmado por PR #34 de `qa-seguridad`). El `AGENTS.md` raíz y `frontend/AGENTS.md` que aún dicen "Next.js 14" tienen drift documental.

Las tres dependencias auditadas tienen **0 vulnerabilidades** hoy, tanto en `npm audit --omit=dev` como en OSV (`https://api.osv.dev/v1/query`, consultado el 2026-12-25):

| Dependencia | Rango en `frontend/package.json` | Resuelta en `package-lock.json` | Última en npm (`npm view <pkg> version`) | Vulns prod (`npm audit --omit=dev` / OSV) | Archivos que la importan | APIs principales usadas | ¿Actualizar en este PR? |
|---|---|---|---|---|---|---|---|
| `@sentry/nextjs` | `^11.27.0` | `11.27.0` | `11.29.0` | **0 / 0** (en `11.27.0` y `11.29.0`) | 5 en `src/` + 3 configs raíz + `next.config.js` (8 archivos con `import`/`require`/`import()` de código) | `Sentry.init`, `Sentry.captureException`, `Sentry.captureRequestError`, `withSentryConfig` (roto en subpath) | **No — solo inventario y plan.** Bump 11.27→11.29 no reduce vulns y no arregla los 2 bloqueantes de config encontrados (`require('@sentry/nextjs')` ya no exporta `withSentryConfig` y `sentry.client.config.ts` no corre en Turbopack). Corregir config requiere archivos fuera del alcance de escritura de este PR. |
| `mercadopago` | `^3.6.1` | `3.6.1` | `3.7.0` | **0 / 0** (en `3.6.1` y `3.7.0`) | 1 archivo en `src/`: `src/lib/mercadopago.ts` (**0 importadores** → código muerto) | `MercadoPagoConfig`, `Preference` (`preference.create`), re-export de `Payment` sin uso | **No — solo plan.** Subir `3.6.1 → 3.7.0` no reduce vulns; dominio de pagos (compartido con `payment-svc` en `3.6.1`) exige coordinación con `pagos-plataforma` y pre-review de `qa-seguridad`. Además `scripts/qa-check.ts:89` exige la dep presente. |
| `zod` | `^4.6.7` | `4.6.7` | `4.6.7` | **0 / 0** | 6 archivos en `src/` (3 imports de valor `z`, 3 type-only `ZodError`/`z`) + peers/dedupe en dev | `z.object`, `z.string`, `z.email`, `z.uuid`, `z.enum`, `z.literal`, `.pipe`, `.refine`, `.nullable`, `.optional`, `.trim`, `.toLowerCase`, `.min`, `.max`, `.or`, `.safeParse`, `z.infer`, `z.ZodType`, `z.output`, `ZodError.issues` | **No hay nada que actualizar.** Ya está en la última versión publicada (`4.6.7`) y usa APIs nativas de Zod 4. |

**Conclusión de B2:** las actualizaciones de versión disponibles para las 2 librerías desactualizadas (`@sentry/nextjs` 11.27.0→11.29.0 y `mercadopago` 3.6.1→3.7.0) son **menores** y **reducen 0 vulnerabilidades**. Actualizar por actualizar no baja el conteo de `npm audit` y en ambos casos ocultaría o aplazaría el trabajo real de deuda (reparar configuración de Sentry para Next 16/Turbopack; retirar código muerto de MercadoPago en frontend). Por eso este PR entrega el inventario verificado y el plan accionable por PRs separados.

---

## 2. Contexto de `npm audit` (Parte A3) y comparación con `qa-seguridad` (PR #34)

### 2.1 Resultados medidos en este worktree (base `0f8d639`)

1. `cd frontend && npm audit --omit=dev` → **exit 1** (exit esperado de npm cuando hay advisories; no es fallo de build):
   - `metadata.vulnerabilities`: `{"info":0,"low":0,"moderate":0,"high":2,"critical":0,"total":2}`
   - `exceljs`: `high`, `isDirect: true`, `range: ">=1.8.0"`, `fixAvailable: {"name":"exceljs","version":"1.7.0","isSemVerMajor":true}`.
   - `unzipper` (transitiva vía `exceljs@4.4.0`): `high`, `isDirect: false`, `range: "<=0.12.4"`, advisory `GHSA-2756-j7rr-9464` (Zip Slip, CVSS 8.1). `analysis-svc` ya usa `unzipper@0.12.5` (ver QA Item 10).
   - **Ninguna de las 3 dependencias del Item 26 aparece en el reporte.**

2. `cd frontend && npm audit --json` (incluyendo `devDependencies`, contexto adicional) → **exit 1**:
   - `metadata.vulnerabilities`: `{"info":0,"low":0,"moderate":19,"high":6,"critical":1,"total":26}`.
   - 1 `critical`: `cross-spawn` (`7.0.0 - 7.1.0`, transitiva de tooling de test/Lighthouse — **solo dev**, no llega a producción).
   - 6 `high` totales: las 2 de prod (`exceljs` directa y `unzipper` transitiva) y 4 **solo dev** (`@types/jsdom`, `jest-environment-jsdom`, `jsdom`, `parse5`).
   - 19 `moderate`: todas en árbol de dev/test (`jest` 30.5.x y sus paquetes `@jest/*`/`babel-jest`/`babel-plugin-istanbul`/`jest-circus`/`jest-cli`/`jest-config`/`jest-resolve-dependencies`/`jest-runner`/`jest-runtime`/`jest-snapshot`/`test-exclude`, `glob`, `minimatch`, `semver` 6.x).
   - **0 de las 26 entradas corresponden a `@sentry/nextjs` (ni ningún `@sentry/*`), `mercadopago` ni `zod`.**

3. Consultas OSV directas (`POST https://api.osv.dev/v1/query` por versión exacta):
   - `@sentry/nextjs@11.27.0` → **0 advisories**; `@sentry/nextjs@11.29.0` → **0 advisories**.
   - `mercadopago@3.6.1` → **0 advisories**; `mercadopago@3.7.0` → **0 advisories**.
   - `zod@4.6.7` → **0 advisories**.

### 2.2 Comparación con `docs/qa/item-10-npm-audit-next16-plan-2026-12-25.md` (qa-seguridad, PR #34)

| Punto | Informe de `qa-seguridad` (PR #34) | Medido hoy en Item 26 | ¿Coincide? |
|---|---|---|---|
| `next` / `react` / `react-dom` en lock | `16.5.1` / `19.3.1` / `19.3.1` | `16.5.1` / `19.3.1` / `19.3.1` | Sí |
| `@sentry/nextjs` en lock | `11.27.0` | `11.27.0` | Sí |
| `mercadopago` / `zod` en lock | `3.6.1` / `4.6.7` | `3.6.1` / `4.6.7` | Sí |
| Peer deps | `@sentry/nextjs` peer `next: ^14.0 \|\| ^15.0.0-rc.0 \|\| ^16.0.0-0`; `mercadopago` y `zod` sin peers | Verificado además en `package.json` de `node_modules` y meta de peers opcionales (`@sentry/bun`, `@sentry/deno`) | Sí |
| `npm audit --omit=dev` en frontend | 0 critical, 2 high (`exceljs`, `unzipper`), exit 1 | Idéntico: 0 critical, 2 high (`exceljs`, `unzipper`), exit 1 | Sí |
| Gates base (Next 16) | `typecheck:ci` 0 errores, `npm test` verde (en `582c6d1` eran 20 suites/124 pass/4 skip; main avanzó desde entonces), `lint` 0 errores (52 warnings), `build` exit 0 con warnings `instrumentationHook` y `middleware` | Re-ejecutados en SHA final de este PR (ver body del PR y `worker_done` para SHA exacto y conteos reales) | Mismo baseline de warnings |

**Lo que este Item 26 aporta de nuevo respecto a PR #34:**
- PR #34 verificó compatibilidad a nivel `peerDependencies` y `npm run build` **sin `SENTRY_DSN` ni `NEXT_PUBLIC_SENTRY_DSN`**. Cuando esas env no existen, `next.config.js:193` salta por completo `withSentryConfig`, por lo que el build verde no ejercita el wrapper de Sentry.
- Al correr `npm run build` con DSN dummy de formato válido en este worktree, descubrimos que **`withSentryConfig` falla en runtime con `TypeError: withSentryConfig is not a function`** y el `try/catch` de `next.config.js` lo traga (`exit 0` con `console.warn`).
- Verificamos además que `sentry.client.config.ts` **no entra a ningún chunk del build** (ni cliente ni servidor), que `src/lib/mercadopago.ts` es **código muerto sin importadores** (y `mercadopago` no aparece en ningún chunk de `.next`), y que `ErrorTracker` descarga un chunk lazy de Sentry de **~493 KB raw / ~162 KB gzip** en cada error boundary aunque no haya DSN.

---

## 3. Detalle por dependencia

### 3.1 `@sentry/nextjs`

#### A. Versiones y paquetes del árbol

- Declarada: `"@sentry/nextjs": "^11.27.0"` (`frontend/package.json:29`). Nota: el rango `^11.27.0` ya admite `11.29.0`; el lockfile es lo que fija `11.27.0`.
- Resuelta en lock: `node_modules/@sentry/nextjs` = `11.27.0`.
- Familia `@sentry/*` en lock (todas en `11.27.0` salvo `@sentry/conventions`):
  - `@sentry/browser` 11.27.0, `@sentry/browser-utils` 11.27.0, `@sentry/bundler-plugins` 11.27.0, `@sentry/conventions` **0.38.0**, `@sentry/core` 11.27.0, `@sentry/feedback` 11.27.0, `@sentry/nextjs` 11.27.0, `@sentry/node` 11.27.0, `@sentry/opentelemetry` 11.27.0, `@sentry/replay` 11.27.0, `@sentry/replay-canvas` 11.27.0, `@sentry/server-runtime-injection` 11.27.0, `@sentry/server-utils` 11.27.0, `@sentry/vercel-edge` 11.27.0, y anidados bajo `node_modules/@sentry/nextjs/node_modules/@sentry/`: `cloudflare` 11.27.0 y **`react` 11.27.0** (`@sentry/react` no se hoistea a top-level, queda anidado; `npm ls @sentry/react` sale limpio).
- Peer dependencies de `@sentry/nextjs@11.27.0` (`node_modules/@sentry/nextjs/package.json`):
  - `next`: `^14.0 || ^15.0.0-rc.0 || ^16.0.0-0` → compatible con `16.5.1`.
  - `@sentry/bun` `11.27.0` y `@sentry/deno` `11.27.0`: `peerDependenciesMeta` los marca `optional: true` (no se instalan).
- Peer dependencies de `@sentry/react@11.27.0` (anidado): `react: "17.x || 18.x || 19.x"` → compatible con `react@19.3.1` instalado.
- `engines.node` de `@sentry/nextjs` (`11.27.0` y `11.29.0`): `>=20.19.0 <22.0.0 || >=22.12.0 <23.0.0 || >=23.2.0`.
  - **Más restrictivo que Next 16.5.1** (`>=20.9.0`). Node 21 y Node 20 `<20.19` o Node 22 `<22.12` no cumplen el rango de Sentry.
  - Local `v24.21.0`: cumple. CI `node-version: '22'` (`actions/setup-node` toma el `22.x` más reciente, hoy `>=22.12`): cumple. **Pendiente externo:** confirmar la versión de Node configurada en el proyecto Vercel `cobro-detector` (`frontend/package.json` no declara `"engines"`).

#### B. Archivos que la importan, líneas y APIs usadas (verificado con grep y lectura directa)

| Archivo (relativo a `frontend/`) | Línea(s) | Tipo de import | APIs / símbolos usados | Qué hace y condición |
|---|---|---|---|---|
| `next.config.js` | `195` (`require`), `196` | `require('@sentry/nextjs')` (CJS en Node) | Desestructura `withSentryConfig` | Solo dentro de `if (sentryDsn)` (`:193`, donde `sentryDsn = process.env.SENTRY_DSN \|\| process.env.NEXT_PUBLIC_SENTRY_DSN`, `:189`). Envuelve `baseConfig` en `try/catch` (`:194-212`); si lanza, hace `console.warn` (`:207`) y exporta `baseConfig` sin envolver. |
| `next.config.js` | `174-183`, `196-204` | objeto de opciones pasado a `withSentryConfig` | `silent`, `org`, `project`, `disableServerWebpackPlugin`, `disableClientWebpackPlugin`, `authToken`, `widenClientFileUpload`, `disableLogger`, `automaticVercelMonitors` | Ver hallazgo H2 abajo: 4 de esas claves ya no existen en `SentryBuildOptions` de v11. |
| `sentry.client.config.ts` (raíz de `frontend/`) | `1` (`import * as Sentry`), `15` | `import * as Sentry from '@sentry/nextjs'` | `Sentry.init` | Si `process.env.NEXT_PUBLIC_SENTRY_DSN` existe (`:7-9`): `init({ dsn, environment: NEXT_PUBLIC_VERCEL_ENV \|\| NODE_ENV, maxBreadcrumbs: 50, tracesSampleRate (NEXT_PUBLIC_SENTRY_TRACES_SAMPLE_RATE, default 0.1), replaysSessionSampleRate: 0, replaysOnErrorSampleRate: 0 })`. **Archivo muerto en el build actual (ver H1).** |
| `sentry.server.config.ts` (raíz de `frontend/`) | `1`, `13` | `import * as Sentry from '@sentry/nextjs'` | `Sentry.init` | Si `SENTRY_DSN \|\| NEXT_PUBLIC_SENTRY_DSN` (`:7`): `init({ dsn, environment: VERCEL_ENV \|\| NODE_ENV, maxBreadcrumbs: 50, tracesSampleRate (SENTRY_TRACES_SAMPLE_RATE, default 0.1) })`. Cargado por `instrumentation.ts`. |
| `sentry.edge.config.ts` (raíz de `frontend/`) | `1`, `12` | `import * as Sentry from '@sentry/nextjs'` | `Sentry.init` | Igual que server config (`dsn`, `environment`, `maxBreadcrumbs: 50`, `tracesSampleRate` default 0.1) si hay DSN. Cargado por `instrumentation.ts` en runtime edge. |
| `src/instrumentation.ts` | `1`, `10-18`, `21` | `import * as Sentry from '@sentry/nextjs'` + `import()` dinámicos | `Sentry.captureRequestError` (exportado como `onRequestError`), `Sentry.init` indirecto vía configs | `register()` importa `../sentry.server.config` si `NEXT_RUNTIME === 'nodejs'` (`:11-13`) y `../sentry.edge.config` si `NEXT_RUNTIME === 'edge'` (`:15-17`). Exporta `export const onRequestError = Sentry.captureRequestError` (`:21`). Next 16 ejecuta `register` y `onRequestError` de forma nativa. Comentario `:4-5` obsoleto (habla de Next 14 y flag `experimental.instrumentationHook`). |
| `src/components/analytics/error-tracker.tsx` | `27-28` | `import('@sentry/nextjs')` dinámico en `useEffect` (`'use client'`) | `Sentry.captureException(error, { tags: { scope } })` | Componente `ErrorTracker` usado en los 5 límites de error de App Router: `src/app/error.tsx:24` (scope `root`), `src/app/global-error.tsx:19` (`global`), `src/app/(auth)/error.tsx:24` (`auth`), `src/app/(dashboard)/error.tsx:20` (`dashboard`), `src/app/blog/error.tsx:24` (`blog`). Antes llama `capturePostHogEvent('error', ...)` (`:21`). El `import()` es incondicional (no chequea DSN). |

No hay otros imports de `@sentry/*` en `frontend/src`, `frontend/e2e` ni `frontend/scripts` (verificado con `grep -rnE "@sentry/"` excluyendo `node_modules`). Ningún test mockea `@sentry/nextjs` ni importa `src/instrumentation.ts` directamente.

#### C. Configuración y patrones de uso

- **Inicialización condicional a DSN (no-op sin DSN):** sin `SENTRY_DSN`/`NEXT_PUBLIC_SENTRY_DSN` ningún archivo de config llama `Sentry.init`. Eso hace que CI, builds locales y previews sin secretos funcionen sin red ni errores.
- **Wrappers propios:** `ErrorTracker` (`src/components/analytics/error-tracker.tsx`) es el único wrapper propio, para errores de render de cliente, enviando también a PostHog. No hay wrapper propio para captura en servidor (se usa directamente `Sentry.captureRequestError`).
- **Variables de entorno documentadas** (`frontend/.env.example:66-77`): `NEXT_PUBLIC_SENTRY_DSN`, `SENTRY_DSN`, `NEXT_PUBLIC_SENTRY_TRACES_SAMPLE_RATE` (default 0.1), `SENTRY_TRACES_SAMPLE_RATE` (default 0.1), `SENTRY_ORG`, `SENTRY_PROJECT`, `SENTRY_AUTH_TOKEN`.
- **CSP compatible con Sentry:** `next.config.js:57-67` incluye `'https://*.sentry.io'` y `'https://*.ingest.sentry.io'` en `connect-src` (`:65-66`). Si se arregla el cliente, CSP no bloquea el envío de eventos ni de source maps de sesión.
- **Dependencias de runtime en Node:** `exports["."]` de `@sentry/nextjs` resuelve por condición de export:
  - `require` bajo Node (`next.config.js`) → `"node": "./build/cjs/index.server.js"`. Verificado en vivo: `require('@sentry/nextjs')` devuelve el SDK de servidor con `init`, `captureException`, `captureRequestError` funciones y **`withSentryConfig === undefined`**.
  - `import` en browser → `"browser": "./build/esm/index.client.js"` (`cjs/index.client.js` en CJS): exporta `init`, `captureException` y `captureRouterTransitionStart` (verificado `typeof === 'function'`).
  - `edge` → `./build/esm/edge/index.js` (o `cjs/edge/index.js`): exporta `init`, `captureException`, `captureRequestError`.

#### D. Hallazgos verificados de compatibilidad real con Next 16.5.1 (Turbopack) + React 19

> Todos los puntos H1–H5 se verificaron contra el código instalado en `node_modules` y con **builds reales ejecutados en este worktree**. No son suposiciones de documentación externa.

##### H1 — CRÍTICO para observabilidad cliente: `withSentryConfig` ya no está en `@sentry/nextjs` raíz y `sentry.client.config.ts` nunca se inicializa en el navegador

1. **Breaking change de `@sentry/nextjs` v10/v11 ya presente en el repo, no absorbido por `next.config.js`:**
   - En v11 (tanto `11.27.0` como `11.29.0`, verificado en `package.json#exports` de ambos), `withSentryConfig` **solo** se exporta desde el subpath **`@sentry/nextjs/config`** (`"./config": { "default": "./build/cjs/config/index.js" }` → `exports.withSentryConfig`).
   - El entrypoint raíz `"."` apunta a `index.server.js` / `index.client.js` / `edge/index.js`, y **ninguno** exporta `withSentryConfig` (tampoco `build/types/index.types.d.ts` lo declara en tipos).
   - Historia Git local: `@sentry/nextjs` se subió de `^10.54.0` a `^11.11.0` en `357b850` (2026-11-09); luego `78512df` (2026-12-13, PR #17) escribió `next.config.js` haciendo `const { withSentryConfig } = require('@sentry/nextjs')` ya sobre v11.
2. **Evidencia empírica con build real** (comando ejecutado en worktree):
   ```sh
   NEXT_PUBLIC_SUPABASE_URL=http://127.0.0.1:54321 NEXT_PUBLIC_SUPABASE_ANON_KEY=dummy-anon-key \
   NEXT_PUBLIC_SENTRY_DSN=https://public@o0.ingest.sentry.io/12345 SENTRY_DSN=https://public@o0.ingest.sentry.io/12345 \
   NEXT_DIST_DIR=.next-build npm run build
   ```
   - Resultado: **exit 0**, pero imprime literalmente en el log:
     ```text
     [next.config] @sentry/nextjs no disponible; Sentry queda deshabilitado. withSentryConfig is not a function
     ```
   - Es decir: `next.config.js:195` obtiene `undefined`, `:196` lanza `TypeError`, el `catch` de `:205` lo silencia y **el config de Next sale sin `withSentryConfig`** (ni instrumentación de build, ni reglas de Turbopack de Sentry, ni hook `runAfterProductionCompile`, ni subida/config de sourcemaps).
   - En CI/local sin DSN (como corrió PR #34) este bloque ni siquiera se ejecuta, por eso el fallo es invisible para los gates actuales.
3. **`sentry.client.config.ts` está 100% ausente del output compilado:**
   - Medido sobre `.next-build` del build con DSN de arriba: `NEXT_PUBLIC_SENTRY_TRACES_SAMPLE_RATE` (env var leída **únicamente** en `sentry.client.config.ts:11`) aparece en **0 archivos de `.next-build/static/` (cliente) y 0 archivos de `.next-build/server/` (servidor)**.
   - Mientras tanto, `sentry.server.config.ts` sí aparece compilado en `.next-build/server/chunks/frontend_sentry_server_config_ts_*.js` y `sentry.edge.config.ts` en `.next-build/server/edge/chunks/` porque `src/instrumentation.ts` los importa desde `register()`.
   - Además, aunque se corrigiera el `require` a `@sentry/nextjs/config`, **bajo Turbopack `sentry.client.config.ts` seguiría sin cargarse**: Next 16 solo reconoce nativamente `instrumentation-client.ts` (en `node_modules/next/dist/` hay 0 referencias a `sentry.client.config`), y el propio código de `@sentry/nextjs@11.27.0` lo advierte en `build/esm/config/webpack.js:177`:
     > `DEPRECATION WARNING: It is recommended renaming your ... file, or moving its content to instrumentation-client.ts. When using Turbopack sentry.client.config.ts will no longer work.`
     La inyección de `sentry.client.config` en `@sentry/nextjs` solo existe en `webpack.js` modificando `newConfig.entry` (`addSentryToClientEntryProperty`), hook que Turbopack no ejecuta; `build/esm/config/turbopack/generateValueInjectionRules.js:36` solo aplica reglas a `**/instrumentation-client.*` y `**/instrumentation.*`.
   - **Consecuencia:** el SDK de servidor/edge se inicializa si hay DSN, pero **Sentry en el navegador nunca llama `Sentry.init`**. Los errores de cliente enviados por `ErrorTracker` (`Sentry.captureException`) salen por un cliente sin configurar = **no-op silencioso**. Hoy solo queda la señal de PostHog (`capturePostHogEvent`) para errores de render en navegador.
   - **Hook de navegación ausente:** al migrar a `src/instrumentation-client.ts`, Sentry v11 recomienda exportar `onRouterTransitionStart` (`getFinalConfigObjectUtils.js:155` emite warning `ACTION REQUIRED` si `instrumentation-client` existe sin `onRouterTransitionStart` y `suppressOnRouterTransitionStartWarning` no está en true). Hoy `sentry.client.config.ts` no lo exporta (no hay spans de navegación del App Router).

##### H2 — Opciones muertas o mal ubicadas en `withSentryConfig` (`next.config.js:174-204`)

Inspección de `node_modules/@sentry/nextjs/build/types/config/types.d.ts` (`SentryBuildOptions`) y búsqueda de lecturas en `node_modules/@sentry/nextjs/build/` y `node_modules/@sentry/core/build/` (excluyendo `.map`):

| Opción pasada hoy en `next.config.js` | Línea | ¿Existe / se lee en `@sentry/nextjs` v11? | Equivalente real en v11 |
|---|---|---|---|
| `silent: true` | `176`, `199` | Sí (silencia logs del SDK de build; **efecto colateral:** oculta warnings útiles de deprecación de Sentry) | Mantener `silent: true` en CI o usar `debug` solo en diagnóstico |
| `org` / `project` | `178-179` | Sí (en `SentryBuildOptions` / env `SENTRY_ORG`/`SENTRY_PROJECT`) | Sin cambio |
| `disableServerWebpackPlugin` | `181` | **No** (0 referencias en `build/` ni en tipos; remanente de versiones antiguas) | `sourcemaps: { disable: !process.env.SENTRY_AUTH_TOKEN }` (o `sourcemaps: { upload: ..., injectDebugIds: ... }`, ver `resolveSourceMapsFeatures` en `@sentry/core`) |
| `disableClientWebpackPlugin` | `182` | **No** (0 referencias) | Ídem `sourcemaps` (y `webpack.disableSentryConfig` solo para config webpack) |
| `widenClientFileUpload` | `201`, `264` en `types.d.ts` | Sí (`types.d.ts:264`, aplica a webpack y Turbopack) | Sin cambio |
| `disableLogger` | `202` | **No** (0 referencias en v11; controla statements de logger del bundle, no el upload) | `bundleSizeOptimizations: { excludeDebugStatements: true }` (webpack/Turbopack) |
| `automaticVercelMonitors` (top-level) | `203` | **En top-level no se lee**; solo existe `webpack.automaticVercelMonitors` (`types.d.ts:80`, `getFinalConfigObjectUtils.js:215`: `userSentryOptions.webpack?.automaticVercelMonitors`) | Por defecto es `false` (`legacyEnabled = ... === true`), así que omitirla ya tiene el efecto deseado |
| `authToken` | `198` | Sí (`BuildTimeOptionsBase.authToken`, se puede pasar por `SENTRY_AUTH_TOKEN`) | Preferible env `SENTRY_AUTH_TOKEN` |

Además: `withSentryConfig` envuelve `baseConfig` **solo** cuando hay DSN (`:193`), por lo que el wrapper nunca corre sin DSN (decisión deliberada en este repo; compatible con el setup condicional, siempre que el import sea el correcto y la inicialización cliente use `instrumentation-client.ts` que es nativo de Next y funciona con o sin wrapper).

##### H3 — Flags/config de Next 16 obsoletas que afectan a Sentry

- `next.config.js:115-116`: `experimental.instrumentationHook: true` ya no es necesario en Next 16 y genera 2 warnings en cada build:
  ```text
  ⚠ `experimental.instrumentationHook` is no longer needed, because `instrumentation.js` is available by default. You can remove it from next.config.js.
  ⚠ Invalid next.config.js options detected:
  ⚠     Unrecognized key(s) in object: 'instrumentationHook' at "experimental"
  ```
  (Ya reportado como B1 por `qa-seguridad`; `src/instrumentation.ts` sigue ejecutándose por defecto.)
- `src/instrumentation.ts:4-5` tiene comentario obsoleto diciendo que requiere `experimental.instrumentationHook` en Next 14.

##### H4 — Impacto real de bundle / red de `ErrorTracker` sin DSN

Medido sobre el build de producción local (Turbopack, `NEXT_PUBLIC_SUPABASE_URL=http://127.0.0.1:54321`, sin DSN):

- Turbopack emite el chunk lazy **exclusivo de Sentry navegador** `.next/static/chunks/1fzft1n-j5jp8.js`:
  - **492,806 bytes raw (481.3 KiB) / 161,700 bytes gzip (157.9 KiB)** (contiene `BrowserClient`, `browserTracingIntegration`, referencias a `Replay`, `feedbackAsyncIntegration`, etc.).
  - El grupo de chunks de `import('@sentry/nextjs')` (`Promise.all([...]).map(a.l)` en los módulos de `error.tsx`) incluye además 2 chunks compartidos pequeños/compartidos de Next (`16o2es4xi2zlk.js` de 79,456 B raw — código Next `addLocale` — y un chunk compartido de 568 B u 4,224 B según ruta).
- **No está en el HTML inicial**: 0 referencias a ese chunk en `.next/server/app/login.html` ni `index.html`.
- **Sí se descarga al montar cualquier error boundary**: `ErrorTracker` ejecuta `void import('@sentry/nextjs')` incondicionalmente (`error-tracker.tsx:27`) en los 5 `error.tsx` / `global-error.tsx`, **aunque `NEXT_PUBLIC_SENTRY_DSN` esté vacío**. El comentario de `error-tracker.tsx:15` ("para no cargar el SDK en usuarios sin DSN") **no se cumple en runtime**: difiere la descarga al momento del error, pero la hace siempre.
- **Huella en disco de instalación** (`du` en `node_modules`):
  - `node_modules/@sentry/nextjs` solo: `9.6M`; todo `node_modules/@sentry` (incluye plugins de build, OpenTelemetry, replay, feedback, variantes cloudflare/bun/etc.): **73,512 KiB (~71.8 MiB)**. Gran parte son dependencias de build-time que Sentry declara en `dependencies` (`rollup`, `@rollup/plugin-commonjs`, `@sentry/bundler-plugins`, `@sentry/server-utils`, etc.), no todo va al bundle de runtime.

##### H5 — Compatibilidad React 19 / Next 16 de las APIs usadas

- Las APIs de runtime que usa este repo (`Sentry.init`, `Sentry.captureException`, `Sentry.captureRequestError`, `Sentry.captureRouterTransitionStart` recomendado) existen y son `function` en `11.27.0` (verificado por introspección en server CJS, client CJS y edge CJS).
- `@sentry/react@11.27.0` declara peer `react: "17.x || 18.x || 19.x"` (soporta React 19.3.1; usa APIs modernas de React, sin `legacy context` en nuestro uso — nosotros ni siquiera usamos `<Sentry.ErrorBoundary>` de clase, usamos error boundaries nativos de Next App Router + `ErrorTracker` funcional con `useEffect`).
- Soporte Turbopack de Sentry v11: requiere Next `>=15.4.1` (`maybeWarnAboutUnsupportedTurbopack` en `getFinalConfigObjectBundlerUtils.js`) → `16.5.1` cumple de sobra.

#### E. Tests existentes relacionados con `@sentry/nextjs`

- **Tests que mockean o importan `@sentry/nextjs`: 0** (verificado con `grep -rn "jest.mock" src | grep -i sentry` → vacío).
- No hay tests unitarios de `ErrorTracker` (`error-tracker.test.tsx` no existe), ni de `src/instrumentation.ts`, ni de `sentry.*.config.ts`, ni de `next.config.js` con `SENTRY_DSN`.
- Cobertura indirecta actual: ningún test unitario fuerza la captura hacia Sentry (en jsdom sin DSN, `ErrorTracker` importaría `@sentry/nextjs` y llamaría `captureException` como no-op si se renderizara un `error.tsx`, pero los tests actuales no renderizan los `error.tsx` con `ErrorTracker` — no hay tests de `src/app/**/error.tsx`).

#### F. Plan de migración / remediación de `@sentry/nextjs`

Versión recomendada objetivo: **`11.29.0`** (o latest `11.x` al momento del PR; `npm view @sentry/nextjs version` = `11.29.0` al 2026-12-25). **Debe hacerse en PR separado y acompañada de reparación de config; subir solo la versión NO arregla H1 ni H2.**

Análisis de `11.27.0` → `11.29.0` (fuente: GitHub Releases oficiales `getsentry/sentry-javascript` tags `11.28.0` y `11.29.0`, consultados con `gh api`):

- **Breaking changes que afecten a `@sentry/nextjs` / `@sentry/react` en este código: ninguno.**
  - `11.28.0` marca como breaking solo `fix(mcp)!` (paquete beta `@sentry/mcp`, no instalado) y cambio de atributo `http.route` en spans de middleware de **Nuxt** (no usamos Nuxt).
  - Cambios relevantes a conocer en `11.28.0`: `feat: Move the SDK build options to the shared autoInstrument option` (opciones de build compartidas), `perf(node): Ship one flat ESM build across runtimes`, `perf: Ship package sources only once to reduce install size`, `fix(node): Keep build tooling out of Turbopack traces`, `fix(node): Wait for unsampled root spans before flushing on Vercel` (mejora flushing en Vercel serverless), `fix(react): Accept React DOM's error info in reactErrorHandler`.
  - Cambios relevantes en `11.29.0`: `feat(nextjs): Monitor Vercel Cron Jobs with the shared integration` (si hay crons de Vercel con redirect, el check-in los reporta como fallidos — no tenemos `crons` en `frontend/vercel.json`), `fix(nextjs): Keep the custom 404 page of Pages Router apps on Vercel` (usamos App Router).
  - `dependencies` de `@sentry/nextjs` en `11.27.0` vs `11.29.0`: las mismas 15 claves (`rollup`, `@rollup/plugin-commonjs`, `@opentelemetry/api` y 12 paquetes `@sentry/*`), solo cambian los pins exactos de `11.27.0` a `11.29.0` (y posiblemente `@sentry/conventions` dentro de `^0.38.0` al refrescar lock). `exports` de `package.json` es idéntico en lo estructural: `withSentryConfig` **sigue solo en `./config`** en `11.29.0`.

**Plan ordenado recomendado (un solo PR de config o dos PRs pequeños secuenciales):**

1. **PR-S1 (config Sentry compatible con Next 16/Turbopack; sin bump o con bump incluido):**
   - `frontend/next.config.js`:
     - Cambiar `require('@sentry/nextjs')` por `require('@sentry/nextjs/config')` (`:195`).
     - Eliminar `experimental.instrumentationHook` (`:115-116`) — elimina 2 warnings de build (cierra B1 de qa-seguridad).
     - Reemplazar opciones muertas: quitar `disableServerWebpackPlugin`, `disableClientWebpackPlugin`, `disableLogger` y `automaticVercelMonitors` top-level; usar `sourcemaps: { disable: !process.env.SENTRY_AUTH_TOKEN }` (mantiene la intención original de no subir source maps sin auth token) y opcionalmente `bundleSizeOptimizations: { excludeDebugStatements: true }` si antes se buscaba `disableLogger`.
   - Crear **`frontend/src/instrumentation-client.ts`** (convención nativa de Next 16, junto a `src/instrumentation.ts`) con:
     - `Sentry.init({...})` condicional a `NEXT_PUBLIC_SENTRY_DSN` (mismas opciones actuales: `maxBreadcrumbs: 50`, `tracesSampleRate` default 0.1, replay rates en 0 por privacidad de datos financieros).
     - `export const onRouterTransitionStart = Sentry.captureRouterTransitionStart` (requerido para spans de navegación en v11).
     - Eliminar `sentry.client.config.ts` de la raíz (para evitar doble `Sentry.init` si alguien compila con webpack). Actualizar comentario `:17` de `error-tracker.tsx` y `:4-5` de `src/instrumentation.ts`.
   - `frontend/src/components/analytics/error-tracker.tsx`: condicionar el `import('@sentry/nextjs')` a `if (!process.env.NEXT_PUBLIC_SENTRY_DSN) return` (o chequeo temprano dentro del `useEffect`) para **no descargar ~493 KB raw / ~162 KB gzip de Sentry a usuarios sin DSN** cuando se produce un error de render.
   - **Tests de regresión nuevos a agregar en ese PR** (aquí sí hacen falta porque cambia config/código):
     - Test unitario de `src/instrumentation-client.ts` mockeando `@sentry/nextjs`: con `NEXT_PUBLIC_SENTRY_DSN` llama `Sentry.init` una vez con opciones esperadas y exporta `onRouterTransitionStart`; sin DSN no llama `init`.
     - Test unitario de `ErrorTracker` (`@jest-environment jsdom`, mockeando `@sentry/nextjs` y `@/lib/posthog`): con DSN llama `Sentry.captureException(error, { tags: { scope } })`; sin DSN **no** importa/llama Sentry pero **sí** llama `capturePostHogEvent`.
     - Test de `register()` de `src/instrumentation.ts` para `NEXT_RUNTIME` `nodejs` / `edge` y `onRequestError === Sentry.captureRequestError`.
     - Verificación manual/script de build con `SENTRY_DSN`/`NEXT_PUBLIC_SENTRY_DSN` dummy: confirmar que ya **no** aparece el warning `withSentryConfig is not a function`, que desaparecen los warnings de `instrumentationHook`, y que el string `NEXT_PUBLIC_SENTRY_TRACES_SAMPLE_RATE` **sí** aparece en al menos 1 chunk de cliente (prueba de que `instrumentation-client` entró al bundle).
   - Tamaño de diff estimado PR-S1: ~6 archivos (`next.config.js` ~15 líneas, `src/instrumentation-client.ts` ~25 líneas nuevo, `sentry.client.config.ts` -26 líneas, `error-tracker.tsx` ~4 líneas, `src/instrumentation.ts` comentario 2 líneas, 2-3 archivos de test ~150-200 líneas) ≈ **180-260 líneas sin contar lockfile**.
   - Riesgos PR-S1: **Bajo-Medio** (solo observabilidad; si Sentry falla al inicializar, que no tumbe render — envolver o confiar en `Sentry.init` estándar; riesgo de eventos duplicados en server evitado al borrar `sentry.client.config.ts` y dejar una sola vía de init en cliente; middleware/proxy sigue inicializando edge vía `register()`). Validación E2E no obligatoria por cambio visual (no hay UI), pero correr gates completos + build con y sin DSN.
   - Rollback: `git revert` del commit (vuelve al estado previo, donde cliente simplemente no inicializa).

2. **PR-S2 (bump `@sentry/nextjs` 11.27.0 → 11.29.0):**
   - Se puede combinar con PR-S1 o hacer justo después. En `package.json` `"@sentry/nextjs": "^11.29.0"` (o dejar `^11.27.0` y refrescar lock con `npm update @sentry/nextjs`, pero se recomienda alinear rango y lock para evitar drift de expectativa).
   - Tamaño de diff: `package.json` (1 línea si se alinea rango) + `package-lock.json` (~14-16 entradas `node_modules/@sentry/*` y sub-dependencias `@sentry/*` anidadas; ~40-60 líneas de lock).
   - Riesgos: versión de Node en Vercel (`engines.node` exige `>=20.19.0` / `>=22.12.0` — verificar antes en dashboard Vercel si difiere del default); cambios internos de build (`autoInstrument` compartido) sobre `withSentryConfig` — por eso conviene haber arreglado primero `require('@sentry/nextjs/config')` y validado build con DSN.
   - Coordinación: `devops-release` (PLAN §5.6 tiene "Observabilidad mínima viable / Sentry" en su backlog continuo — avisar para no duplicar trabajo en `SENTRY_DSN` y envs de Vercel) y `qa-seguridad` (no es riesgo alto de pagos/RLS/KEK, así que no exige pre-review obligatoria del Filtro 1, pero es buena práctica informar por el cambio de lockfile).

---

### 3.2 `mercadopago`

#### A. Versiones y estructura del paquete

- Declarada en frontend: `"mercadopago": "^3.6.1"` (`frontend/package.json:45`).
- Resuelta en `frontend/package-lock.json`: `3.6.1`.
- Última publicada en npm: `3.7.0` (`npm view mercadopago version` → `3.7.0`; también existe `3.6.2`).
- En `payment-svc` (propiedad de `pagos-plataforma`): `"mercadopago": "^3.6.1"` y lock **`3.6.1`** (`payment-svc/package-lock.json`). Ambos lockfiles están alineados hoy en `3.6.1`.
- Características del paquete `3.6.1` (`node_modules/mercadopago/package.json`):
  - `dependencies: {}` (**0 dependencias de runtime transitivas**).
  - `peerDependencies`: ninguna (compatible con React 19 / Next 16 en ese sentido).
  - `main: "dist/index.js"`, `types: "dist/index.d.ts"` → CommonJS clásico (sin `"type": "module"` ni campo `"exports"`), con `exports.default = MercadoPagoConfig` y `exports.MercadoPagoConfig = ...`, más named exports (`dist/index.d.ts`).
  - `engines: { "node": ">=18" }` → compatible con Node 22 (CI), Node 24 (local) y Next 16 (`>=20.9.0`).
  - SDK Node (usa HTTP server-side y `MERCADOPAGO_ACCESS_TOKEN`); **no es un SDK de browser** (la public key `NEXT_PUBLIC_MERCADOPAGO_PUBLIC_KEY` documentada en `frontend/AGENTS.md` no la usa ningún archivo del frontend actual — verificado en grep de código: no aparece en `src/`).

#### B. Archivo que la importa, líneas y APIs usadas

Único archivo con import de código (`grep -rn "from 'mercadopago'" frontend/src`): **`src/lib/mercadopago.ts`**.

| Línea(s) en `src/lib/mercadopago.ts` | Símbolo importado / API | Uso exacto |
|---|---|---|
| `4` | `import { MercadoPagoConfig, Preference, Payment } from 'mercadopago'` | Named imports (el comentario `:1-3` advierte que default export bajo ESM no era instanciable directo; en CJS de v3 `exports.default` y named export coexisten, pero named import es el patrón usado también en `payment-svc`). |
| `7-15` | `new MercadoPagoConfig({ accessToken: process.env.MERCADOPAGO_ACCESS_TOKEN, options: { timeout: 5000 } })` (`:11-14`) | `getMPClient()`: lanza `Error('MERCADOPAGO_ACCESS_TOKEN no configurado')` si falta la env (`:8-10`). |
| `17` | `export { Payment }` | Re-exporta la clase `Payment`. **Nadie la importa desde aquí.** `Payment` no se instancia en este archivo. |
| `19-55` | `createPaymentPreference(params)` local | Crea `new Preference(mpClient)` (`:29`) y llama `preference.create({ body })` (`:31-48`) con: `items` mapeados a `currency_id: 'CLP'`, `payer: { email, name: name ?? '' }`, `back_urls`, `auto_return: 'approved'`, `external_reference`, `notification_url` (`${NEXT_PUBLIC_PAYMENT_SVC_URL ?? appUrl}/v1/webhook`, `:44`), `statement_descriptor` (default `'COBRO DETECTOR'`, `:45`), `metadata`. Devuelve `{ initPoint: init_point, sandboxInitPoint: sandbox_init_point, preferenceId: id }` (`:50-54`). |

**Hallazgo clave: `src/lib/mercadopago.ts` es código muerto en el frontend.**
- `grep` de `getMPClient`, `from '@/lib/mercadopago'`, `from './mercadopago'` y `createPaymentPreference` en `frontend/src`, `scripts` y `e2e`:
  - **0 archivos importan `src/lib/mercadopago.ts`** (ni su `createPaymentPreference`, ni `getMPClient`, ni `Payment`).
  - Las llamadas reales a `createPaymentPreference` vienen de **`src/infrastructure/http/payment-api.ts:22`** (importado en `src/app/(dashboard)/precios/buy-button.tsx:8` — llamada en `:42` — y en `src/application/create-payment.ts:1` — llamada en `:23`). Esa función hace `apiFetch(services.payment.baseUrl, '/v1/preferences', { method: 'POST', ... })` (HTTP puro, sin SDK).
  - `services.payment.baseUrl` (`src/infrastructure/http/client.ts:3,11`) es `NEXT_PUBLIC_PAYMENT_SVC_URL ?? NEXT_PUBLIC_API_URL ?? 'http://localhost:3004'`. En `frontend/vercel.json:7` solo está definida `NEXT_PUBLIC_API_URL=https://api-svc-ten.vercel.app`.
- **Verificación en el bundle compilado:** en el build de producción local, `grep -rl "MercadoPagoConfig" .next/static/chunks/` devuelve **0 archivos cliente** y `grep -rl "MercadoPagoConfig" .next/server/` devuelve **0 archivos servidor**. Es decir, el SDK `mercadopago` **no entra en ningún bundle del frontend** (0 bytes de impacto en cliente y en servidor).

#### C. Relación con el flujo real de pagos y otros restos legacy (solo lectura / contexto)

- El flujo de pago real vive en **`payment-svc`** (dueño: `pagos-plataforma`): `payment-svc/src/infrastructure/adapters/mercadopago-gateway.adapter.ts:5` importa `MercadoPagoConfig, Payment, Preference` de `mercadopago` (`:14` instancia `MercadoPagoConfig`, `:30` `new Preference`, `:128` `new Payment`).
- Firma de webhooks:
  - `payment-svc` verifica firma manualmente en su adapter (`verifyWebhook` en `mercadopago-gateway.adapter.ts:78+`, parseando header `x-signature`), **no** usa `WebhookSignatureValidator` del SDK (aunque el SDK v3.6.1 y v3.7.0 sí lo exporta, verificado en `dist/index.d.ts` junto a `InvalidWebhookSignatureError`).
  - En frontend queda otro resto legacy **sin llamadores**: `verifyMercadoPagoWebhook` en `src/lib/security.ts:73` (`grep` en `src` = 0 importadores), que además usa `import crypto from 'crypto'` (`:1`) sobre `src/lib/security.ts` — un módulo que **sí** importan componentes cliente/lib cliente (`escapeXml` desde `download-report-button.tsx:6`, `sanitizeDescription` desde `parser.ts:2`, `sanitizeTransactions`/`sanitizeBankName` desde `analyzer.ts:3`). Next/Turbopack logra tree-shakear la parte de `node:crypto` hoy (el build pasa), pero mantener `import crypto from 'crypto'` en un módulo isomórfico es frágil. **No se toca en este PR** (fuera de alcance de dependencias y módulo compartido), se deja anotado como brecha de limpieza futura.

#### D. Patrones de uso y configuración

- Wrapper local: `src/lib/mercadopago.ts` intenta encapsular `MercadoPagoConfig` + `Preference`, pero quedó **huérfano de la migración a microservicios** (el patrón actual es hexagonal por puertos HTTP: `src/infrastructure/http/payment-api.ts` → microservicio).
- Patrón correcto vigente en v3 CJS: named imports `MercadoPagoConfig`, `Preference`, `Payment`. Las opciones `options: { timeout: 5000 }` se pasan en el constructor de `MercadoPagoConfig`. `preference.create` recibe `{ body: { ... } }` (con `requestOptions` opcional para idempotency key — el wrapper muerto de frontend **no** envía `idempotencyKey`, otra razón para no revivirlo en frontend).

#### E. Tests existentes relacionados con `mercadopago`

- **Tests que importan o mockean `mercadopago` (SDK): 0.** Tests de `src/lib/mercadopago.ts`: **0**.
- Único test que menciona "mercadopago": `src/lib/payment-url.test.ts:5,6,10`, que prueba strings de dominio en `isTrustedPaymentUrl` (`https://www.mercadopago.cl/...`, `https://sandbox.mercadopago.com/...`, rechazo de `http://www.mercadopago.cl/x`) contra la allowlist estática de `src/lib/payment-url.ts:7-14`. **No usa el paquete npm `mercadopago`**.
- E2E existentes (solo lectura, no modificados): mencionan MercadoPago en textos de botones y specs de pago (`e2e/payment-webhook.spec.ts`, `e2e/payment-complete.spec.ts`, `e2e/ux-frontend-report-ux.spec.ts:225,243,251` con endpoints mockeados — "sin MercadoPago real"). Ninguno importa el SDK de frontend.
- **`scripts/qa-check.ts:89` (solo lectura, dueño `qa-seguridad`):** incluye `'mercadopago'` y `'zod'` en `requiredDeps`, verificando que estén declaradas en `frontend/package.json` (verificado en informe Item 10 §7: imprime `✓ Dependencia instalada: mercadopago` y `✓ Dependencia instalada: zod`). **Consecuencia directa:** si se elimina `mercadopago` de `frontend/package.json` sin actualizar `frontend/scripts/qa-check.ts`, `qa-check` falla.

#### F. Vulnerabilidades y compatibilidad Next 16 + React 19

- Vulns: **0** en `npm audit --omit=dev` y **0** en OSV para `3.6.1` y `3.7.0`. Nota histórica: `3.6.1` ya incluía `Fix/path traversal and ci node version` (PR #477, release notes de `mercadopago/sdk-nodejs`), es decir, el fix de path traversal en el SDK ya está en la versión instalada.
- Compatibilidad Next 16.5.1 + React 19: total (paquete server-only sin peers de React/Next, CJS con named exports compatibles con `tsc` `moduleResolution: bundler` y Turbopack). No usa class components ni APIs de React.

#### G. Plan de migración / reducción de deuda de `mercadopago`

**Opción 1 (RECOMENDADA como reducción de deuda real): eliminar el SDK muerto del frontend (PR separado coordinado con `qa-seguridad`)**
- Por qué: el frontend ya no habla con la API de MercadoPago desde Next (lo hace `payment-svc`); el archivo wrapper tiene 0 importadores y 0 bytes en el bundle. Mantener el paquete en `dependencies` de frontend solo añade superficie de supply-chain, tiempo de `npm ci` y ruido en auditorías futuras.
- Cambios necesarios:
  1. Borrar `frontend/src/lib/mercadopago.ts` (-56 líneas).
  2. Quitar `"mercadopago": "^3.6.1"` de `frontend/package.json` (`-1` línea) y refrescar `frontend/package-lock.json` (`npm install --package-lock-only` o `npm uninstall mercadopago`, que quita la entrada `node_modules/mercadopago` del lock — diff de lock pequeño: ~10-15 líneas al tener 0 deps transitivas).
  3. **Coordinación obligatoria previa/simultánea con `qa-seguridad`:** quitar `'mercadopago'` de `requiredDeps` en `frontend/scripts/qa-check.ts:89`. Como ese archivo está fuera de nuestro alcance de escritura y es propiedad exclusiva de `qa-seguridad` (PLAN §5.5), este cambio debe hacerlo `qa-seguridad` en el mismo PR (colaborando por commits en la rama o con un PR suyo previo), no `ux-frontend` unilateralmente.
  4. Opcional en el mismo PR o uno de limpieza posterior: eliminar también la función muerta `verifyMercadoPagoWebhook` de `src/lib/security.ts` (JSDoc + función en `:68-96`) y mover el `import crypto from 'crypto'` fuera del módulo isomórfico (verificar `typecheck:ci` + `build`). Recomendado dejarlo como PR separado de higiene para no mezclar alcances.
- Tamaño de diff estimado (Opción 1 mínima con `qa-check`): 4 archivos (`src/lib/mercadopago.ts` borrado, `package.json` -1 línea, `package-lock.json` ~10-15 líneas, `scripts/qa-check.ts` -1 línea por `qa-seguridad`) ≈ **~70-75 líneas totales**.
- Riesgos: **Muy bajos** (código 100% sin referencias, 0 impacto en bundle, `payment-svc` conserva su propia dependencia `mercadopago`). Riesgo residual: algún script externo/manual del dueño que importe `src/lib/mercadopago.ts` fuera del repo (no hay referencias en git). Rollback: `git revert`.
- Vulns reducidas por este cambio: **0** (ya tiene 0 vulns). Bundle impact: **0 B antes → 0 B después** (ya excluido del bundle). Install size en disco de frontend: baja ~**1.7 MiB** (`node_modules/mercadopago` medido con `du -sh`).

**Opción 2 (alternativa, solo si se decide conservar el SDK en frontend): bump `3.6.1` → `3.7.0`**
- Cambios reales entre `3.6.1` y `3.7.0` (verificados descargando tarballs oficiales con `npm pack` en directorio temporal fuera del repo y comparando `diff -u`):
  - Release notes (`gh api repos/mercadopago/sdk-nodejs/releases`):
    - `3.6.2`: mejoras de docs/examples + `fix(errors): preserve API body when message is absent` (PR #489).
    - `3.7.0`: `auto-gen: SDK changes (c859fdf2)` (PR #494).
  - Diff real en tipos (`dist/types.d.ts`): `ApiResponse.headers` cambia de tipo tuple `[string, string[]]` a `Record<string, string[]>` (**cambio de tipo TypeScript** aunque no cambie la estructura runtime real de headers HTTP).
  - Diff en `MercadoPagoError` (`dist/utils/errors/index.js`): si `body` es null/undefined usa `{}`; si `body.message` no es string no vacío, construye mensaje con `JSON.stringify(body)` (o `HTTP <status>` si falla serialización o `{}`), y ahora asigna `this.error = errorValue` (antes `this.error = body.error ?? ''` y el mensaje era `body.message || body.error || 'MercadoPago API error'`). **Cambio observable:** strings de `.message` y `.error` de errores de API pueden cambiar cuando la API de MP devuelve cuerpos sin `message` (impacta logs/alertas o tests que matcheen el string exacto `'MercadoPago API error'`).
  - Diff en `index.d.ts`, `mercadoPagoConfig.d.ts`, firmas de `Preference.create`, `Payment.get/create`, tipos de `preference/create`: **sin cambios de firma** (solo imports internos con extensión `.js` explícita y `require("../../../utils/restClient/index.js")` en JS compilado).
- Diff estimado del bump puro: `package.json` (0 líneas si solo lock, 1 línea si se fija `^3.7.0`) + `package-lock.json` (~3-5 líneas de `version`/`resolved`/`integrity`) + `payment-svc` si se alinea el ecosistema de pagos. 0 líneas de código para compilar.
- Por qué NO hacerlo en este PR: regla B2 explícita ("NO tocar `mercadopago` si es usado en flujo de pago (riesgo alto, coordinar con `pagos-plataforma`)"), `payment-svc` comparte la dep en `3.6.1` y PLAN §3 Filtro 1 exige verificación cruzada de `qa-seguridad` para riesgo alto (pagos/MercadoPago) y Filtro 2 exige CI de microservicios afectados si se toca `payment-svc`. Además reduce 0 vulnerabilidades.

---

### 3.3 `zod`

#### A. Versiones y posición en el árbol

- Declarada: `"zod": "^4.6.7"` (`frontend/package.json:58`).
- Resuelta en lock: `4.6.7`. **Última en npm: `4.6.7`** (`npm view zod version` → `"4.6.7"`). **Ya está al día.**
- Copias en el lockfile: **una sola** (`node_modules/zod` = `4.6.7`, sin sub-carpetas `node_modules/*/node_modules/zod`).
- `npm ls zod` → **exit 0**, sin peers inválidos (`deduped` a `4.6.7` en todo el árbol):
  - Directa: `zod@4.6.7`.
  - Peer opcional de `@hookform/resolvers@7.0.12` (`peerDependencies.zod: "^3.25.0 || ^4.0.0"`, `peerDependenciesMeta.zod.optional: true` → satisfecho por `4.6.7`).
  - Dev-only dedupe: `eslint-config-next@16.5.1 → eslint-plugin-react-hooks@7.1.1` y su `zod-validation-error@4.0.2`; y `@lhci/cli@0.17.0 → lighthouse@13.8.0 → puppeteer-core → chromium-bidi → zod` (todos deduplicados a `4.6.7`, `npm ls zod` exit 0).
- Paquete (`node_modules/zod/package.json`): sin `dependencies` ni `peerDependencies` ni `engines` propios; dual CJS/ESM (`main: ./index.cjs`, `module: ./index.js`, `types: ./index.d.cts`), con `exports` para `.`, `./mini`, `./compile`, `./locales`, `./v3`, `./v4`, `./v4-mini`, `./v4/core`, `./v4/locales`. Es decir, el paquete `zod@4.6.7` incluye tanto Zod 4 (`zod`, `zod/v4`, `zod/mini`) como la ruta clásica `zod/v3`, pero nuestro código importa siempre desde `'zod'` (que en v4 es la API Zod 4 classic).

#### B. Archivos que la importan, líneas y APIs usadas

| Archivo (relativo a `frontend/`) | Línea import | Tipo | APIs / símbolos usados (con líneas) |
|---|---|---|---|
| `src/lib/validation/auth.ts` | `1`: `import { z } from 'zod'` | Valor (`z`) | `z.string({ error: ... })` (`:17,25,30,36,54,67` — **API de mensaje de Zod 4**, reemplaza `required_error`/`invalid_type_error` de v3), `.trim()` (`:18,31,37`), `.toLowerCase()` (`:19`), `.min()` (`:20,26,32`), `.max()` (`:21,27,33,38`), `.pipe(...)` (`:22`), **`z.email({ message })`** (`:22` — **función top-level de Zod 4**, en v3 era `z.string().email()`), `.optional()` (`:39`), `.or(z.literal(''))` (`:40`), `z.object` (`:42,47,52,62`), `.refine(fn, { path, message })` (`:56,69` — cross-field password match), `z.infer` (`:74-77`). |
| `src/lib/validation/forms.ts` | `1`: `import { z } from 'zod'` | Valor (`z`) | **`z.uuid({ message })`** (`:22` — **top-level de Zod 4**), `z.string({ error })` (`:25,43`), `.refine` (`:26`), `.nullable()` (`:27`), `.optional()` (`:28`), **`z.enum(CONST_ARRAY, { message })`** (`:32,46` — opción `message` de Zod 4; en v3 la opción era `errorMap`/`invalid_type_error`), `.max` (`:37,45,50`), `.min` (`:44`), `.trim` (`:49`), `z.object` (`:30,40`), `z.infer` (`:53-54`). |
| `src/lib/validation/parse.ts` | `1`: `import type { ZodError } from 'zod'` | Solo tipo | `ZodError` con propiedad **`.issues`** (`:9` loop `for (const issue of error.issues)` usando `issue.path` e `issue.message`; `:18` `error.issues[0]?.message`). `.issues` es el nombre canónico en Zod 4 (en v3 el clásico era `.errors`, alias de `.issues`). Funciones `getFieldErrors` y `firstErrorMessage`. |
| `src/app/(auth)/login/page.tsx` | `12`: `import type { z } from 'zod'` | Solo tipo (`z`) | Namespace de tipos `z.ZodType` (`:137` `const validate = <S extends z.ZodType>(...)`) y `z.output<S>` (`:141`). Llama `schema.safeParse(values)` (`:142`) y `getFieldErrors(parsed.error)` (`:147`). Además importa los schemas `loginSchema`, `registerSchema`, `forgotSchema`, `resetSchema` desde `@/lib/validation/auth` (`:9`) y `getFieldErrors` desde `@/lib/validation/parse` (`:10`). |
| `src/app/api/storage/wrap-key/route.ts` | `2`: `import { z } from 'zod'` | Valor (`z`) — **servidor Node** (`runtime = 'nodejs'`, `dynamic = 'force-dynamic'`) | `z.object({ key: z.string().min(1) })` (`:9-11`) y `bodySchema.safeParse(body)` (`:34`). Protege `POST /api/storage/wrap-key` que envuelve la DEK AES-256-GCM del archivo con la KEK del servidor (`ANALYSIS_KEY_ENCRYPTION_KEY` vía `wrapDataKey`) tras verificar `supabase.auth.getUser()` y que los bytes base64 decodificados sean 32 (`:41-43`). |
| `src/lib/api-error.ts` | `2`: `import type { ZodError } from 'zod'` | Solo tipo | Cast a `ZodError` (`:29`) y lectura de `.issues[0].path.join('.')` / `.issues[0].message` (`:30`). Además `isZodError` (`:65-72`) chequea `error.name === 'ZodError'` (duck typing, funciona en v3 y v4). **Nota:** ninguno de los exports de `src/lib/api-error.ts` (`ApiError`, `handleApiError`, `successResponse`, `authError`) se importa en `src/` (`grep` = 0 importadores) → también es código muerto. |

No hay otros imports de `zod` (ni subpaths `zod/mini`, `zod/v3`, `zod/v4`) en `src/`, `scripts/` ni `e2e/`.

#### C. Patrones de uso y complejidad de schemas

- **Schemas de complejidad baja a moderada** (NO hay schemas recursivos/`z.lazy`, ni `z.discriminatedUnion`, ni `z.intersection`, ni `.transform()` con efectos, ni `superRefine` complejos):
  - Primitivos `z.string`, `z.object`, `z.literal`, `z.enum` de tuplas `as const`.
  - Validadores top-level de Zod 4 (`z.email`, `z.uuid`) con opciones `{ message }` o `{ error }`.
  - Un solo `.pipe()` (`auth.ts:22` para normalizar trim/lowercase antes de validar email).
  - Dos `.refine()` cross-field idénticos (`resetSchema` y `registerSchema` para confirmación de contraseña con `path: ['confirmPassword']`).
  - `.nullable().optional()` en timestamps (`forms.ts:24-28`).
- **Compatibilidad estricta con Zod 4:** este código **ya fue migrado a sintaxis de Zod 4** (`{ error }`, `z.email()`, `z.uuid()`, `z.enum(..., { message })`, `.issues`). Por tanto:
  - Está en la versión latest `4.6.7` y no requiere migración.
  - **Retroceder a Zod 3 (`3.25.x`) rompería compilación y runtime** en `auth.ts` y `forms.ts` (deberían reescribirse `z.email` → `z.string().email`, `z.uuid` → `z.string().uuid`, `{ error }` → `required_error`/`invalid_type_error`, `{ message }` en enum → `errorMap`, y los tests asociados). No hay ninguna razón para hacerlo (0 vulns en 4.6.7).
- **Inicialización / configuración global:** no hay configuración global de `z` (`z.config`, locale global ni `z.setErrorMap`); los mensajes se definen inline por campo/schema. No hay wrappers externos salvo `parse.ts` (`getFieldErrors`, `firstErrorMessage`) y la función genérica local `validate<S extends z.ZodType>` en `login/page.tsx:137-155`.
- **Consumidores indirectos de los schemas (archivos que no importan `zod` directamente pero ejecutan sus schemas):**
  - `src/components/analysis/claim-tracker.tsx:7-8` → `claimTrackingSchema.safeParse` (`:119`) y `firstErrorMessage` (`:127`) antes de upsert a `claim_tracking` en Supabase.
  - `src/components/analysis/finding-feedback.tsx:7-8` → `anomalyFeedbackSchema.safeParse` (`:55`) y `firstErrorMessage` (`:62`) antes de insert/upsert en `anomaly_feedback`.
  - `src/components/analysis/findings-explorer.tsx:16,342` renderiza `<FindingFeedback>` (indirecto).
  - `src/app/(auth)/login/page.tsx` ejecuta los 4 schemas en login, registro, recuperar contraseña y reset.
  - Nota: `@hookform/resolvers` y `react-hook-form` están en `package.json` (`^7.0.12` y `^7.93.0`) pero **no se importan en `src/`** (0 matches en grep) — deuda de dependencias adicional fuera del alcance de este Item (no tocar, solo registrar como hallazgo extra para futura limpieza).

#### D. Tests existentes relacionados con `zod`

- **Ningún test mockea `zod`** (`grep "jest.mock" src | grep -i zod` → 0).
- **Suites unitarias directas de schemas/helpers Zod (29 casos `it(...)` en total):**
  - `src/lib/validation/auth.test.ts` — **16 `it()`**: prueba `loginSchema`, `registerSchema`, `forgotSchema`, `resetSchema` vía `.safeParse` y assertions sobre mensajes exactos devueltos por Zod a través de `getFieldErrors`/`firstErrorMessage` (p.ej. `:21` `/email válido/i`, `:35` `/al menos 6/i`, `:66` `/no coinciden/i`, `:98` `/email/i`). **Acoplamiento alto al texto exacto de los mensajes configurados y a que Zod invoque `error`/`message` según lo esperado.**
  - `src/lib/validation/forms.test.ts` — **13 `it()`**: prueba `claimTrackingSchema` y `anomalyFeedbackSchema` y verifica mensajes (`:24` `/Estado de reclamo inválido/i`, `:41` `/no es válido/i`, `:71` `/Motivo inválido/i`, límites de 1000 y 280 caracteres, trim).
- **Suites que ejercitan Zod indirectamente vía componentes:**
  - `src/app/(auth)/login/page.test.tsx` (renderiza página de login y verifica `:60` texto `'Revisa los campos marcados antes de continuar.'` al fallar `safeParse`).
  - `src/components/analysis/claim-tracker.test.tsx` (`:30` "valida el estado zod y muestra toast de error cuando analysisId es inválido", `:41-43` verifica `toast.error` con mensaje Zod).
  - `src/components/analysis/findings-explorer.test.tsx` (renderiza `FindingFeedback` al expandir hallazgos — puede montar el componente aunque no dispare `safeParse`).
- **Brechas de cobertura relevantes:**
  - **0 tests directos de `POST` en `src/app/api/storage/wrap-key/route.ts`** (el route handler que valida con `bodySchema.safeParse`): `src/lib/server/key-wrap.test.ts` solo prueba las funciones criptográficas `wrapDataKey`/`unwrapDataKey`, no el handler ni su `bodySchema` Zod. El E2E `e2e/ux-frontend-ttfv-states.spec.ts:108` intercepta/mockea la red con `page.route('**/api/storage/wrap-key', ...)` (no ejecuta el servidor real del route handler).
  - `parse.ts` y `api-error.ts` no tienen archivo de test propio (`parse.ts` está cubierto por `auth.test.ts`/`forms.test.ts`; `api-error.ts` tiene 0 importadores).

#### E. Vulnerabilidades y compatibilidad Next 16 + React 19

- Vulns: **0** en `npm audit --omit=dev` y **0** en OSV para `4.6.7` (ni para `dev` en el audit completo).
- Compatibilidad Next 16.5.1 + React 19: **total y ya verificada en producción/main** (`tsc` estricto con `@types/react` 19, `npm test` y build Turbopack pasan en main; zod es JS/TS puro sin React ni APIs de Node).
- Bundle impact medido:
  - `node_modules/zod` en disco: `8.1M` (incluye fuentes `src/`, `locales/`, `mini`, `v3`, `v4`, etc.).
  - En cliente, Turbopack tree-shakea el subset usado al chunk `.next/static/chunks/2igi-pe7k6_g9.js`: **106,801 B raw (104.3 KiB) / 30,806 B gzip (30.1 KiB)** (verificado que contiene `ZodObject`, `ZodString`, `ZodEmail` y no contiene react/supabase/clsx/tailwind).
  - Este chunk **sí forma parte de los scripts iniciales de `/login`** (verificado en `.next/server/app/login.html`: 16 scripts `<script src>`, total ~1,022,471 B raw / ~308,158 B gzip en build local sin DSN, y ese chunk de zod está incluido entre ellos). También se carga donde se renderizan `claim-tracker` / `finding-feedback` (dashboard/historial/análisis) — en esas rutas puede compartirse el mismo chunk ya cacheado si el usuario vino de una página que lo cargó, o descargarse según grafo de ruta.
  - Como `zod` ya está en `4.6.7` y no cambiamos versión: **bundle impact antes → después = sin cambios (Δ 0 B)**.

#### F. Plan de migración / deuda futura de `zod`

- **Ahora (este PR): ninguna acción de versión.** Está en latest (`4.6.7`), con 0 vulns y APIs Zod 4 idiomáticas.
- **Mantenimiento futuro (patch/minor dentro de `4.x`):** `^4.6.7` ya acepta nuevos `4.x`; aplicar con `npm update zod` o alineando rango tras revisar changelog de `zod`, corriendo `npm test` (en especial `auth.test.ts`, `forms.test.ts`, `login/page.test.tsx`, `claim-tracker.test.tsx`), `typecheck:ci` y `build`. Riesgo bajo; tamaño de diff: `package.json` (0-1 línea) + `package-lock.json` (~3 líneas).
- **Hipotética migración a un futuro `zod@5` (major, NO hacer ahora):**
  - Archivos a revisar (6 archivos): `src/lib/validation/auth.ts`, `src/lib/validation/forms.ts`, `src/lib/validation/parse.ts`, `src/app/(auth)/login/page.tsx` (tipos `z.ZodType`/`z.output` que en Zod 4 ya cambiaron la aridad de genéricos — por ejemplo `z.ZodType<Output, Input>` — y podrían volver a ajustarse), `src/app/api/storage/wrap-key/route.ts`, `src/lib/api-error.ts` (o borrar `api-error.ts` si sigue muerto).
  - Tamaño de diff estimado en código: ~20-50 líneas según breaking changes del major; lockfile ~3-10 líneas.
  - Riesgos: rotura de mensajes de error esperados por tests, cambios en `.safeParse`/`.issues` o genéricos `z.ZodType` (typecheck), y validación del endpoint `/api/storage/wrap-key` (ruta de **KEK/cifrado** → PLAN §3 Filtro 1 clasifica `ANALYSIS_KEY_ENCRYPTION_KEY` como riesgo alto si se altera comportamiento de la ruta, por lo que una migración major de zod que toque `wrap-key/route.ts` conviene acompañarla de tests del handler —400 sin `key`, 401 sin sesión, 400 si clave !=32 bytes, 200 con clave válida mockeando KEK— y pre-review de `qa-seguridad` por precaución).
  - Recomendación de higiene paralela (PR futuro, fuera de Item 26): evaluar borrar `src/lib/api-error.ts` (0 importadores) y evaluar `@hookform/resolvers` + `react-hook-form` (instalados, 0 imports en `src/`) en un PR de deps muertas separado.

---

## 4. Plan consolidado: orden, tamaño de diff y riesgos

| Prioridad / orden | PR propuesto | Paquete(s) | Versión | Qué incluye | Tamaño de diff estimado (sin lock salvo indicación) | Riesgo | Dependencias / coordinación externa | ¿En este PR (Item 26)? |
|---|---|---|---|---|---|---|---|---|
| **0 (entregado aquí)** | **Este PR (`ux-frontend/deps-debt-verify`)** | Las 3 (solo lectura) | Sin cambio (`11.27.0`, `3.6.1`, `4.6.7`) | Inventario ejecutable, hallazgos de Sentry con build con DSN medido, plan y métricas | 1 archivo nuevo (`frontend/docs/deps-debt-inventory-2026-12-25.md`), 479 líneas de Markdown; 0 código | **Nulo** para runtime (no toca código ni deps ni config) | Ninguna bloqueante | **Sí** |
| **1** | **PR-S1: Reparar Sentry para Next 16/Turbopack (config + tests)** | `@sentry/nextjs` (sin bump obligatorio) | `11.27.0` (o directamente `11.29.0` si se fusiona PR-S2 tras validar) | `require('@sentry/nextjs/config')`, `src/instrumentation-client.ts` + `onRouterTransitionStart` (borrar `sentry.client.config.ts`), limpiar `instrumentationHook` y 4 opciones muertas, `ErrorTracker` sin `import()` si falta DSN, tests nuevos de init/ErrorTracker/instrumentation | ~6-8 archivos, ~180-260 líneas (+ lock solo si se hace bump) | **Bajo-Medio** (observabilidad, no rompe render sin DSN) | Informar a `devops-release` (observabilidad Sentry en su PLAN §5.6) y `qa-seguridad`. Confirmar `SENTRY_DSN`/`NEXT_PUBLIC_SENTRY_DSN` en Vercel si se espera captura real. | **No** (tocaría `next.config.js` y `sentry.client.config.ts`, fuera de alcance de escritura del Item; B2 prohíbe tocar Sentry si requiere config compleja) |
| **2** | **PR-S2: Bump `@sentry/nextjs` a `11.29.0`** (opcionalmente fusionable al final de PR-S1 tras build con DSN verde) | `@sentry/nextjs` (+ 12 paquetes `@sentry/*` pinneados) | `11.27.0 → 11.29.0` | Alinear `"@sentry/nextjs": "^11.29.0"` y lock; gates frontend completos + build con DSN dummy verificando ausencia de warnings Sentry | `package.json` (1 línea) + lock (~14-16 entradas, ~40-60 líneas lock) | **Bajo** (0 breaking changes para nuestras APIs; verificar `engines.node` en Vercel `>=20.19`/`>=22.12`) | Vercel Node version (`devops-release`); `qa-seguridad` informado | **No** (0 vulns reducidas y mejor junto/con posterioridad a S1) |
| **3** | **PR-M1: Eliminar `mercadopago` muerto del frontend** (Opción recomendada sobre bump) | `mercadopago` | Remoción (`3.6.1` → eliminado en frontend; **`payment-svc` NO se toca**, conserva `^3.6.1`) | Borrar `src/lib/mercadopago.ts`, quitar dep de `package.json` + lock, quitar `'mercadopago'` de `requiredDeps` en `scripts/qa-check.ts` | ~4 archivos, ~70-75 líneas totales (incluyendo lock y 1 línea de `qa-check.ts`) | **Muy bajo** (0 importadores, 0 bytes en bundle actual; `payment-svc` sigue con su SDK) | **`qa-seguridad` obligatorio** (dueño de `scripts/qa-check.ts`); **`pagos-plataforma`** informado (confirma que frontend nunca llama MP directo y que `payment-svc` conserva el SDK). No requiere tocar `payment-svc` así que el filtro de riesgo alto de pagos no se activa por runtime de cobros (aun así `qa-seguridad` valida `qa-check` verde). | **No** (requiere modificar `scripts/qa-check.ts`, explícitamente PROHIBIDO en este PR) |
| 3-alt | **Alternativa PR-M1b: bump MP `3.6.1 → 3.7.0`** (solo si se prefiere conservar el wrapper muerto) | `mercadopago` | `3.6.1 → 3.7.0` (y opcional alinear `payment-svc`) | Bump en lock/package.json + pruebas de pagos en sandbox | 1 línea pkg + ~5 líneas lock (si solo frontend; más si `payment-svc`) | **Medio-Alto si se toca `payment-svc`** (cambios en `MercadoPagoError.message`/`error` y tipo `ApiResponse.headers`) | **`pagos-plataforma` + pre-review independiente `qa-seguridad`** (riesgo alto MercadoPago en PLAN §3 Filtro 1); tests sandbox sin cobros reales | **No** (B2 explícito) |
| 4 | **PR-Z1 (futuro, solo cuando zod tenga patch/minor nuevo o major)**: `zod` ya está en `4.6.7` (latest hoy) | `zod` | `4.6.7` → futura `4.x` (hoy nada) | `npm update zod` (lock/rango) y gates; si algún día major, revisar 6 archivos listados en §3.3.F | Hoy: 0 archivos. Futuro patch/minor: pkg 0-1 línea + lock ~3 líneas. Futuro major: ~6 archivos, 20-50 líneas código + tests handler `wrap-key` | Hoy: **nulo**. Futura major: **Medio** (mensajes Zod en tests de login/forms + ruta `/wrap-key` de KEK si se toca su schema) | Futura major que toque `wrap-key`: `qa-seguridad` (KEK = riesgo alto si cambia comportamiento) + suites existentes | **No hay nada que hacer hoy** |

---

## 5. Métricas antes / después (Item 26)

Como en este PR **no se actualiza ni elimina ninguna dependencia** (entrega de inventario y plan verificado), las métricas de runtime después son idénticas a antes. Se incluyen además las **reducciones proyectadas** por cada PR futuro del plan (etiquetadas explícitamente como proyección/estimación, siguiendo la regla 4 del PLAN de honestidad de métricas).

| Métrica | Antes (base `0f8d639`) | Después en este PR (SHA final) | Δ en este PR | Proyección tras PRs futuros (estimado, no ejecutado) |
|---|---|---|---|---|
| Vulns prod en `@sentry/nextjs`, `mercadopago`, `zod` (`npm audit --omit=dev` + OSV) | **0** (`0` critical, `0` high, `0` moderate en las 3) | **0** | **0** | Sigue en **0** con las versiones recomendadas (`11.29.0`, remoción o `3.7.0`, `4.6.7`) |
| Vulns totales `frontend` `npm audit --omit=dev` | **2 high** (`exceljs`, `unzipper`), 0 critical, exit 1 | **2 high**, 0 critical, exit 1 | **0** | Sin cambio en estos PRs (las 2 high son de `exceljs`/`unzipper` → tratar aparte con override `unzipper@^0.12.5` B5 de qa-seguridad + `qa-seguridad` y tests de parser `.xlsx`) |
| Vulns totales `frontend` `npm audit` (incl. dev) | **26** (1 critical `cross-spawn` dev, 6 high [2 prod + 4 dev], 19 moderate dev), exit 1 | **26** (idéntico desglose) | **0** | PR-M1 no cambia dev audit (todas dev son jest/jsdom/cross-spawn/glob/semver — pertenecen al plan B6 de `qa-seguridad`, `npm audit fix` de lockfiles dev) |
| Sentry inicializado en servidor/edge con DSN | **Sí** (vía `src/instrumentation.ts` `register()`, sin `withSentryConfig`) | **Sí** (idéntico) | Sin cambio | Sigue inicializándose (PR-S1 mantiene `instrumentation.ts` limpio) |
| Sentry inicializado en navegador con `NEXT_PUBLIC_SENTRY_DSN` | **No** (0 chunks con `NEXT_PUBLIC_SENTRY_TRACES_SAMPLE_RATE`; `withSentryConfig` lanza TypeError tragado y además `sentry.client.config.ts` no corre en Turbopack) | **No** (idéntico; documentado con evidencia) | Sin cambio | **Sí → tras PR-S1** (`src/instrumentation-client.ts` nativo de Next 16 + `onRouterTransitionStart`) |
| Warnings de build de `next.config.js` relacionados con Sentry/Next | 2 warnings de `instrumentationHook` (siempre) + warning `[next.config] ... withSentryConfig is not a function` (solo si DSN presente) | Idénticos (2 con/sin DSN + 1 condicional) | Sin cambio | **0 warnings de Sentry/instrumentationHook tras PR-S1** (verificado en test de build de ese PR) |
| Chunk browser Sentry descargado en error boundaries sin DSN | **~492.8 KB raw / ~161.7 KB gzip** (chunk lazy `1fzft1n-j5jp8.js`; no en HTML inicial) | **Igual** (492,806 B raw / 161,700 B gzip) | **0 B** | **0 B de descarga en usuarios sin DSN tras PR-S1** (guard por `NEXT_PUBLIC_SENTRY_DSN` en `ErrorTracker`). Con DSN se descargará solo cuando ocurra un error (lazy) salvo que se importe estático en `instrumentation-client.ts` — nota: `instrumentation-client.ts` carga el SDK en el arranque de la app (chunk compartido de cliente), por lo que con DSN activo el coste pasa de "solo en errores" a "init temprano en cliente" (es el diseño estándar de Sentry para capturar errores de hidratación/navegación desde el inicio; si se quisiera diferir init habría que evaluar trade-off de cobertura). |
| Bundle frontend de `mercadopago` (bytes en `.next`) | **0 B** (0 chunks con `MercadoPagoConfig` en `.next/static` ni `.next/server`) | **0 B** | **0 B** | **0 B → 0 B** tras PR-M1 (mejora install size en ~**1.7 MiB** y elimina superficie de supply-chain, no tamaño de bundle) |
| Chunk Zod en bundle cliente | Chunk `2igi-pe7k6_g9.js` = **106,801 B raw / 30,806 B gzip** (incluido en scripts iniciales de `/login`) | **Igual** | **0 B** | Δ ~0 B en `4.x` (cambios menores si sube patch/minor; medir en el PR que lo haga) |
| Tamaño en disco de `node_modules` (las 3 áreas) | `@sentry` total ~**71.8 MiB** (`@sentry/nextjs` solo `9.6M`); `mercadopago` `1.7M`; `zod` `8.1M` | Idéntico | 0 | PR-M1 reduce ~**1.7 MiB** en `node_modules` de frontend; bump Sentry 11.29 promete menor install size por `perf: Ship package sources only once` (a medir en PR-S2) |

---

## 6. Brechas externas y coordinación entre bots

1. **`qa-seguridad`** (propietario de `frontend/scripts/qa-check.ts` y de QA de dependencias):
   - Para ejecutar **PR-M1** (eliminar `mercadopago` de frontend), se necesita que `qa-seguridad` retire `'mercadopago'` de `requiredDeps` en `frontend/scripts/qa-check.ts:89` (o autorice/coordine ese cambio en el mismo PR), porque `scripts/qa-check.ts` está fuera del alcance de `ux-frontend` y prohibido modificarlo en esta tarea.
   - Coordinar no duplicar trabajo de dependencias: los 2 high prod restantes (`exceljs`/`unzipper`) y los dev-only (`cross-spawn`, `jest`/`jsdom` etc.) ya están mapeados en los ítems B5/B6 del informe de `qa-seguridad` (Item 10), fuera de las 3 deps del Item 26.
   - Este PR es solo docs → **no requiere pre-review independiente de seguridad** (no toca pagos, RLS/auth, KEK, storage, webhooks ni lockfiles). Cuando se ejecuten **PR-S2** (bump Sentry), **PR-M1b** (si se eligiera bump de MP — entonces obligatoria por pagos) o una **major de `zod`** que toque `wrap-key` (KEK), corresponderá evaluar/solicitar pre-review de `qa-seguridad` según PLAN §3 Filtro 1.
2. **`pagos-plataforma`** (propietario de `payment-svc` y flujo de dinero):
   - Confirmar la decisión entre **PR-M1** (limpieza de código muerto en frontend, recomendada, sin tocar `payment-svc`) vs mantener/alinear `mercadopago` (`3.6.1` vs `3.7.0`) con `payment-svc`.
   - Contexto adicional detectado en solo lectura (no bloqueante para Item 26, útil para su Item de MercadoPago): en producción `frontend/vercel.json` solo define `NEXT_PUBLIC_API_URL=https://api-svc-ten.vercel.app` y no se observa `NEXT_PUBLIC_PAYMENT_SVC_URL` en ese archivo; `src/infrastructure/http/client.ts:3` cae a `NEXT_PUBLIC_API_URL` si falta `NEXT_PUBLIC_PAYMENT_SVC_URL`, y `api-svc/src` no tiene rutas `preferences` (grep sin resultados). Además PLAN §4 indica que `payment-svc` no está desplegado en producción. Es coherente con el hallazgo de topología de producción de `devops-release`/`cto` en PLAN §4 — lo dejamos referenciado para coordinación de pagos, **sin tocar nada de eso en este PR**.
3. **`devops-release`** (propietario de CI/Vercel/observabilidad):
   - Verificar la **versión de Node configurada en el proyecto Vercel `cobro-detector`** frente a `engines.node` de `@sentry/nextjs` (`>=20.19.0 <22.0.0 || >=22.12.0 <23.0.0 || >=23.2.0`, más estricta que Next 16 `>=20.9.0`). Relevante tanto hoy (`11.27.0`) como en PR-S2 (`11.29.0`).
   - Alinear **PR-S1** con su backlog de "Observabilidad mínima viable" (PLAN §5.6 línea 152: `SENTRY_DSN` en servicios y `@sentry` en frontend compatible con presupuesto de vulns) y saber si `SENTRY_DSN` / `NEXT_PUBLIC_SENTRY_DSN` están o no configuradas en producción Vercel (hoy, aunque estén configuradas, el navegador no inicializa Sentry por H1).
   - Warning de `turbopack.root` por múltiples lockfiles en el worktree (`package-lock.json` en raíz + `frontend/package-lock.json`): aparece en el build local de Next 16; informativo (ya existente en main), no modificado en este PR.

---

## 7. Reproducibilidad de los comandos de investigación usados

Todos ejecutados desde el worktree aislado (`frontend/` salvo indicación), sin tocar `/Users/eduardoviguera/orca/cobro-detector`:

```sh
# Versiones package.json / lock / instaladas
node -e 'const l=require("./package-lock.json"); for (const [k,v] of Object.entries(l.packages)) if (/(^|\/)node_modules\/(@sentry\/[^/]+|mercadopago|zod|next|react)$/.test(k)) console.log(k, v.version)'
npm ls @sentry/nextjs mercadopago zod @sentry/react
npm ls zod   # exit 0

# Imports y tests
grep -rnE "@sentry/|mercadopago|from ['\"]zod|require\(['\"]zod" --include='*.ts' --include='*.tsx' --include='*.js' . | grep -v node_modules
npm view @sentry/nextjs version peerDependencies engines --json
npm view mercadopago version peerDependencies engines --json
npm view zod version peerDependencies engines --json

# Auditoría
npm audit --omit=dev --json
npm audit --json
curl -s -X POST https://api.osv.dev/v1/query -H 'Content-Type: application/json' -d '{"package":{"name":"zod","ecosystem":"npm"},"version":"4.6.7"}'

# Exports y opciones de Sentry v11 en node_modules
node -e 'console.log(typeof require("@sentry/nextjs").withSentryConfig, typeof require("@sentry/nextjs/config").withSentryConfig)'
grep -rn --exclude='*.map' "disableServerWebpackPlugin\|disableClientWebpackPlugin\|disableLogger\b" node_modules/@sentry/nextjs/build/
grep -rn --exclude='*.map' "sentry.client.config" node_modules/next/dist/

# Release notes oficiales (breaking changes y cambios)
gh api 'repos/getsentry/sentry-javascript/releases?per_page=40' --jq '.[] | select(.tag_name=="11.28.0" or .tag_name=="11.29.0") | .tag_name + "\n" + .body'
gh api 'repos/mercadopago/sdk-nodejs/releases?per_page=5' --jq '.[] | .tag_name + "\n" + .body'
```

Los resultados de los **7 gates obligatorios** (`npm ci`, `npm run typecheck:ci`, `npm test`, `npm run lint`, `npm run build` con env Supabase dummy, `npm run audit:funnel-events`, `npm audit --omit=dev`) ejecutados sobre el **commit final del PR** se reportan con SHA exacto (`git rev-parse HEAD`), conteos `pass/fail/skipped` y códigos de salida en el **body del PR** y en `worker_done` (no se duplican aquí para no introducir un commit posterior que invalide el SHA probado).
