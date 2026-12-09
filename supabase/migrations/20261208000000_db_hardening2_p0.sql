-- =============================================
-- Hardening BD 2 — lote P0 (correctiva de 2026-12-08)
--
-- Debe aplicarse ANTES de la ventana de 20261123000000_db_hardening_fixes.sql
-- en prod (esa migración está mergeada pero aún NO aplicada; ver SECURITY.md).
-- Orden completo en la ventana: ... → 20261123 → 20261208 en la misma
-- ventana (o esta antes), y VALIDATE CONSTRAINT después, en ventana de
-- mantenimiento. Esta migración recrea `analyses_status_check` como
-- NOT VALID (no valida en esta corrida).
--
-- Cambios:
--   1. analyses_status_check incluye 'pending' (el insert inicial de
--      analysis-svc usa status='pending'; el CHECK de 20261123 lo omitía).
--   2. Paywall por anomalies: SELECT solo si el análisis padre está
--      'completed' (antes bastaba ser dueño para leer hallazgos de un
--      análisis en awaiting_payment).
--   3. Vistas analyses_with_company / orders_with_credits:
--      security_invoker + columnas explícitas (nunca `a.*`), sin DEK/IV,
--      raw_data, anomalies ni ai_summary; join a credits de la fila
--      personal (company_id IS NULL) para evitar fan-out.
--   4. mark_analysis_failed solo desde pending/processing (antes pisaba
--      awaiting_payment/error).
--   5. Mint por referido: suma vía public.add_credits (fila personal),
--      no UPDATE masivo sobre todas las filas de créditos del referrer.
--   6. verify_api_key: EXECUTE solo authenticated/service_role (anon fuera;
--      el caller anon en frontend/src/lib/api-auth.ts es código huérfano
--      sin callers y no se resucita).
--   7. get_analysis_report en dos pasos: primero columnas livianas; las
--      JSONB/grandes solo si status='completed'. Nunca DEK/IV.
--   8. search_path cerrado ('') con objetos calificados en las funciones
--      SECURITY DEFINER residuales.
--
-- Idempotente: se puede re-ejecutar.
-- =============================================

BEGIN;

-- ---------------------------------------------------------------
-- 1) CHECK de estado de analyses con 'pending' (NOT VALID: no escanea).
-- ---------------------------------------------------------------
ALTER TABLE public.analyses DROP CONSTRAINT IF EXISTS analyses_status_check;
ALTER TABLE public.analyses ADD CONSTRAINT analyses_status_check
  CHECK (status IN ('pending', 'processing', 'completed', 'awaiting_payment', 'error')) NOT VALID;

-- ---------------------------------------------------------------
-- 2) Paywall por anomalies: legible solo si el padre está completed.
--    La subconsulta va contra analyses, cuya policy no referencia
--    anomalies → no hay recursión. service_role (worker) bypassa RLS.
-- ---------------------------------------------------------------
DROP POLICY IF EXISTS anomalies_select_own ON public.anomalies;
CREATE POLICY anomalies_select_own ON public.anomalies
  FOR SELECT
  USING (
    (SELECT auth.uid()) = anomalies.user_id
    AND EXISTS (
      SELECT 1
        FROM public.analyses a
       WHERE a.id = anomalies.analysis_id
         AND a.status = 'completed'
         AND a.user_id = (SELECT auth.uid())
    )
  );

-- ---------------------------------------------------------------
-- 3) Vistas con security_invoker y columnas explícitas.
--    analyses_with_company espeja la lista SELECT por columna que el
--    paywall otorga a authenticated y excluye los JSONB grandes y las
--    llaves (encryption_key_base64, encryption_key_iv, raw_data,
--    anomalies, ai_summary). orders_with_credits solo se une a la fila
--    personal de credits (company_id IS NULL) para no multiplicar
--    filas en usuarios multi-fila.
-- ---------------------------------------------------------------
DROP VIEW IF EXISTS public.analyses_with_company;
CREATE VIEW public.analyses_with_company WITH (security_invoker = true) AS
  SELECT
    a.id,
    a.user_id,
    a.company_id,
    a.file_name,
    a.file_type,
    a.file_url,
    a.bank,
    a.period_start,
    a.period_end,
    a.total_transactions,
    a.anomalies_count,
    a.recoverable_amount,
    a.status,
    a.plan,
    a.created_at,
    a.updated_at,
    a.file_deleted_at,
    a.storage_driver,
    c.company_name,
    c.business_name AS company_business_name,
    c.rut AS company_rut
  FROM public.analyses a
  LEFT JOIN public.companies c ON c.id = a.company_id;

