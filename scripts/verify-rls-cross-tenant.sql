\set ON_ERROR_STOP on
-- ============================================================
-- Item 8 — Suite SQL cross-tenant + RLS + grants + verify_api_key
-- Ejecutar como postgres en una base local desechable con las migraciones aplicadas:
--   psql -X -v ON_ERROR_STOP=1 "postgresql://postgres:postgres@127.0.0.1:<puerto>/postgres" -f scripts/verify-rls-cross-tenant.sql
-- Imprime lineas "PASS | ..." y "FAIL | ..." (sobresalidas como NOTICE).
-- Requiere frontend/supabase/schema.sql + migraciones 20261214000000 y 20261215000000.
-- ============================================================

\echo '=== 0. HELPERS ==='
DROP SCHEMA IF EXISTS item8_test CASCADE;
CREATE SCHEMA item8_test;
GRANT USAGE ON SCHEMA item8_test TO anon, authenticated, service_role;

CREATE FUNCTION item8_test.assert_eq(p_label text, p_actual bigint, p_expected bigint)
RETURNS void LANGUAGE plpgsql AS $$
BEGIN
  IF p_actual IS NOT DISTINCT FROM p_expected THEN
    RAISE NOTICE 'PASS | % | actual=% expected=%', p_label, p_actual, p_expected;
  ELSE
    RAISE NOTICE 'FAIL | % | actual=% expected=%', p_label, p_actual, p_expected;
  END IF;
END $$;

CREATE FUNCTION item8_test.assert_text(p_label text, p_actual text, p_expected text)
RETURNS void LANGUAGE plpgsql AS $$
BEGIN
  IF p_actual IS NOT DISTINCT FROM p_expected THEN
    RAISE NOTICE 'PASS | % | actual=%', p_label, p_actual;
  ELSE
    RAISE NOTICE 'FAIL | % | actual=% expected=%', p_label, p_actual, p_expected;
  END IF;
END $$;

CREATE FUNCTION item8_test.assert_true(p_label text, p_val boolean)
RETURNS void LANGUAGE plpgsql AS $$
BEGIN
  IF p_val IS TRUE THEN
    RAISE NOTICE 'PASS | % | true', p_label;
  ELSE
    RAISE NOTICE 'FAIL | % | false', p_label;
  END IF;
END $$;

CREATE FUNCTION item8_test.exec_count(p_sql text)
RETURNS bigint LANGUAGE plpgsql AS $$
DECLARE n bigint;
BEGIN
  EXECUTE p_sql;
  GET DIAGNOSTICS n = ROW_COUNT;
  RETURN n;
END $$;

CREATE FUNCTION item8_test.expect_blocked(p_label text, p_sql text)
RETURNS void LANGUAGE plpgsql AS $$
BEGIN
  BEGIN
    EXECUTE p_sql;
    RAISE NOTICE 'FAIL | % | expected error but statement succeeded', p_label;
  EXCEPTION
    WHEN insufficient_privilege THEN
      RAISE NOTICE 'PASS | % | blocked SQLSTATE=% (%)', p_label, SQLSTATE, SQLERRM;
    WHEN check_violation THEN
      RAISE NOTICE 'PASS | % | blocked SQLSTATE=% (%)', p_label, SQLSTATE, SQLERRM;
  END;
END $$;

CREATE FUNCTION item8_test.check_blocked_select(p_label text, p_sql text)
RETURNS void LANGUAGE plpgsql AS $$
DECLARE n bigint;
BEGIN
  BEGIN
    EXECUTE p_sql INTO n;
    IF n = 0 THEN
      RAISE NOTICE 'PASS | % | rows=0', p_label;
    ELSE
      RAISE NOTICE 'FAIL | % | rows=% (expected 0)', p_label, n;
    END IF;
  EXCEPTION
    WHEN insufficient_privilege THEN
      RAISE NOTICE 'PASS | % | blocked SQLSTATE=%', p_label, SQLSTATE;
  END;
END $$;

