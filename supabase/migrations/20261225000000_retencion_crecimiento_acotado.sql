-- =============================================
-- Retención y crecimiento acotado — 2026-12-25 (Item 28, datos-supabase)
--
-- Política por tabla (sin borrar evidencia contable/legal ni romper RLS):
--   * payment_events : NUNCA se borra ni se actualiza por retención. Conserva
--     evidencia de webhooks MercadoPago (auditoría fiscal/contable conservadora
--     a años vista) y el dedup durable de `is_payment_event_processed`
--     (payment-svc/src/application/process-webhook.use-case.ts:54).
--     Corrige el riesgo de 20261215000000 que borraba processed_at < 90 días.
--   * api_logs       : cleanup_old_api_logs() (>30 días, lotes acotados) se
--     programa de forma idempotente en pg_cron si está disponible (03:15 UTC).
--     Fallback externo con CRON_SECRET queda documentado en runbook (no se
--     inventa endpoint HTTP sin acuerdo con pagos-plataforma).
--   * events         : retención por niveles con archivo frío previo.
--     - Los 16 tipos KPI/revenue/legado del embudo (funnel-events.catalog.json)
--       y en particular los 3 eventos North-star (`report_downloaded`,
--       `claim_letter_generated`, `claim_marked`, leídos all-time por admin-svc
--       para la PRIMERA acción mensual) NUNCA se eliminan de public.events:
--       borrarlos reescribiría los meses históricos de North-star.
--     - Eventos NO KPI: ventana caliente mínima 180 días (default 180); luego se
--       copian íntegros a internal.events_archive y solo se eliminan de
--       public.events si están confirmados en el archivo (misma transacción,
--       lotes con SKIP LOCKED). El archivo frío se conserva hasta que el evento
--       cumpla 730 días de antigüedad (retención total acotada 730 días).
--     - No se particiona `events` in-place: requeriría reescritura con lock
--       ACCESS EXCLUSIVE y PK compuesta (id, created_at) breaking para la PK
--       actual (id) y la vista `product_events`. Archivo frío es expand-only.
--   * analyses.raw_data : NUNCA se borra la fila de `analyses`, ni `anomalies`
--     (tabla ni JSONB), ni `ai_summary`. Solo para `status='completed'` con
--     >=365 días (piso duro 365) y arrays de >50 elementos no compactados antes:
--     1) archiva el array COMPLETO en internal.analyses_raw_data_archive;
--     2) compacta `raw_data` caliente dejando únicamente las transacciones
--        referenciadas por hallazgos (transaction_refs / transactionRefs), que
--        son las que usa la carta/reporte para evidenciar cada cobro.
--     - `awaiting_payment` / `pending` / `processing` nunca se compactan (el
--       usuario aún debe poder desbloquear y ver el 100% del reporte).
--     - Reversible con public.restore_analysis_raw_data(uuid) (service_role).
--     - Copia fría conservada 5 años tras archivado (>=6 años totales desde la
--       creación del análisis) antes de purgar solo la copia fría.
--
-- Seguridad:
--   - Tablas de archivo en schema `internal` (NO expuesto por PostgREST), con RLS
--     habilitada, sin policies para roles de usuario y sin privilegios de tabla
--     para PUBLIC/anon/authenticated/service_role (acceso solo vía RPCs
--     SECURITY DEFINER restringidas a service_role, con search_path='').
--   - EXECUTE revocado a PUBLIC/anon/authenticated en todas las funciones de
--     mantenimiento; otorgado únicamente a service_role (pg_cron corre como
--     postgres owner). cleanup_old_api_logs() mantiene SECURITY INVOKER y
--     firma sin argumentos (contrato de verify-rls-cross-tenant.sql).
--
-- Aplicar con:
--   DATABASE_URL="postgresql://..." ./scripts/apply-prod-migration.sh 20261225000000_retencion_crecimiento_acotado.sql
-- Idempotente: se puede re-ejecutar (IF NOT EXISTS, CREATE OR REPLACE, DO guardado).
-- NO envolver este archivo en una tx externa (CREATE INDEX CONCURRENTLY va tras COMMIT).
-- =============================================

BEGIN;

CREATE SCHEMA IF NOT EXISTS internal;

