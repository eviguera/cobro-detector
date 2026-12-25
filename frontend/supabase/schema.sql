-- =============================================
-- COBRO DETECTOR — CONSOLIDATED SCHEMA
-- =============================================
-- Schema base para instalaciones nuevas. Aplicar TAMBIÉN las migraciones de
-- supabase/migrations/ en orden de nombre: este archivo contiene el estado
-- final consolidado, pero las migraciones siguen siendo el historial
-- autoritativo de cambios en entornos ya desplegados.
-- No asumir grants efectivos solo de este archivo: verificar en information_schema.
-- =============================================

-- =============================================
-- SECTION 1: FUNCTIONS (no table dependencies)
-- =============================================

CREATE OR REPLACE FUNCTION update_updated_at()
RETURNS TRIGGER
SET search_path = ''
AS $$
BEGIN
  NEW.updated_at = NOW();
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE OR REPLACE FUNCTION update_payment_methods_updated_at()
RETURNS TRIGGER
SET search_path = ''
AS $$
BEGIN
  NEW.updated_at = NOW();
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE OR REPLACE FUNCTION update_companies_updated_at()
RETURNS TRIGGER
SET search_path = ''
AS $$
BEGIN
  NEW.updated_at = NOW();
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE OR REPLACE FUNCTION update_api_keys_updated_at()
RETURNS TRIGGER
SET search_path = ''
AS $$
BEGIN
  NEW.updated_at = NOW();
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;


-- =============================================
-- SECTION 2: TABLES (FK dependency order)
-- =============================================

-- profiles — extends auth.users
CREATE TABLE IF NOT EXISTS profiles (
  id UUID PRIMARY KEY REFERENCES auth.users(id) ON DELETE CASCADE,
  email TEXT,
  full_name TEXT,
  business_name TEXT,
  business_type TEXT,
  rut TEXT,
  phone TEXT,
  created_at TIMESTAMPTZ DEFAULT NOW(),
  updated_at TIMESTAMPTZ DEFAULT NOW()
);

-- companies
CREATE TABLE IF NOT EXISTS companies (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  accountant_id UUID REFERENCES profiles(id) ON DELETE CASCADE NOT NULL,
  company_name TEXT NOT NULL,
  business_name TEXT,
  rut TEXT,
  email TEXT,
  phone TEXT,
  address TEXT,
  industry TEXT,
  is_active BOOLEAN DEFAULT true,
  created_at TIMESTAMPTZ DEFAULT NOW(),
  updated_at TIMESTAMPTZ DEFAULT NOW()
);

-- credits
CREATE TABLE IF NOT EXISTS credits (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID REFERENCES profiles(id) ON DELETE CASCADE NOT NULL,
  company_id UUID REFERENCES companies(id) ON DELETE SET NULL,
  total INTEGER NOT NULL DEFAULT 0,
  used INTEGER NOT NULL DEFAULT 0,
  created_at TIMESTAMPTZ DEFAULT NOW(),
  updated_at TIMESTAMPTZ DEFAULT NOW()
);

-- api_keys
CREATE TABLE IF NOT EXISTS api_keys (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID REFERENCES profiles(id) ON DELETE CASCADE NOT NULL,
  name TEXT NOT NULL,
  key_hash TEXT NOT NULL UNIQUE,
  key_prefix TEXT NOT NULL,
  permissions TEXT[] DEFAULT ARRAY['read']::TEXT[],
  is_active BOOLEAN DEFAULT true,
  last_used_at TIMESTAMPTZ,
  expires_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ DEFAULT NOW(),
  updated_at TIMESTAMPTZ DEFAULT NOW()
);

-- payment_methods
CREATE TABLE IF NOT EXISTS payment_methods (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID REFERENCES profiles(id) ON DELETE CASCADE NOT NULL,
  mp_card_token TEXT NOT NULL,
  mp_customer_id TEXT,
  last_four_digits TEXT,
  card_brand TEXT,
  expires_month INTEGER,
  expires_year INTEGER,
  is_default BOOLEAN DEFAULT true,
  created_at TIMESTAMPTZ DEFAULT NOW(),
  updated_at TIMESTAMPTZ DEFAULT NOW()
);

-- orders (includes all MercadoPago + success_plan columns)
CREATE TABLE IF NOT EXISTS orders (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID REFERENCES profiles(id) ON DELETE CASCADE NOT NULL,
  company_id UUID REFERENCES companies(id) ON DELETE SET NULL,
  plan TEXT NOT NULL,
  credits_purchased INTEGER NOT NULL DEFAULT 0,
  amount_clp INTEGER NOT NULL DEFAULT 0,
  status TEXT DEFAULT 'pending',
  payment_provider TEXT DEFAULT 'manual',
  payment_reference TEXT,
  recovered_amount BIGINT DEFAULT 0,
  fee_percentage INTEGER DEFAULT 0,
  mp_preference_id TEXT,
  mp_payment_id TEXT,
  mp_status TEXT,
  mp_detail TEXT,
  metadata JSONB DEFAULT '{}',
  success_plan_active BOOLEAN DEFAULT false,
  created_at TIMESTAMPTZ DEFAULT NOW(),
  updated_at TIMESTAMPTZ DEFAULT NOW()
);

-- analyses (includes file_url directly)
CREATE TABLE IF NOT EXISTS analyses (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID REFERENCES profiles(id) ON DELETE CASCADE NOT NULL,
  company_id UUID REFERENCES companies(id) ON DELETE SET NULL,
  file_name TEXT NOT NULL,
  file_type TEXT NOT NULL,
  file_url TEXT,
  -- Campos de cifrado y retención (seguridad de datos bancarios)
  storage_path TEXT,                 -- Ruta del archivo cifrado (misma forma en ambos backends)
  storage_driver TEXT NOT NULL DEFAULT 'supabase', -- Backend del archivo: 'supabase' | 's3'
  encryption_key_iv TEXT,            -- IV del cifrado AES-256-GCM (base64)
  encryption_key_base64 TEXT,        -- Clave de cifrado (base64) para que analysis-svc descifre
  file_deleted_at TIMESTAMPTZ,       -- Timestamp de eliminación REAL del archivo de Storage
  plan TEXT NOT NULL DEFAULT 'credits',
  credit_consumed_at TIMESTAMPTZ,
  bank TEXT,
  period_start DATE,
  period_end DATE,
  total_transactions INTEGER DEFAULT 0,
  anomalies_count INTEGER DEFAULT 0,
  recoverable_amount BIGINT DEFAULT 0,
  status TEXT DEFAULT 'processing',
  raw_data JSONB,
  anomalies JSONB,
  ai_summary TEXT,
  created_at TIMESTAMPTZ DEFAULT NOW(),
  updated_at TIMESTAMPTZ DEFAULT NOW()
);

-- Columnas agregadas/evolucionadas de forma idempotente (compatibilidad con
-- instalaciones previas y con migraciones incrementales).
ALTER TABLE analyses ADD COLUMN IF NOT EXISTS storage_path TEXT;
ALTER TABLE analyses ADD COLUMN IF NOT EXISTS storage_driver TEXT NOT NULL DEFAULT 'supabase';
ALTER TABLE analyses ADD COLUMN IF NOT EXISTS encryption_key_iv TEXT;
ALTER TABLE analyses ADD COLUMN IF NOT EXISTS encryption_key_base64 TEXT;
ALTER TABLE analyses ADD COLUMN IF NOT EXISTS file_deleted_at TIMESTAMPTZ;
ALTER TABLE analyses ADD COLUMN IF NOT EXISTS plan TEXT NOT NULL DEFAULT 'credits';
ALTER TABLE analyses ADD COLUMN IF NOT EXISTS credit_consumed_at TIMESTAMPTZ;
ALTER TABLE analyses DROP CONSTRAINT IF EXISTS analyses_storage_driver_check;
ALTER TABLE analyses ADD CONSTRAINT analyses_storage_driver_check
  CHECK (storage_driver IN ('supabase', 's3'));
