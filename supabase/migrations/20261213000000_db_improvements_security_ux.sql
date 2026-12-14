-- =============================================
-- Mejora BD 2026-12-13: seguridad, UX (índices/paginación), visual sync.
-- Idempotente. No aplicar en prod sin ventana; solo rama + tests.
-- =============================================

BEGIN;

-- ---------------------------------------------------------------
-- 1) Índices para consultas frecuentes (admin-svc / dashboard).
-- ---------------------------------------------------------------
CREATE INDEX IF NOT EXISTS idx_analyses_user_status_created
  ON public.analyses (user_id, status, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_analyses_status_created
  ON public.analyses (status, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_anomalies_user_type_created
  ON public.anomalies (user_id, type, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_orders_status_created
  ON public.orders (status, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_events_user_type_created
  ON public.events (user_id, event_type, created_at DESC);

-- ---------------------------------------------------------------
-- 2) Rollup SQL para métricas de admin (evita full scan en cada render).
--    SECURITY DEFINER, search_path duro, solo service_role + authenticated.
-- ---------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.get_admin_dashboard_metrics()
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_result JSONB;
BEGIN
  SELECT pg_catalog.jsonb_build_object(
    'total_users',     (SELECT pg_catalog.count(*) FROM public.profiles),
    'total_analyses',  (SELECT pg_catalog.count(*) FROM public.analyses),
    'total_anomalies', (SELECT pg_catalog.count(*) FROM public.anomalies),
    'total_recovered', (SELECT COALESCE(pg_catalog.sum(recoverable_amount), 0) FROM public.analyses),
    'revenue',         (SELECT COALESCE(pg_catalog.sum(amount_clp), 0) FROM public.orders WHERE status = 'paid'),
    'active_users',    (SELECT pg_catalog.count(DISTINCT user_id) FROM public.analyses)
  ) INTO v_result;

  RETURN v_result;
END;
$$;

REVOKE EXECUTE ON FUNCTION public.get_admin_dashboard_metrics() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_admin_dashboard_metrics() TO authenticated, service_role;

-- ---------------------------------------------------------------
-- 2b) Rollup SQL: métricas de inteligencia (admin-svc).
--     SECURITY DEFINER, search_path duro, solo service_role.
-- ---------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.get_admin_intelligence_metrics()
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_result JSONB;
BEGIN
  SELECT pg_catalog.jsonb_build_object(
    'total_users',         (SELECT pg_catalog.count(*) FROM public.profiles),
    'users_with_analyses', (SELECT pg_catalog.count(DISTINCT user_id) FROM public.analyses),
    'users_with_anomalies',(SELECT pg_catalog.count(DISTINCT user_id) FROM public.anomalies),
    'recent_users',        (SELECT pg_catalog.count(*) FROM public.profiles WHERE created_at > (pg_catalog.now() - INTERVAL '30 days'))
  ) INTO v_result;

  RETURN v_result;
END;
$$;

REVOKE EXECUTE ON FUNCTION public.get_admin_intelligence_metrics() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.get_admin_intelligence_metrics() TO service_role;

-- ---------------------------------------------------------------
-- 3) Paginación helper: conteo total para historial (evita cargar todo).
--    Devuelve total de analyses por usuario con filtros opcionales de fecha.
-- ---------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.count_user_analyses(
  p_user_id UUID,
  p_desde TIMESTAMPTZ DEFAULT NULL,
  p_hasta TIMESTAMPTZ DEFAULT NULL,
  p_query TEXT DEFAULT NULL
)
RETURNS BIGINT
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_count BIGINT;
BEGIN
  IF p_user_id IS NULL OR p_user_id <> (SELECT auth.uid()) THEN
    RETURN 0;
  END IF;

  SELECT pg_catalog.count(*) INTO v_count
    FROM public.analyses a
   WHERE a.user_id = p_user_id
     AND (p_desde IS NULL OR a.created_at >= p_desde)
     AND (p_hasta IS NULL OR a.created_at <= p_hasta)
     AND (p_query IS NULL OR a.file_name ILIKE '%' || p_query || '%');

  RETURN v_count;
END;
$$;

REVOKE EXECUTE ON FUNCTION public.count_user_analyses(UUID, TIMESTAMPTZ, TIMESTAMPTZ, TEXT) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.count_user_analyses(UUID, TIMESTAMPTZ, TIMESTAMPTZ, TEXT) TO authenticated;

-- ---------------------------------------------------------------
-- 4) Retención: programar cleanup_old_api_logs() vía pg_cron si existe.
--    No falla si pg_cron no está disponible.
-- ---------------------------------------------------------------
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_extension WHERE extname = 'pg_cron') THEN
    PERFORM cron.schedule(
      'cleanup-old-api-logs',
      '0 3 * * *',
      'SELECT public.cleanup_old_api_logs();'
    );
  END IF;
EXCEPTION WHEN OTHERS THEN
  NULL;
END $$;

COMMIT;