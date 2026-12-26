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
Política completa y justificada (desde `20261225000000_retencion_crecimiento_acotado.sql`):
ver **`docs/runbooks/retencion-datos.md`**.

Resumen operativo:
- `api_logs`: `cleanup_old_api_logs()` (>30 días, lotes acotados) diaria `15 3 * * *` (GMT/UTC) vía `pg_cron` si está disponible.
- `cleanup-append-only-tables` (`45 3 * * *` GMT/UTC) llama a `cleanup_append_only_tables(90)` (wrapper seguro):
  - **Nunca borra `payment_events`** (evidencia contable/fiscal e idempotencia de webhooks).
  - **`events`**: 16 tipos KPI/revenue protegidos nunca se borran; no-KPI se archivan antes en `internal.events_archive` (180 días mínimo en caliente, archivo frío hasta 730 días desde el evento).
  - **`analyses.raw_data`**: nunca pone `raw_data` en `NULL` ni borra análisis; solo compacta `completed` con >=365 días tras archivar el array completo en `internal.analyses_raw_data_archive` y conservar las transacciones de cada hallazgo.
- Previsualización sin escribir (dry-run): `SELECT public.run_retention_maintenance(p_dry_run => true);` (como `service_role` o `postgres`).

## Rollback de migración
- Para cambios de retención (`20261225000000`), el rollback inmediato y no destructivo es pausar jobs (`SELECT cron.unschedule('cleanup-append-only-tables'); SELECT cron.unschedule('cleanup-old-api-logs');` — solo si existen) y restaurar `raw_data` compactado con `public.restore_analysis_raw_data(uuid)` o `events` archivados desde `internal.events_archive` (SQL exacto en `docs/runbooks/retencion-datos.md` §7). No revertir a la versión de `20261215` porque reintroduce borrado de `payment_events` a 90 días.
- Para otros cambios estructurales destructivos: restaurar desde backup/PITR.
- Antes de aplicar migración en prod: backup + verificación read-only con `scripts/verify-db-hardening.sql`.

## Verificación post-restore
```sh
psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -f scripts/verify-db-hardening.sql
```
