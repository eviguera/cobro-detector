-- Verificación de READ-ONLY del estado endurecido de la BD.
-- Uso:
--   psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -f scripts/verify-db-hardening.sql
-- Falla con EXCEPTION si el entorno no tiene aplicados los fixes de 2026-11-23
-- ni la correctiva P0 de 2026-12-08 (20261208000000_db_hardening2_p0.sql).
-- Los objetos NOT VALID preexistentes se reportan con NOTICE (su VALIDATE
-- va en la ventana de mantenimiento, después de aplicar la cadena completa).

DO $$
DECLARE
  v_reloptions TEXT[];
  v_view RECORD;
  v_invalid RECORD;
BEGIN
  -- 1) TODAS las vistas públicas deben aplicar RLS como el caller.
  --    Sin security_invoker, la vista corre con permisos del owner y
  --    evade el RLS de las tablas base (cross-tenant).
  FOR v_view IN
    SELECT c.relname, c.reloptions
      FROM pg_class c
      JOIN pg_namespace n ON n.oid = c.relnamespace
     WHERE n.nspname = 'public' AND c.relkind = 'v'
  LOOP
    IF v_view.reloptions IS NULL OR NOT (v_view.reloptions @> ARRAY['security_invoker=true']) THEN
      RAISE EXCEPTION 'FALTA: vista % sin security_invoker=true (RLS de tablas base se salta)', v_view.relname;
    END IF;
    RAISE NOTICE 'OK vista % security_invoker', v_view.relname;
  END LOOP;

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

  -- 8) analyses_with_company no debe exponer llaves de cifrado (si existe).
  IF to_regclass('public.analyses_with_company') IS NOT NULL THEN
    IF EXISTS (
      SELECT 1 FROM information_schema.columns
       WHERE table_schema = 'public' AND table_name = 'analyses_with_company'
         AND column_name IN ('encryption_key_base64', 'encryption_key_iv')
    ) THEN
      RAISE EXCEPTION 'FALTA: analyses_with_company expone encryption_key_base64/iv';
    END IF;
    RAISE NOTICE 'OK analyses_with_company sin llaves';
  ELSE
    RAISE NOTICE 'AVISO analyses_with_company no existe (se omite chequeo de columnas)';
  END IF;

  -- 9) anon no debe poder ejecutar verify_api_key (solo authenticated /
  --    service_role; el uso legítimo es api-svc con service_role).
  IF to_regprocedure('public.verify_api_key(text)') IS NULL THEN
    RAISE EXCEPTION 'FALTA: public.verify_api_key(text) no existe';
  END IF;
  IF has_function_privilege('anon', 'public.verify_api_key(text)', 'EXECUTE') THEN
    RAISE EXCEPTION 'FALTA: verify_api_key ejecutable por anon';
  END IF;
  RAISE NOTICE 'OK verify_api_key sin EXECUTE para anon';

  -- 10) Constraints NOT VALID: solo se reportan (NOTICE). Su VALIDATE va
  --     en ventana de mantenimiento tras la cadena completa; exigirlos
  --     validados acá haría fallar la verificación pre-ventana.
  FOR v_invalid IN
    SELECT c.conname AS name, c.conrelid::regclass::text AS relation
      FROM pg_constraint c
      JOIN pg_namespace n ON n.oid = c.connamespace
     WHERE n.nspname = 'public' AND NOT c.convalidated
  LOOP
    RAISE NOTICE 'NOT VALID (pendiente VALIDATE en ventana): constraint % en %',
      v_invalid.name, v_invalid.relation;
  END LOOP;

  -- 11) Índices inválidos (indisvalid=false, p.ej. un CONCURRENTLY fallido):
  --     un índice inválido no acelera nada pero sí bloquea/engaña al
  --     planner en rebuilds; eso sí es exigible antes de la ventana.
  IF EXISTS (
    SELECT 1
      FROM pg_index i
      JOIN pg_class c ON c.oid = i.indexrelid
      JOIN pg_namespace n ON n.oid = c.relnamespace
     WHERE n.nspname = 'public' AND NOT i.indisvalid
  ) THEN
    SELECT c.relname INTO v_view
      FROM pg_index i
      JOIN pg_class c ON c.oid = i.indexrelid
      JOIN pg_namespace n ON n.oid = c.relnamespace
     WHERE n.nspname = 'public' AND NOT i.indisvalid
     LIMIT 1;
    RAISE EXCEPTION 'FALTA: índice inválido % (indisvalid=false); reconstruir con REINDEX CONCURRENTLY', v_view.relname;
  END IF;
  RAISE NOTICE 'OK sin índices inválidos';
END $$;
