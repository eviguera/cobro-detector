# AGENTS.md (root)

Monorepo: `frontend/` (Next.js 14, Vercel Root Directory = `frontend`), microservicios Fastify `analysis-svc/ payment-svc/ notification-svc/ api-svc/ admin-svc/`, `supabase/` (migraciones), `scripts/`. La raíz solo tiene `devDep supabase`: no hay app ni build en raíz; instalar/compilar/testear **por paquete**.

## Comandos y gates (verificar siempre en este orden)
- Frontend: `cd frontend && npm ci && npm run typecheck:ci && npm test`. `typecheck:ci` = `tsc --noEmit -p tsconfig.check.json` es el gate estable: `next dev/build` puede reinsertar `.next/types/**/*.ts` en `tsconfig.json` y romper un `tsc` paralelo. `typescript.ignoreBuildErrors: false` en `next.config.js` (frontend/AGENTS.md dice `true`: **obsoleto**). `distDir = NEXT_DIST_DIR || '.next'`: usa un distDir distinto para un segundo dev/build.
- Servicios: en cada `<svc>/`, `npm ci && npm run build && npm test`. `analysis-svc` son **dos procesos** (HTTP `dist/index.js`, worker `dist/worker.js` → `dev:worker`/`start:worker`); `REDIS_TEST_URL=redis://localhost:6379 npm test` habilita los tests de integración de cola (sin Redis se omiten); `npm run benchmark -- --strict` es el gate del motor de análisis.
- E2E: `cd frontend && TEST_EMAIL=... TEST_PASSWORD=... npm run test:e2e` con Supabase local levantado; Playwright arranca `next dev` por sí mismo. CI: Node 22 y `ubuntu-24.04` (Playwright no instala deps en 26.04), dummy `NEXT_PUBLIC_SUPABASE_*` obligatorios para que rendericen las páginas públicas.
- `npx ts-node scripts/qa-check.ts` verifica rutas `/api/storage/*`, tipos y dependencias (corregido 2026-11-23; antes checkeaba 9 routes eliminadas y daba 12 fallos falsos).
- Carga: `scripts/load/k6-300-*.js` se ejecutan con `docker run ... grafana/k6` (no hay k6 local); la variante autenticada necesita Supabase local + `TEST_*`.
- Local: Supabase corre en host (`supabase start`, el compose lo mapea por `host.docker.internal`), servicios+Redis en `docker-compose.yml`, frontend aparte. Health `:3001-:3005/health`, Supabase `:54321`. `CORS_ORIGINS` es obligatorio en prod (los servicios no arrancan sin él).

## Arquitectura no obvia
- No hay API routes de negocio en el frontend: toda la lógica va por HTTP a microservicios. Supabase directo solo para auth, Storage y crear la fila de `analyses`. Hexagonal: `src/domain|application|infrastructure/{http,adapters}|ui`. Usa el helper `tables(client)` (`src/lib/supabase/db.ts`) para DB server-side (@supabase/ssr 0.10.3 infiere `never`).
- Storage: drivers `supabase` (default) | `s3`; la verdad es `analyses.storage_driver`, ruta `${userId}/${ts}-${safe}.enc`. SDK de AWS es **solo servidor**. La KEK `ANALYSIS_KEY_ENCRYPTION_KEY` debe ser la **misma** en frontend server y analysis-svc; sin ella las filas envueltas no descifran (backfill: `scripts/backfill-wrap-analysis-keys.mjs`).
- Cola Redis: worker separado, claim/ack con Lua, DLQ, reaper y SIGTERM. Fallos de negocio son terminales + reembolso; solo los transitorios reintentan. IA (Groq) es opcional: un fallo no debe tumbar el análisis.
- Deploy: Vercel `cobro-detector`, Root Directory `frontend`; `vercel.json` de raíz es simple (build/install/framework/outputDirectory). No reintroducir `rootDirectory`.

## Base de datos (ver skill `cobro-detector-db`)
- **Dos fuentes, mismo estado final desde 2026-11-23**: `frontend/supabase/schema.sql` (fresh installs, ya incluye grants por columna y las RPCs de paywall) + `supabase/migrations/*.sql` (historial, orden por nombre). Aun así, verifica siempre los grants efectivos en `information_schema` del entorno destino: la nube puede ir por detrás del repo.
- `scripts/apply-prod-migration.sh` necesita `DATABASE_URL`; sin args aplica solo `20261109_security_hardening.sql`, y `chain` aplica las 9 migraciones en orden (corregido 2026-11-23; antes se detenía en `20261113110000`). Cloud documentada por detrás del repo (`SECURITY.md`); la migración paywall es breaking → ventana coordinada con el deploy.
- Convención local: no usar Supabase MCP `apply_migration` para cambios iterativos; usar `execute_sql`, correr advisors y actualizar `schema.sql` + tipos. Dinero solo en RPCs atómicas/`SECURITY DEFINER` con locks; `internal.*` restringido; `public.verify_api_key` ejecutable por `anon` es **intencional** (no "corregir"). RLS por `auth.uid()`; `service_role` solo server-side.
- `api_logs` **sí** tiene RLS en el repo (verificar en prod). `product_events` ya tiene `security_invoker=true` desde `20261123000000` — si un entorno no aplicó esa migración, la vista salta el RLS de `events` (confirmado en local con lectura cross-tenant e INSERT forjado). Usar `events` como tabla canónica.
- Tablas append-only (`events`, `api_logs`, `payment_events`, `analyses.raw_data`) crecen sin retención/particionado; `cleanup_old_api_logs()` existe pero no está programado. Evita lógica de dinero fuera de transacciones.

## Agentes, skills y referencias
- `opencode.json` (raíz): comandos `/review` `/audit` `/test` → subagentes `.opencode/agents/{code-reviewer,security-auditor,test-engineer}.md`; skills en `.agents/skills` + `frontend/.agents/skills`. `frontend/opencode.json` agrega plugin `superpowers` y MCP de Playwright. Carga skills por id: `cobro-detector-db`, `supabase-postgres-best-practices`, `security-and-hardening`, `supabase`.
- Delegar DB/seguridad a subagentes especialistas, pero **verificar su evidencia contra SQL/config ejecutable**: el drift docs↔código es endémico en este repo.
- No duplicar: `frontend/AGENTS.md` (UI; algunos quirks obsoletos — contrastar con código), `SECURITY.md` (orden de migraciones/rotación), skill DB, `frontend/docs/superpowers/specs/*`, `.opencode/{stack.md,todo.md}`, `docs/INCUBADORA_ESTRATEGIA.md`.