-- ---------------------------------------------------------------
-- 1) Tablas frías de archivo en schema no expuesto `internal`.
--    Sin FK en events_archive.user_id para no bloquear borrados de cuenta;
--    purga por user_id documentada en runbook para ejercicio de borrado.
-- ---------------------------------------------------------------
CREATE TABLE IF NOT EXISTS internal.events_archive (
  id UUID PRIMARY KEY,
  user_id UUID NULL,
  event_type TEXT NOT NULL,
  metadata JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at TIMESTAMPTZ NOT NULL,
  archived_at TIMESTAMPTZ NOT NULL DEFAULT pg_catalog.now()
);

CREATE INDEX IF NOT EXISTS events_archive_created_at_idx
  ON internal.events_archive (created_at);

CREATE TABLE IF NOT EXISTS internal.analyses_raw_data_archive (
  analysis_id UUID PRIMARY KEY REFERENCES public.analyses(id) ON DELETE CASCADE,
  user_id UUID NULL,
  raw_data JSONB NOT NULL,
  original_bytes BIGINT NOT NULL,
  original_count INTEGER NOT NULL,
  retained_count INTEGER NOT NULL,
  archived_at TIMESTAMPTZ NOT NULL DEFAULT pg_catalog.now()
);

CREATE INDEX IF NOT EXISTS analyses_raw_data_archive_archived_at_idx
  ON internal.analyses_raw_data_archive (archived_at);

ALTER TABLE internal.events_archive ENABLE ROW LEVEL SECURITY;
ALTER TABLE internal.analyses_raw_data_archive ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON internal.events_archive FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON internal.analyses_raw_data_archive FROM PUBLIC, anon, authenticated, service_role;

-- ---------------------------------------------------------------
-- 2) cleanup_old_api_logs(): misma firma `()` y retorno void, SECURITY INVOKER,
--    search_path='' y borrado por lotes (máx. 10 lotes x 5.000 = 50.000/día).
-- ---------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.cleanup_old_api_logs()
RETURNS void
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = ''
AS $$
DECLARE
  v_deleted BIGINT;
BEGIN
  FOR i IN 1..10 LOOP
    WITH batch AS (
      SELECT l.id
        FROM public.api_logs l
       WHERE l.created_at < pg_catalog.now() - INTERVAL '30 days'
       ORDER BY l.created_at
       LIMIT 5000
       FOR UPDATE SKIP LOCKED
    )
    DELETE FROM public.api_logs l
     USING batch b
     WHERE l.id = b.id;
    GET DIAGNOSTICS v_deleted = ROW_COUNT;
    EXIT WHEN v_deleted = 0;
  END LOOP;
END;
$$;

REVOKE EXECUTE ON FUNCTION public.cleanup_old_api_logs() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.cleanup_old_api_logs() TO service_role;

