-- scripts/verify-cloud-drift.sql
-- Auditoría READ-ONLY de drift/seguridad de BD (Supabase/Postgres) para cobro-detector.
-- Objetivo: detectar diferencias entre el ledger remoto de migraciones y las migraciones
-- locales del repo, y verificar RLS/grants/policies/funciones/product_events sin exponer
-- datos de negocio, PII ni secretos. SOLO lee catálogo/metadatos.
--
-- Seguridad/forma:
--   - 100% SELECT dentro de BEGIN TRANSACTION READ ONLY; ... ROLLBACK; (cero DDL/DML/DO/SET).
--   - Un único SELECT unificado (UNION ALL) para que Supabase SQL Editor muestre un solo grid.
--   - No asume extensiones opcionales (pg_cron se reporta por catálogo; cron.job queda comentado).
--   - No referencia tablas de negocio directamente (solo catálogos + funciones de privilegios
--     guardadas por existencia de rol). ÚNICO supuesto de existencia (documentado): el esquema
--     Supabase `supabase_migrations.schema_migrations(version, ...)` usado por la CLI/Integration.
--
-- Cómo correr (copiar y pegar completo):
--   1) Supabase SQL Editor: pega este archivo completo y presiona Run. El resultado es un solo grid.
--      Si tu cliente ocultara el grid por el ROLLBACK final, ejecuta desde la línea `WITH` hasta
--      el `;` del SELECT manteniendo la sesión en read-only (o usa psql).
--   2) psql local/remoto (solo lectura): psql -X -v ON_ERROR_STOP=1 -f scripts/verify-cloud-drift.sql "$DATABASE_URL"
--
-- local_versions se refrescó desde supabase/migrations/*.sql en commit 8dcfd4c660de62f584c626441575e3f7aa62462d (main, incluye 20261225000000).
-- Para refrescar: reemplaza la lista VALUES de local_versions con los prefijos de versión
-- (antes del primer "_") de `ls supabase/migrations/*.sql | sort`.
--
BEGIN TRANSACTION READ ONLY;

WITH
local_versions(version) AS (
  VALUES
    ('20261109'),
    ('20261110000100'),
    ('20261110000200'),
    ('20261113000000'),
    ('20261113100000'),
    ('20261113110000'),
    ('20261119000000'),
    ('20261119000100'),
    ('20261123000000'),
    ('20261208000000'),
    ('20261213000000'),
    ('20261214000000'),
    ('20261215000000'),
    ('20261225000000')
),
lv AS (
  SELECT version::text AS version FROM local_versions
),
remote_versions AS (
  SELECT sm.version::text AS version
  FROM supabase_migrations.schema_migrations sm
),
remote_only AS (
  SELECT r.version FROM remote_versions r
  EXCEPT
  SELECT l.version FROM lv l
),
local_only AS (
  SELECT l.version FROM lv l
  EXCEPT
  SELECT r.version FROM remote_versions r
),
sensitive_tables(tbl) AS (
  VALUES
    ('analyses'),
    ('events'),
    ('claim_tracking'),
    ('anomaly_feedback'),
    ('payment_events'),
    ('api_logs')
),
roles_of_interest(rol) AS (
  VALUES ('anon'), ('authenticated'), ('service_role')
),
privs(priv) AS (
  VALUES ('SELECT'), ('INSERT'), ('UPDATE'), ('DELETE'), ('TRUNCATE'), ('REFERENCES'), ('TRIGGER')
),
fn_privs(priv) AS (
  VALUES ('EXECUTE')
),
public_tables AS (
  SELECT c.oid, c.relname, c.relrowsecurity, c.relforcerowsecurity, c.relkind, c.relowner, c.relacl
  FROM pg_class c
  JOIN pg_namespace n ON n.oid = c.relnamespace
  WHERE n.nspname = 'public' AND c.relkind IN ('r','p')
),
sensitive_present AS (
  SELECT st.tbl, c.oid, c.relrowsecurity, c.relforcerowsecurity, c.relacl, c.relowner
  FROM sensitive_tables st
  LEFT JOIN public_tables c ON c.relname = st.tbl
),
policy_rows AS (
  SELECT p.schemaname, p.tablename, p.policyname, p.permissive, p.roles, p.cmd,
         replace(coalesce(p.qual,''), chr(10), ' ') AS qual,
         replace(coalesce(p.with_check,''), chr(10), ' ') AS with_check
  FROM pg_policies p
  WHERE p.schemaname = 'public'
),
sensitive_policies AS (
  SELECT pr.*
  FROM policy_rows pr
  JOIN sensitive_tables st ON st.tbl = pr.tablename
),
public_table_acl AS (
  SELECT pt.relname,
         COALESCE((
           SELECT string_agg(
             DISTINCT CASE WHEN a.grantee = 0 THEN 'PUBLIC' ELSE coalesce(r.rolname, a.grantee::text) END
             || ':' || a.privilege_type,
             ', ' ORDER BY CASE WHEN a.grantee = 0 THEN 'PUBLIC' ELSE coalesce(r.rolname, a.grantee::text) END || ':' || a.privilege_type
           )
           FROM aclexplode(pt.relacl) a
           LEFT JOIN pg_roles r ON r.oid = a.grantee
         ), '(default/none)') AS acl_summary
  FROM public_tables pt
),
sensitive_fns AS (
  SELECT p.oid, p.proname, p.prosecdef, p.proconfig, p.proacl, p.proowner,
         pg_get_function_identity_arguments(p.oid) AS args,
         n.nspname
  FROM pg_proc p
  JOIN pg_namespace n ON n.oid = p.pronamespace
  WHERE n.nspname = 'public'
    AND p.prokind = 'f'
    AND (
      p.prosecdef
      OR p.proname ~* '(credit|payment|verify|api_key|cleanup|claim|unlock|analysis|refund|confirm_order|mark_analysis|consume_credit|can_access|handle_new_user|ensure_referral|dispatch_outgoing|admin_dashboard|admin_intelligence|count_user_analyses)'
    )
)
SELECT seccion::text, orden::int4, codigo::text, severidad::text, objeto::text, detalle::text
FROM (
  -- 00 META / guardia read-only
  SELECT '00_meta' AS seccion, 1 AS orden, 'META.READ_ONLY' AS codigo,
         CASE WHEN current_setting('transaction_read_only') = 'on' THEN 'OK' ELSE 'CRITICAL' END AS severidad,
         'transaction' AS objeto,
         'transaction_read_only=' || current_setting('transaction_read_only')
           || '; db=' || current_database()
           || '; server_time=' || now()::text
           || '; version=' || replace(left(version(), 120), chr(10), ' ') AS detalle
  UNION ALL
  SELECT '00_meta', 2, 'META.LOCAL_VERSIONS',
         'INFO',
         'supabase/migrations',
         'count=' || (SELECT count(*)::text FROM lv)
           || '; sha=' || '8dcfd4c660de62f584c626441575e3f7aa62462d'
           || '; versions=' || COALESCE((SELECT string_agg(version, ', ' ORDER BY version) FROM lv), '(none)')
  UNION ALL
  SELECT '00_meta', 3, 'META.REMOTE_VERSIONS',
         'INFO',
         'supabase_migrations.schema_migrations',
         'count=' || (SELECT count(*)::text FROM remote_versions)
           || '; versions=' || COALESCE((SELECT string_agg(version, ', ' ORDER BY version) FROM remote_versions), '(none)')

  -- 10 MIGRATIONS ledger diff
  UNION ALL
  SELECT '10_migrations', 10, 'MIGRATIONS.SUMMARY',
         CASE
           WHEN (SELECT count(*) FROM remote_only) > 0 THEN 'CRITICAL'
           WHEN (SELECT count(*) FROM local_only) > 0 THEN 'WARN'
           ELSE 'OK'
         END,
         'ledger_diff',
         'remote_count=' || (SELECT count(*)::text FROM remote_versions)
           || '; local_count=' || (SELECT count(*)::text FROM lv)
           || '; remote_only=' || (SELECT count(*)::text FROM remote_only)
           || '; local_only=' || (SELECT count(*)::text FROM local_only)
           || '; note=remote_only => version en historial remoto sin archivo local (causa "Remote migration versions not found in local migrations directory"); local_only => migración local no registrada en ledger remoto (pendiente/aplicada manualmente: revisar)'
  UNION ALL
  SELECT '10_migrations', 11, 'MIGRATIONS.REMOTE_ONLY',
         'CRITICAL',
         'version=' || ro.version,
         'Versión presente en supabase_migrations.schema_migrations pero SIN archivo en supabase/migrations del repo (drift que rompe el paso migrate de Supabase Integration).'
  FROM remote_only ro
  UNION ALL
  SELECT '10_migrations', 12, 'MIGRATIONS.LOCAL_ONLY',
         'WARN',
         'version=' || lo.version,
         'Migración local no registrada en supabase_migrations.schema_migrations (pendiente de aplicar en esta DB o aplicada manualmente sin registrar; no asumir).'
  FROM local_only lo

  -- 20 PRODUCT_EVENTS / 20261123000000
  UNION ALL
  SELECT '20_product_events', 20, 'PRODUCT_EVENTS.OBJECT',
         CASE
           WHEN c.oid IS NULL THEN 'CRITICAL'
           WHEN c.relkind = 'v' AND coalesce(c.reloptions::text,'') LIKE '%security_invoker=true%' THEN 'OK'
           WHEN c.relkind = 'v' THEN 'CRITICAL'
           ELSE 'WARN'
         END,
         'public.product_events',
         'exists=' || (c.oid IS NOT NULL)::text
           || '; relkind=' || coalesce(c.relkind::text,'(missing)')
           || '; relkind_meaning=' || CASE c.relkind WHEN 'v' THEN 'view' WHEN 'm' THEN 'materialized_view' WHEN 'r' THEN 'table' WHEN 'p' THEN 'partitioned_table' ELSE coalesce(c.relkind::text,'missing') END
           || '; reloptions=' || coalesce(c.reloptions::text,'(none)')
           || '; security_invoker=' || (coalesce(c.reloptions::text,'') LIKE '%security_invoker=true%')::text
           || '; owner=' || coalesce(pg_get_userbyid(c.relowner),'(unknown)')
  FROM (SELECT 1) x
  LEFT JOIN pg_class c ON c.oid = to_regclass('public.product_events')
  UNION ALL
  SELECT '20_product_events', 21, 'PRODUCT_EVENTS.DEFINITION',
         CASE WHEN to_regclass('public.product_events') IS NULL THEN 'CRITICAL' ELSE 'INFO' END,
         'public.product_events',
         COALESCE(
           'viewdef=' || replace(left(pg_get_viewdef(to_regclass('public.product_events'), true), 800), chr(10), ' '),
           'viewdef=(missing)'
         )
  UNION ALL
  SELECT '20_product_events', 22, 'PRODUCT_EVENTS.GRANT',
         CASE
           WHEN r.rol = 'anon' AND COALESCE(CASE WHEN EXISTS(SELECT 1 FROM pg_roles rr WHERE rr.rolname=r.rol) AND to_regclass('public.product_events') IS NOT NULL THEN has_table_privilege(r.rol, 'public.product_events', p.priv) END, false) THEN 'CRITICAL'
           WHEN r.rol = 'authenticated' AND p.priv IN ('SELECT','INSERT') AND COALESCE(CASE WHEN EXISTS(SELECT 1 FROM pg_roles rr WHERE rr.rolname=r.rol) AND to_regclass('public.product_events') IS NOT NULL THEN has_table_privilege(r.rol, 'public.product_events', p.priv) END, false) THEN 'OK'
           WHEN r.rol = 'authenticated' AND p.priv IN ('UPDATE','DELETE','TRUNCATE','REFERENCES','TRIGGER') AND COALESCE(CASE WHEN EXISTS(SELECT 1 FROM pg_roles rr WHERE rr.rolname=r.rol) AND to_regclass('public.product_events') IS NOT NULL THEN has_table_privilege(r.rol, 'public.product_events', p.priv) END, false) THEN 'WARN'
           WHEN r.rol = 'service_role' THEN 'INFO'
           ELSE 'INFO'
         END,
         'public.product_events',
         'role=' || r.rol
           || '; priv=' || p.priv
           || '; role_exists=' || EXISTS(SELECT 1 FROM pg_roles rr WHERE rr.rolname = r.rol)::text
           || '; has_privilege=' || CASE WHEN EXISTS(SELECT 1 FROM pg_roles rr WHERE rr.rolname = r.rol) AND to_regclass('public.product_events') IS NOT NULL
                                         THEN has_table_privilege(r.rol, 'public.product_events', p.priv)::text
                                         ELSE 'n/a' END
           || '; note=20261123000000_db_hardening_fixes.sql espera REVOKE ALL de anon y GRANT SELECT,INSERT a authenticated'
  FROM roles_of_interest r
  CROSS JOIN (VALUES ('SELECT'),('INSERT'),('UPDATE'),('DELETE'),('TRUNCATE'),('REFERENCES'),('TRIGGER')) AS p(priv)
  UNION ALL
  SELECT '20_product_events', 23, 'PRODUCT_EVENTS.GRANT_PUBLIC',
         CASE WHEN COALESCE(bool_or(a.grantee = 0), false) THEN 'WARN' ELSE 'OK' END,
         'public.product_events',
         'PUBLIC_grants=' || COALESCE((
           SELECT string_agg(a2.privilege_type, ', ' ORDER BY a2.privilege_type)
           FROM pg_class c2
           LEFT JOIN LATERAL aclexplode(c2.relacl) a2 ON true
           WHERE c2.oid = to_regclass('public.product_events') AND a2.grantee = 0
         ), '(none)')
  FROM pg_class c
  LEFT JOIN LATERAL aclexplode(c.relacl) a ON true
  WHERE c.oid = to_regclass('public.product_events')
  GROUP BY c.oid

  -- 21 EVENTS
  UNION ALL
  SELECT '21_events', 30, 'EVENTS.OBJECT',
         CASE WHEN c.oid IS NULL THEN 'CRITICAL'
              WHEN c.relrowsecurity THEN 'OK'
              ELSE 'CRITICAL' END,
         'public.events',
         'exists=' || (c.oid IS NOT NULL)::text
           || '; relkind=' || coalesce(c.relkind::text,'(missing)')
           || '; rls_enabled=' || coalesce(c.relrowsecurity::text,'(missing)')
           || '; rls_forced=' || coalesce(c.relforcerowsecurity::text,'(missing)')
           || '; owner=' || coalesce(pg_get_userbyid(c.relowner),'(unknown)')
  FROM (SELECT 1) x
  LEFT JOIN pg_class c
    ON c.oid = to_regclass('public.events')
  UNION ALL
  SELECT '21_events', 31, 'EVENTS.GRANT',
         CASE
           WHEN r.rol = 'anon' AND COALESCE(CASE WHEN EXISTS(SELECT 1 FROM pg_roles rr WHERE rr.rolname=r.rol) AND to_regclass('public.events') IS NOT NULL THEN has_table_privilege(r.rol, 'public.events', p.priv) END, false) THEN 'CRITICAL'
           WHEN r.rol = 'authenticated' AND p.priv IN ('SELECT','INSERT') AND COALESCE(CASE WHEN EXISTS(SELECT 1 FROM pg_roles rr WHERE rr.rolname=r.rol) AND to_regclass('public.events') IS NOT NULL THEN has_table_privilege(r.rol, 'public.events', p.priv) END, false) THEN 'OK'
           WHEN r.rol = 'authenticated' AND p.priv IN ('UPDATE','DELETE') AND COALESCE(CASE WHEN EXISTS(SELECT 1 FROM pg_roles rr WHERE rr.rolname=r.rol) AND to_regclass('public.events') IS NOT NULL THEN has_table_privilege(r.rol, 'public.events', p.priv) END, false) THEN 'WARN'
           ELSE 'INFO'
         END,
         'public.events',
         'role=' || r.rol
           || '; priv=' || p.priv
           || '; role_exists=' || EXISTS(SELECT 1 FROM pg_roles rr WHERE rr.rolname = r.rol)::text
           || '; has_privilege=' || CASE WHEN EXISTS(SELECT 1 FROM pg_roles rr WHERE rr.rolname = r.rol) AND to_regclass('public.events') IS NOT NULL
                                         THEN has_table_privilege(r.rol, 'public.events', p.priv)::text
                                         ELSE 'n/a' END
  FROM roles_of_interest r
  CROSS JOIN (VALUES ('SELECT'),('INSERT'),('UPDATE'),('DELETE'),('TRUNCATE'),('REFERENCES'),('TRIGGER')) AS p(priv)
  UNION ALL
  SELECT '21_events', 32, 'EVENTS.GRANT_PUBLIC',
         CASE WHEN COALESCE(bool_or(a.grantee = 0), false) THEN 'WARN' ELSE 'OK' END,
         'public.events',
         'PUBLIC_grants=' || COALESCE((
           SELECT string_agg(a2.privilege_type, ', ' ORDER BY a2.privilege_type)
           FROM pg_class c2
           LEFT JOIN LATERAL aclexplode(c2.relacl) a2 ON true
           WHERE c2.oid = to_regclass('public.events') AND a2.grantee = 0
         ), '(none)')
  FROM pg_class c
  LEFT JOIN LATERAL aclexplode(c.relacl) a ON true
  WHERE c.oid = to_regclass('public.events')
  GROUP BY c.oid
  UNION ALL
  SELECT '21_events', 33, 'EVENTS.POLICY',
         CASE WHEN count(*) = 0 THEN 'WARN' ELSE 'INFO' END,
         'public.events',
         'policy_count=' || count(*)::text
           || '; policies=' || COALESCE(string_agg(policyname, ', ' ORDER BY policyname), '(none)')
  FROM policy_rows WHERE tablename = 'events'
  UNION ALL
  SELECT '21_events', 34, 'EVENTS.POLICY_DETAIL',
         CASE
           WHEN lower(coalesce(qual,'') ) = 'true' OR lower(coalesce(with_check,'')) = 'true' THEN 'CRITICAL'
           ELSE 'INFO'
         END,
         'public.events.' || policyname,
         'cmd=' || cmd
           || '; roles=' || array_to_string(roles, ',')
           || '; permissive=' || permissive
           || '; qual=' || CASE WHEN qual = '' THEN '(none)' ELSE qual END
           || '; with_check=' || CASE WHEN with_check = '' THEN '(none)' ELSE with_check END
  FROM policy_rows WHERE tablename = 'events'

  -- 30 RLS resumen y tablas sin RLS
  UNION ALL
  SELECT '30_rls', 40, 'RLS.SUMMARY',
         CASE WHEN (SELECT count(*) FROM public_tables WHERE NOT relrowsecurity) > 0 THEN 'CRITICAL' ELSE 'OK' END,
         'public.*',
         'tables_total=' || (SELECT count(*)::text FROM public_tables)
           || '; rls_enabled=' || (SELECT count(*)::text FROM public_tables WHERE relrowsecurity)
           || '; rls_disabled=' || (SELECT count(*)::text FROM public_tables WHERE NOT relrowsecurity)
           || '; rls_forced=' || (SELECT count(*)::text FROM public_tables WHERE relforcerowsecurity)
           || '; note=KPI esperado: 100% tablas en public con RLS habilitada; FORCE RLS se reporta informativo'
  UNION ALL
  SELECT '30_rls', 41, 'RLS.TABLE_NO_RLS',
         'CRITICAL',
         'public.' || pt.relname,
         'relkind=' || pt.relkind::text
           || '; rls_enabled=false'
           || '; rls_forced=' || pt.relforcerowsecurity::text
           || '; owner=' || coalesce(pg_get_userbyid(pt.relowner),'(unknown)')
  FROM public_tables pt
  WHERE NOT pt.relrowsecurity

  -- 30 RLS detalle por tabla sensible
  UNION ALL
  SELECT '30_rls', 42, 'RLS.SENSITIVE_TABLE',
         CASE
           WHEN sp.oid IS NULL THEN 'CRITICAL'
           WHEN NOT sp.relrowsecurity THEN 'CRITICAL'
           ELSE 'OK'
         END,
         'public.' || sp.tbl,
         'exists=' || (sp.oid IS NOT NULL)::text
           || '; rls_enabled=' || coalesce(sp.relrowsecurity::text,'(missing)')
           || '; rls_forced=' || coalesce(sp.relforcerowsecurity::text,'(missing)')
           || '; policies=' || COALESCE((SELECT count(*)::text FROM policy_rows pr WHERE pr.tablename = sp.tbl), '0')
  FROM sensitive_present sp
  UNION ALL
  SELECT '30_rls', 43, 'RLS.SENSITIVE_POLICY',
         CASE
           WHEN lower(coalesce(sp.qual,'')) = 'true' OR lower(coalesce(sp.with_check,'')) = 'true' THEN 'CRITICAL'
           ELSE 'INFO'
         END,
         'public.' || sp.tablename || '.' || sp.policyname,
         'cmd=' || sp.cmd
           || '; roles=' || array_to_string(sp.roles, ',')
           || '; permissive=' || sp.permissive
           || '; qual=' || CASE WHEN sp.qual = '' THEN '(none)' ELSE sp.qual END
           || '; with_check=' || CASE WHEN sp.with_check = '' THEN '(none)' ELSE sp.with_check END
  FROM sensitive_policies sp

  -- Policies permisivas / allow-all en todo public (qual/with_check true)
  UNION ALL
  SELECT '30_rls', 44, 'RLS.ALLOW_ALL_POLICY',
         CASE
           WHEN pr.tablename IN ('analyses','events','claim_tracking','anomaly_feedback','payment_events','api_logs')
                OR pr.roles && ARRAY['anon','public']::name[]
           THEN 'CRITICAL'
           ELSE 'WARN'
         END,
         'public.' || pr.tablename || '.' || pr.policyname,
         'cmd=' || pr.cmd
           || '; roles=' || array_to_string(pr.roles, ',')
           || '; permissive=' || pr.permissive
           || '; qual=' || CASE WHEN pr.qual = '' THEN '(none)' ELSE pr.qual END
           || '; with_check=' || CASE WHEN pr.with_check = '' THEN '(none)' ELSE pr.with_check END
           || '; note=policy allow-all (qual/with_check true) detectada'
  FROM policy_rows pr
  WHERE lower(coalesce(pr.qual,'')) = 'true'
     OR lower(coalesce(pr.with_check,'')) = 'true'

  -- 31 API_LOGS específico
  UNION ALL
  SELECT '31_api_logs', 50, 'API_LOGS.OBJECT',
         CASE WHEN c.oid IS NULL THEN 'CRITICAL'
              WHEN c.relrowsecurity THEN 'OK'
              ELSE 'CRITICAL' END,
         'public.api_logs',
         'exists=' || (c.oid IS NOT NULL)::text
           || '; rls_enabled=' || coalesce(c.relrowsecurity::text,'(missing)')
           || '; rls_forced=' || coalesce(c.relforcerowsecurity::text,'(missing)')
           || '; owner=' || coalesce(pg_get_userbyid(c.relowner),'(unknown)')
  FROM (SELECT 1) x
  LEFT JOIN pg_class c ON c.oid = to_regclass('public.api_logs')
  UNION ALL
  SELECT '31_api_logs', 51, 'API_LOGS.POLICY_PRESENT',
         CASE
           WHEN EXISTS (SELECT 1 FROM policy_rows pr WHERE pr.tablename='api_logs' AND pr.policyname='api_logs_select_own') THEN 'OK'
           ELSE 'WARN'
         END,
         'public.api_logs.api_logs_select_own',
         'present=' || EXISTS (SELECT 1 FROM policy_rows pr WHERE pr.tablename='api_logs' AND pr.policyname='api_logs_select_own')::text
  UNION ALL
  SELECT '31_api_logs', 52, 'API_LOGS.POLICY_PRESENT',
         CASE
           WHEN EXISTS (SELECT 1 FROM policy_rows pr WHERE pr.tablename='api_logs' AND pr.policyname='api_logs_insert_own') THEN 'OK'
           ELSE 'WARN'
         END,
         'public.api_logs.api_logs_insert_own',
         'present=' || EXISTS (SELECT 1 FROM policy_rows pr WHERE pr.tablename='api_logs' AND pr.policyname='api_logs_insert_own')::text
  UNION ALL
  SELECT '31_api_logs', 53, 'API_LOGS.POLICY_DETAIL',
         CASE
           WHEN lower(coalesce(pr.qual,'')) = 'true' OR lower(coalesce(pr.with_check,'')) = 'true' THEN 'CRITICAL'
           ELSE 'INFO'
         END,
         'public.api_logs.' || pr.policyname,
         'cmd=' || pr.cmd
           || '; roles=' || array_to_string(pr.roles, ',')
           || '; permissive=' || pr.permissive
           || '; qual=' || CASE WHEN pr.qual = '' THEN '(none)' ELSE pr.qual END
           || '; with_check=' || CASE WHEN pr.with_check = '' THEN '(none)' ELSE pr.with_check END
  FROM policy_rows pr WHERE pr.tablename = 'api_logs'
  UNION ALL
  SELECT '31_api_logs', 54, 'API_LOGS.COLUMN_GRANTS',
         CASE
           WHEN grantee IN ('anon','PUBLIC') THEN 'CRITICAL'
           WHEN grantee = 'authenticated' AND privilege_type IN ('UPDATE','DELETE','TRUNCATE','REFERENCES','TRIGGER') THEN 'WARN'
           ELSE 'INFO'
         END,
         'public.api_logs.' || column_name,
         'grantee=' || grantee
           || '; privilege=' || privilege_type
           || '; is_grantable=' || is_grantable
  FROM information_schema.column_privileges
  WHERE table_schema = 'public'
    AND table_name = 'api_logs'
    AND grantee IN ('anon', 'authenticated', 'PUBLIC')
    AND column_name IN ('api_key_id','key_hash','user_id','endpoint','method','status_code','created_at')
  UNION ALL
  SELECT '31_api_logs', 55, 'API_LOGS.TABLE_GRANTS',
         CASE
           WHEN r.rol = 'anon' AND COALESCE(CASE WHEN EXISTS(SELECT 1 FROM pg_roles rr WHERE rr.rolname=r.rol) AND to_regclass('public.api_logs') IS NOT NULL THEN has_table_privilege(r.rol, 'public.api_logs', p.priv) END, false) THEN 'CRITICAL'
           WHEN r.rol = 'authenticated' AND p.priv IN ('TRUNCATE','REFERENCES','TRIGGER') AND COALESCE(CASE WHEN EXISTS(SELECT 1 FROM pg_roles rr WHERE rr.rolname=r.rol) AND to_regclass('public.api_logs') IS NOT NULL THEN has_table_privilege(r.rol, 'public.api_logs', p.priv) END, false) THEN 'WARN'
           ELSE 'INFO'
         END,
         'public.api_logs',
         'role=' || r.rol
           || '; priv=' || p.priv
           || '; role_exists=' || EXISTS(SELECT 1 FROM pg_roles rr WHERE rr.rolname = r.rol)::text
           || '; has_privilege=' || CASE WHEN EXISTS(SELECT 1 FROM pg_roles rr WHERE rr.rolname = r.rol) AND to_regclass('public.api_logs') IS NOT NULL
                                         THEN has_table_privilege(r.rol, 'public.api_logs', p.priv)::text
                                         ELSE 'n/a' END
  FROM roles_of_interest r
  CROSS JOIN (VALUES ('SELECT'),('INSERT'),('UPDATE'),('DELETE'),('TRUNCATE'),('REFERENCES'),('TRIGGER')) AS p(priv)

  -- 40 GRANTS por tabla sensible (matriz)
  UNION ALL
  SELECT '40_grants', 60, 'GRANTS.TABLE_PRIVILEGE',
         CASE
           WHEN r.rol = 'anon' AND COALESCE(CASE WHEN EXISTS(SELECT 1 FROM pg_roles rr WHERE rr.rolname=r.rol) AND to_regclass('public.' || st.tbl) IS NOT NULL THEN has_table_privilege(r.rol, 'public.' || st.tbl, p.priv) END, false)
                AND p.priv IN ('SELECT','INSERT','UPDATE','DELETE','TRUNCATE','REFERENCES','TRIGGER') THEN 'CRITICAL'
           WHEN r.rol = 'anon' AND COALESCE(CASE WHEN EXISTS(SELECT 1 FROM pg_roles rr WHERE rr.rolname=r.rol) AND to_regclass('public.' || st.tbl) IS NOT NULL THEN has_table_privilege(r.rol, 'public.' || st.tbl, p.priv) END, false) THEN 'WARN'
           WHEN r.rol = 'authenticated' AND p.priv IN ('TRUNCATE','TRIGGER','REFERENCES')
                AND COALESCE(CASE WHEN EXISTS(SELECT 1 FROM pg_roles rr WHERE rr.rolname=r.rol) AND to_regclass('public.' || st.tbl) IS NOT NULL THEN has_table_privilege(r.rol, 'public.' || st.tbl, p.priv) END, false) THEN 'WARN'
           WHEN r.rol = 'authenticated' AND st.tbl = 'payment_events' AND p.priv IN ('INSERT','UPDATE','DELETE')
                AND COALESCE(CASE WHEN EXISTS(SELECT 1 FROM pg_roles rr WHERE rr.rolname=r.rol) AND to_regclass('public.' || st.tbl) IS NOT NULL THEN has_table_privilege(r.rol, 'public.' || st.tbl, p.priv) END, false) THEN 'WARN'
           ELSE 'INFO'
         END,
         'public.' || st.tbl,
         'role=' || r.rol
           || '; priv=' || p.priv
           || '; role_exists=' || EXISTS(SELECT 1 FROM pg_roles rr WHERE rr.rolname = r.rol)::text
           || '; table_exists=' || (to_regclass('public.' || st.tbl) IS NOT NULL)::text
           || '; has_privilege=' || CASE WHEN EXISTS(SELECT 1 FROM pg_roles rr WHERE rr.rolname = r.rol) AND to_regclass('public.' || st.tbl) IS NOT NULL
                                         THEN has_table_privilege(r.rol, 'public.' || st.tbl, p.priv)::text
                                         ELSE 'n/a' END
           || '; note=hardening 20261208000000/20261213000000/20261215000000 espera revocar TRUNCATE/TRIGGER/REFERENCES a authenticated y acceso anon indebido'
  FROM sensitive_tables st
  CROSS JOIN roles_of_interest r
  CROSS JOIN (VALUES ('SELECT'),('INSERT'),('UPDATE'),('DELETE'),('TRUNCATE'),('REFERENCES'),('TRIGGER')) AS p(priv)
  UNION ALL
  SELECT '40_grants', 61, 'GRANTS.TABLE_PRIVILEGE_PUBLIC',
         CASE
           WHEN COALESCE(bool_or(a.grantee = 0 AND a.privilege_type IN ('TRUNCATE','TRIGGER','REFERENCES','SELECT','INSERT','UPDATE','DELETE')), false) THEN 'CRITICAL'
           WHEN COALESCE(bool_or(a.grantee = 0), false) THEN 'WARN'
           ELSE 'OK'
         END,
         'public.' || st.tbl,
         'PUBLIC_grants=' || COALESCE((
           SELECT string_agg(a2.privilege_type, ', ' ORDER BY a2.privilege_type)
           FROM pg_class c2
           LEFT JOIN LATERAL aclexplode(c2.relacl) a2 ON true
           WHERE c2.oid = to_regclass('public.' || st.tbl) AND a2.grantee = 0
         ), '(none)')
  FROM sensitive_tables st
  LEFT JOIN pg_class c ON c.oid = to_regclass('public.' || st.tbl)
  LEFT JOIN LATERAL aclexplode(c.relacl) a ON true
  GROUP BY st.tbl

  -- Column grants summary for sensitive tables (and profiles relevance mentioned in task) for anon/authenticated/PUBLIC
  UNION ALL
  SELECT '40_grants', 62, 'GRANTS.COLUMN_SUMMARY',
         CASE
           WHEN cp.grantee IN ('anon','PUBLIC') THEN 'CRITICAL'
           WHEN cp.grantee = 'authenticated' AND cp.privilege_type IN ('UPDATE','DELETE','TRUNCATE','REFERENCES','TRIGGER') THEN 'WARN'
           ELSE 'INFO'
         END,
         'public.' || cp.table_name,
         'grantee=' || cp.grantee
           || '; privilege=' || cp.privilege_type
           || '; columns=' || cp.cols
  FROM (
    SELECT table_schema, table_name, grantee, privilege_type,
           string_agg(column_name, ', ' ORDER BY column_name) AS cols
    FROM information_schema.column_privileges
    WHERE table_schema = 'public'
      AND grantee IN ('anon','authenticated','PUBLIC')
      AND privilege_type IN ('SELECT','INSERT','UPDATE')
      AND table_name IN ('analyses','events','claim_tracking','anomaly_feedback','payment_events','api_logs','profiles')
    GROUP BY table_schema, table_name, grantee, privilege_type
  ) cp

  -- 50 FUNCIONES / RPCs (public, sensibles o SECURITY DEFINER)
  UNION ALL
  SELECT '50_functions', 70, 'FUNCTIONS.INVENTORY',
         CASE
           WHEN sf.prosecdef AND NOT EXISTS (
             SELECT 1 FROM unnest(coalesce(sf.proconfig, ARRAY[]::text[])) cfg
             WHERE cfg LIKE 'search_path=%'
           ) THEN 'WARN'
           ELSE 'INFO'
         END,
         sf.nspname || '.' || sf.proname || '(' || sf.args || ')',
         'security_definer=' || sf.prosecdef::text
           || '; owner=' || coalesce(pg_get_userbyid(sf.proowner),'(unknown)')
           || '; search_path=' || COALESCE((
                SELECT string_agg(cfg, '; ' ORDER BY cfg)
                FROM unnest(coalesce(sf.proconfig, ARRAY[]::text[])) cfg
                WHERE cfg LIKE 'search_path=%'
              ), '(none)')
           || '; proconfig=' || COALESCE(replace(array_to_string(sf.proconfig, ' | '), chr(10), ' '), '(none)')
           || '; proacl_null_default_public_execute=' || (sf.proacl IS NULL)::text
  FROM sensitive_fns sf
  UNION ALL
  SELECT '50_functions', 71, 'FUNCTIONS.EXECUTE',
         CASE
           WHEN r.rol = 'anon' AND COALESCE(CASE WHEN EXISTS(SELECT 1 FROM pg_roles rr WHERE rr.rolname=r.rol) THEN has_function_privilege(r.rol, sf.oid, 'EXECUTE') END, false)
                AND (sf.proname ~* '(credit|payment|refund|confirm_order|consume_credit|verify_api_key|cleanup|mark_analysis|admin_)' OR sf.prosecdef)
           THEN 'CRITICAL'
           WHEN r.rol = 'anon' AND COALESCE(CASE WHEN EXISTS(SELECT 1 FROM pg_roles rr WHERE rr.rolname=r.rol) THEN has_function_privilege(r.rol, sf.oid, 'EXECUTE') END, false) THEN 'WARN'
           WHEN r.rol = 'authenticated' AND COALESCE(CASE WHEN EXISTS(SELECT 1 FROM pg_roles rr WHERE rr.rolname=r.rol) THEN has_function_privilege(r.rol, sf.oid, 'EXECUTE') END, false)
                AND sf.proname ~* '(cleanup_old_api_logs|cleanup_append_only_tables|consume_credit|can_access_company|handle_new_user|ensure_referral|dispatch_outgoing_webhooks)'
           THEN 'WARN'
           ELSE 'INFO'
         END,
         sf.nspname || '.' || sf.proname || '(' || sf.args || ')',
         'role=' || r.rol
           || '; priv=EXECUTE'
           || '; role_exists=' || EXISTS(SELECT 1 FROM pg_roles rr WHERE rr.rolname = r.rol)::text
           || '; has_execute_effective=' || CASE WHEN EXISTS(SELECT 1 FROM pg_roles rr WHERE rr.rolname = r.rol)
                                                 THEN has_function_privilege(r.rol, sf.oid, 'EXECUTE')::text
                                                 ELSE 'n/a' END
           || '; note=has_function_privilege incluye grants via PUBLIC; ver FUNCTIONS.ACL_PUBLIC para origen directo'
  FROM sensitive_fns sf
  CROSS JOIN roles_of_interest r
  UNION ALL
  SELECT '50_functions', 72, 'FUNCTIONS.ACL_PUBLIC',
         CASE
           WHEN (sf.proacl::text) IS NULL THEN 'WARN'
           WHEN COALESCE(bool_or(a.grantee = 0 AND a.privilege_type = 'EXECUTE'), false) THEN 'WARN'
           ELSE 'OK'
         END,
         sf.nspname || '.' || sf.proname || '(' || sf.args || ')',
         'proacl_is_null=' || ((sf.proacl::text) IS NULL)::text
           || '; default_when_null=PUBLIC has EXECUTE by default on functions'
           || '; public_execute_direct=' || COALESCE(bool_or(a.grantee = 0 AND a.privilege_type = 'EXECUTE')::text, 'false')
           || '; public_grants=' || COALESCE(string_agg(DISTINCT CASE WHEN a.grantee = 0 THEN a.privilege_type ELSE NULL END, ', '), '(none)')
  FROM sensitive_fns sf
  LEFT JOIN LATERAL aclexplode(sf.proacl) a ON true
  GROUP BY sf.oid, sf.nspname, sf.proname, sf.args, (sf.proacl::text)
  UNION ALL
  SELECT '50_functions', 73, 'FUNCTIONS.ACL_DIRECT',
         'INFO',
         sf.nspname || '.' || sf.proname || '(' || sf.args || ')',
         'grantee=' || CASE WHEN a.grantee = 0 THEN 'PUBLIC' ELSE coalesce(gr.rolname, a.grantee::text) END
           || '; privilege=' || a.privilege_type
           || '; is_grantable=' || a.is_grantable::text
  FROM sensitive_fns sf
  LEFT JOIN LATERAL aclexplode(sf.proacl) a ON true
  LEFT JOIN pg_roles gr ON gr.oid = a.grantee
  WHERE a.privilege_type IS NOT NULL

  -- 50b funciones sensibles en schema internal (verify_api_key, consume_credit, can_access_company)
  UNION ALL
  SELECT '50_functions', 74, 'FUNCTIONS.INTERNAL_INVENTORY',
         CASE
           WHEN p.prosecdef AND NOT EXISTS (
             SELECT 1 FROM unnest(coalesce(p.proconfig, ARRAY[]::text[])) cfg WHERE cfg LIKE 'search_path=%'
           ) THEN 'WARN'
           ELSE 'INFO'
         END,
         n.nspname || '.' || p.proname || '(' || pg_get_function_identity_arguments(p.oid) || ')',
         'security_definer=' || p.prosecdef::text
           || '; owner=' || coalesce(pg_get_userbyid(p.proowner),'(unknown)')
           || '; search_path=' || COALESCE((
                SELECT string_agg(cfg, '; ' ORDER BY cfg)
                FROM unnest(coalesce(p.proconfig, ARRAY[]::text[])) cfg WHERE cfg LIKE 'search_path=%'
              ), '(none)')
           || '; proacl_is_null=' || (p.proacl IS NULL)::text
  FROM pg_proc p
  JOIN pg_namespace n ON n.oid = p.pronamespace
  WHERE n.nspname = 'internal'
    AND p.prokind = 'f'
    AND p.proname ~* '(verify|credit|access|company|cleanup)'
  UNION ALL
  SELECT '50_functions', 75, 'FUNCTIONS.INTERNAL_EXECUTE',
         CASE
           WHEN r.rol IN ('anon','authenticated') AND COALESCE(CASE WHEN EXISTS(SELECT 1 FROM pg_roles rr WHERE rr.rolname=r.rol) THEN has_function_privilege(r.rol, p.oid, 'EXECUTE') END, false)
           THEN 'CRITICAL'
           ELSE 'INFO'
         END,
         n.nspname || '.' || p.proname || '(' || pg_get_function_identity_arguments(p.oid) || ')',
         'role=' || r.rol
           || '; role_exists=' || EXISTS(SELECT 1 FROM pg_roles rr WHERE rr.rolname = r.rol)::text
           || '; has_execute_effective=' || CASE WHEN EXISTS(SELECT 1 FROM pg_roles rr WHERE rr.rolname = r.rol)
                                                 THEN has_function_privilege(r.rol, p.oid, 'EXECUTE')::text
                                                 ELSE 'n/a' END
  FROM pg_proc p
  JOIN pg_namespace n ON n.oid = p.pronamespace
  CROSS JOIN roles_of_interest r
  WHERE n.nspname = 'internal'
    AND p.prokind = 'f'
    AND p.proname ~* '(verify|credit|access|company|cleanup)'

  -- 60 EXTENSIONES / pg_cron (condicional, sin referencia directa a cron.job)
  UNION ALL
  SELECT '60_extensions', 80, 'EXTENSION.STATUS',
         CASE WHEN e.extname IS NULL AND x.extname IN ('pg_cron') THEN 'INFO'
              WHEN e.extname IS NULL THEN 'WARN'
              ELSE 'OK' END,
         'extension:' || x.extname,
         'installed=' || (e.extname IS NOT NULL)::text
           || COALESCE('; version=' || e.extversion, '')
           || COALESCE('; schema=' || n.nspname, '')
  FROM (VALUES ('pg_cron'), ('pgcrypto'), ('uuid-ossp'), ('pg_stat_statements')) AS x(extname)
  LEFT JOIN pg_extension e ON e.extname = x.extname
  LEFT JOIN pg_namespace n ON n.oid = e.extnamespace
  UNION ALL
  SELECT '60_extensions', 81, 'PG_CRON.SCHEMA',
         CASE WHEN ns.oid IS NULL THEN 'INFO' ELSE 'OK' END,
         'schema:cron',
         'exists=' || (ns.oid IS NOT NULL)::text
           || COALESCE('; owner=' || pg_get_userbyid(ns.nspowner), '')
           || '; nspacl_is_null=' || (ns.nspacl IS NULL)::text
           || '; note=si pg_cron no está instalado, esto es esperado; no se consulta cron.job directamente'
  FROM (SELECT 1) z
  LEFT JOIN pg_namespace ns ON ns.nspname = 'cron'
  UNION ALL
  SELECT '60_extensions', 82, 'PG_CRON.SCHEMA_ACL',
         'INFO',
         'schema:cron',
         'grantee=' || CASE WHEN a.grantee = 0 THEN 'PUBLIC' ELSE coalesce(gr.rolname, a.grantee::text) END
           || '; privilege=' || a.privilege_type
           || '; is_grantable=' || a.is_grantable::text
  FROM pg_namespace ns
  LEFT JOIN LATERAL aclexplode(ns.nspacl) a ON true
  LEFT JOIN pg_roles gr ON gr.oid = a.grantee
  WHERE ns.nspname = 'cron' AND a.privilege_type IS NOT NULL
  UNION ALL
  SELECT '60_extensions', 83, 'PG_CRON.FUNCTIONS',
         'INFO',
         'cron.' || p.proname || '(' || pg_get_function_identity_arguments(p.oid) || ')',
         'security_definer=' || p.prosecdef::text
           || '; owner=' || coalesce(pg_get_userbyid(p.proowner), '(unknown)')
  FROM pg_proc p
  JOIN pg_namespace n ON n.oid = p.pronamespace
  WHERE n.nspname = 'cron'
  UNION ALL
  SELECT '60_extensions', 84, 'PG_CRON.SUMMARY',
         CASE
           WHEN EXISTS (SELECT 1 FROM pg_extension WHERE extname='pg_cron') THEN 'INFO'
           ELSE 'INFO'
         END,
         'pg_cron',
         'installed=' || EXISTS (SELECT 1 FROM pg_extension WHERE extname='pg_cron')::text
           || '; cron_schema=' || EXISTS (SELECT 1 FROM pg_namespace WHERE nspname='cron')::text
           || '; cron_functions=' || (SELECT count(*)::text FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace WHERE n.nspname='cron')
           || '; note=para ver jobs programados, descomentar bloque cron.job al final SOLO si pg_cron está instalado'
) t
ORDER BY seccion, orden, codigo, objeto;

ROLLBACK;

-- ============================================================
-- OPCIONAL (SOLO MANUAL, NO EJECUTAR SI pg_cron NO ESTÁ INSTALADO)
-- Descomentar únicamente cuando la fila 60_extensions/EXTENSION.STATUS
-- de pg_cron indique installed=true. No se ejecuta automáticamente.
--
-- BEGIN TRANSACTION READ ONLY;
-- SELECT jobid, jobname, schedule, command, active
-- FROM cron.job
-- ORDER BY jobid;
-- ROLLBACK;
-- ============================================================
