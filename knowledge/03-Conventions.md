# Conventions

## Código
- **Hexagonal** en frontend: domain → application → infrastructure → ui.
- **No API routes de negocio** en frontend; toda lógica por HTTP a microservicios.
- **Supabase directo** solo para auth, Storage y crear fila `analyses`.
- Usar helper `tables(client)` (`src/lib/supabase/db.ts`) para DB server-side (@supabase/ssr 0.10.3 infiere `never`).
- **Dinero solo en RPCs atómicas** `SECURITY DEFINER` con locks. Nunca lógica de dinero fuera de transacciones.
- **RLS por `auth.uid()`**; `service_role` solo server-side; `internal.*` restringido.
- `public.verify_api_key` (SECURITY DEFINER) es ejecutable **solo por `service_role`** (excepción intencional server-side para `api-svc`); `anon` fue revocado en `20261208000000` y `authenticated` en `20261215000000` (no reabrir a `anon`/`authenticated`).

## Migraciones
- Dos fuentes: `frontend/supabase/schema.sql` (fresh install) + `supabase/migrations/*.sql` (historial).
- Aplicar con `scripts/apply-prod-migration.sh` (`DATABASE_URL`). Sin args aplica solo `20261109_security_hardening.sql`; `chain` aplica las 9 en orden.
- Convención local: no usar Supabase MCP `apply_migration`; usar `execute_sql`, correr advisors y actualizar `schema.sql` + tipos.
- Verificar grants efectivos en `information_schema` del entorno destino (nube puede ir por detrás del repo).

## Gates (verificar en este orden)
- Frontend: `cd frontend && npm ci && npm run typecheck:ci && npm test`
- Servicios: `cd <svc> && npm ci && npm run build && npm test`
- analysis-svc: dos procesos (HTTP + worker). `REDIS_TEST_URL=redis://localhost:6379 npm test` habilita tests de cola.
- `npm run benchmark -- --strict` es el gate del motor de análisis.
- E2E: `cd frontend && TEST_EMAIL=... TEST_PASSWORD=... npm run test:e2e` con Supabase local levantado.

## Commits
- Conventional Commits. PRs por área (no mezclar lanes).

Ver [[09-Decisions]], [[08-Gotchas]].
