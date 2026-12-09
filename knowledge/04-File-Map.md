# File Map

## Frontend (`frontend/`)
| Path | Propósito |
|---|---|
| `src/app/` | Rutas Next.js (App Router) |
| `src/components/` | Componentes React (UI, analysis, etc.) |
| `src/lib/supabase/` | Clientes Supabase (server, client, middleware, db.ts) |
| `src/lib/services/` | Servicios de negocio (credit, analysis) |
| `src/domain/` | Entidades y tipos de dominio |
| `src/application/` | Casos de uso |
| `src/infrastructure/` | Adapters HTTP, storage, Supabase |
| `src/types/database.types.ts` | Tipos generados de Supabase |
| `next.config.js` | Config Next.js (conditional Sentry) |
| `AGENTS.md` | Instrucciones específicas de frontend |

## Microservicios (`*-svc/`)
| Servicio | Puerto | Rol |
|---|---|---|
| analysis-svc | 3001 | Análisis de cartolas + worker Redis + IA Groq |
| payment-svc | 3002 | MercadoPago, webhooks, créditos |
| notification-svc | 3003 | Notificaciones, claim reminders |
| api-svc | 3004 | API keys, verificación |
| admin-svc | 3005 | Panel admin, métricas |

## DB (`supabase/`, `frontend/supabase/`)
| Path | Propósito |
|---|---|
| `supabase/migrations/*.sql` | Historial de migraciones (orden por nombre) |
| `frontend/supabase/schema.sql` | Fresh install (1384 líneas, incluye grants + RPCs paywall) |
| `frontend/supabase/config.toml` | Config Supabase local |
| `scripts/apply-prod-migration.sh` | Aplicar migraciones en prod |
| `scripts/verify-db-hardening.sql` | Verificación post-aplicación |
| `scripts/backfill-wrap-analysis-keys.mjs` | Backfill KEK |

## Scripts (`scripts/`)
| Path | Propósito |
|---|---|
| `scripts/qa-check.ts` | Verifica rutas, tipos, dependencias |
| `scripts/load/k6-300-*.js` | Tests de carga (ejecutar con Docker) |
| `scripts/rembg-remove-bg.sh` | Utilidad de imágenes |

## Agentes (`.opencode/agents/`)
- `code-reviewer.md`, `security-auditor.md`, `test-engineer.md` (genéricos)
- `area-frontend.md`, `area-backend.md`, `area-database.md`, `area-devops.md` (por área)

Ver [[02-Architecture]], [[04-File-Map]].
