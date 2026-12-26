-- Verificación de READ-ONLY del estado endurecido de la BD.
-- Uso:
--   psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -f scripts/verify-db-hardening.sql
-- Falla con EXCEPTION si el entorno no tiene aplicados los fixes de 2026-11-23
-- y la retención segura de 2026-12-25 (20261225000000 o schema.sql equivalente).

DO $$
DECLARE
  v_reloptions TEXT[];
  v_fn_body TEXT;
  v_job_count BIGINT;
  v_priv TEXT;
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

  -- 12) cleanup_old_api_logs: existe con firma `()` y EXECUTE solo service_role.
  IF to_regprocedure('public.cleanup_old_api_logs()') IS NULL THEN
    RAISE EXCEPTION 'FALTA: cleanup_old_api_logs() sin firma cero argumentos';
  END IF;
  IF has_function_privilege('anon', 'public.cleanup_old_api_logs()', 'EXECUTE')
     OR has_function_privilege('authenticated', 'public.cleanup_old_api_logs()', 'EXECUTE')
     OR NOT has_function_privilege('service_role', 'public.cleanup_old_api_logs()', 'EXECUTE') THEN
    RAISE EXCEPTION 'FALTA: grants de cleanup_old_api_logs (anon/auth deben fallar y service_role pasar)';
  END IF;
  RAISE NOTICE 'OK cleanup_old_api_logs grants (service_role only, anon/auth bloqueados)';

  -- 13) cleanup_append_only_tables: tampoco executable por anon y sí por service_role.
  IF has_function_privilege('anon', 'public.cleanup_append_only_tables(integer)', 'EXECUTE')
     OR NOT has_function_privilege('service_role', 'public.cleanup_append_only_tables(integer)', 'EXECUTE') THEN
    RAISE EXCEPTION 'FALTA: grants de cleanup_append_only_tables (anon bloqueado, service_role permitido)';
  END IF;
  RAISE NOTICE 'OK cleanup_append_only_tables grants completos';

  -- 14) Motor de retención y restauración existen y solo los ejecuta service_role.
  IF to_regprocedure('public.run_retention_maintenance(integer,integer,integer,integer,integer,integer,integer,boolean)') IS NULL
     OR to_regprocedure('public.restore_analysis_raw_data(uuid)') IS NULL THEN
    RAISE EXCEPTION 'FALTA: funciones de retención Item 28 (20261225000000) no existen';
  END IF;
  IF has_function_privilege('anon', 'public.run_retention_maintenance(integer,integer,integer,integer,integer,integer,integer,boolean)', 'EXECUTE')
     OR has_function_privilege('authenticated', 'public.run_retention_maintenance(integer,integer,integer,integer,integer,integer,integer,boolean)', 'EXECUTE')
     OR NOT has_function_privilege('service_role', 'public.run_retention_maintenance(integer,integer,integer,integer,integer,integer,integer,boolean)', 'EXECUTE') THEN
    RAISE EXCEPTION 'FALTA: EXECUTE de run_retention_maintenance mal otorgado';
  END IF;
  IF has_function_privilege('anon', 'public.restore_analysis_raw_data(uuid)', 'EXECUTE')
     OR has_function_privilege('authenticated', 'public.restore_analysis_raw_data(uuid)', 'EXECUTE')
     OR NOT has_function_privilege('service_role', 'public.restore_analysis_raw_data(uuid)', 'EXECUTE') THEN
    RAISE EXCEPTION 'FALTA: EXECUTE de restore_analysis_raw_data mal otorgado';
  END IF;
  RAISE NOTICE 'OK grants run_retention_maintenance / restore_analysis_raw_data';

  -- 15) Invariantes anti-destrucción en el cuerpo de las funciones (guarda contra
  --     regresión al borrado de payment_events o raw_data=NULL de 20261215).
  FOR v_fn_body IN
    SELECT lower(pg_get_functiondef(p.oid))
      FROM pg_proc p
      JOIN pg_namespace n ON n.oid = p.pronamespace
     WHERE n.nspname = 'public'
       AND p.proname IN ('run_retention_maintenance', 'cleanup_append_only_tables', 'cleanup_old_api_logs')
  LOOP
    IF position('delete from public.payment_events' in v_fn_body) > 0
       OR position('update public.payment_events' in v_fn_body) > 0
       OR position('delete from payment_events' in v_fn_body) > 0
       OR position('update payment_events' in v_fn_body) > 0
       OR position('truncate' in v_fn_body) > 0
       OR position('raw_data = null' in v_fn_body) > 0
       OR position('raw_data=null' in v_fn_body) > 0 THEN
      RAISE EXCEPTION 'FALTA: funcion de retencion contiene borrado/anulacion destructiva prohibida';
    END IF;
  END LOOP;
  IF lower(pg_get_functiondef('public.cleanup_old_api_logs()'::regprocedure)) LIKE '%public.events%'
     OR lower(pg_get_functiondef('public.cleanup_old_api_logs()'::regprocedure)) LIKE '%payment_events%' THEN
    RAISE EXCEPTION 'FALTA: cleanup_old_api_logs toca tablas distintas de api_logs';
  END IF;
  RAISE NOTICE 'OK invariantes anti-borrado contable y raw_data NULL';

  -- 16) Tablas frías en internal: existen, RLS ON y cero privilegios directos de tabla.
  IF to_regclass('internal.events_archive') IS NULL
     OR to_regclass('internal.analyses_raw_data_archive') IS NULL THEN
    RAISE EXCEPTION 'FALTA: tablas de archivo internal.events_archive / internal.analyses_raw_data_archive';
  END IF;
  IF NOT (SELECT relrowsecurity FROM pg_class WHERE oid = 'internal.events_archive'::regclass)
     OR NOT (SELECT relrowsecurity FROM pg_class WHERE oid = 'internal.analyses_raw_data_archive'::regclass) THEN
    RAISE EXCEPTION 'FALTA: RLS deshabilitada en tablas de archivo internal';
  END IF;
  FOREACH v_priv IN ARRAY ARRAY['SELECT', 'INSERT', 'UPDATE', 'DELETE', 'TRUNCATE', 'TRIGGER', 'REFERENCES'] LOOP
    IF has_table_privilege('anon', 'internal.events_archive', v_priv)
       OR has_table_privilege('authenticated', 'internal.events_archive', v_priv)
       OR has_table_privilege('service_role', 'internal.events_archive', v_priv)
       OR has_table_privilege('anon', 'internal.analyses_raw_data_archive', v_priv)
       OR has_table_privilege('authenticated', 'internal.analyses_raw_data_archive', v_priv)
       OR has_table_privilege('service_role', 'internal.analyses_raw_data_archive', v_priv) THEN
      RAISE EXCEPTION 'FALTA: privilegio % directo otorgado en tablas de archivo internal', v_priv;
    END IF;
  END LOOP;
  RAISE NOTICE 'OK archivo frío internal con RLS y sin grants directos';

  -- 17) RLS y policies propias intactas en tablas con retención.
  IF NOT (SELECT relrowsecurity FROM pg_class WHERE oid = 'public.events'::regclass)
     OR NOT (SELECT relrowsecurity FROM pg_class WHERE oid = 'public.api_logs'::regclass)
     OR NOT (SELECT relrowsecurity FROM pg_class WHERE oid = 'public.payment_events'::regclass)
     OR NOT (SELECT relrowsecurity FROM pg_class WHERE oid = 'public.analyses'::regclass) THEN
    RAISE EXCEPTION 'FALTA: RLS deshabilitada en tabla de negocio tras migración de retención';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname = 'public' AND tablename = 'events' AND policyname = 'events_select_own')
     OR NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname = 'public' AND tablename = 'events' AND policyname = 'events_insert_own') THEN
    RAISE EXCEPTION 'FALTA: policies events_select_own / events_insert_own faltantes';
  END IF;
  RAISE NOTICE 'OK RLS y policies en events/api_logs/payment_events/analyses';

  -- 18) pg_cron: si la extensión está instalada, jobs únicos, activos y protegidos.
  IF EXISTS (SELECT 1 FROM pg_extension WHERE extname = 'pg_cron') THEN
    IF has_schema_privilege('anon', 'cron', 'USAGE') OR has_schema_privilege('authenticated', 'cron', 'USAGE') THEN
      RAISE EXCEPTION 'FALTA: anon/authenticated tienen USAGE en schema cron';
    END IF;

    EXECUTE 'SELECT count(*) FROM cron.job WHERE jobname = $1' INTO v_job_count USING 'cleanup-old-api-logs';
    IF v_job_count <> 1 THEN
      RAISE EXCEPTION 'FALTA: cleanup-old-api-logs duplicado o ausente en cron.job (count=%)', v_job_count;
    END IF;
    EXECUTE 'SELECT count(*) FROM cron.job WHERE jobname = $1 AND active AND schedule = $2 AND command = $3'
      INTO v_job_count
      USING 'cleanup-old-api-logs', '15 3 * * *', 'SELECT public.cleanup_old_api_logs();';
    IF v_job_count <> 1 THEN
      RAISE EXCEPTION 'FALTA: job cleanup-old-api-logs con schedule/comando esperado';
    END IF;

    EXECUTE 'SELECT count(*) FROM cron.job WHERE jobname = $1' INTO v_job_count USING 'cleanup-append-only-tables';
    IF v_job_count <> 1 THEN
      RAISE EXCEPTION 'FALTA: cleanup-append-only-tables duplicado o ausente en cron.job (count=%)', v_job_count;
    END IF;
    EXECUTE 'SELECT count(*) FROM cron.job WHERE jobname = $1 AND active AND schedule = $2 AND command = $3'
      INTO v_job_count
      USING 'cleanup-append-only-tables', '45 3 * * *', 'SELECT public.cleanup_append_only_tables(90);';
    IF v_job_count <> 1 THEN
      RAISE EXCEPTION 'FALTA: job cleanup-append-only-tables con schedule/comando esperado';
    END IF;
    RAISE NOTICE 'OK pg_cron jobs únicos, activos y cron schema protegido';
  ELSE
    RAISE NOTICE 'OK pg_cron omitido (extensión no instalada; requiere fallback externo CRON_SECRET documentado)';
  END IF;
END $$;