DO $$
BEGIN
  ALTER TABLE analyses ADD CONSTRAINT analyses_plan_check CHECK (plan IN ('credits', 'platino'));
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;

-- anomalies
CREATE TABLE IF NOT EXISTS anomalies (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  analysis_id UUID REFERENCES analyses(id) ON DELETE CASCADE NOT NULL,
  user_id UUID REFERENCES profiles(id) ON DELETE CASCADE NOT NULL,
  type TEXT NOT NULL,
  severity TEXT NOT NULL,
  title TEXT NOT NULL,
  description TEXT,
  detail TEXT,
  recoverable_amount BIGINT NOT NULL DEFAULT 0,
  transaction_refs JSONB DEFAULT '[]',
  status TEXT DEFAULT 'pending',
  created_at TIMESTAMPTZ DEFAULT NOW()
);

-- success_charges
CREATE TABLE IF NOT EXISTS success_charges (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID REFERENCES profiles(id) ON DELETE CASCADE NOT NULL,
  anomaly_id UUID REFERENCES anomalies(id) ON DELETE SET NULL,
  analysis_id UUID REFERENCES analyses(id) ON DELETE SET NULL,
  recovered_amount BIGINT NOT NULL,
  fee_percentage INTEGER NOT NULL DEFAULT 10,
  charge_amount BIGINT NOT NULL,
  status TEXT DEFAULT 'pending',
  mp_payment_id TEXT,
  mp_status TEXT,
  mp_detail TEXT,
  charged_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ DEFAULT NOW()
);

-- api_logs
CREATE TABLE IF NOT EXISTS api_logs (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  api_key_id UUID REFERENCES api_keys(id) ON DELETE SET NULL,
  user_id UUID REFERENCES profiles(id) ON DELETE CASCADE,
  endpoint TEXT NOT NULL,
  method TEXT NOT NULL,
  status_code INTEGER NOT NULL,
  ip_address TEXT,
  user_agent TEXT,
  request_body JSONB,
  response_time_ms INTEGER,
  created_at TIMESTAMPTZ DEFAULT NOW()
);

-- company_members
CREATE TABLE IF NOT EXISTS company_members (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id UUID NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
  user_id UUID NOT NULL REFERENCES profiles(id) ON DELETE CASCADE,
  role TEXT NOT NULL DEFAULT 'member',
  created_at TIMESTAMPTZ DEFAULT NOW()
);

-- success_plans
CREATE TABLE IF NOT EXISTS success_plans (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES profiles(id) ON DELETE CASCADE,
  company_id UUID REFERENCES companies(id) ON DELETE SET NULL,
  plan_type TEXT NOT NULL,
  starts_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  ends_at TIMESTAMPTZ,
  is_active BOOLEAN NOT NULL DEFAULT true,
  created_at TIMESTAMPTZ DEFAULT NOW()
);


-- =============================================
-- SECTION 3: CONSTRAINTS (UNIQUE + CHECK)
-- =============================================

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'credits_user_company_unique') THEN
    ALTER TABLE credits ADD CONSTRAINT credits_user_company_unique UNIQUE (user_id, company_id);
  END IF;
END $$;

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'credits_used_check') THEN
    ALTER TABLE credits ADD CONSTRAINT credits_used_check CHECK (used <= total);
  END IF;
END $$;

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'success_charges_fee_check') THEN
    ALTER TABLE success_charges ADD CONSTRAINT success_charges_fee_check
      CHECK (fee_percentage >= 0 AND fee_percentage <= 100);
  END IF;
END $$;


-- =============================================
-- SECTION 4: INDEXES (deduplicated)
-- =============================================

