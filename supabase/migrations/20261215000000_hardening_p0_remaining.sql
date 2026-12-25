-- =============================================
-- Hardening BD — lote P0 restante (2026-12-14)
--
-- Plan de 5 mejoras sostenibles:
--   1) Seguridad: revocar TRUNCATE/TRIGGER/REFERENCES de anon/authenticated
--      en todas las tablas public; quitar policies "allow all" de
--      categories/products/order_items/restaurant_tables/restaurant_orders;
--      revocar EXECUTE de verify_api_key a authenticated.
--   2) Performance: índices para las 17 FKs sin soporte; paginación en
--      rollup de admin-svc (lado aplicación).
--   3) Integridad: CHECK en status donde falte; RLS en todas las tablas.
--   4) Mantenibilidad: programar cleanup_old_api_logs(); política de
--      retención para tablas append-only; documentar backup/PITR.
--   5) Sync de schema: frontend/supabase/schema.sql actualizado.
--
-- Idempotente. NO aplicar a prod sin ventana. No merge directo.
-- =============================================

BEGIN;

-- ---------------------------------------------------------------
-- 1a) Revocar TRUNCATE/TRIGGER/REFERENCES en TODAS las tablas public.
-- ---------------------------------------------------------------
DO $$
DECLARE
  r RECORD;
BEGIN
  FOR r IN
    SELECT schemaname, tablename
      FROM pg_tables
     WHERE schemaname = 'public'
  LOOP
    EXECUTE format('REVOKE TRUNCATE, TRIGGER, REFERENCES ON TABLE %I.%I FROM anon, authenticated, PUBLIC',
                   r.schemaname, r.tablename);
  END LOOP;
END $$;

-- ---------------------------------------------------------------
-- 1b) Quitar policies "allow all" (USING true / WITH CHECK true) de
--     las 5 tablas mencionadas en la auditoría (si existen).
-- ---------------------------------------------------------------
DO $$
DECLARE
  t TEXT;
  p RECORD;
BEGIN
  FOREACH t IN ARRAY ARRAY['categories','products','order_items','restaurant_tables','restaurant_orders']
  LOOP
    IF to_regclass('public.' || t) IS NOT NULL THEN
      FOR p IN
        SELECT policyname
          FROM pg_policies
         WHERE schemaname = 'public'
           AND tablename = t
           AND (qual = 'true' OR with_check = 'true')
      LOOP
        EXECUTE format('DROP POLICY IF EXISTS %I ON public.%I', p.policyname, t);
      END LOOP;
    END IF;
  END LOOP;
END $$;

-- ---------------------------------------------------------------
-- 1c) verify_api_key: revocar EXECUTE a authenticated (solo service_role).
-- ---------------------------------------------------------------
DO $$
BEGIN
  IF to_regprocedure('public.verify_api_key(text)') IS NOT NULL THEN
    EXECUTE 'REVOKE EXECUTE ON FUNCTION public.verify_api_key(TEXT) FROM PUBLIC, anon, authenticated';
    EXECUTE 'GRANT EXECUTE ON FUNCTION public.verify_api_key(TEXT) TO service_role';
  END IF;
END $$;

-- ---------------------------------------------------------------
-- 2) Índices para las 17 FKs sin soporte (IF NOT EXISTS).
-- ---------------------------------------------------------------

-- credits.company_id
CREATE INDEX IF NOT EXISTS idx_credits_company_id ON public.credits (company_id);

-- orders.user_id / company_id
CREATE INDEX IF NOT EXISTS idx_orders_user_id ON public.orders (user_id);
CREATE INDEX IF NOT EXISTS idx_orders_company_id ON public.orders (company_id);

-- analyses.company_id
CREATE INDEX IF NOT EXISTS idx_analyses_company_id ON public.analyses (company_id);

-- anomalies.user_id
CREATE INDEX IF NOT EXISTS idx_anomalies_user_id ON public.anomalies (user_id);

