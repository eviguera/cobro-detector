# Backup / PITR Procedure (cobro-detector)

## Objetivo
Documentar el procedimiento de backup y Point-In-Time Recovery (PITR) para la base de datos Supabase, complementando las migraciones append-only y la retención programada.

## Precondiciones
- `DATABASE_URL` disponible (solo operadores con acceso de owner).
- `supabase` CLI o `psql` instalado en el host de operaciones.
- Ventana de mantenimiento coordinada con el deploy (ver `scripts/PROD-WINDOW-CHECKLIST.md`).

## Backup lógico (pg_dump)
```sh
pg_dump "$DATABASE_URL" \
  --format=custom \
  --no-owner --no-privileges \
  --file="backup_$(date +%Y%m%d_%H%M%S).dump"
```
- Incluir esquemas `public` e `internal`.
- No incluir `auth`/`storage` si se usa Supabase managed (respaldados por la plataforma).

## PITR (Supabase)
1. Dashboard → Database → Backups → Point in Time Recovery.
2. Seleccionar timestamp anterior al incidente (UTC).
3. Restaurar a un proyecto nuevo (recomendado) o sobrescribir (solo con confirmación del owner).
4. Verificar con `scripts/verify-db-hardening.sql` y smoke de dinero (charge/refund).

## Retención de tablas append-only
- `events`, `api_logs`, `payment_events`, `analyses.raw_data`.
- Limpieza automática: `cleanup_old_api_logs()` (diaria 03:00) y `cleanup_append_only_tables(90)` (diaria 03:30) vía pg_cron si está disponible.
- Retención por defecto: 90 días. Ajustar con `SELECT public.cleanup_append_only_tables(N);`.

## Rollback de migración
- No existen scripts DOWN. Para revertir, restaurar desde backup/PITR.
- Antes de aplicar migración en prod: backup + verificación read-only con `scripts/verify-db-hardening.sql`.

## Verificación post-restore
```sh
psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -f scripts/verify-db-hardening.sql
```