-- analyses
CREATE INDEX IF NOT EXISTS idx_analyses_user_id       ON analyses(user_id);
CREATE INDEX IF NOT EXISTS idx_analyses_user_created   ON analyses(user_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_analyses_status         ON analyses(status);
CREATE INDEX IF NOT EXISTS idx_analyses_created_at     ON analyses(created_at DESC);
CREATE INDEX IF NOT EXISTS idx_analyses_company_id     ON analyses(company_id);

-- anomalies
CREATE INDEX IF NOT EXISTS idx_anomalies_user_id       ON anomalies(user_id);
CREATE INDEX IF NOT EXISTS idx_anomalies_analysis_id   ON anomalies(analysis_id);
CREATE INDEX IF NOT EXISTS idx_anomalies_type_status   ON anomalies(type, status);
CREATE INDEX IF NOT EXISTS idx_anomalies_user_created  ON anomalies(user_id, created_at DESC);

-- credits
CREATE INDEX IF NOT EXISTS idx_credits_user_id         ON credits(user_id);
CREATE INDEX IF NOT EXISTS idx_credits_company_id      ON credits(company_id);
CREATE INDEX IF NOT EXISTS idx_credits_user_company    ON credits(user_id, company_id);

-- orders
CREATE INDEX IF NOT EXISTS idx_orders_user_id          ON orders(user_id);
CREATE INDEX IF NOT EXISTS idx_orders_user_status      ON orders(user_id, status);
CREATE INDEX IF NOT EXISTS idx_orders_status           ON orders(status);
CREATE INDEX IF NOT EXISTS idx_orders_created_at       ON orders(created_at DESC);
CREATE INDEX IF NOT EXISTS idx_orders_company_id       ON orders(company_id);
CREATE INDEX IF NOT EXISTS idx_orders_user_created     ON orders(user_id, created_at DESC);
CREATE INDEX IF NOT EXISTS orders_mp_preference_id_idx ON orders(mp_preference_id);
CREATE INDEX IF NOT EXISTS orders_mp_payment_id_idx    ON orders(mp_payment_id);

-- api_keys
CREATE INDEX IF NOT EXISTS idx_api_keys_user_id        ON api_keys(user_id);
CREATE INDEX IF NOT EXISTS api_keys_key_hash_idx       ON api_keys(key_hash);

-- api_logs
CREATE INDEX IF NOT EXISTS api_logs_api_key_id_idx     ON api_logs(api_key_id);
CREATE INDEX IF NOT EXISTS api_logs_created_at_idx     ON api_logs(created_at);
CREATE INDEX IF NOT EXISTS api_logs_user_created_idx   ON api_logs(user_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_api_logs_user_id        ON api_logs(user_id);

-- payment_methods
CREATE INDEX IF NOT EXISTS payment_methods_user_id_idx ON payment_methods(user_id);

-- success_charges
CREATE INDEX IF NOT EXISTS success_charges_user_id_idx    ON success_charges(user_id);
CREATE INDEX IF NOT EXISTS success_charges_status_idx     ON success_charges(status);
CREATE INDEX IF NOT EXISTS success_charges_anomaly_id_idx ON success_charges(anomaly_id);
CREATE INDEX IF NOT EXISTS success_charges_user_created_idx ON success_charges(user_id, created_at DESC);

-- companies
CREATE INDEX IF NOT EXISTS companies_accountant_id_idx ON companies(accountant_id);

-- company_members
CREATE INDEX IF NOT EXISTS idx_company_members_user_id      ON company_members(user_id);
CREATE INDEX IF NOT EXISTS idx_company_members_company_id   ON company_members(company_id);
CREATE INDEX IF NOT EXISTS idx_company_members_user_company ON company_members(user_id, company_id);

-- success_plans
CREATE INDEX IF NOT EXISTS idx_success_plans_user_id ON success_plans(user_id);
CREATE INDEX IF NOT EXISTS idx_success_plans_active   ON success_plans(is_active) WHERE is_active = true;


-- =============================================
-- SECTION 5: ROW LEVEL SECURITY
-- =============================================

ALTER TABLE profiles         ENABLE ROW LEVEL SECURITY;
ALTER TABLE companies        ENABLE ROW LEVEL SECURITY;
ALTER TABLE credits          ENABLE ROW LEVEL SECURITY;
ALTER TABLE orders           ENABLE ROW LEVEL SECURITY;
ALTER TABLE analyses         ENABLE ROW LEVEL SECURITY;
ALTER TABLE anomalies        ENABLE ROW LEVEL SECURITY;
ALTER TABLE api_keys         ENABLE ROW LEVEL SECURITY;
ALTER TABLE payment_methods  ENABLE ROW LEVEL SECURITY;
ALTER TABLE success_charges  ENABLE ROW LEVEL SECURITY;
ALTER TABLE company_members  ENABLE ROW LEVEL SECURITY;
ALTER TABLE success_plans    ENABLE ROW LEVEL SECURITY;
ALTER TABLE api_logs        ENABLE ROW LEVEL SECURITY;


-- =============================================
-- SECTION 6: RLS POLICIES (optimizadas con (SELECT auth.uid()))
-- =============================================

-- profiles
DROP POLICY IF EXISTS profiles_select_own ON profiles;
DROP POLICY IF EXISTS profiles_insert_own ON profiles;
DROP POLICY IF EXISTS profiles_update_own ON profiles;
CREATE POLICY profiles_select_own ON profiles FOR SELECT USING ((SELECT auth.uid()) = id);
CREATE POLICY profiles_insert_own ON profiles FOR INSERT WITH CHECK ((SELECT auth.uid()) = id);
CREATE POLICY profiles_update_own ON profiles FOR UPDATE USING ((SELECT auth.uid()) = id);

-- companies (via accountant_id)
DROP POLICY IF EXISTS companies_select_own ON companies;
DROP POLICY IF EXISTS companies_insert_own ON companies;
DROP POLICY IF EXISTS companies_update_own ON companies;
DROP POLICY IF EXISTS companies_delete_own ON companies;
CREATE POLICY companies_select_own ON companies FOR SELECT USING ((SELECT auth.uid()) = accountant_id);
CREATE POLICY companies_insert_own ON companies FOR INSERT WITH CHECK ((SELECT auth.uid()) = accountant_id);
CREATE POLICY companies_update_own ON companies FOR UPDATE USING ((SELECT auth.uid()) = accountant_id);
CREATE POLICY companies_delete_own ON companies FOR DELETE USING ((SELECT auth.uid()) = accountant_id);

-- credits
-- HARDENED (2026-11): el usuario NO escribe credits. La acreditación se hace
-- con handle_new_user y consume_credit/via service role (webhook de pagos).
DROP POLICY IF EXISTS credits_select_own ON credits;
DROP POLICY IF EXISTS credits_insert_own ON credits;
DROP POLICY IF EXISTS credits_update_own ON credits;
CREATE POLICY credits_select_own ON credits FOR SELECT USING ((SELECT auth.uid()) = user_id);

-- orders
-- HARDENED (2026-11): órdenes las crea payment-svc (service role); webhook actualiza status.
DROP POLICY IF EXISTS orders_select_own ON orders;
DROP POLICY IF EXISTS orders_insert_own ON orders;
DROP POLICY IF EXISTS orders_update_own ON orders;
CREATE POLICY orders_select_own ON orders FOR SELECT USING ((SELECT auth.uid()) = user_id);

-- analyses
DROP POLICY IF EXISTS analyses_select_own ON analyses;
DROP POLICY IF EXISTS analyses_insert_own ON analyses;
DROP POLICY IF EXISTS analyses_update_own ON analyses;
DROP POLICY IF EXISTS analyses_delete_own ON analyses;
CREATE POLICY analyses_select_own ON analyses FOR SELECT USING ((SELECT auth.uid()) = user_id);
CREATE POLICY analyses_insert_own ON analyses FOR INSERT WITH CHECK ((SELECT auth.uid()) = user_id);
-- HARDENED (2026-11-23): el cliente NO puede actualizar `analyses`.
-- Los cambios de status los hace el worker/webhook con service_role.
-- (Antes existía analyses_update_own + GRANT UPDATE(status): permitía
--  marcar 'completed' y saltarse el paywall de reportes.)
CREATE POLICY analyses_delete_own ON analyses FOR DELETE USING ((SELECT auth.uid()) = user_id);
-- Grants por columna (mismo estado que 20261110000200_analyses_paywall.sql).
-- Nunca exponer anomalies/raw_data/ai_summary ni las llaves de cifrado.
REVOKE INSERT, UPDATE, SELECT ON public.analyses FROM authenticated, anon;
GRANT INSERT (user_id, company_id, file_name, file_type, file_url,
              storage_path, encryption_key_iv, encryption_key_base64, plan,
              storage_driver)
  ON public.analyses TO authenticated;
GRANT SELECT (id, user_id, company_id, file_name, file_type, file_url,
              bank, period_start, period_end, total_transactions,
              anomalies_count, recoverable_amount, status, plan,
              created_at, updated_at, file_deleted_at, storage_driver)
  ON public.analyses TO authenticated;

-- anomalies
DROP POLICY IF EXISTS anomalies_select_own ON anomalies;
DROP POLICY IF EXISTS anomalies_insert_own ON anomalies;
DROP POLICY IF EXISTS anomalies_update_own ON anomalies;
CREATE POLICY anomalies_select_own ON anomalies FOR SELECT USING ((SELECT auth.uid()) = user_id);
CREATE POLICY anomalies_insert_own ON anomalies FOR INSERT WITH CHECK ((SELECT auth.uid()) = user_id);

-- api_keys
DROP POLICY IF EXISTS api_keys_select_own ON api_keys;
DROP POLICY IF EXISTS api_keys_insert_own ON api_keys;
DROP POLICY IF EXISTS api_keys_update_own ON api_keys;
DROP POLICY IF EXISTS api_keys_delete_own ON api_keys;
CREATE POLICY api_keys_select_own ON api_keys FOR SELECT USING ((SELECT auth.uid()) = user_id);
-- HARDENED (2026-11): creación/edición/borraje solo vía api-svc (service role).

-- payment_methods
DROP POLICY IF EXISTS payment_methods_select_own ON payment_methods;
DROP POLICY IF EXISTS payment_methods_insert_own ON payment_methods;
DROP POLICY IF EXISTS payment_methods_update_own ON payment_methods;
DROP POLICY IF EXISTS payment_methods_delete_own ON payment_methods;
CREATE POLICY payment_methods_select_own ON payment_methods FOR SELECT USING ((SELECT auth.uid()) = user_id);
-- HARDENED (2026-11): tokenización de tarjetas exclusivamente vía payment-svc.

-- success_charges
DROP POLICY IF EXISTS success_charges_select_own ON success_charges;
DROP POLICY IF EXISTS success_charges_insert_own ON success_charges;
DROP POLICY IF EXISTS success_charges_update_own ON success_charges;
CREATE POLICY success_charges_select_own ON success_charges FOR SELECT USING ((SELECT auth.uid()) = user_id);
-- HARDENED (2026-11): escritura de cobros solo vía backend.

-- company_members
DROP POLICY IF EXISTS company_members_select_own ON company_members;
DROP POLICY IF EXISTS company_members_insert_own ON company_members;
DROP POLICY IF EXISTS company_members_update_own ON company_members;
DROP POLICY IF EXISTS company_members_delete_own ON company_members;
CREATE POLICY company_members_select_own ON company_members FOR SELECT USING ((SELECT auth.uid()) = user_id);
-- HARDENED (2026-11): invitaciones/roles se gestionan por backend (evita self-invitación/escalada de rol).

-- success_plans
DROP POLICY IF EXISTS success_plans_select_own ON success_plans;
DROP POLICY IF EXISTS success_plans_insert_own ON success_plans;
DROP POLICY IF EXISTS success_plans_update_own ON success_plans;
CREATE POLICY success_plans_select_own ON success_plans FOR SELECT USING ((SELECT auth.uid()) = user_id);
-- HARDENED (2026-11): planes los define el backend.

-- api_logs
DROP POLICY IF EXISTS api_logs_insert_own ON api_logs;
DROP POLICY IF EXISTS api_logs_select_own ON api_logs;
CREATE POLICY api_logs_insert_own ON api_logs FOR INSERT WITH CHECK ((SELECT auth.uid()) = user_id);
CREATE POLICY api_logs_select_own ON api_logs FOR SELECT USING ((SELECT auth.uid()) = user_id);


-- =============================================
-- SECTION 7: TRIGGERS
-- =============================================

CREATE OR REPLACE FUNCTION handle_new_user()
RETURNS TRIGGER
SET search_path = 'public'
AS $$
BEGIN
  INSERT INTO profiles (id, email, full_name)
  VALUES (NEW.id, NEW.email, NEW.raw_user_meta_data->>'full_name');

  INSERT INTO credits (user_id, total, used)
  VALUES (NEW.id, 1, 0);

  RETURN NEW;
END;
$$ LANGUAGE plpgsql SECURITY DEFINER;

DROP TRIGGER IF EXISTS on_auth_user_created ON auth.users;
CREATE TRIGGER on_auth_user_created
  AFTER INSERT ON auth.users
  FOR EACH ROW EXECUTE FUNCTION handle_new_user();

-- updated_at triggers
DROP TRIGGER IF EXISTS profiles_updated_at ON profiles;
CREATE TRIGGER profiles_updated_at BEFORE UPDATE ON profiles
  FOR EACH ROW EXECUTE FUNCTION update_updated_at();

DROP TRIGGER IF EXISTS credits_updated_at ON credits;
CREATE TRIGGER credits_updated_at BEFORE UPDATE ON credits
  FOR EACH ROW EXECUTE FUNCTION update_updated_at();

DROP TRIGGER IF EXISTS companies_updated_at ON companies;
CREATE TRIGGER companies_updated_at BEFORE UPDATE ON companies
  FOR EACH ROW EXECUTE FUNCTION update_companies_updated_at();

DROP TRIGGER IF EXISTS payment_methods_updated_at ON payment_methods;
CREATE TRIGGER payment_methods_updated_at BEFORE UPDATE ON payment_methods
  FOR EACH ROW EXECUTE FUNCTION update_payment_methods_updated_at();

DROP TRIGGER IF EXISTS api_keys_updated_at ON api_keys;
CREATE TRIGGER api_keys_updated_at BEFORE UPDATE ON api_keys
  FOR EACH ROW EXECUTE FUNCTION update_api_keys_updated_at();

DROP TRIGGER IF EXISTS orders_updated_at ON orders;
CREATE TRIGGER orders_updated_at BEFORE UPDATE ON orders
  FOR EACH ROW EXECUTE FUNCTION update_updated_at();

DROP TRIGGER IF EXISTS analyses_updated_at ON analyses;
CREATE TRIGGER analyses_updated_at BEFORE UPDATE ON analyses
  FOR EACH ROW EXECUTE FUNCTION update_updated_at();


-- =============================================
-- SECTION 8: INTERNAL SCHEMA & SECURITY DEFINER FUNCTIONS
-- =============================================

-- Schema privado: no expuesto a la REST API (solo public lo está)
CREATE SCHEMA IF NOT EXISTS internal;

-- verify_api_key (core: SECURITY DEFINER en schema privado)
CREATE OR REPLACE FUNCTION internal.verify_api_key(key_text TEXT)
RETURNS TABLE (
  valid BOOLEAN,
  key_id UUID,
  user_id UUID,
  permissions TEXT[],
  rate_limit INTEGER
)
SET search_path = 'public'
AS $$
DECLARE
  hash TEXT;
  key_record api_keys%ROWTYPE;
BEGIN
  hash := encode(digest(key_text, 'sha256'), 'hex');

  SELECT * INTO key_record FROM api_keys
  WHERE key_hash = hash AND is_active = true
  AND (expires_at IS NULL OR expires_at > NOW());

  IF key_record.id IS NOT NULL THEN
    UPDATE api_keys SET last_used_at = NOW() WHERE id = key_record.id;
    RETURN QUERY SELECT
      true::BOOLEAN, key_record.id, key_record.user_id,
      key_record.permissions, 1000;
  ELSE
    RETURN QUERY SELECT
      false::BOOLEAN, NULL::UUID, NULL::UUID, NULL::TEXT[], 0;
  END IF;
END;
$$ LANGUAGE plpgsql SECURITY DEFINER;

-- verify_api_key (wrapper público: SECURITY DEFINER, necesario para auth sin sesión)
CREATE OR REPLACE FUNCTION public.verify_api_key(key_text TEXT)
RETURNS TABLE (
  valid BOOLEAN,
  key_id UUID,
  user_id UUID,
  permissions TEXT[],
  rate_limit INTEGER
)
SET search_path = 'public'
AS $$
BEGIN
  RETURN QUERY SELECT * FROM internal.verify_api_key(key_text);
END;
$$ LANGUAGE plpgsql SECURITY DEFINER;

-- consume_credit (core: SECURITY DEFINER en schema privado)
CREATE OR REPLACE FUNCTION internal.consume_credit(p_user_id UUID, p_company_id UUID DEFAULT NULL)
RETURNS BOOLEAN
SET search_path = 'public'
AS $$
DECLARE
  credit_row credits%ROWTYPE;
  left_credits INTEGER;
BEGIN
  SELECT * INTO credit_row
  FROM credits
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

  UPDATE credits SET used = used + 1, updated_at = NOW()
  WHERE id = credit_row.id;

  RETURN TRUE;
END;
$$ LANGUAGE plpgsql SECURITY DEFINER;

-- consume_credit (wrapper público: SECURITY INVOKER, user_id deriva de auth.uid())
CREATE OR REPLACE FUNCTION public.consume_credit(p_company_id UUID DEFAULT NULL)
RETURNS BOOLEAN
SET search_path = ''
AS $$
BEGIN
  RETURN internal.consume_credit(auth.uid(), p_company_id);
END;
$$ LANGUAGE plpgsql SECURITY DEFINER;

-- can_access_company (core: SECURITY DEFINER en schema privado)
CREATE OR REPLACE FUNCTION internal.can_access_company(company_uuid UUID)
RETURNS BOOLEAN
SET search_path = 'public'
AS $$
DECLARE
  company_accountant UUID;
BEGIN
  SELECT accountant_id INTO company_accountant FROM companies WHERE id = company_uuid;
  RETURN company_accountant = auth.uid();
END;
$$ LANGUAGE plpgsql SECURITY DEFINER;

-- can_access_company (wrapper público: SECURITY INVOKER)
CREATE OR REPLACE FUNCTION public.can_access_company(company_uuid UUID)
RETURNS BOOLEAN
SET search_path = ''
AS $$
BEGIN
  RETURN internal.can_access_company(company_uuid);
END;
$$ LANGUAGE plpgsql SECURITY DEFINER;

CREATE OR REPLACE FUNCTION cleanup_old_api_logs()
RETURNS void
LANGUAGE plpgsql
SET search_path = 'public'
AS $$
BEGIN
  DELETE FROM public.api_logs WHERE created_at < NOW() - INTERVAL '30 days';
END;
$$;


-- =============================================
-- SECTION 9: GRANTS
-- =============================================

-- Schema internal: revocar acceso público, solo authenticated
REVOKE ALL ON SCHEMA internal FROM PUBLIC;
GRANT USAGE ON SCHEMA internal TO authenticated;

-- Wrappers públicos
-- verify_api_key solo service_role (revocado a anon/authenticated en migración 20261215000000).
GRANT EXECUTE ON FUNCTION public.verify_api_key(TEXT) TO service_role;
GRANT EXECUTE ON FUNCTION public.consume_credit(UUID) TO authenticated;
GRANT EXECUTE ON FUNCTION public.can_access_company(UUID) TO authenticated;

-- Funciones internas: NUNCA ejecutables por el usuario final (los wrappers
-- públicos son SECURITY DEFINER y corren como el owner).
REVOKE EXECUTE ON FUNCTION internal.consume_credit(UUID, UUID) FROM PUBLIC, anon, authenticated;
REVOKE EXECUTE ON FUNCTION internal.verify_api_key(TEXT) FROM PUBLIC, anon, authenticated;
REVOKE EXECUTE ON FUNCTION internal.can_access_company(UUID) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION internal.consume_credit(UUID, UUID) TO service_role;
GRANT EXECUTE ON FUNCTION internal.verify_api_key(TEXT) TO service_role;
GRANT EXECUTE ON FUNCTION internal.can_access_company(UUID) TO service_role;

-- handle_new_user es solo para el trigger, no debe ser ejecutable por usuarios
REVOKE EXECUTE ON FUNCTION public.handle_new_user() FROM anon, authenticated;

-- Acreditación atómica de créditos (usada por payment-svc al confirmar pagos).
-- Antes el adapter hacía read-modify-write: dos acreditaciones concurrentes
-- leían el mismo total y una pisaba a la otra (el usuario pagaba sin recibir
-- créditos). Esta función incrementa en una sola sentencia y serializa por
-- usuario con un advisory lock.
CREATE OR REPLACE FUNCTION public.add_credits(p_user_id UUID, p_amount INTEGER)
RETURNS VOID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = 'public'
AS $$
BEGIN
  IF p_amount IS NULL OR p_amount = 0 THEN
    RETURN;
  END IF;

  PERFORM pg_advisory_xact_lock(hashtextextended(p_user_id::text, 0));

  UPDATE credits
     SET total = total + p_amount, updated_at = NOW()
   WHERE id = (
     SELECT id FROM credits
      WHERE user_id = p_user_id AND company_id IS NULL
      ORDER BY created_at, id
      LIMIT 1
   );

  IF NOT FOUND THEN
    INSERT INTO credits (user_id, company_id, total, used)
    VALUES (p_user_id, NULL, p_amount, 0);
  END IF;
END;
$$;

REVOKE EXECUTE ON FUNCTION public.add_credits(UUID, INTEGER) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.add_credits(UUID, INTEGER) TO service_role;

-- Confirmación atómica de pago: CAS de orden + acreditación en la misma transacción.
-- Evita orden pagada sin créditos si falla la acreditación (webhook debe reintentar).
CREATE OR REPLACE FUNCTION public.confirm_order_paid(
  p_order_id UUID,
  p_mp_payment_id TEXT,
  p_mp_status TEXT DEFAULT NULL,
  p_mp_detail TEXT DEFAULT NULL,
  p_expected_status TEXT DEFAULT NULL
) RETURNS BOOLEAN
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = 'public'
AS $$
DECLARE
  v_user UUID;
  v_credits INTEGER;
BEGIN
  UPDATE orders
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


-- =============================================
-- SECTION 10: VIEWS (with security_invoker)
-- =============================================

DROP VIEW IF EXISTS orders_with_credits;
CREATE VIEW orders_with_credits WITH (security_invoker = true) AS
  SELECT
    o.*,
    p.email,
    p.full_name,
    p.business_name,
    c.total AS credits_total,
    c.used  AS credits_used,
    (c.total - c.used) AS credits_available
  FROM orders o
  JOIN profiles p ON p.id = o.user_id
  JOIN credits  c ON c.user_id = o.user_id;

DROP VIEW IF EXISTS analyses_with_company;
CREATE VIEW analyses_with_company WITH (security_invoker = true) AS
  SELECT
    a.*,
    c.company_name,
    c.business_name AS company_business_name,
    c.rut AS company_rut
  FROM analyses a
  LEFT JOIN companies c ON c.id = a.company_id;

-- outgoing_webhooks

CREATE TABLE IF NOT EXISTS outgoing_webhooks (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES profiles(id) ON DELETE CASCADE,
  url TEXT NOT NULL,
  events TEXT[] NOT NULL DEFAULT '{analysis.completed}',
  secret TEXT NOT NULL,
  description TEXT,
  is_active BOOLEAN NOT NULL DEFAULT true,
  last_triggered_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ DEFAULT NOW(),
  updated_at TIMESTAMPTZ DEFAULT NOW()
);

ALTER TABLE outgoing_webhooks ENABLE ROW LEVEL SECURITY;

CREATE INDEX IF NOT EXISTS idx_outgoing_webhooks_user_id ON outgoing_webhooks(user_id);
CREATE INDEX IF NOT EXISTS idx_outgoing_webhooks_active ON outgoing_webhooks(is_active) WHERE is_active = true;

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE tablename = 'outgoing_webhooks' AND policyname = 'outgoing_webhooks_select_own') THEN
    CREATE POLICY outgoing_webhooks_select_own ON outgoing_webhooks FOR SELECT USING ((SELECT auth.uid()) = user_id);
  END IF;
  -- HARDENED (2026-11): registro/config de webhooks salientes solo vía backend (la firma HMAC del webhook es secreto compartido).
END $$;

CREATE OR REPLACE FUNCTION dispatch_outgoing_webhooks()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = 'public'
AS $$
DECLARE
  wh RECORD;
BEGIN
  IF NEW.status = 'completed' AND (OLD.status IS NULL OR OLD.status != 'completed') THEN
    FOR wh IN
      SELECT * FROM outgoing_webhooks
      WHERE user_id = NEW.user_id AND is_active = true AND 'analysis.completed' = ANY(events)
    LOOP
      -- HARDENED (2026-11-23): el secreto HMAC NO viaja por pg_notify.
      -- El canal es global; url/secret se consultan con service_role.
      PERFORM pg_notify('outgoing_webhook', jsonb_build_object(
        'webhook_id', wh.id,
        'analysis_id', NEW.id,
        'event', 'analysis.completed',
        'timestamp', NOW()
      )::text);
    END LOOP;
  END IF;
  RETURN NEW;
END;
$$;

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_trigger WHERE tgname = 'analyses_webhook_trigger') THEN
    CREATE TRIGGER analyses_webhook_trigger
      AFTER UPDATE ON analyses
      FOR EACH ROW
      EXECUTE FUNCTION dispatch_outgoing_webhooks();
  END IF;