-- ---------------------------------------------------------------
-- 3) Motor de retención parametrizado con pisos duros de seguridad.
--    Nunca borra evidencia contable (payment_events). Todos los borrados de
--    events están precedidos en la misma transacción por su copia en archivo.
-- ---------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.run_retention_maintenance(
  p_api_logs_days INTEGER DEFAULT 30,
  p_events_hot_days INTEGER DEFAULT 180,
  p_events_archive_days INTEGER DEFAULT 730,
  p_raw_data_hot_days INTEGER DEFAULT 365,
  p_raw_data_archive_keep_days INTEGER DEFAULT 1825,
  p_batch_size INTEGER DEFAULT 5000,
  p_max_batches INTEGER DEFAULT 10,
  p_dry_run BOOLEAN DEFAULT false
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  -- Pisos duros: un caller con service_role no puede acortar ventanas bajo estos
  -- mínimos por accidente (el wrapper histórico pasa 90 días por defecto).
  v_api_logs_days INTEGER := GREATEST(COALESCE(p_api_logs_days, 30), 30);
  v_events_hot_days INTEGER := GREATEST(COALESCE(p_events_hot_days, 180), 180);
  v_events_archive_days INTEGER;
  v_raw_data_hot_days INTEGER := GREATEST(COALESCE(p_raw_data_hot_days, 365), 365);
  v_raw_data_archive_keep_days INTEGER := GREATEST(COALESCE(p_raw_data_archive_keep_days, 1825), 365);
  v_batch_size INTEGER := LEAST(GREATEST(COALESCE(p_batch_size, 5000), 1), 50000);
  v_max_batches INTEGER := LEAST(GREATEST(COALESCE(p_max_batches, 10), 1), 100);
  v_raw_batch_size INTEGER;
  v_dry_run BOOLEAN := COALESCE(p_dry_run, false);

  v_api_logs_cutoff TIMESTAMPTZ;
  v_events_cutoff TIMESTAMPTZ;
  v_events_archive_cutoff TIMESTAMPTZ;
  v_raw_data_cutoff TIMESTAMPTZ;
  v_raw_data_archive_cutoff TIMESTAMPTZ;

  -- 11 KPIs de funnel-events.catalog.json + 5 legacyAliases. Incluye los 3
  -- eventos de acción North-star que admin-svc lee all-time en public.events.
  v_protected_types CONSTANT TEXT[] := ARRAY[
    'signup', 'upload', 'analysis_started', 'analysis_completed', 'analysis_failed',
    'report_viewed', 'report_downloaded', 'claim_letter_generated', 'payment_succeeded',
    'credits_purchased', 'claim_marked',
    'claim_status_changed', 'payment_success', 'payment_received', 'credit_purchased',
    'user_registered'
  ];

  v_api_logs BIGINT := 0;
  v_events BIGINT := 0;
  v_events_archive_purged BIGINT := 0;
  v_raw_data_compacted BIGINT := 0;
  v_raw_data_archive_purged BIGINT := 0;
  v_raw_bytes_archived BIGINT := 0;
  v_n BIGINT := 0;
  v_bytes_batch BIGINT := 0;
BEGIN
  -- El archivo total de eventos nunca es menor que la ventana caliente ni 730 d.
  v_events_archive_days := GREATEST(COALESCE(p_events_archive_days, 730), v_events_hot_days, 730);
  v_raw_batch_size := LEAST(v_batch_size, 500);

  v_api_logs_cutoff := pg_catalog.now() - pg_catalog.make_interval(0, 0, 0, v_api_logs_days);
  v_events_cutoff := pg_catalog.now() - pg_catalog.make_interval(0, 0, 0, v_events_hot_days);
  v_events_archive_cutoff := pg_catalog.now() - pg_catalog.make_interval(0, 0, 0, v_events_archive_days);
  v_raw_data_cutoff := pg_catalog.now() - pg_catalog.make_interval(0, 0, 0, v_raw_data_hot_days);
  v_raw_data_archive_cutoff := pg_catalog.now() - pg_catalog.make_interval(0, 0, 0, v_raw_data_archive_keep_days);

  IF v_dry_run THEN
    SELECT pg_catalog.count(*) INTO v_api_logs
      FROM public.api_logs l
     WHERE l.created_at < v_api_logs_cutoff;

    SELECT pg_catalog.count(*) INTO v_events
      FROM public.events e
     WHERE e.created_at < v_events_cutoff
       AND e.event_type <> ALL (v_protected_types);

    SELECT pg_catalog.count(*) INTO v_events_archive_purged
      FROM internal.events_archive a
     WHERE a.created_at < v_events_archive_cutoff;

    SELECT pg_catalog.count(*), COALESCE(pg_catalog.sum(pg_catalog.pg_column_size(a.raw_data)), 0)
      INTO v_raw_data_compacted, v_raw_bytes_archived
      FROM public.analyses a
     WHERE a.status = 'completed'
       AND a.created_at < v_raw_data_cutoff
       AND a.raw_data IS NOT NULL
       AND pg_catalog.jsonb_typeof(a.raw_data) = 'array'
       AND pg_catalog.jsonb_array_length(a.raw_data) > 50
       AND NOT EXISTS (
         SELECT 1 FROM internal.analyses_raw_data_archive ar
          WHERE ar.analysis_id = a.id
       );

    SELECT pg_catalog.count(*) INTO v_raw_data_archive_purged
      FROM internal.analyses_raw_data_archive ar
     WHERE ar.archived_at < v_raw_data_archive_cutoff;

    RETURN pg_catalog.jsonb_build_object(
      'dry_run', true,
      'api_logs', v_api_logs,
      'events', v_events,
      'payment_events', 0,
      'payment_events_policy', 'indefinite_no_delete',
      'raw_data_nulled', 0,
      'raw_data_compacted', v_raw_data_compacted,
      'raw_data_bytes_archived', v_raw_bytes_archived,
      'events_archive_purged', v_events_archive_purged,
      'raw_data_archive_purged', v_raw_data_archive_purged,
      'cutoff', v_api_logs_cutoff,
      'cutoffs', pg_catalog.jsonb_build_object(
        'api_logs', v_api_logs_cutoff,
        'events_hot', v_events_cutoff,
        'events_archive', v_events_archive_cutoff,
        'raw_data_hot', v_raw_data_cutoff,
        'raw_data_archive_keep', v_raw_data_archive_cutoff
      ),
      'retention_days_effective', pg_catalog.jsonb_build_object(
        'api_logs', v_api_logs_days,
        'events_hot', v_events_hot_days,
        'events_total_max', v_events_archive_days,
        'raw_data_hot', v_raw_data_hot_days,
        'raw_data_archive_keep_after_compact', v_raw_data_archive_keep_days,
        'payment_events', 'indefinite'
      )
    );
  END IF;

  -- api_logs: borrado operativo acotado (nunca toca tablas contables).
  FOR i IN 1..v_max_batches LOOP
    DELETE FROM public.api_logs l
     USING (
       SELECT l2.id FROM public.api_logs l2
        WHERE l2.created_at < v_api_logs_cutoff
        ORDER BY l2.created_at
        LIMIT v_batch_size
        FOR UPDATE SKIP LOCKED
     ) b
     WHERE l.id = b.id;
    GET DIAGNOSTICS v_n = ROW_COUNT;
    v_api_logs := v_api_logs + v_n;
    EXIT WHEN v_n = 0;
  END LOOP;

  -- events (solo NO KPI): 1) archivar íntegro; 2) borrar solo lo confirmado en archivo.
  -- Dos sentencias separadas para que el DELETE vea lo insertado por el INSERT.
  FOR i IN 1..v_max_batches LOOP
    INSERT INTO internal.events_archive (id, user_id, event_type, metadata, created_at)
    SELECT e.id, e.user_id, e.event_type, COALESCE(e.metadata, '{}'::jsonb), e.created_at
      FROM public.events e
     WHERE e.created_at < v_events_cutoff
       AND e.event_type <> ALL (v_protected_types)
       AND NOT EXISTS (
         SELECT 1 FROM internal.events_archive a WHERE a.id = e.id
       )
     ORDER BY e.created_at
     LIMIT v_batch_size
    ON CONFLICT (id) DO NOTHING;

    DELETE FROM public.events e
     USING (
       SELECT e2.id
         FROM public.events e2
         JOIN internal.events_archive a ON a.id = e2.id
        WHERE e2.created_at < v_events_cutoff
          AND e2.event_type <> ALL (v_protected_types)
        ORDER BY e2.created_at
        LIMIT v_batch_size
        FOR UPDATE SKIP LOCKED
     ) d
     WHERE e.id = d.id;

    GET DIAGNOSTICS v_n = ROW_COUNT;
    v_events := v_events + v_n;
    EXIT WHEN v_n = 0;
  END LOOP;

  -- Purgar archivo frío de eventos NO KPI solo cuando el evento original supera
  -- la retención total (default 730 días; ya pasó >=180 d en caliente).
  FOR i IN 1..v_max_batches LOOP
    DELETE FROM internal.events_archive a
     USING (
       SELECT a2.id FROM internal.events_archive a2
        WHERE a2.created_at < v_events_archive_cutoff
        ORDER BY a2.created_at
        LIMIT v_batch_size
        FOR UPDATE SKIP LOCKED
     ) b
     WHERE a.id = b.id;
    GET DIAGNOSTICS v_n = ROW_COUNT;
    v_events_archive_purged := v_events_archive_purged + v_n;
    EXIT WHEN v_n = 0;
  END LOOP;

  -- analyses.raw_data: archivar array completo + compactar hot a transacciones
  -- referenciadas por hallazgos. Idempotente por analysis_id (PK en archivo) y
  -- por IS DISTINCT FROM (nunca recompacta ni pisa contenido ya compactado).
  FOR i IN 1..v_max_batches LOOP
    WITH target AS (
      SELECT a.id, a.user_id, a.raw_data, a.anomalies AS anomalies_json
        FROM public.analyses a
       WHERE a.status = 'completed'
         AND a.created_at < v_raw_data_cutoff
         AND a.raw_data IS NOT NULL
         AND pg_catalog.jsonb_typeof(a.raw_data) = 'array'
         AND pg_catalog.jsonb_array_length(a.raw_data) > 50
         AND NOT EXISTS (
           SELECT 1 FROM internal.analyses_raw_data_archive ar
            WHERE ar.analysis_id = a.id
         )
       ORDER BY a.created_at
       LIMIT v_raw_batch_size
       FOR UPDATE SKIP LOCKED
    ),
    refs AS (
      -- public.anomalies.transaction_refs (JSONB array de strings)
      SELECT t.id AS analysis_id, u.value #>> '{}' AS ref
        FROM target t
        JOIN public.anomalies an ON an.analysis_id = t.id,
        LATERAL pg_catalog.jsonb_array_elements(
          CASE WHEN pg_catalog.jsonb_typeof(an.transaction_refs) = 'array'
               THEN an.transaction_refs ELSE '[]'::jsonb END
        ) u(value)
      UNION
      -- analyses.anomalies JSONB camelCase (storeResults de analysis-svc)
      SELECT t.id AS analysis_id, u.value #>> '{}' AS ref
        FROM target t,
        LATERAL pg_catalog.jsonb_array_elements(
          CASE WHEN pg_catalog.jsonb_typeof(t.anomalies_json) = 'array'
               THEN t.anomalies_json ELSE '[]'::jsonb END
        ) ae(value),
        LATERAL pg_catalog.jsonb_array_elements(
          CASE WHEN pg_catalog.jsonb_typeof(ae.value -> 'transactionRefs') = 'array'
               THEN ae.value -> 'transactionRefs' ELSE '[]'::jsonb END
        ) u(value)
      UNION
      -- analyses.anomalies JSONB snake_case (variantes cliente/legacy)
      SELECT t.id AS analysis_id, u.value #>> '{}' AS ref
        FROM target t,
        LATERAL pg_catalog.jsonb_array_elements(
          CASE WHEN pg_catalog.jsonb_typeof(t.anomalies_json) = 'array'
               THEN t.anomalies_json ELSE '[]'::jsonb END
        ) ae(value),
        LATERAL pg_catalog.jsonb_array_elements(
          CASE WHEN pg_catalog.jsonb_typeof(ae.value -> 'transaction_refs') = 'array'
               THEN ae.value -> 'transaction_refs' ELSE '[]'::jsonb END
        ) u(value)
    ),
    compacted AS (
      SELECT t.id AS analysis_id, t.user_id, t.raw_data AS full_raw,
             COALESCE((
               SELECT pg_catalog.jsonb_agg(el.value ORDER BY el.ord)
                 FROM pg_catalog.jsonb_array_elements(t.raw_data) WITH ORDINALITY el(value, ord)
                WHERE el.value->>'id' IN (
                  SELECT r.ref FROM refs r
                   WHERE r.analysis_id = t.id AND r.ref IS NOT NULL
                )
             ), '[]'::jsonb) AS kept_raw
        FROM target t
    ),
    ins AS (
      INSERT INTO internal.analyses_raw_data_archive
        (analysis_id, user_id, raw_data, original_bytes, original_count, retained_count)
      SELECT c.analysis_id, c.user_id, c.full_raw,
             pg_catalog.pg_column_size(c.full_raw),
             pg_catalog.jsonb_array_length(c.full_raw),
             pg_catalog.jsonb_array_length(c.kept_raw)
        FROM compacted c
      ON CONFLICT (analysis_id) DO NOTHING
      RETURNING analysis_id, original_bytes
    ),
    upd AS (
      UPDATE public.analyses a
         SET raw_data = c.kept_raw
        FROM compacted c
       WHERE a.id = c.analysis_id
         AND a.id IN (SELECT i.analysis_id FROM ins i)
         AND a.raw_data IS DISTINCT FROM c.kept_raw
      RETURNING a.id
    )
    SELECT
      (SELECT pg_catalog.count(*) FROM upd)::bigint,
      (SELECT COALESCE(pg_catalog.sum(i.original_bytes), 0) FROM ins i)::bigint
      INTO v_n, v_bytes_batch;

    v_raw_data_compacted := v_raw_data_compacted + v_n;
    v_raw_bytes_archived := v_raw_bytes_archived + v_bytes_batch;
    EXIT WHEN v_n = 0;
  END LOOP;

  -- Purga de copia fría de raw_data tras su horizonte en frío (default 5 años
  -- post-archivado => >=6 años desde análisis). Nunca toca public.analyses.
  FOR i IN 1..v_max_batches LOOP
    DELETE FROM internal.analyses_raw_data_archive ar
     USING (
       SELECT ar2.analysis_id FROM internal.analyses_raw_data_archive ar2
        WHERE ar2.archived_at < v_raw_data_archive_cutoff
        ORDER BY ar2.archived_at
        LIMIT v_batch_size
        FOR UPDATE SKIP LOCKED
     ) b
     WHERE ar.analysis_id = b.analysis_id;
    GET DIAGNOSTICS v_n = ROW_COUNT;
    v_raw_data_archive_purged := v_raw_data_archive_purged + v_n;
    EXIT WHEN v_n = 0;
  END LOOP;

  RETURN pg_catalog.jsonb_build_object(
    'dry_run', false,
    'api_logs', v_api_logs,
    'events', v_events,
    'payment_events', 0,
    'payment_events_policy', 'indefinite_no_delete',
    'raw_data_nulled', 0,
    'raw_data_compacted', v_raw_data_compacted,
    'raw_data_bytes_archived', v_raw_bytes_archived,
    'events_archive_purged', v_events_archive_purged,
    'raw_data_archive_purged', v_raw_data_archive_purged,
    'cutoff', v_api_logs_cutoff,
    'cutoffs', pg_catalog.jsonb_build_object(
      'api_logs', v_api_logs_cutoff,
      'events_hot', v_events_cutoff,
      'events_archive', v_events_archive_cutoff,
      'raw_data_hot', v_raw_data_cutoff,
      'raw_data_archive_keep', v_raw_data_archive_cutoff
    ),
    'retention_days_effective', pg_catalog.jsonb_build_object(
      'api_logs', v_api_logs_days,
      'events_hot', v_events_hot_days,
      'events_total_max', v_events_archive_days,
      'raw_data_hot', v_raw_data_hot_days,
      'raw_data_archive_keep_after_compact', v_raw_data_archive_keep_days,
      'payment_events', 'indefinite'
    )
  );