CREATE FUNCTION item8_test.try_verify_key(p_label text)
RETURNS void LANGUAGE plpgsql AS $$
DECLARE r record;
BEGIN
  BEGIN
    SELECT * INTO r FROM public.verify_api_key('item8-invalid-key-does-not-exist');
    IF r.valid IS FALSE AND r.key_id IS NULL AND r.user_id IS NULL THEN
      RAISE NOTICE 'PASS | % | executed valid=false key_id=NULL user_id=NULL (no data leaked)', p_label;
    ELSE
      RAISE NOTICE 'FAIL | % | executed valid=% key_id=% user_id=%', p_label, r.valid, r.key_id, r.user_id;
    END IF;
  EXCEPTION
    WHEN insufficient_privilege THEN
      RAISE NOTICE 'PASS | % | blocked SQLSTATE=% (%)', p_label, SQLSTATE, SQLERRM;
  END;
END $$;

GRANT EXECUTE ON ALL FUNCTIONS IN SCHEMA item8_test TO anon, authenticated, service_role;

\echo '=== 1. SETUP (as postgres): users A/B + seed ==='
-- Cleanup previo por si se re-ejecuta
DELETE FROM public.payment_events WHERE mp_payment_id IN ('item8_pay_A', 'item8_pay_B', 'item8_pay_evil');
DELETE FROM public.events WHERE id IN ('e0000000-0000-4000-8000-0000000000a1','e0000000-0000-4000-8000-0000000000b1','e0000000-0000-4000-8000-0000000000a2');
DELETE FROM public.api_logs WHERE endpoint LIKE '/item8/%';
DELETE FROM public.analyses WHERE id IN ('a0000000-0000-4000-8000-000000000001','b0000000-0000-4000-8000-000000000002','b0000000-0000-4000-8000-000000000003','a0000000-0000-4000-8000-000000000004');
DELETE FROM auth.users WHERE id IN ('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa','bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb');

INSERT INTO auth.users (id, email, aud, role, email_confirmed_at, raw_app_meta_data, raw_user_meta_data, created_at, updated_at)
VALUES
  ('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', 'item8-user-a@test.local', 'authenticated', 'authenticated', now(), '{}'::jsonb, '{}'::jsonb, now(), now()),
  ('bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb', 'item8-user-b@test.local', 'authenticated', 'authenticated', now(), '{}'::jsonb, '{}'::jsonb, now(), now());

-- El trigger on_auth_user_created debe haber creado profiles y credits
SELECT item8_test.assert_eq('setup: profiles A y B creados por trigger', (SELECT count(*) FROM public.profiles WHERE id IN ('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa','bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb')), 2);
SELECT item8_test.assert_eq('setup: credits A y B creados por trigger', (SELECT count(*) FROM public.credits WHERE user_id IN ('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa','bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb')), 2);