REVOKE ALL ON public.analyses_with_company FROM PUBLIC, anon;
GRANT SELECT ON public.analyses_with_company TO authenticated, service_role;

DROP VIEW IF EXISTS public.orders_with_credits;
CREATE VIEW public.orders_with_credits WITH (security_invoker = true) AS
  SELECT
    o.id,
    o.user_id,
    o.company_id,
    o.plan,
    o.credits_purchased,
    o.amount_clp,
    o.status,
    o.payment_provider,
    o.payment_reference,
    o.recovered_amount,
    o.fee_percentage,
    o.mp_preference_id,
    o.mp_payment_id,
    o.mp_status,
    o.mp_detail,
    o.metadata,
    o.success_plan_active,
    o.created_at,
    o.updated_at,
    p.email,
    p.full_name,
    p.business_name,
    c.total AS credits_total,
    c.used AS credits_used,
    (c.total - c.used) AS credits_available
  FROM public.orders o
  JOIN public.profiles p ON p.id = o.user_id
  JOIN public.credits c ON c.user_id = o.user_id AND c.company_id IS NULL;

REVOKE ALL ON public.orders_with_credits FROM PUBLIC, anon;
GRANT SELECT ON public.orders_with_credits TO authenticated, service_role;

-- ---------------------------------------------------------------
-- 4) mark_analysis_failed: solo desde estados no terminales iniciales.
-- ---------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.mark_analysis_failed(p_analysis_id UUID)
RETURNS BOOLEAN
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  updated BOOLEAN;
BEGIN
  UPDATE public.analyses
     SET status = 'error'
   WHERE id = p_analysis_id
     AND user_id = auth.uid()
     AND status IN ('pending', 'processing');
  GET DIAGNOSTICS updated = ROW_COUNT;
  RETURN updated;
END;
$$;

REVOKE EXECUTE ON FUNCTION public.mark_analysis_failed(UUID) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.mark_analysis_failed(UUID) TO authenticated;

-- ---------------------------------------------------------------
-- 7) get_analysis_report en dos pasos.
--    Paso 1: columnas livianas (escalares). Paso 2 (solo completed):
--    JSONB/grandes. Nunca DEK/IV. Misma firma y grants que 20261123.
-- ---------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.get_analysis_report(p_analysis_id UUID)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_json JSONB;
  v_heavy JSONB;
BEGIN
  SELECT pg_catalog.to_jsonb(t) INTO v_json
    FROM (
      SELECT a.id, a.user_id, a.company_id, a.file_name, a.file_type, a.file_url,
             a.storage_path, a.storage_driver, a.file_deleted_at, a.plan,
             a.credit_consumed_at, a.bank, a.period_start, a.period_end,
             a.total_transactions, a.anomalies_count, a.recoverable_amount,
             a.status, a.created_at, a.updated_at
        FROM public.analyses a
       WHERE a.id = p_analysis_id AND a.user_id = (SELECT auth.uid())
    ) t;
  IF NOT FOUND THEN
    RETURN NULL;
  END IF;

  IF COALESCE(v_json ->> 'status', '') = 'completed' THEN
    SELECT pg_catalog.to_jsonb(h) INTO v_heavy
      FROM (
        SELECT a.raw_data, a.anomalies, a.ai_summary
          FROM public.analyses a
         WHERE a.id = p_analysis_id AND a.user_id = (SELECT auth.uid())
      ) h;
    v_json := v_json || v_heavy;
  END IF;

  RETURN v_json;
