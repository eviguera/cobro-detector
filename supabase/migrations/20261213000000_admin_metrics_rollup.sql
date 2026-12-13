-- Rollup SQL para admin-svc: agrega en la BD en vez de full scans en memoria.
-- Funciones SECURITY DEFINER ejecutadas con service role (admin-svc).

CREATE OR REPLACE FUNCTION public.get_admin_dashboard_metrics()
RETURNS json
LANGUAGE sql
SECURITY DEFINER
SET search_path = 'public'
AS $$
  SELECT json_build_object(
    'totalUsers', (SELECT count(*)::bigint FROM public.profiles),
    'totalAnalyses', (SELECT count(*)::bigint FROM public.analyses),
    'totalAnomalies', (SELECT count(*)::bigint FROM public.anomalies),
    'totalRecovered', (SELECT COALESCE(sum(recoverable_amount), 0)::bigint FROM public.analyses),
    'revenue', (SELECT COALESCE(sum(amount_clp), 0)::bigint FROM public.orders WHERE status = 'paid'),
    'activeUsers', (SELECT count(DISTINCT user_id)::bigint FROM public.analyses)
  );
$$;

CREATE OR REPLACE FUNCTION public.get_admin_intelligence_metrics()
RETURNS json
LANGUAGE sql
SECURITY DEFINER
SET search_path = 'public'
AS $$
  SELECT json_build_object(
    'totalUsers', (SELECT count(*)::bigint FROM public.profiles),
    'usersWithAnalyses', (SELECT count(DISTINCT user_id)::bigint FROM public.analyses),
    'usersWithAnomalies', (SELECT count(DISTINCT user_id)::bigint FROM public.anomalies),
    'recentUsers', (SELECT count(*)::bigint FROM public.profiles WHERE created_at > (now() - interval '30 days'))
  );
$$;

-- Revocar ejecución pública: solo service_role (admin-svc) puede llamarlas.
REVOKE ALL ON FUNCTION public.get_admin_dashboard_metrics() FROM PUBLIC;
REVOKE ALL ON FUNCTION public.get_admin_intelligence_metrics() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.get_admin_dashboard_metrics() TO service_role;
GRANT EXECUTE ON FUNCTION public.get_admin_intelligence_metrics() TO service_role;