-- api_keys.user_id
CREATE INDEX IF NOT EXISTS idx_api_keys_user_id ON public.api_keys (user_id);

-- api_logs.api_key_id / user_id
-- Reutiliza el nombre ya existente en schema.sql (api_logs_api_key_id_idx)
-- para no crear un índice duplicado.
CREATE INDEX IF NOT EXISTS api_logs_api_key_id_idx ON public.api_logs (api_key_id);
CREATE INDEX IF NOT EXISTS idx_api_logs_user_id ON public.api_logs (user_id);

-- companies.accountant_id (reutiliza el nombre existente en schema.sql)
CREATE INDEX IF NOT EXISTS companies_accountant_id_idx ON public.companies (accountant_id);

-- outgoing_webhooks.user_id
DO $$
BEGIN
  IF to_regclass('public.outgoing_webhooks') IS NOT NULL THEN
    EXECUTE 'CREATE INDEX IF NOT EXISTS idx_outgoing_webhooks_user_id ON public.outgoing_webhooks (user_id)';
  END IF;
END $$;

-- referrals.referrer_id
CREATE INDEX IF NOT EXISTS idx_referrals_referrer_id ON public.referrals (referrer_id);

-- analysis_jobs (prod-only, defensivo)
DO $$
BEGIN
  IF to_regclass('public.analysis_jobs') IS NOT NULL THEN
    EXECUTE 'CREATE INDEX IF NOT EXISTS idx_analysis_jobs_analysis_id ON public.analysis_jobs (analysis_id)';
    EXECUTE 'CREATE INDEX IF NOT EXISTS idx_analysis_jobs_user_id ON public.analysis_jobs (user_id)';
  END IF;
END $$;

-- products.category_id (prod-only)
DO $$
BEGIN
  IF to_regclass('public.products') IS NOT NULL THEN
    EXECUTE 'CREATE INDEX IF NOT EXISTS idx_products_category_id ON public.products (category_id)';
  END IF;
END $$;

-- restaurant_orders.table_id (prod-only)
DO $$
BEGIN
  IF to_regclass('public.restaurant_orders') IS NOT NULL THEN
    EXECUTE 'CREATE INDEX IF NOT EXISTS idx_restaurant_orders_table_id ON public.restaurant_orders (table_id)';
  END IF;
END $$;

-- order_items.order_id / product_id (prod-only)
DO $$
BEGIN
  IF to_regclass('public.order_items') IS NOT NULL THEN
    EXECUTE 'CREATE INDEX IF NOT EXISTS idx_order_items_order_id ON public.order_items (order_id)';
    EXECUTE 'CREATE INDEX IF NOT EXISTS idx_order_items_product_id ON public.order_items (product_id)';
  END IF;
END $$;

-- ---------------------------------------------------------------
-- 3) Integridad: CHECK de status donde falte + RLS en todas las tablas.
-- ---------------------------------------------------------------

-- anomalies status check (si no existe)
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'anomalies_status_check') THEN
    IF to_regclass('public.anomalies') IS NOT NULL THEN
      EXECUTE 'ALTER TABLE public.anomalies ADD CONSTRAINT anomalies_status_check CHECK (status IN (''pending'',''claimed'',''resolved'',''dismissed'')) NOT VALID';
    END IF;
  END IF;
END $$;

-- orders status check (si no existe)
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'orders_status_check') THEN
    IF to_regclass('public.orders') IS NOT NULL THEN
      EXECUTE 'ALTER TABLE public.orders ADD CONSTRAINT orders_status_check CHECK (status IN (''pending'',''paid'',''failed'',''refunded'')) NOT VALID';
    END IF;
  END IF;
END $$;

-- RLS en todas las tablas public
DO $$
DECLARE
  r RECORD;
BEGIN
  FOR r IN
    SELECT schemaname, tablename
      FROM pg_tables
     WHERE schemaname = 'public'
  LOOP
    EXECUTE format('ALTER TABLE %I.%I ENABLE ROW LEVEL SECURITY', r.schemaname, r.tablename);
  END LOOP;