END;
$$;

REVOKE EXECUTE ON FUNCTION public.get_analysis_report(UUID) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_analysis_report(UUID) TO authenticated;

-- ---------------------------------------------------------------
-- 8) search_path cerrado ('') + objetos calificados.
-- ---------------------------------------------------------------

-- handle_new_user (trigger de auth.users)
CREATE OR REPLACE FUNCTION public.handle_new_user()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
  INSERT INTO public.profiles (id, email, full_name)
  VALUES (NEW.id, NEW.email, NEW.raw_user_meta_data ->> 'full_name');

  INSERT INTO public.credits (user_id, total, used)
  VALUES (NEW.id, 1, 0);

  RETURN NEW;
END;
$$;

REVOKE EXECUTE ON FUNCTION public.handle_new_user() FROM PUBLIC, anon, authenticated;

-- internal.verify_api_key: digest() vive en extensions (Supabase) o en
-- public (Postgres vanilla), según el entorno. Se resuelve en tiempo de
-- migración el schema que efectivamente tenga digest(text, text) y se
-- califica en la definición; el cuerpo corre con search_path=''.
DO $$
DECLARE
  v_digest_schema TEXT;
BEGIN
  SELECT n.nspname INTO v_digest_schema
    FROM pg_catalog.pg_proc p
    JOIN pg_catalog.pg_namespace n ON n.oid = p.pronamespace
   WHERE p.proname = 'digest'
     AND pg_catalog.pg_get_function_identity_arguments(p.oid) = 'text, text'
   ORDER BY CASE n.nspname WHEN 'extensions' THEN 0 WHEN 'public' THEN 1 ELSE 2 END
   LIMIT 1;
  IF v_digest_schema IS NULL THEN
    RAISE EXCEPTION 'pgcrypto: no se encontró digest(text, text) en extensions/public';
  END IF;
  EXECUTE pg_catalog.format($fmt$
    CREATE OR REPLACE FUNCTION internal.verify_api_key(key_text TEXT)
    RETURNS TABLE (
      valid BOOLEAN,
      key_id UUID,
      user_id UUID,
      permissions TEXT[],
      rate_limit INTEGER
    )
    LANGUAGE plpgsql
    SECURITY DEFINER
    SET search_path = ''
    AS $body$
    DECLARE
      hash TEXT;
      key_record public.api_keys%%ROWTYPE;
    BEGIN
      hash := pg_catalog.encode(%I.%I(key_text, 'sha256'), 'hex');

      SELECT * INTO key_record
        FROM public.api_keys
       WHERE key_hash = hash AND is_active = true
         AND (expires_at IS NULL OR expires_at > pg_catalog.now());

      IF key_record.id IS NOT NULL THEN
        UPDATE public.api_keys SET last_used_at = pg_catalog.now() WHERE id = key_record.id;
        RETURN QUERY SELECT
          true::BOOLEAN, key_record.id, key_record.user_id,
          key_record.permissions, 1000;
      ELSE
        RETURN QUERY SELECT
          false::BOOLEAN, NULL::UUID, NULL::UUID, NULL::TEXT[], 0;
      END IF;
    END;
    $body$
  $fmt$, v_digest_schema, 'digest');
END $$;

REVOKE EXECUTE ON FUNCTION internal.verify_api_key(TEXT) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION internal.verify_api_key(TEXT) TO service_role;

-- verify_api_key (wrapper público) + grants (punto 6: sin anon).
CREATE OR REPLACE FUNCTION public.verify_api_key(key_text TEXT)
RETURNS TABLE (
  valid BOOLEAN,
  key_id UUID,
  user_id UUID,
  permissions TEXT[],
  rate_limit INTEGER
)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
  RETURN QUERY SELECT * FROM internal.verify_api_key(key_text);
END;
$$;

REVOKE EXECUTE ON FUNCTION public.verify_api_key(TEXT) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.verify_api_key(TEXT) TO authenticated, service_role;