END $$;

-- referrals

CREATE TABLE IF NOT EXISTS referrals (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  referrer_id UUID NOT NULL REFERENCES profiles(id) ON DELETE CASCADE,
  referred_email TEXT,
  referred_user_id UUID REFERENCES profiles(id) ON DELETE SET NULL,
  referral_code TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'pending',
  credits_awarded BOOLEAN DEFAULT false,
  created_at TIMESTAMPTZ DEFAULT NOW(),
  completed_at TIMESTAMPTZ
);

ALTER TABLE referrals ENABLE ROW LEVEL SECURITY;

CREATE INDEX IF NOT EXISTS idx_referrals_referrer_id ON referrals(referrer_id);
-- Un código puede usarse varias veces; cada invitado es una fila distinta.
CREATE UNIQUE INDEX IF NOT EXISTS referrals_referred_user_id_key ON referrals(referred_user_id);
CREATE INDEX IF NOT EXISTS idx_referrals_code ON referrals(referral_code);
CREATE INDEX IF NOT EXISTS idx_referrals_status ON referrals(status);

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE tablename = 'referrals' AND policyname = 'referrals_select_own') THEN
    CREATE POLICY referrals_select_own ON referrals FOR SELECT USING ((SELECT auth.uid()) = referrer_id);
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE tablename = 'referrals' AND policyname = 'referrals_insert_own') THEN
    CREATE POLICY referrals_insert_own ON referrals FOR INSERT WITH CHECK ((SELECT auth.uid()) = referrer_id);
  END IF;
