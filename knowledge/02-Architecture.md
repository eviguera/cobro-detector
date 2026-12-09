# Architecture

## Monorepo layout
```
cobro-detector/
├── frontend/          # Next.js 14 (Vercel Root Dir)
├── analysis-svc/      # Fastify: análisis + worker Redis
├── payment-svc/       # Fastify: MercadoPago, webhooks
├── notification-svc/  # Fastify: notificaciones
├── api-svc/           # Fastify: API keys, verify_api_key
├── admin-svc/         # Fastify: panel admin
├── supabase/          # Migraciones SQL
├── scripts/           # QA, carga (k6), backfill
├── frontend/supabase/ # schema.sql (fresh install) + config.toml
└── knowledge/         # Este vault (2do cerebro)
```

## Flujo principal
1. Usuario sube cartola → frontend crea fila en `analyses` (Supabase directo, auth).
2. Frontend envía a analysis-svc (HTTP) con JWT.
3. analysis-svc encola job en Redis; worker procesa (parse, detect anomalies, IA opcional).
4. Worker escribe resultados en `analyses`/`anomalies` (service_role).
5. Frontend consulta `get_analysis_report` RPC (solo status=completed).
6. Pagos: MercadoPago webhook → payment-svc → RPC `confirm_order_paid` (CAS + crédito).

## Hexagonal (frontend)
`src/domain | application | infrastructure/{http,adapters} | ui`. Toda lógica va por HTTP a microservicios. Supabase directo solo para auth, Storage y crear fila `analyses`.

## Storage
Drivers: `supabase` (default) | `s3`. Verdad en `analyses.storage_driver`. Ruta `${userId}/${ts}-${safe}.enc`. KEK `ANALYSIS_KEY_ENCRYPTION_KEY` debe ser la misma en frontend server y analysis-svc.

Ver [[05-Database]], [[06-Services]].