-- internal.consume_credit
CREATE OR REPLACE FUNCTION internal.consume_credit(p_user_id UUID, p_company_id UUID DEFAULT NULL)
RETURNS BOOLEAN
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  credit_row public.credits%ROWTYPE;
  left_credits INTEGER;
BEGIN
  SELECT * INTO credit_row
    FROM public.credits
   WHERE user_id = p_user_id
     AND (p_company_id IS NULL AND company_id IS NULL
          OR company_id = p_company_id)
   FOR UPDATE;

  IF NOT FOUND THEN
    RETURN FALSE;
  END IF;

  left_credits := credit_row.total - credit_row.used;
  IF left_credits <= 0 THEN
    RETURN FALSE;
  END IF;

  UPDATE public.credits SET used = used + 1, updated_at = pg_catalog.now()
   WHERE id = credit_row.id;

  RETURN TRUE;
END;
$$;

REVOKE EXECUTE ON FUNCTION internal.consume_credit(UUID, UUID) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION internal.consume_credit(UUID, UUID) TO service_role;

-- internal.can_access_company
CREATE OR REPLACE FUNCTION internal.can_access_company(company_uuid UUID)
RETURNS BOOLEAN
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  company_accountant UUID;
BEGIN
  SELECT accountant_id INTO company_accountant
    FROM public.companies
   WHERE id = company_uuid;
  RETURN company_accountant = auth.uid();
END;
$$;

REVOKE EXECUTE ON FUNCTION internal.can_access_company(UUID) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION internal.can_access_company(UUID) TO service_role;

-- public.add_credits
CREATE OR REPLACE FUNCTION public.add_credits(p_user_id UUID, p_amount INTEGER)
RETURNS VOID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
  IF p_amount IS NULL OR p_amount = 0 THEN
    RETURN;
  END IF;

  PERFORM pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(p_user_id::text, 0));

  UPDATE public.credits
     SET total = total + p_amount, updated_at = pg_catalog.now()
   WHERE id = (
     SELECT id FROM public.credits
      WHERE user_id = p_user_id AND company_id IS NULL
      ORDER BY created_at, id
      LIMIT 1
   );

  IF NOT FOUND THEN
    INSERT INTO public.credits (user_id, company_id, total, used)
    VALUES (p_user_id, NULL, p_amount, 0);
  END IF;
END;
$$;

REVOKE EXECUTE ON FUNCTION public.add_credits(UUID, INTEGER) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.add_credits(UUID, INTEGER) TO service_role;

-- public.charge_analysis_credit (misma versión que deja la cadena:
-- la de schema.sql consolidado; la de 20261110000200 usaba
-- search_path='public' y nombres sin calificar).
CREATE OR REPLACE FUNCTION public.charge_analysis_credit(
  p_analysis_id UUID, p_company_id UUID DEFAULT NULL
) RETURNS TEXT
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_user UUID;
BEGIN
  UPDATE public.analyses SET credit_consumed_at = pg_catalog.now()
   WHERE id = p_analysis_id AND credit_consumed_at IS NULL
  RETURNING user_id INTO v_user;

  IF NOT FOUND THEN RETURN 'already'; END IF;

  IF NOT internal.consume_credit(v_user, p_company_id) THEN
    UPDATE public.analyses SET credit_consumed_at = NULL WHERE id = p_analysis_id;
    RETURN 'no_credits';
  END IF;
  RETURN 'charged';
END;
$$;

REVOKE EXECUTE ON FUNCTION public.charge_analysis_credit(UUID, UUID) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.charge_analysis_credit(UUID, UUID) TO service_role;