END $$;

ALTER TABLE profiles ADD COLUMN IF NOT EXISTS referral_code TEXT UNIQUE;
CREATE INDEX IF NOT EXISTS idx_profiles_referral_code ON profiles(referral_code) WHERE referral_code IS NOT NULL;
ALTER TABLE profiles ADD COLUMN IF NOT EXISTS is_admin BOOLEAN DEFAULT false NOT NULL;
CREATE INDEX IF NOT EXISTS idx_profiles_is_admin ON profiles(is_admin) WHERE is_admin = true;

-- HARDENED (2026-11): `profiles_update_own` no restringía columnas, así que
-- cualquier usuario autenticado podía hacer UPDATE profiles SET is_admin=true
-- sobre su propia fila. admin-svc lee esa columna con service role, por lo que
-- la escritura del usuario se convertía en escalada a administrador. También
-- permitía sobrescribir referral_code ajeno. Se limita el UPDATE a las
-- columnas de perfil que la UI realmente edita.
REVOKE UPDATE ON public.profiles FROM authenticated, anon;
GRANT UPDATE (full_name, business_name, business_type, rut, phone) ON public.profiles TO authenticated;

CREATE OR REPLACE FUNCTION generate_referral_code()
RETURNS TEXT
LANGUAGE plpgsql
SET search_path = 'public'
AS $$
DECLARE
  code TEXT;
  done BOOL := false;
