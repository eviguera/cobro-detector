-- Cross-area RLS + upsert support (database-agent, coordinado con frontend-agent).
-- Objetivo: habilitar en prod las tablas/RLS que frontend asume (schema.sql),
-- en particular las policies UPDATE necesarias para upserts de claim_tracking
-- y anomaly_feedback, y events_insert_own (migración 20261123) que falta en prod.
-- Idempotente: seguro de re-aplicar (CREATE ... IF NOT EXISTS, DROP POLICY IF EXISTS).
-- Las dos tablas nuevas se crean sin privilegios default de Supabase: se revoca
-- ALL a anon/authenticated (incluye TRUNCATE/TRIGGER/REFERENCES) y solo se
-- otorgan SELECT/INSERT/UPDATE/DELETE a authenticated. No borra datos.

-- ============================================================
-- 1) claim_tracking (seguimiento de reclamo)
-- ============================================================
CREATE TABLE IF NOT EXISTS public.claim_tracking (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  analysis_id uuid NOT NULL UNIQUE REFERENCES public.analyses(id) ON DELETE CASCADE,
  user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  status text NOT NULL DEFAULT 'draft'
    CHECK (status IN ('draft', 'sent', 'responded', 'escalated')),
  sent_at timestamptz,
  response_at timestamptz,
  notes text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE public.claim_tracking
  ADD COLUMN IF NOT EXISTS reminder_sent_at timestamptz;

CREATE INDEX IF NOT EXISTS idx_claim_tracking_user
  ON public.claim_tracking(user_id, updated_at DESC);
CREATE INDEX IF NOT EXISTS idx_claim_tracking_reminder_due
  ON public.claim_tracking(status, sent_at)
  WHERE reminder_sent_at IS NULL;

ALTER TABLE public.claim_tracking ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Users can view own claim tracking" ON public.claim_tracking;
CREATE POLICY "Users can view own claim tracking"
  ON public.claim_tracking FOR SELECT
  USING ((SELECT auth.uid()) = user_id);

DROP POLICY IF EXISTS "Users can insert own claim tracking" ON public.claim_tracking;
CREATE POLICY "Users can insert own claim tracking"
  ON public.claim_tracking FOR INSERT
  WITH CHECK ((SELECT auth.uid()) = user_id);

DROP POLICY IF EXISTS "Users can update own claim tracking" ON public.claim_tracking;
CREATE POLICY "Users can update own claim tracking"
  ON public.claim_tracking FOR UPDATE
  USING ((SELECT auth.uid()) = user_id)
  WITH CHECK ((SELECT auth.uid()) = user_id);

DROP POLICY IF EXISTS "Users can delete own claim tracking" ON public.claim_tracking;
CREATE POLICY "Users can delete own claim tracking"
  ON public.claim_tracking FOR DELETE
  USING ((SELECT auth.uid()) = user_id);

DROP TRIGGER IF EXISTS claim_tracking_updated_at ON public.claim_tracking;
CREATE TRIGGER claim_tracking_updated_at
  BEFORE UPDATE ON public.claim_tracking
  FOR EACH ROW EXECUTE FUNCTION public.update_updated_at();

REVOKE ALL ON public.claim_tracking FROM anon, authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.claim_tracking TO authenticated;

-- ============================================================
-- 2) anomaly_feedback (feedback de hallazgos)
-- ============================================================
CREATE TABLE IF NOT EXISTS public.anomaly_feedback (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  analysis_id uuid NOT NULL REFERENCES public.analyses(id) ON DELETE CASCADE,
  user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  anomaly_key text NOT NULL,
  anomaly_type text,
  severity text,
  reason text NOT NULL DEFAULT 'not_applicable',
  comment text,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (user_id, analysis_id, anomaly_key)
);

CREATE INDEX IF NOT EXISTS idx_anomaly_feedback_analysis
  ON public.anomaly_feedback(analysis_id);
CREATE INDEX IF NOT EXISTS idx_anomaly_feedback_user
  ON public.anomaly_feedback(user_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_anomaly_feedback_type
  ON public.anomaly_feedback(anomaly_type, reason);

ALTER TABLE public.anomaly_feedback ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Users can view own anomaly feedback" ON public.anomaly_feedback;
CREATE POLICY "Users can view own anomaly feedback"
  ON public.anomaly_feedback FOR SELECT
  USING ((SELECT auth.uid()) = user_id);

DROP POLICY IF EXISTS "Users can insert own anomaly feedback" ON public.anomaly_feedback;
CREATE POLICY "Users can insert own anomaly feedback"
  ON public.anomaly_feedback FOR INSERT
  WITH CHECK ((SELECT auth.uid()) = user_id);

DROP POLICY IF EXISTS "Users can update own anomaly feedback" ON public.anomaly_feedback;
CREATE POLICY "Users can update own anomaly feedback"
  ON public.anomaly_feedback FOR UPDATE
  USING ((SELECT auth.uid()) = user_id)
  WITH CHECK ((SELECT auth.uid()) = user_id);

DROP POLICY IF EXISTS "Users can delete own anomaly feedback" ON public.anomaly_feedback;
CREATE POLICY "Users can delete own anomaly feedback"
  ON public.anomaly_feedback FOR DELETE
  USING ((SELECT auth.uid()) = user_id);

REVOKE ALL ON public.anomaly_feedback FROM anon, authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.anomaly_feedback TO authenticated;

-- ============================================================
-- 3) events: agregar policy INSERT faltante en prod (migración 20261123)
-- ============================================================
ALTER TABLE public.events ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS events_insert_own ON public.events;
CREATE POLICY events_insert_own ON public.events
  FOR INSERT
  TO authenticated
  WITH CHECK ((SELECT auth.uid()) = user_id);

-- product_events view (security_invoker) ya existe; asegurar.
CREATE OR REPLACE VIEW public.product_events
WITH (security_invoker = true) AS
  SELECT id, user_id, event_type, metadata, created_at
  FROM public.events;

GRANT SELECT, INSERT ON public.events TO authenticated;
GRANT SELECT, INSERT ON public.product_events TO authenticated;
REVOKE ALL ON public.events FROM anon;
REVOKE ALL ON public.product_events FROM anon;