END;
$$;

REVOKE EXECUTE ON FUNCTION public.run_retention_maintenance(INTEGER, INTEGER, INTEGER, INTEGER, INTEGER, INTEGER, INTEGER, BOOLEAN) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.run_retention_maintenance(INTEGER, INTEGER, INTEGER, INTEGER, INTEGER, INTEGER, INTEGER, BOOLEAN) TO service_role;

-- ---------------------------------------------------------------
-- 4) Wrapper compatible con la firma histórica cleanup_append_only_tables(INTEGER).
--    Mantiene las claves JSON previas y delega en run_retention_maintenance con
--    pisos seguros. Elimina el borrado destructivo de payment_events a 90 días.
-- ---------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.cleanup_append_only_tables(p_retention_days INTEGER DEFAULT 90)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
  RETURN public.run_retention_maintenance(
    GREATEST(COALESCE(p_retention_days, 90), 30),
    GREATEST(COALESCE(p_retention_days, 180), 180)
  );
END;
$$;

REVOKE EXECUTE ON FUNCTION public.cleanup_append_only_tables(INTEGER) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.cleanup_append_only_tables(INTEGER) TO service_role;

-- ---------------------------------------------------------------
-- 5) Restauración de raw_data completo desde archivo frío (service_role).
--    Atómica: solo borra la entrada del archivo tras actualizar analyses.
-- ---------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.restore_analysis_raw_data(p_analysis_id UUID)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_bytes BIGINT;
  v_updated BIGINT := 0;
  v_arch_deleted BIGINT := 0;
