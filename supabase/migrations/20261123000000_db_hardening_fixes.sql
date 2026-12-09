-- =============================================
-- Hardening correctivo — 2026-11-23
--
-- Corrige los hallazgos confirmados en la revisión de BD:
--   1. product_events evadía el RLS de events (view sin security_invoker).
--   2. refund_analysis_credit no devolvía créditos de empresa.
--   3. get_analysis_report usaba recoverable_amount como señal de unlock.
--   4. confirm_order_paid reacreditaba si se omitía p_expected_status.
--   5. dispatch_outgoing_webhooks broadcasts el secreto HMAC por pg_notify.
--   6. Grants/hardening incompleto y FKs/índices faltantes.
--
-- Aplicar con:
--   DATABASE_URL="postgresql://..." ./scripts/apply-prod-migration.sh 20261123000000_db_hardening_fixes.sql
-- (los CREATE INDEX CONCURRENTLY van FUERA de la transacción: no se pueden
--  ejecutar dentro de BEGIN/COMMIT. No envolver este archivo en una tx externa.)
-- Idempotente: se puede re-ejecutar.
-- =============================================

BEGIN;

-- ---------------------------------------------------------------
-- 1) Telemetría: la vista debe evaluar RLS como el caller.
--    Sin esto, cualquier autenticado lee/inserta eventos de otros usuarios.
-- ---------------------------------------------------------------
CREATE OR REPLACE VIEW public.product_events
WITH (security_invoker = true) AS
  SELECT id, user_id, event_type, metadata, created_at
  FROM public.events;

GRANT SELECT, INSERT ON public.product_events TO authenticated;
REVOKE ALL ON public.product_events FROM anon;

-- ---------------------------------------------------------------
-- 2) Paywall: solo status='completed' libera el reporte.
--    La condición anterior `OR recoverable_amount <= 0` filtraba datos
--    de analyses en awaiting_payment con monto aún no calculado.
-- ---------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.get_analysis_report(p_analysis_id UUID)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  r public.analyses%ROWTYPE;
  v_json JSONB;
BEGIN
  SELECT * INTO r FROM public.analyses
   WHERE id = p_analysis_id AND user_id = (SELECT auth.uid());
  IF NOT FOUND THEN
    RETURN NULL;
  END IF;

  -- Nunca exponer el DEK envuelto ni su IV.
  v_json := to_jsonb(r) - 'encryption_key_base64' - 'encryption_key_iv';

  -- El paywall se decide únicamente por el estado terminal, escrito por
  -- service_role (worker para 'credits', webhook aprobado para 'platino').
  IF COALESCE(r.status, '') <> 'completed' THEN
    v_json := v_json - 'anomalies' - 'raw_data' - 'ai_summary';
  END IF;

  RETURN v_json;
END;
$$;

REVOKE EXECUTE ON FUNCTION public.get_analysis_report(UUID) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_analysis_report(UUID) TO authenticated;

-- ---------------------------------------------------------------
-- 3) Reembolso de créditos de empresa.
--    charge_analysis_credit sí descuenta company_id; antes el refund
--    devolvía FALSE para esas filas y el crédito se perdía.
-- ---------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.refund_analysis_credit(p_analysis_id UUID)
RETURNS BOOLEAN
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_user UUID;
  v_company UUID;
  v_rows INT;
BEGIN
  SELECT user_id, company_id INTO v_user, v_company
    FROM public.analyses
   WHERE id = p_analysis_id AND credit_consumed_at IS NOT NULL
   FOR UPDATE;

  IF NOT FOUND THEN
    RETURN FALSE;
  END IF;

  IF v_company IS NULL THEN
    PERFORM public.add_credits(v_user, 1);
  ELSE
    UPDATE public.credits
       SET used = used - 1, updated_at = NOW()
     WHERE user_id = v_user AND company_id = v_company AND used > 0;
    GET DIAGNOSTICS v_rows = ROW_COUNT;
    IF v_rows = 0 THEN
      RETURN FALSE;
    END IF;
  END IF;

  UPDATE public.analyses
     SET credit_consumed_at = NULL
   WHERE id = p_analysis_id;

  RETURN TRUE;
END;
$$;

REVOKE EXECUTE ON FUNCTION public.refund_analysis_credit(UUID) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.refund_analysis_credit(UUID) TO service_role;

-- ---------------------------------------------------------------
-- 4) confirm_order_paid: nunca reacreditar una orden ya pagada,
--    aunque un caller omita p_expected_status.
-- ---------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.confirm_order_paid(
  p_order_id UUID,
  p_mp_payment_id TEXT,
  p_mp_status TEXT DEFAULT NULL,
  p_mp_detail TEXT DEFAULT NULL,
  p_expected_status TEXT DEFAULT NULL
) RETURNS BOOLEAN
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_user UUID;
  v_credits INTEGER;
BEGIN
  UPDATE public.orders
     SET status = 'paid',
         mp_payment_id = p_mp_payment_id,
         mp_status = p_mp_status,
         mp_detail = p_mp_detail
   WHERE id = p_order_id
     AND status <> 'paid'
     AND (p_expected_status IS NULL OR status = p_expected_status)
  RETURNING user_id, credits_purchased INTO v_user, v_credits;

  IF NOT FOUND THEN
    RETURN FALSE;
  END IF;

  PERFORM public.add_credits(v_user, v_credits);
  RETURN TRUE;