BEGIN
  WHILE NOT done LOOP
    code := lower(substr(md5(random()::text), 1, 8));
    IF NOT EXISTS (SELECT 1 FROM public.profiles WHERE referral_code = code) THEN
      done := true;
    END IF;
  END LOOP;
  RETURN code;
END;
$$;

CREATE OR REPLACE FUNCTION handle_referral_signup()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = 'public'
AS $$
DECLARE
  ref_code TEXT;
  v_referrer_id UUID;
BEGIN
  ref_code := NEW.raw_user_meta_data ->> 'referral_code';
  IF ref_code IS NOT NULL AND ref_code != '' THEN
    SELECT id INTO v_referrer_id FROM profiles WHERE referral_code = ref_code;
    IF v_referrer_id IS NOT NULL AND v_referrer_id != NEW.id THEN
      INSERT INTO referrals (referrer_id, referred_email, referred_user_id, referral_code, status, completed_at)
      VALUES (v_referrer_id, NEW.email, NEW.id, ref_code, 'completed', NOW());
      UPDATE profiles SET referral_code = generate_referral_code()
      WHERE id = NEW.id AND referral_code IS NULL;
      UPDATE credits SET total = total + 1 WHERE user_id = v_referrer_id;
      -- Antes: `WHERE referrer_id = referrer_id` (tautología / ambigüedad
      -- columna-variable): marcaba filas de cualquier referrer.
      UPDATE referrals SET credits_awarded = true
      WHERE referrals.referrer_id = v_referrer_id AND referrals.referred_user_id = NEW.id;
    END IF;
  END IF;
  RETURN NEW;
END;
$$;

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_trigger WHERE tgname = 'on_auth_user_created_referral') THEN
    CREATE TRIGGER on_auth_user_created_referral
      AFTER INSERT ON auth.users
      FOR EACH ROW
      EXECUTE FUNCTION handle_referral_signup();
  END IF;
END $$;

CREATE OR REPLACE FUNCTION ensure_referral_code()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = 'public'
AS $$
BEGIN
  IF NEW.referral_code IS NULL THEN
    NEW.referral_code := generate_referral_code();
  END IF;
  RETURN NEW;
END;
$$;

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_trigger WHERE tgname = 'profiles_ensure_referral_code') THEN
    CREATE TRIGGER profiles_ensure_referral_code
      BEFORE INSERT ON profiles
      FOR EACH ROW
      EXECUTE FUNCTION ensure_referral_code();
  END IF;
END $$;

-- ============================================================
-- SECTION 14: FEEDBACK DE HALLAZGOS
-- Permite que el usuario marque un hallazgo como "no corresponde".
-- Es la señal que alimenta la calibración de precisión del motor.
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
-- SECTION 15: EVENTOS DE PRODUCTO (embudo de activación)
-- Tabla canónica `events` + vista de compatibilidad `product_events`.
-- Escrita por notification-svc (service_role) y por clientes autenticados
-- (RLS propia). Reconciliada en migraciones 20261113000000/20261119000000.
-- ============================================================

