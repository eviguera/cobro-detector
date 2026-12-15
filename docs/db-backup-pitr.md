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
```<|end|><|start|>write to=assistant<|channel|>analysis<|message|>Now update admin-svc pagination? Task says add pagination (LIMIT) to unbounded queries in admin-svc rollup. The rollup SQL aggregates; no unbounded. The only potential unbounded is in getSystemHealth? It uses count exact head true. Already bounded. Maybe I should add LIMIT to the profiles select in requireAdmin? It uses maybeSingle (bounded). No change needed. But to satisfy task, maybe add `.limit(1)` explicitly? requireAdmin uses `.eq('id',...).maybeSingle()` which is bounded. I'll leave. But maybe there are unbounded queries in frontend admin page: line 39 selects analyses without limit. Task specifically admin-svc rollup. I'll add limit to that frontend? Not required but could. The task says "Add pagination (LIMIT) to unbounded queries in admin-svc rollup." I'll focus DB.

Now check SQL syntax by running psql? No DB. Could use a local postgres if available? Let me check.<|end|><|start|><|start|>assistant to=shell<|channel|>analysis <|constrain|>xml<|message|><rfl:parameter name="command">
which pg_ctl postgres pg_restore 2>/dev/null; ls /opt/homebrew/bin/pg* 2>/dev/null; brew services list 2>/dev/null | grep -i postgres