BEGIN
  IF p_analysis_id IS NULL THEN
    RAISE EXCEPTION 'p_analysis_id es obligatorio' USING ERRCODE = '22023';
  END IF;

  SELECT pg_catalog.pg_column_size(ar.raw_data)
    INTO v_bytes
    FROM internal.analyses_raw_data_archive ar
   WHERE ar.analysis_id = p_analysis_id;

  UPDATE public.analyses a
     SET raw_data = ar.raw_data
    FROM internal.analyses_raw_data_archive ar
   WHERE a.id = p_analysis_id
     AND ar.analysis_id = a.id;
  GET DIAGNOSTICS v_updated = ROW_COUNT;

  IF v_updated > 0 THEN
    DELETE FROM internal.analyses_raw_data_archive ar
     WHERE ar.analysis_id = p_analysis_id;
    GET DIAGNOSTICS v_arch_deleted = ROW_COUNT;
  END IF;

  RETURN pg_catalog.jsonb_build_object(
    'analysis_id', p_analysis_id,
    'restored', v_updated > 0,
    'restored_bytes', COALESCE(v_bytes, 0),
    'archive_rows_deleted', v_arch_deleted
  );
END;
$$;

REVOKE EXECUTE ON FUNCTION public.restore_analysis_raw_data(UUID) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.restore_analysis_raw_data(UUID) TO service_role;