END $$;

-- NOT VALID FKs para payment_events (si no existen)
DO $$
BEGIN
  IF to_regclass('public.payment_events') IS NOT NULL AND to_regclass('public.orders') IS NOT NULL THEN
    IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'payment_events_order_id_fkey') THEN
      EXECUTE 'ALTER TABLE public.payment_events ADD CONSTRAINT payment_events_order_id_fkey FOREIGN KEY (order_id) REFERENCES public.orders(id) NOT VALID';
    END IF;
  END IF;
  IF to_regclass('public.payment_events') IS NOT NULL AND to_regclass('public.analyses') IS NOT NULL THEN
    IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'payment_events_analysis_id_fkey') THEN
      EXECUTE 'ALTER TABLE public.payment_events ADD CONSTRAINT payment_events_analysis_id_fkey FOREIGN KEY (analysis_id) REFERENCES public.analyses(id) NOT VALID';
    END IF;
  END IF;
END $$;

-- ---------------------------------------------------------------
-- 4) Mantenibilidad: retención + programación cleanup_old_api_logs().
-- ---------------------------------------------------------------

-- Función de retención para tablas append-only (90 días por defecto).
CREATE OR REPLACE FUNCTION public.cleanup_append_only_tables(p_retention_days INTEGER DEFAULT 90)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_cutoff TIMESTAMPTZ := pg_catalog.now() - (p_retention_days || ' days')::INTERVAL;
  v_api_logs BIGINT := 0;
  v_events BIGINT := 0;
  v_payment_events BIGINT := 0;
  v_raw_data BIGINT := 0;
BEGIN
  IF to_regclass('public.api_logs') IS NOT NULL THEN
    DELETE FROM public.api_logs WHERE created_at < v_cutoff;
    GET DIAGNOSTICS v_api_logs = ROW_COUNT;
  END IF;

  IF to_regclass('public.events') IS NOT NULL THEN
    DELETE FROM public.events WHERE created_at < v_cutoff;
    GET DIAGNOSTICS v_events = ROW_COUNT;
  END IF;

  IF to_regclass('public.payment_events') IS NOT NULL THEN
    -- payment_events usa processed_at (no tiene columna created_at).
    DELETE FROM public.payment_events WHERE processed_at < v_cutoff;
    GET DIAGNOSTICS v_payment_events = ROW_COUNT;
  END IF;

  IF to_regclass('public.analyses') IS NOT NULL THEN
    UPDATE public.analyses
       SET raw_data = NULL
     WHERE created_at < v_cutoff
       AND raw_data IS NOT NULL;
    GET DIAGNOSTICS v_raw_data = ROW_COUNT;
  END IF;

  RETURN pg_catalog.jsonb_build_object(
    'api_logs', v_api_logs,
    'events', v_events,
    'payment_events', v_payment_events,
    'raw_data_nulled', v_raw_data,
    'cutoff', v_cutoff
  );
END;
$$;

REVOKE EXECUTE ON FUNCTION public.cleanup_append_only_tables(INTEGER) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.cleanup_append_only_tables(INTEGER) TO service_role;

-- Programar cleanup_old_api_logs() y la retención vía pg_cron si existe.
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_extension WHERE extname = 'pg_cron') THEN
    BEGIN
      PERFORM cron.schedule(
        'cleanup-old-api-logs',
        '0 3 * * *',
        'SELECT public.cleanup_old_api_logs();'
      );
    EXCEPTION WHEN OTHERS THEN NULL;
    END;
    BEGIN
      PERFORM cron.schedule(
        'cleanup-append-only-tables',
        '30 3 * * *',
        'SELECT public.cleanup_append_only_tables(90);'
      );
    EXCEPTION WHEN OTHERS THEN NULL;
    END;
  END IF;
EXCEPTION WHEN OTHERS THEN
  NULL;
END $$;

COMMIT;