END;
$$;

REVOKE EXECUTE ON FUNCTION public.confirm_order_paid(UUID, TEXT, TEXT, TEXT, TEXT) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.confirm_order_paid(UUID, TEXT, TEXT, TEXT, TEXT) TO service_role;

-- ---------------------------------------------------------------
-- 5) Webhooks salientes: el secreto HMAC no debe viajar en pg_notify.
--    El canal es global; cualquier LISTEN o consumidor de logs lo veía.
--    El notificador debe consultar url/secret con service_role.
-- ---------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.dispatch_outgoing_webhooks()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = ''
AS $$
DECLARE
  wh RECORD;
BEGIN
  IF NEW.status = 'completed' AND (OLD.status IS NULL OR OLD.status <> 'completed') THEN
    FOR wh IN
      SELECT w.id
        FROM public.outgoing_webhooks w
       WHERE w.user_id = NEW.user_id
         AND w.is_active = true
         AND 'analysis.completed' = ANY(w.events)
    LOOP
      PERFORM pg_notify('outgoing_webhook', jsonb_build_object(
        'event', 'analysis.completed',
        'webhook_id', wh.id,
        'analysis_id', NEW.id,
        'timestamp', NOW()
      )::text);
    END LOOP;
  END IF;
  RETURN NEW;
END;
$$;

-- ---------------------------------------------------------------
-- 6) Hardening de grants/objetos.
-- ---------------------------------------------------------------
-- El perfil lo crea handle_new_user(); el cliente no debe insertarlo ni
-- borrarlo (defense-in-depth: hoy el trigger ya evita el PK conflict).
REVOKE INSERT, DELETE ON public.profiles FROM authenticated, anon;
DROP POLICY IF EXISTS profiles_insert_own ON public.profiles;

-- Utilidad destructiva: solo service_role / scheduler.
REVOKE EXECUTE ON FUNCTION public.cleanup_old_api_logs() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.cleanup_old_api_logs() TO service_role;

-- Funciones trigger SECURITY DEFINER: no deben ser RPCs invocables.
REVOKE EXECUTE ON FUNCTION public.handle_referral_signup() FROM PUBLIC, anon, authenticated;
REVOKE EXECUTE ON FUNCTION public.ensure_referral_code() FROM PUBLIC, anon, authenticated;

-- ---------------------------------------------------------------
-- 7) Integridad referencial de auditoría de pagos.
-- ---------------------------------------------------------------
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'payment_events_order_id_fkey') THEN
    -- NOT VALID: no falla si el histórico tiene huérfanos; sí aplica a filas nuevas.
    ALTER TABLE public.payment_events
      ADD CONSTRAINT payment_events_order_id_fkey
      FOREIGN KEY (order_id) REFERENCES public.orders(id) ON DELETE SET NULL NOT VALID;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'payment_events_analysis_id_fkey') THEN
    ALTER TABLE public.payment_events
      ADD CONSTRAINT payment_events_analysis_id_fkey
      FOREIGN KEY (analysis_id) REFERENCES public.analyses(id) ON DELETE SET NULL NOT VALID;
  END IF;
END $$;

-- ---------------------------------------------------------------
-- 8) Estados acotados (NOT VALID: no bloquea ni escanea la tabla).
--    Validar en ventana de mantenimiento con VALIDATE CONSTRAINT.
-- ---------------------------------------------------------------
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'analyses_status_check') THEN
    ALTER TABLE public.analyses ADD CONSTRAINT analyses_status_check
      CHECK (status IN ('processing', 'completed', 'awaiting_payment', 'error')) NOT VALID;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'orders_status_check') THEN
    ALTER TABLE public.orders ADD CONSTRAINT orders_status_check
      CHECK (status IN ('pending', 'paid', 'failed', 'refunded')) NOT VALID;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'anomalies_status_check') THEN
    ALTER TABLE public.anomalies ADD CONSTRAINT anomalies_status_check
      CHECK (status IN ('pending', 'claimed', 'resolved', 'dismissed')) NOT VALID;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'success_charges_status_check') THEN
    ALTER TABLE public.success_charges ADD CONSTRAINT success_charges_status_check
      CHECK (status IN ('pending', 'charged', 'failed')) NOT VALID;
  END IF;
END $$;

COMMIT;

-- ---------------------------------------------------------------
-- 9) Índices CONCURRENTLY (fuera de transacción, sin bloquear escrituras).
-- ---------------------------------------------------------------
CREATE INDEX CONCURRENTLY IF NOT EXISTS success_charges_analysis_id_idx
  ON public.success_charges (analysis_id);
CREATE INDEX CONCURRENTLY IF NOT EXISTS success_plans_company_id_idx
  ON public.success_plans (company_id);
CREATE INDEX CONCURRENTLY IF NOT EXISTS payment_events_order_id_idx
  ON public.payment_events (order_id);