COMMIT;

-- ---------------------------------------------------------------
-- 6) Índices de soporte para cortes por created_at (CONCURRENTLY, fuera de tx).
--    Mismo nombre que schema.sql para evitar índices duplicados.
-- ---------------------------------------------------------------
CREATE INDEX CONCURRENTLY IF NOT EXISTS api_logs_created_at_idx
  ON public.api_logs (created_at);
CREATE INDEX CONCURRENTLY IF NOT EXISTS events_created_at_idx
  ON public.events (created_at);

-- ---------------------------------------------------------------
-- 7) Programación segura e idempotente vía pg_cron (si disponible).
--    - Intenta habilitar pg_cron (preloaded en Supabase local y cloud).
--    - Si no se puede habilitar (p.ej. Postgres self-hosted sin preload), avisa
--      con WARNING y no falla la migración; queda documentado el fallback
--      externo autenticado con CRON_SECRET (coordinar con pagos-plataforma).
--    - cron.schedule(nombre, schedule, comando) hace UPSERT por (jobname, username)
--      en pg_cron >=1.4, por lo que re-ejecutar NO duplica jobs. Se limpian
--      además filas homónimas de otro username para evitar duplicados huérfanos.
--    - Nombres de job históricos preservados; horarios escalonados 03:15 y 03:45
--      GMT/UTC para no solaparse entre sí ni con el pico de 03:00.
--    - NO se toca `cron` ACL ni endpoints HTTP nuevos.
-- ---------------------------------------------------------------
DO $$
DECLARE
  v_job RECORD;
  v_other RECORD;
  v_cron_ready BOOLEAN := false;