CREATE TABLE IF NOT EXISTS public.events (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID REFERENCES public.profiles(id) ON DELETE SET NULL,
  event_type TEXT NOT NULL,
  metadata JSONB DEFAULT '{}'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS events_user_created_idx
  ON public.events (user_id, created_at DESC);
CREATE INDEX IF NOT EXISTS events_type_created_idx
  ON public.events (event_type, created_at DESC);

ALTER TABLE public.events ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS events_select_own ON public.events;
CREATE POLICY events_select_own ON public.events
  FOR SELECT
  TO authenticated
  USING ((SELECT auth.uid()) = user_id);

DROP POLICY IF EXISTS events_insert_own ON public.events;
CREATE POLICY events_insert_own ON public.events
  FOR INSERT
  TO authenticated
  WITH CHECK ((SELECT auth.uid()) = user_id);

REVOKE UPDATE, DELETE ON public.events FROM anon, authenticated;

-- Compatibilidad: código histórico usa `product_events`.
-- security_invoker es OBLIGATORIO: sin él la vista corre con permisos del
-- owner (postgres) y evita/se salta el RLS de events (cross-tenant read/write).
CREATE OR REPLACE VIEW public.product_events
WITH (security_invoker = true) AS
  SELECT id, user_id, event_type, metadata, created_at
  FROM public.events;

GRANT SELECT, INSERT ON public.events TO authenticated;
GRANT SELECT, INSERT ON public.product_events TO authenticated;
REVOKE ALL ON public.events FROM anon;
REVOKE ALL ON public.product_events FROM anon;

-- ============================================================
-- SECTION 16: SEGUIMIENTO DEL RECLAMO
-- Un registro por análisis: borrador → enviado → respondido / escalado CMF.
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

CREATE INDEX IF NOT EXISTS idx_claim_tracking_user
  ON public.claim_tracking(user_id, updated_at DESC);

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
  FOR EACH ROW EXECUTE FUNCTION update_updated_at();

-- Recordatorio enviado (idempotencia del job de emails).
ALTER TABLE public.claim_tracking
  ADD COLUMN IF NOT EXISTS reminder_sent_at timestamptz;

CREATE INDEX IF NOT EXISTS idx_claim_tracking_reminder_due
  ON public.claim_tracking(status, sent_at)
  WHERE reminder_sent_at IS NULL;

REVOKE ALL ON public.claim_tracking FROM anon, authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.claim_tracking TO authenticated;

-- ============================================================
-- SECTION 17: IDEMPOTENCIA DE WEBHOOKS DE PAGO (MercadoPago)
-- Registro auditable y dedup atómico por mp_payment_id.
-- ============================================================

CREATE TABLE IF NOT EXISTS public.payment_events (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  mp_payment_id TEXT NOT NULL,
  event_type TEXT NOT NULL,
  order_id UUID NULL,
  analysis_id UUID NULL,
  payload JSONB NULL,
  processed_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT payment_events_mp_payment_id_key UNIQUE (mp_payment_id)
);

ALTER TABLE public.payment_events ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.payment_events FROM anon, authenticated;

CREATE INDEX IF NOT EXISTS payment_events_analysis_id_idx
  ON public.payment_events (analysis_id);

CREATE OR REPLACE FUNCTION public.record_payment_event(
  p_mp_payment_id TEXT,
  p_event_type TEXT,
  p_order_id UUID DEFAULT NULL,
  p_analysis_id UUID DEFAULT NULL,
  p_payload JSONB DEFAULT NULL
)
RETURNS BOOLEAN
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  inserted BOOLEAN;
BEGIN
  INSERT INTO public.payment_events (mp_payment_id, event_type, order_id, analysis_id, payload)
  VALUES (p_mp_payment_id, p_event_type, p_order_id, p_analysis_id, p_payload)
  ON CONFLICT (mp_payment_id) DO NOTHING;
  GET DIAGNOSTICS inserted = ROW_COUNT;
  RETURN inserted;
END;
$$;

CREATE OR REPLACE FUNCTION public.is_payment_event_processed(p_mp_payment_id TEXT)
RETURNS BOOLEAN
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
  RETURN EXISTS (
    SELECT 1 FROM public.payment_events WHERE mp_payment_id = p_mp_payment_id
  );
END;
$$;

REVOKE EXECUTE ON FUNCTION public.record_payment_event(TEXT, TEXT, UUID, UUID, JSONB) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.record_payment_event(TEXT, TEXT, UUID, UUID, JSONB) TO service_role;

REVOKE EXECUTE ON FUNCTION public.is_payment_event_processed(TEXT) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.is_payment_event_processed(TEXT) TO service_role;

-- ============================================================
-- SECTION 18: RPCs OPERATIVAS (marcado de fallo, etc.)
-- ============================================================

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
     AND status <> 'completed';
  GET DIAGNOSTICS updated = ROW_COUNT;
  RETURN updated;
END;
$$;

REVOKE EXECUTE ON FUNCTION public.mark_analysis_failed(UUID) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.mark_analysis_failed(UUID) TO authenticated;

-- ============================================================
-- ESTADO FINAL POST-PAYWALL / HARDENING (consolidado 2026-11-23)
-- Equivale a 20261110000200 + 20261123 coronados en schema.sql,
-- para que una instalación nueva no nazca con el paywall abierto.
-- ============================================================

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'analyses_plan_check') THEN
    ALTER TABLE public.analyses ADD CONSTRAINT analyses_plan_check
      CHECK (plan IN ('credits', 'platino')) NOT VALID;
  END IF;
END $$;

-- Lectura del reporte con paywall aplicado en la base.
CREATE OR REPLACE FUNCTION public.get_analysis_report(p_analysis_id UUID)
RETURNS JSONB LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $$
DECLARE
  r public.analyses%ROWTYPE;
  v_json JSONB;
BEGIN
  SELECT * INTO r FROM public.analyses
   WHERE id = p_analysis_id AND user_id = (SELECT auth.uid());
  IF NOT FOUND THEN RETURN NULL; END IF;

  v_json := to_jsonb(r) - 'encryption_key_base64' - 'encryption_key_iv';

  IF COALESCE(r.status, '') <> 'completed' THEN
    v_json := v_json - 'anomalies' - 'raw_data' - 'ai_summary';
  END IF;
  RETURN v_json;
END;
$$;
REVOKE EXECUTE ON FUNCTION public.get_analysis_report(UUID) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_analysis_report(UUID) TO authenticated;

-- Cobro idempotente de crédito por análisis (durable en la fila).
CREATE OR REPLACE FUNCTION public.charge_analysis_credit(
  p_analysis_id UUID, p_company_id UUID DEFAULT NULL
) RETURNS TEXT LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $$
DECLARE
  v_user UUID;
BEGIN
  UPDATE public.analyses SET credit_consumed_at = NOW()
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

-- Reembolso: tambien cubre créditos de empresa.
CREATE OR REPLACE FUNCTION public.refund_analysis_credit(p_analysis_id UUID)
RETURNS BOOLEAN LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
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
  IF NOT FOUND THEN RETURN FALSE; END IF;

  IF v_company IS NULL THEN
    PERFORM public.add_credits(v_user, 1);
  ELSE
    UPDATE public.credits SET used = used - 1, updated_at = NOW()
     WHERE user_id = v_user AND company_id = v_company AND used > 0;
    GET DIAGNOSTICS v_rows = ROW_COUNT;
    IF v_rows = 0 THEN RETURN FALSE; END IF;
  END IF;

  UPDATE public.analyses SET credit_consumed_at = NULL WHERE id = p_analysis_id;
  RETURN TRUE;
END;
$$;
REVOKE EXECUTE ON FUNCTION public.refund_analysis_credit(UUID) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.refund_analysis_credit(UUID) TO service_role;

-- Hardening de grants.
REVOKE INSERT, DELETE ON public.profiles FROM authenticated, anon;
REVOKE EXECUTE ON FUNCTION public.cleanup_old_api_logs() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.cleanup_old_api_logs() TO service_role;
REVOKE EXECUTE ON FUNCTION public.handle_referral_signup() FROM PUBLIC, anon, authenticated;
REVOKE EXECUTE ON FUNCTION public.ensure_referral_code() FROM PUBLIC, anon, authenticated;

