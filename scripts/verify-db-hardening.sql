-- Verificación de READ-ONLY del estado endurecido de la BD.
-- Uso:
--   psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -f scripts/verify-db-hardening.sql
-- Falla con EXCEPTION si el entorno no tiene aplicados los fixes de 2026-11-23.

DO $$
DECLARE
  v_reloptions TEXT[];
BEGIN
  -- 1) product_events debe aplicar RLS como el caller.
  SELECT reloptions INTO v_reloptions
    FROM pg_class WHERE oid = 'public.product_events'::regclass;
  IF v_reloptions IS NULL OR NOT (v_reloptions @> ARRAY['security_invoker=true']) THEN
    RAISE EXCEPTION 'FALTA: product_events sin security_invoker=true (RLS de events se salta)';
  END IF;
  RAISE NOTICE 'OK product_events security_invoker';

  -- 2) El cliente no puede leer el reporte ni las llaves por PostgREST.
  IF has_column_privilege('authenticated', 'public.analyses', 'anomalies', 'SELECT')
     OR has_column_privilege('authenticated', 'public.analyses', 'encryption_key_base64', 'SELECT') THEN
    RAISE EXCEPTION 'FALTA: authenticated puede SELECT anomalies/llaves de analyses';
  END IF;
  IF has_column_privilege('authenticated', 'public.analyses', 'status', 'UPDATE') THEN
    RAISE EXCEPTION 'FALTA: authenticated puede UPDATE analyses.status (paywall bypass)';
  END IF;
  RAISE NOTICE 'OK grants de analyses';

  -- 3) RPCs del paywall presentes y restringidas a service_role/authenticated.
  IF to_regprocedure('public.get_analysis_report(uuid)') IS NULL
     OR to_regprocedure('public.charge_analysis_credit(uuid,uuid)') IS NULL
     OR to_regprocedure('public.refund_analysis_credit(uuid)') IS NULL THEN
    RAISE EXCEPTION 'FALTA: RPCs de paywall no existen';
  END IF;
  IF has_function_privilege('anon', 'public.get_analysis_report(uuid)', 'EXECUTE') THEN
    RAISE EXCEPTION 'FALTA: get_analysis_report ejecutable por anon';
  END IF;
  RAISE NOTICE 'OK RPCs de paywall';

  -- 4) La RPC de reembolso debe ser company-aware.
  IF NOT EXISTS (
    SELECT 1 FROM pg_proc p
     WHERE p.oid = 'public.refund_analysis_credit(uuid)'::regprocedure
       AND pg_get_functiondef(p.oid) LIKE '%company_id = v_company%'
  ) THEN
    RAISE EXCEPTION 'FALTA: refund_analysis_credit no reembolsa créditos de empresa';
  END IF;
  RAISE NOTICE 'OK refund company-aware';

  -- 5) Los directorios de la API de claves no deben poder ejecutar el cleanup.
  IF has_function_privilege('authenticated', 'public.cleanup_old_api_logs()', 'EXECUTE') THEN
    RAISE EXCEPTION 'FALTA: cleanup_old_api_logs ejecutable por authenticated';
  END IF;
  RAISE NOTICE 'OK grants de utilidades';

  -- 6) El secreto de webhooks no debe viajar en pg_notify.
  IF EXISTS (
    SELECT 1 FROM pg_proc p
     WHERE p.proname = 'dispatch_outgoing_webhooks'
       AND pg_get_functiondef(p.oid) LIKE '%wh.secret%'
  ) THEN
    RAISE EXCEPTION 'FALTA: dispatch_outgoing_webhooks expone el secreto por pg_notify';
  END IF;
  RAISE NOTICE 'OK pg_notify sin secreto';

  -- 7) Integridad referencial de payment_events.
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'payment_events_order_id_fkey')
     OR NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'payment_events_analysis_id_fkey') THEN
    RAISE EXCEPTION 'FALTA: payment_events sin FKs a orders/analyses';
  END IF;
  RAISE NOTICE 'OK FKs de payment_events';

  -- 8) TRUNCATE no debe estar otorgado a anon/authenticated en analyses.
  IF has_table_privilege('anon', 'public.analyses', 'TRUNCATE')
     OR has_table_privilege('authenticated', 'public.analyses', 'TRUNCATE') THEN
    RAISE EXCEPTION 'FALTA: TRUNCATE otorgado a anon/authenticated en analyses';
  END IF;
  RAISE NOTICE 'OK TRUNCATE revocado';

  -- 9) verify_api_key no ejecutable por authenticated (solo service_role).
  IF has_function_privilege('authenticated', 'public.verify_api_key(text)', 'EXECUTE') THEN
    RAISE EXCEPTION 'FALTA: verify_api_key ejecutable por authenticated';
  END IF;
  RAISE NOTICE 'OK verify_api_key solo service_role';

  -- 10) cleanup_append_only_tables existe y restringida.
  IF to_regprocedure('public.cleanup_append_only_tables(integer)') IS NULL THEN
    RAISE EXCEPTION 'FALTA: cleanup_append_only_tables no existe';
  END IF;
  IF has_function_privilege('authenticated', 'public.cleanup_append_only_tables(integer)', 'EXECUTE') THEN
    RAISE EXCEPTION 'FALTA: cleanup_append_only_tables ejecutable por authenticated';
  END IF;
  RAISE NOTICE 'OK cleanup_append_only_tables';

  -- 11) Tablas nuevas de 20261214 sin privilegios default de Supabase ni acceso anon.
  IF has_table_privilege('authenticated', 'public.claim_tracking', 'TRUNCATE')
     OR has_table_privilege('authenticated', 'public.claim_tracking', 'TRIGGER')
     OR has_table_privilege('authenticated', 'public.claim_tracking', 'REFERENCES')
     OR has_table_privilege('authenticated', 'public.anomaly_feedback', 'TRUNCATE')
     OR has_table_privilege('authenticated', 'public.anomaly_feedback', 'TRIGGER')
     OR has_table_privilege('authenticated', 'public.anomaly_feedback', 'REFERENCES')
     OR has_table_privilege('anon', 'public.claim_tracking', 'SELECT')
     OR has_table_privilege('anon', 'public.anomaly_feedback', 'SELECT') THEN
    RAISE EXCEPTION 'FALTA: privilegios default o acceso anon en claim_tracking/anomaly_feedback';
  END IF;
  RAISE NOTICE 'OK grants claim_tracking/anomaly_feedback';
END $$;