-- ---------------------------------------------------------------
-- 5) Mint por referido: un solo crédito en la fila personal.
--    add_credits suma 1 a company_id IS NULL (y crea la fila si no hay).
--    La función llamante es SECURITY DEFINER (owner): puede ejecutarla
--    aunque el EXECUTE directo siga siendo solo service_role/owner.
--    Se corrige la rama que exista en el entorno (internal o public),
--    igual que en 20261109_security_hardening.sql.
-- ---------------------------------------------------------------
DO $$
BEGIN
  IF to_regprocedure('internal.handle_referral_signup()') IS NOT NULL THEN
    EXECUTE $fn$
      CREATE OR REPLACE FUNCTION internal.handle_referral_signup()
      RETURNS TRIGGER
      LANGUAGE plpgsql
      SECURITY DEFINER
      SET search_path = ''
      AS $body$
      DECLARE
        ref_code TEXT;
        v_referrer_id UUID;
      BEGIN
        ref_code := NEW.raw_user_meta_data ->> 'referral_code';
        IF ref_code IS NOT NULL AND ref_code != '' THEN
          SELECT id INTO v_referrer_id FROM public.profiles WHERE referral_code = ref_code;
          IF v_referrer_id IS NOT NULL AND v_referrer_id != NEW.id THEN
            INSERT INTO public.referrals (referrer_id, referred_email, referred_user_id, referral_code, status, completed_at)
            VALUES (v_referrer_id, NEW.email, NEW.id, ref_code, 'completed', NOW());
            UPDATE public.profiles SET referral_code = internal.generate_referral_code()
             WHERE id = NEW.id AND referral_code IS NULL;
            PERFORM public.add_credits(v_referrer_id, 1);
            UPDATE public.referrals SET credits_awarded = true
             WHERE referrals.referrer_id = v_referrer_id AND referrals.referred_user_id = NEW.id;
          END IF;
        END IF;
        RETURN NEW;
      END;
      $body$;
    $fn$;
  END IF;

  IF to_regprocedure('public.handle_referral_signup()') IS NOT NULL THEN
    EXECUTE $fn$
      CREATE OR REPLACE FUNCTION public.handle_referral_signup()
      RETURNS TRIGGER
      LANGUAGE plpgsql
      SECURITY DEFINER
      SET search_path = ''
      AS $body$
      DECLARE
        ref_code TEXT;
        v_referrer_id UUID;
      BEGIN
        ref_code := NEW.raw_user_meta_data ->> 'referral_code';
        IF ref_code IS NOT NULL AND ref_code != '' THEN
          SELECT id INTO v_referrer_id FROM public.profiles WHERE referral_code = ref_code;
          IF v_referrer_id IS NOT NULL AND v_referrer_id != NEW.id THEN
            INSERT INTO public.referrals (referrer_id, referred_email, referred_user_id, referral_code, status, completed_at)
            VALUES (v_referrer_id, NEW.email, NEW.id, ref_code, 'completed', NOW());
            UPDATE public.profiles SET referral_code = public.generate_referral_code()
             WHERE id = NEW.id AND referral_code IS NULL;
            PERFORM public.add_credits(v_referrer_id, 1);
            UPDATE public.referrals SET credits_awarded = true
             WHERE referrals.referrer_id = v_referrer_id AND referrals.referred_user_id = NEW.id;
          END IF;
        END IF;
        RETURN NEW;
      END;
      $body$;
    $fn$;
    EXECUTE 'REVOKE EXECUTE ON FUNCTION public.handle_referral_signup() FROM PUBLIC, anon, authenticated';
  END IF;

  IF to_regprocedure('public.ensure_referral_code()') IS NOT NULL THEN
    EXECUTE $fn$
      CREATE OR REPLACE FUNCTION public.ensure_referral_code()
      RETURNS TRIGGER
      LANGUAGE plpgsql
      SECURITY DEFINER
      SET search_path = ''
      AS $body$
      BEGIN
        IF NEW.referral_code IS NULL THEN
          NEW.referral_code := public.generate_referral_code();
        END IF;
        RETURN NEW;
      END;
      $body$;
    $fn$;
    EXECUTE 'REVOKE EXECUTE ON FUNCTION public.ensure_referral_code() FROM PUBLIC, anon, authenticated';
  END IF;
END $$;

COMMIT;