-- Auditoría de pagos con integridad referencial.
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'payment_events_order_id_fkey') THEN
    ALTER TABLE public.payment_events ADD CONSTRAINT payment_events_order_id_fkey
      FOREIGN KEY (order_id) REFERENCES public.orders(id) ON DELETE SET NULL NOT VALID;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'payment_events_analysis_id_fkey') THEN
    ALTER TABLE public.payment_events ADD CONSTRAINT payment_events_analysis_id_fkey
      FOREIGN KEY (analysis_id) REFERENCES public.analyses(id) ON DELETE SET NULL NOT VALID;
  END IF;
END $$;

-- Índices de FK faltantes (en instalación nueva no hay carga previa).
CREATE INDEX IF NOT EXISTS success_charges_analysis_id_idx ON public.success_charges (analysis_id);
CREATE INDEX IF NOT EXISTS success_plans_company_id_idx ON public.success_plans (company_id);
CREATE INDEX IF NOT EXISTS payment_events_order_id_idx ON public.payment_events (order_id);

-- Estados acotados (NOT VALID: no bloquea ni escanea la tabla al crearlos).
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


-- =============================================
-- SYNC: 20261208000000_db_hardening2_p0.sql (append; idempotente)
-- =============================================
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

REVOKE EXECUTE ON FUNCTION public.verify_api_key(TEXT) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.verify_api_key(TEXT) TO service_role;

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


-- =============================================
-- SYNC: 20261213000000_db_improvements_security_ux.sql (append; idempotente)
-- =============================================
-- =============================================
-- Mejora BD 2026-12-13: seguridad, UX (índices/paginación), visual sync.
-- Idempotente. No aplicar en prod sin ventana; solo rama + tests.
-- =============================================

BEGIN;

-- ---------------------------------------------------------------
-- 1) Índices para consultas frecuentes (admin-svc / dashboard).
-- ---------------------------------------------------------------
CREATE INDEX IF NOT EXISTS idx_analyses_user_status_created
  ON public.analyses (user_id, status, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_analyses_status_created
  ON public.analyses (status, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_anomalies_user_type_created
  ON public.anomalies (user_id, type, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_orders_status_created
  ON public.orders (status, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_events_user_type_created
  ON public.events (user_id, event_type, created_at DESC);

-- ---------------------------------------------------------------
-- 2) Rollup SQL para métricas de admin (evita full scan en cada render).
--    SECURITY DEFINER, search_path duro, solo service_role + authenticated.
-- ---------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.get_admin_dashboard_metrics()
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_result JSONB;
BEGIN
  SELECT pg_catalog.jsonb_build_object(
    'total_users',     (SELECT pg_catalog.count(*) FROM public.profiles),
    'total_analyses',  (SELECT pg_catalog.count(*) FROM public.analyses),
    'total_anomalies', (SELECT pg_catalog.count(*) FROM public.anomalies),
    'total_recovered', (SELECT COALESCE(pg_catalog.sum(recoverable_amount), 0) FROM public.analyses),
    'revenue',         (SELECT COALESCE(pg_catalog.sum(amount_clp), 0) FROM public.orders WHERE status = 'paid'),
    'active_users',    (SELECT pg_catalog.count(DISTINCT user_id) FROM public.analyses)
  ) INTO v_result;

  RETURN v_result;
END;
$$;

REVOKE EXECUTE ON FUNCTION public.get_admin_dashboard_metrics() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_admin_dashboard_metrics() TO authenticated, service_role;

-- ---------------------------------------------------------------
-- 2b) Rollup SQL: métricas de inteligencia (admin-svc).
--     SECURITY DEFINER, search_path duro, solo service_role.
-- ---------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.get_admin_intelligence_metrics()
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_result JSONB;
BEGIN
  SELECT pg_catalog.jsonb_build_object(
    'total_users',         (SELECT pg_catalog.count(*) FROM public.profiles),
    'users_with_analyses', (SELECT pg_catalog.count(DISTINCT user_id) FROM public.analyses),
    'users_with_anomalies',(SELECT pg_catalog.count(DISTINCT user_id) FROM public.anomalies),
    'recent_users',        (SELECT pg_catalog.count(*) FROM public.profiles WHERE created_at > (pg_catalog.now() - INTERVAL '30 days'))
  ) INTO v_result;

  RETURN v_result;
END;
$$;

REVOKE EXECUTE ON FUNCTION public.get_admin_intelligence_metrics() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.get_admin_intelligence_metrics() TO service_role;

-- ---------------------------------------------------------------
-- 3) Paginación helper: conteo total para historial (evita cargar todo).
--    Devuelve total de analyses por usuario con filtros opcionales de fecha.
-- ---------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.count_user_analyses(
  p_user_id UUID,
  p_desde TIMESTAMPTZ DEFAULT NULL,
  p_hasta TIMESTAMPTZ DEFAULT NULL,
  p_query TEXT DEFAULT NULL
)
RETURNS BIGINT
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_count BIGINT;
BEGIN
  IF p_user_id IS NULL OR p_user_id <> (SELECT auth.uid()) THEN
    RETURN 0;
  END IF;

  SELECT pg_catalog.count(*) INTO v_count
    FROM public.analyses a
   WHERE a.user_id = p_user_id
     AND (p_desde IS NULL OR a.created_at >= p_desde)
     AND (p_hasta IS NULL OR a.created_at <= p_hasta)
     AND (p_query IS NULL OR a.file_name ILIKE '%' || p_query || '%');

  RETURN v_count;
END;
$$;

REVOKE EXECUTE ON FUNCTION public.count_user_analyses(UUID, TIMESTAMPTZ, TIMESTAMPTZ, TEXT) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.count_user_analyses(UUID, TIMESTAMPTZ, TIMESTAMPTZ, TEXT) TO authenticated;

-- ---------------------------------------------------------------
-- 4) Retención: programar cleanup_old_api_logs() vía pg_cron si existe.
--    No falla si pg_cron no está disponible.
-- ---------------------------------------------------------------
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_extension WHERE extname = 'pg_cron') THEN
    PERFORM cron.schedule(
      'cleanup-old-api-logs',
      '0 3 * * *',
      'SELECT public.cleanup_old_api_logs();'
    );
  END IF;
EXCEPTION WHEN OTHERS THEN
  NULL;
END $$;

-- =============================================
-- Hardening P0 restante (2026-12-14)
-- =============================================

-- Revocar TRUNCATE/TRIGGER/REFERENCES en todas las tablas public.
DO $$
DECLARE
  r RECORD;
BEGIN
  FOR r IN SELECT schemaname, tablename FROM pg_tables WHERE schemaname = 'public' LOOP
    EXECUTE format('REVOKE TRUNCATE, TRIGGER, REFERENCES ON TABLE %I.%I FROM anon, authenticated, PUBLIC', r.schemaname, r.tablename);
  END LOOP;
END $$;

-- RLS en todas las tablas public.
DO $$
DECLARE
  r RECORD;
BEGIN
  FOR r IN SELECT schemaname, tablename FROM pg_tables WHERE schemaname = 'public' LOOP
    EXECUTE format('ALTER TABLE %I.%I ENABLE ROW LEVEL SECURITY', r.schemaname, r.tablename);
  END LOOP;
END $$;

-- Retención append-only.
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

-- Programar retención append-only vía pg_cron si existe (cleanup_old_api_logs ya se programa arriba).
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_extension WHERE extname = 'pg_cron') THEN
    PERFORM cron.schedule(
      'cleanup-append-only-tables',
      '30 3 * * *',
      'SELECT public.cleanup_append_only_tables(90);'
    );
  END IF;
EXCEPTION WHEN OTHERS THEN
  NULL;
END $$;

COMMIT;