BEGIN
  BEGIN
    EXECUTE 'CREATE EXTENSION IF NOT EXISTS pg_cron';
  EXCEPTION WHEN OTHERS THEN
    RAISE WARNING 'pg_cron no se pudo habilitar (%). Programe cleanup_old_api_logs() y cleanup_append_only_tables() por scheduler externo autenticado (docs/runbooks/retencion-datos.md).', SQLERRM;
  END;

  IF EXISTS (SELECT 1 FROM pg_catalog.pg_extension WHERE extname = 'pg_cron')
     AND pg_catalog.to_regprocedure('cron.schedule(text,text,text)') IS NOT NULL
     AND pg_catalog.has_schema_privilege(pg_catalog.current_user(), 'cron', 'USAGE') THEN
    v_cron_ready := true;
  END IF;

  IF NOT v_cron_ready THEN
    RAISE WARNING 'pg_cron no disponible en este entorno; jobs de retención no programados en pg_cron (ver docs/runbooks/retencion-datos.md).';
    RETURN;
  END IF;

  FOR v_job IN
    SELECT * FROM (
      VALUES
        ('cleanup-old-api-logs'::TEXT, '15 3 * * *'::TEXT, 'SELECT public.cleanup_old_api_logs();'::TEXT),
        ('cleanup-append-only-tables'::TEXT, '45 3 * * *'::TEXT, 'SELECT public.cleanup_append_only_tables(90);'::TEXT)
    ) AS v(jobname, schedule, command)
  LOOP
    -- Limpiar homónimos bajo otros usernames (unschedule por jobid solo sobre filas existentes).
    FOR v_other IN
      EXECUTE 'SELECT jobid FROM cron.job WHERE jobname = $1 AND username <> current_user'
      USING v_job.jobname
    LOOP
      EXECUTE 'SELECT cron.unschedule($1)' USING v_other.jobid;
    END LOOP;

    EXECUTE 'SELECT cron.schedule($1, $2, $3)'
      USING v_job.jobname, v_job.schedule, v_job.command;
  END LOOP;

  RAISE NOTICE 'pg_cron OK: cleanup-old-api-logs (15 3 * * *) y cleanup-append-only-tables (45 3 * * *) programados de forma idempotente';
END $$;