-- analyses: A1 (A), B1 (B, con filas hijas), B2 (B, sin hijas para intentos de INSERT), A2 (A, sin hijas)
INSERT INTO public.analyses (id, user_id, file_name, file_type, status) VALUES
  ('a0000000-0000-4000-8000-000000000001', 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', 'item8-A1.csv', 'csv', 'processing'),
  ('b0000000-0000-4000-8000-000000000002', 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb', 'item8-B1.csv', 'csv', 'processing'),
  ('b0000000-0000-4000-8000-000000000003', 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb', 'item8-B2.csv', 'csv', 'processing'),
  ('a0000000-0000-4000-8000-000000000004', 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', 'item8-A2.csv', 'csv', 'processing');

INSERT INTO public.claim_tracking (analysis_id, user_id, status, notes) VALUES
  ('a0000000-0000-4000-8000-000000000001', 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', 'draft', 'CLAIM-A'),
  ('b0000000-0000-4000-8000-000000000002', 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb', 'draft', 'CLAIM-B');

INSERT INTO public.anomaly_feedback (analysis_id, user_id, anomaly_key, anomaly_type, reason, comment) VALUES
  ('a0000000-0000-4000-8000-000000000001', 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', 'key-A', 'fee', 'not_applicable', 'FEEDBACK-A'),
  ('b0000000-0000-4000-8000-000000000002', 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb', 'key-B', 'fee', 'not_applicable', 'FEEDBACK-B');

INSERT INTO public.events (id, user_id, event_type, metadata) VALUES
  ('e0000000-0000-4000-8000-0000000000a1', 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', 'item8_A', '{"who":"A"}'::jsonb),
  ('e0000000-0000-4000-8000-0000000000b1', 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb', 'item8_B', '{"who":"B"}'::jsonb);

INSERT INTO public.api_logs (user_id, endpoint, method, status_code) VALUES
  ('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', '/item8/seed-A', 'GET', 200),
  ('bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb', '/item8/seed-B', 'GET', 200);

INSERT INTO public.payment_events (mp_payment_id, event_type, analysis_id, payload) VALUES
  ('item8_pay_A', 'payment.approved', 'a0000000-0000-4000-8000-000000000001', '{"who":"A"}'::jsonb),
  ('item8_pay_B', 'payment.approved', 'b0000000-0000-4000-8000-000000000002', '{"who":"B"}'::jsonb);

\echo '=== 2. CATALOG / GRANTS / RLS AUDIT (as postgres) ==='
SELECT c.relname, c.relkind, c.relrowsecurity AS rls_enabled, c.relforcerowsecurity AS rls_forced,
       c.reloptions
  FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
 WHERE n.nspname = 'public'
   AND c.relname IN ('analyses','events','product_events','claim_tracking','anomaly_feedback','payment_events','api_logs')
 ORDER BY c.relname;

SELECT tablename, policyname, roles, cmd, qual, with_check
  FROM pg_policies
 WHERE schemaname = 'public'
   AND tablename IN ('analyses','events','product_events','claim_tracking','anomaly_feedback','payment_events','api_logs')
 ORDER BY tablename, policyname;

SELECT table_name, grantee, string_agg(privilege_type, ',' ORDER BY privilege_type) AS privs
  FROM information_schema.role_table_grants
 WHERE table_schema = 'public'
   AND table_name IN ('analyses','events','product_events','claim_tracking','anomaly_feedback','payment_events','api_logs')
   AND grantee IN ('anon','authenticated','service_role')
 GROUP BY 1,2 ORDER BY 1,2;

SELECT 'TRUNCATE base tables anon' AS metric, count(*) AS n FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace
 WHERE n.nspname='public' AND c.relkind='r' AND has_table_privilege('anon', c.oid, 'TRUNCATE')
UNION ALL
SELECT 'TRUNCATE base tables authenticated', count(*) FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace
 WHERE n.nspname='public' AND c.relkind='r' AND has_table_privilege('authenticated', c.oid, 'TRUNCATE')
UNION ALL
SELECT 'TRUNCATE views authenticated (no-op en vista)', count(*) FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace
 WHERE n.nspname='public' AND c.relkind='v' AND has_table_privilege('authenticated', c.oid, 'TRUNCATE')
UNION ALL
SELECT 'TRIGGER base tables authenticated', count(*) FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace
 WHERE n.nspname='public' AND c.relkind='r' AND has_table_privilege('authenticated', c.oid, 'TRIGGER')
UNION ALL
SELECT 'REFERENCES base tables authenticated', count(*) FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace
 WHERE n.nspname='public' AND c.relkind='r' AND has_table_privilege('authenticated', c.oid, 'REFERENCES')
UNION ALL
SELECT 'public tables without RLS (base tables)', count(*) FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace
 WHERE n.nspname='public' AND c.relkind='r' AND NOT c.relrowsecurity;

SELECT 'verify_api_key anon' AS fn, has_function_privilege('anon', 'public.verify_api_key(text)', 'EXECUTE') AS exec
UNION ALL SELECT 'verify_api_key authenticated', has_function_privilege('authenticated', 'public.verify_api_key(text)', 'EXECUTE')
UNION ALL SELECT 'verify_api_key service_role', has_function_privilege('service_role', 'public.verify_api_key(text)', 'EXECUTE')
UNION ALL SELECT 'cleanup_old_api_logs anon', has_function_privilege('anon', 'public.cleanup_old_api_logs()', 'EXECUTE')
UNION ALL SELECT 'cleanup_old_api_logs authenticated', has_function_privilege('authenticated', 'public.cleanup_old_api_logs()', 'EXECUTE')
UNION ALL SELECT 'cleanup_old_api_logs service_role', has_function_privilege('service_role', 'public.cleanup_old_api_logs()', 'EXECUTE');

DO $$
BEGIN
  IF to_regprocedure('public.cleanup_append_only_tables(integer)') IS NOT NULL THEN
    RAISE NOTICE 'cleanup_append_only_tables privileges: anon=% authenticated=% service_role=%',
      has_function_privilege('anon', 'public.cleanup_append_only_tables(integer)', 'EXECUTE'),
      has_function_privilege('authenticated', 'public.cleanup_append_only_tables(integer)', 'EXECUTE'),
      has_function_privilege('service_role', 'public.cleanup_append_only_tables(integer)', 'EXECUTE');
  ELSE
    RAISE NOTICE 'cleanup_append_only_tables: NOT PRESENT in this scenario';
  END IF;
END $$;

SELECT 'SECURITY DEFINER functions without search_path' AS metric, count(*) AS n
  FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace
 WHERE n.nspname IN ('public','internal') AND p.prosecdef
   AND NOT EXISTS (SELECT 1 FROM unnest(COALESCE(p.proconfig, ARRAY[]::text[])) cfg WHERE cfg LIKE 'search_path=%');

SELECT p.proname, pg_get_function_identity_arguments(p.oid) AS args, p.proconfig
  FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace
 WHERE n.nspname IN ('public','internal') AND p.prosecdef
 ORDER BY n.nspname, p.proname;

SELECT EXISTS (SELECT 1 FROM pg_extension WHERE extname='pg_cron') AS pg_cron_installed;
DO $$
DECLARE n bigint;
BEGIN
  IF EXISTS (SELECT 1 FROM pg_extension WHERE extname='pg_cron') THEN
    EXECUTE 'SELECT count(*) FROM cron.job' INTO n;
    RAISE NOTICE 'pg_cron_jobs=%', n;
  ELSE
    RAISE NOTICE 'pg_cron_jobs=NOT_AVAILABLE (extension pg_cron no instalada en local)';
  END IF;
END $$;

\echo '=== 3. ROLE authenticated AS USER A ==='
BEGIN;
SET LOCAL ROLE authenticated;
SET LOCAL request.jwt.claim.sub = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
SELECT current_user AS current_role, auth.uid() AS uid_A;
SELECT item8_test.assert_text('auth.uid() = A', auth.uid()::text, 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa');

-- 3.1 analyses
SELECT item8_test.assert_eq('A SELECT analyses de B = 0', (SELECT count(*) FROM public.analyses WHERE user_id = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb'), 0);
SELECT item8_test.assert_eq('A SELECT analyses propias (A1) = 1', (SELECT count(*) FROM public.analyses WHERE id = 'a0000000-0000-4000-8000-000000000001'), 1);
SELECT item8_test.expect_blocked('A UPDATE analyses de B bloqueado', $$UPDATE public.analyses SET file_name = 'hacked' WHERE id = 'b0000000-0000-4000-8000-000000000002'$$);
SELECT item8_test.assert_eq('A DELETE analyses de B = 0 filas', item8_test.exec_count($$DELETE FROM public.analyses WHERE id = 'b0000000-0000-4000-8000-000000000002'$$), 0);
SELECT item8_test.expect_blocked('A INSERT analyses con user_id=B bloqueado', $$INSERT INTO public.analyses (user_id, file_name, file_type) VALUES ('bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb', 'item8-evil.csv', 'csv')$$);
SELECT item8_test.assert_eq('A INSERT analyses propia = 1 fila', item8_test.exec_count($$INSERT INTO public.analyses (user_id, file_name, file_type) VALUES ('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', 'item8-A-own.csv', 'csv')$$), 1);
SELECT item8_test.assert_eq('A DELETE analyses propia = 1 fila', item8_test.exec_count($$DELETE FROM public.analyses WHERE file_name = 'item8-A-own.csv'$$), 1);

-- 3.2 events
SELECT item8_test.assert_eq('A SELECT events de B = 0', (SELECT count(*) FROM public.events WHERE user_id = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb'), 0);
SELECT item8_test.assert_eq('A SELECT events propios = 1', (SELECT count(*) FROM public.events WHERE user_id = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'), 1);
SELECT item8_test.expect_blocked('A INSERT events con user_id=B bloqueado', $$INSERT INTO public.events (user_id, event_type) VALUES ('bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb', 'item8_evil')$$);
SELECT item8_test.assert_eq('A INSERT events propio = 1 fila', item8_test.exec_count($$INSERT INTO public.events (user_id, event_type) VALUES ('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', 'item8_A2')$$), 1);
SELECT item8_test.expect_blocked('A UPDATE events de B bloqueado', $$UPDATE public.events SET event_type='hacked' WHERE id='e0000000-0000-4000-8000-0000000000b1'$$);
SELECT item8_test.expect_blocked('A DELETE events de B bloqueado', $$DELETE FROM public.events WHERE id='e0000000-0000-4000-8000-0000000000b1'$$);

-- 3.3 claim_tracking
SELECT item8_test.assert_eq('A SELECT claim_tracking de B = 0', (SELECT count(*) FROM public.claim_tracking WHERE user_id = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb'), 0);
SELECT item8_test.assert_eq('A SELECT claim_tracking propio = 1', (SELECT count(*) FROM public.claim_tracking WHERE user_id = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'), 1);
SELECT item8_test.assert_eq('A UPDATE claim_tracking de B = 0 filas', item8_test.exec_count($$UPDATE public.claim_tracking SET notes='hacked' WHERE user_id='bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb'$$), 0);
SELECT item8_test.assert_eq('A DELETE claim_tracking de B = 0 filas', item8_test.exec_count($$DELETE FROM public.claim_tracking WHERE user_id='bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb'$$), 0);
SELECT item8_test.expect_blocked('A INSERT claim_tracking con user_id=B bloqueado', $$INSERT INTO public.claim_tracking (analysis_id, user_id) VALUES ('b0000000-0000-4000-8000-000000000003','bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb')$$);
SELECT item8_test.assert_eq('A INSERT claim_tracking propia (A2) = 1 fila', item8_test.exec_count($$INSERT INTO public.claim_tracking (analysis_id, user_id) VALUES ('a0000000-0000-4000-8000-000000000004','aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa')$$), 1);
SELECT item8_test.assert_eq('A UPSERT claim_tracking propia (ON CONFLICT analysis_id) = 1 fila', item8_test.exec_count($$INSERT INTO public.claim_tracking (analysis_id, user_id, status, notes) VALUES ('a0000000-0000-4000-8000-000000000004','aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa','sent','upsert-ok') ON CONFLICT (analysis_id) DO UPDATE SET status = EXCLUDED.status, notes = EXCLUDED.notes$$), 1);
SELECT item8_test.assert_text('A UPSERT claim_tracking propia persiste status=sent', (SELECT status FROM public.claim_tracking WHERE analysis_id='a0000000-0000-4000-8000-000000000004'), 'sent');
SELECT item8_test.assert_eq('A DELETE claim_tracking propia (A2) = 1 fila', item8_test.exec_count($$DELETE FROM public.claim_tracking WHERE analysis_id='a0000000-0000-4000-8000-000000000004'$$), 1);

-- 3.4 anomaly_feedback
SELECT item8_test.assert_eq('A SELECT anomaly_feedback de B = 0', (SELECT count(*) FROM public.anomaly_feedback WHERE user_id = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb'), 0);
SELECT item8_test.assert_eq('A SELECT anomaly_feedback propio = 1', (SELECT count(*) FROM public.anomaly_feedback WHERE user_id = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'), 1);
SELECT item8_test.assert_eq('A UPDATE anomaly_feedback de B = 0 filas', item8_test.exec_count($$UPDATE public.anomaly_feedback SET comment='hacked' WHERE user_id='bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb'$$), 0);
SELECT item8_test.assert_eq('A DELETE anomaly_feedback de B = 0 filas', item8_test.exec_count($$DELETE FROM public.anomaly_feedback WHERE user_id='bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb'$$), 0);
SELECT item8_test.expect_blocked('A INSERT anomaly_feedback con user_id=B bloqueado', $$INSERT INTO public.anomaly_feedback (analysis_id, user_id, anomaly_key) VALUES ('b0000000-0000-4000-8000-000000000003','bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb','evil')$$);
SELECT item8_test.assert_eq('A UPSERT anomaly_feedback propia (ON CONFLICT) = 1 fila', item8_test.exec_count($$INSERT INTO public.anomaly_feedback (analysis_id, user_id, anomaly_key, reason, comment) VALUES ('a0000000-0000-4000-8000-000000000001','aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa','key-A','wrong_amount','upsert-ok') ON CONFLICT (user_id, analysis_id, anomaly_key) DO UPDATE SET reason = EXCLUDED.reason, comment = EXCLUDED.comment$$), 1);
SELECT item8_test.assert_text('A UPSERT anomaly_feedback propia persiste reason=wrong_amount', (SELECT reason FROM public.anomaly_feedback WHERE anomaly_key='key-A' AND user_id='aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'), 'wrong_amount');
SELECT item8_test.assert_eq('A INSERT anomaly_feedback propia nueva = 1 fila', item8_test.exec_count($$INSERT INTO public.anomaly_feedback (analysis_id, user_id, anomaly_key, reason) VALUES ('a0000000-0000-4000-8000-000000000001','aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa','key-A2','duplicate')$$), 1);

-- 3.5 api_logs
SELECT item8_test.assert_eq('A SELECT api_logs de B = 0', (SELECT count(*) FROM public.api_logs WHERE user_id = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb'), 0);
SELECT item8_test.assert_eq('A SELECT api_logs propios = 1', (SELECT count(*) FROM public.api_logs WHERE user_id = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'), 1);
SELECT item8_test.assert_eq('A UPDATE api_logs de B = 0 filas', item8_test.exec_count($$UPDATE public.api_logs SET endpoint='/hacked' WHERE user_id='bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb'$$), 0);
SELECT item8_test.assert_eq('A DELETE api_logs de B = 0 filas', item8_test.exec_count($$DELETE FROM public.api_logs WHERE user_id='bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb'$$), 0);
SELECT item8_test.expect_blocked('A INSERT api_logs con user_id=B bloqueado', $$INSERT INTO public.api_logs (user_id, endpoint, method, status_code) VALUES ('bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb','/item8/evil','GET',200)$$);
SELECT item8_test.assert_eq('A INSERT api_logs propio = 1 fila', item8_test.exec_count($$INSERT INTO public.api_logs (user_id, endpoint, method, status_code) VALUES ('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa','/item8/own','GET',200)$$), 1);
SELECT item8_test.assert_eq('A UPDATE api_logs propio = 0 filas (sin policy UPDATE)', item8_test.exec_count($$UPDATE public.api_logs SET endpoint='/item8/hacked' WHERE endpoint='/item8/own'$$), 0);

-- 3.6 payment_events (service_role only; sin policies y sin grant a authenticated)
SELECT item8_test.check_blocked_select('A SELECT payment_events propios', 'SELECT count(*) FROM public.payment_events WHERE analysis_id = ''a0000000-0000-4000-8000-000000000001''');
SELECT item8_test.check_blocked_select('A SELECT payment_events de B', 'SELECT count(*) FROM public.payment_events WHERE analysis_id = ''b0000000-0000-4000-8000-000000000002''');
SELECT item8_test.expect_blocked('A UPDATE payment_events de B bloqueado', $$UPDATE public.payment_events SET event_type='hacked' WHERE mp_payment_id='item8_pay_B'$$);
SELECT item8_test.expect_blocked('A DELETE payment_events de B bloqueado', $$DELETE FROM public.payment_events WHERE mp_payment_id='item8_pay_B'$$);
SELECT item8_test.expect_blocked('A INSERT payment_events bloqueado', $$INSERT INTO public.payment_events (mp_payment_id, event_type) VALUES ('item8_pay_evil','evil')$$);

-- 3.7 product_events view (security_invoker)
SELECT item8_test.assert_eq('A SELECT product_events de B = 0', (SELECT count(*) FROM public.product_events WHERE user_id = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb'), 0);
SELECT item8_test.assert_eq('A SELECT product_events propios = 2 (seed + insert events previo en la misma tx)', (SELECT count(*) FROM public.product_events WHERE user_id = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'), 2);
SELECT item8_test.expect_blocked('A INSERT product_events con user_id=B bloqueado (RLS events)', $$INSERT INTO public.product_events (user_id, event_type) VALUES ('bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb','item8_evil')$$);
SELECT item8_test.assert_eq('A INSERT product_events propio = 1 fila', item8_test.exec_count($$INSERT INTO public.product_events (user_id, event_type) VALUES ('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa','item8_A_view')$$), 1);
SELECT item8_test.assert_eq('A SELECT product_events propios = 3 tras insert', (SELECT count(*) FROM public.product_events WHERE user_id = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'), 3);

-- 3.8 verify_api_key como authenticated
SELECT item8_test.try_verify_key('authenticated CALL verify_api_key(invalid)');
ROLLBACK;

\echo '=== 4. ROLE anon ==='
BEGIN;
SET LOCAL ROLE anon;
SELECT current_user AS current_role, auth.uid() AS uid_anon;
SELECT item8_test.check_blocked_select('anon SELECT events', 'SELECT count(*) FROM public.events');
SELECT item8_test.check_blocked_select('anon SELECT product_events', 'SELECT count(*) FROM public.product_events');
SELECT item8_test.check_blocked_select('anon SELECT claim_tracking', 'SELECT count(*) FROM public.claim_tracking');
SELECT item8_test.check_blocked_select('anon SELECT anomaly_feedback', 'SELECT count(*) FROM public.anomaly_feedback');
SELECT item8_test.check_blocked_select('anon SELECT api_logs', 'SELECT count(*) FROM public.api_logs');
SELECT item8_test.check_blocked_select('anon SELECT payment_events', 'SELECT count(*) FROM public.payment_events');
SELECT item8_test.check_blocked_select('anon SELECT analyses', 'SELECT count(*) FROM public.analyses');
SELECT item8_test.expect_blocked('anon INSERT events bloqueado', $$INSERT INTO public.events (user_id, event_type) VALUES ('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa','anon_evil')$$);
SELECT item8_test.expect_blocked('anon INSERT claim_tracking bloqueado', $$INSERT INTO public.claim_tracking (analysis_id, user_id) VALUES ('a0000000-0000-4000-8000-000000000004','aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa')$$);
SELECT item8_test.expect_blocked('anon INSERT anomaly_feedback bloqueado', $$INSERT INTO public.anomaly_feedback (analysis_id, user_id, anomaly_key) VALUES ('a0000000-0000-4000-8000-000000000004','aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa','anon-evil')$$);
SELECT item8_test.try_verify_key('anon CALL verify_api_key(invalid)');
ROLLBACK;

\echo '=== 5. ROLE service_role: verify_api_key(invalid) ==='
BEGIN;
SET LOCAL ROLE service_role;
SELECT current_user AS current_role;
SELECT item8_test.try_verify_key('service_role CALL verify_api_key(invalid)');
SELECT valid, key_id, user_id, permissions, rate_limit FROM public.verify_api_key('item8-invalid-key-does-not-exist');
ROLLBACK;

\echo '=== 6. POST-CHECKS (as postgres): datos de B intactos ==='
SELECT item8_test.assert_text('B analyses intacta', (SELECT file_name FROM public.analyses WHERE id='b0000000-0000-4000-8000-000000000002'), 'item8-B1.csv');
SELECT item8_test.assert_text('B claim_tracking intacta', (SELECT notes FROM public.claim_tracking WHERE analysis_id='b0000000-0000-4000-8000-000000000002'), 'CLAIM-B');
SELECT item8_test.assert_text('B anomaly_feedback intacto', (SELECT comment FROM public.anomaly_feedback WHERE anomaly_key='key-B'), 'FEEDBACK-B');
SELECT item8_test.assert_text('B event intacto', (SELECT event_type FROM public.events WHERE id='e0000000-0000-4000-8000-0000000000b1'), 'item8_B');
SELECT item8_test.assert_text('B api_log intacto', (SELECT endpoint FROM public.api_logs WHERE user_id='bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb'), '/item8/seed-B');
SELECT item8_test.assert_text('B payment_event intacto', (SELECT event_type FROM public.payment_events WHERE mp_payment_id='item8_pay_B'), 'payment.approved');

SELECT item8_test.assert_text('product_events reloptions contiene security_invoker=true',
  (SELECT CASE WHEN reloptions @> ARRAY['security_invoker=true'] THEN 'yes' ELSE 'no' END FROM pg_class WHERE oid='public.product_events'::regclass),
  'yes');

\echo '=== 7. CLEANUP (as postgres) ==='
DROP SCHEMA IF EXISTS item8_test CASCADE;
DELETE FROM public.payment_events WHERE mp_payment_id IN ('item8_pay_A', 'item8_pay_B', 'item8_pay_evil');
DELETE FROM public.events WHERE user_id IN ('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa','bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb');
DELETE FROM public.api_logs WHERE endpoint LIKE '/item8/%';
DELETE FROM public.analyses WHERE id IN ('a0000000-0000-4000-8000-000000000001','b0000000-0000-4000-8000-000000000002','b0000000-0000-4000-8000-000000000003','a0000000-0000-4000-8000-000000000004');
DELETE FROM auth.users WHERE id IN ('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa','bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb');
\echo '=== DONE ==='
