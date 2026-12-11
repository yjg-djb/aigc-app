import type { Database, QueryExecutor } from "../../core/database.ts";

/**
 * Additive overlay schema for Batch 3 Trust, Real-Name Verification, Creator Certification,
 * Dynamic AI Identity Quota, User Risk Controls, and Store Qualification Renewals.
 *
 * Intentionally NEVER touches the 4 frozen migration files or checksum-pinned ai-operations.sql.
 */
export const TRUST_GOVERNANCE_OVERLAY_SQL = `
CREATE TABLE IF NOT EXISTS public.trust_ai_quota_settings (
  singleton boolean PRIMARY KEY DEFAULT true CHECK (singleton),
  unverified_monthly_limit integer NOT NULL DEFAULT 15 CHECK (unverified_monthly_limit BETWEEN 0 AND 10000),
  verified_monthly_limit integer NOT NULL DEFAULT 30 CHECK (verified_monthly_limit BETWEEN 0 AND 10000),
  unverified_daily_limit integer NOT NULL DEFAULT 15 CHECK (unverified_daily_limit BETWEEN 0 AND 10000),
  verified_daily_limit integer NOT NULL DEFAULT 30 CHECK (verified_daily_limit BETWEEN 0 AND 10000),
  buyer_daily_limit integer NOT NULL DEFAULT 50 CHECK (buyer_daily_limit BETWEEN 0 AND 10000),
  vip_daily_limit integer NOT NULL DEFAULT 100 CHECK (vip_daily_limit BETWEEN 0 AND 10000),
  zero_order_window_days integer NOT NULL DEFAULT 30 CHECK (zero_order_window_days BETWEEN 1 AND 365),
  unverified_zero_order_real_name_threshold integer NOT NULL DEFAULT 45 CHECK (unverified_zero_order_real_name_threshold BETWEEN 0 AND 100000),
  verified_zero_order_risk_alert_threshold integer NOT NULL DEFAULT 150 CHECK (verified_zero_order_risk_alert_threshold BETWEEN 0 AND 100000),
  auto_degrade_zero_order_risk boolean NOT NULL DEFAULT false,
  risk_degraded_daily_limit integer NOT NULL DEFAULT 5 CHECK (risk_degraded_daily_limit BETWEEN 0 AND 1000),
  buyer_alert_usage_percent integer NOT NULL DEFAULT 80 CHECK (buyer_alert_usage_percent BETWEEN 50 AND 100),
  version integer NOT NULL DEFAULT 1 CHECK (version >= 1),
  updated_by uuid REFERENCES public.profiles(id) ON DELETE SET NULL,
  updated_at timestamptz NOT NULL DEFAULT now(),
  CHECK (verified_monthly_limit >= unverified_monthly_limit),
  CHECK (verified_daily_limit >= unverified_daily_limit AND buyer_daily_limit >= verified_daily_limit AND vip_daily_limit >= buyer_daily_limit)
);
INSERT INTO public.trust_ai_quota_settings(singleton, unverified_monthly_limit, verified_monthly_limit, unverified_daily_limit, verified_daily_limit, buyer_daily_limit, vip_daily_limit)
VALUES (true, 15, 30, 15, 30, 50, 100) ON CONFLICT (singleton) DO NOTHING;
ALTER TABLE public.trust_ai_quota_settings ENABLE ROW LEVEL SECURITY;

CREATE TABLE IF NOT EXISTS public.trust_private_files (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  owner_id uuid NOT NULL REFERENCES public.profiles(id) ON DELETE RESTRICT,
  store_id uuid REFERENCES public.stores(id) ON DELETE SET NULL,
  purpose text NOT NULL CHECK (purpose IN ('id_front', 'id_back', 'business_license')),
  file_name text NOT NULL CHECK (char_length(file_name) BETWEEN 1 AND 160),
  content_type text NOT NULL CHECK (content_type IN ('image/jpeg', 'image/png', 'image/webp')),
  byte_length integer NOT NULL CHECK (byte_length BETWEEN 16 AND 8388608),
  sha256 text NOT NULL CHECK (sha256 ~ '^[0-9a-f]{64}$'),
  bytes bytea NOT NULL CHECK (octet_length(bytes) = byte_length),
  source_event_key text NOT NULL UNIQUE,
  consent_accepted_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE public.trust_private_files ADD COLUMN IF NOT EXISTS consent_accepted_at timestamptz;
CREATE INDEX IF NOT EXISTS trust_private_files_owner_idx ON public.trust_private_files(owner_id, created_at DESC);
ALTER TABLE public.trust_private_files ENABLE ROW LEVEL SECURITY;
DO $pol$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_policy WHERE polrelid='public.trust_private_files'::regclass AND polname='trust_private_files_owner') THEN
    CREATE POLICY trust_private_files_owner ON public.trust_private_files
      USING (owner_id = nullif(current_setting('app.account_id', true), '')::uuid)
      WITH CHECK (owner_id = nullif(current_setting('app.account_id', true), '')::uuid);
  END IF;
END $pol$;

CREATE TABLE IF NOT EXISTS public.user_identity_verifications (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES public.profiles(id) ON DELETE RESTRICT,
  status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'approved', 'rejected')),
  masked_real_name text NOT NULL,
  masked_id_number text NOT NULL,
  id_number_hash text NOT NULL CHECK (id_number_hash ~ '^[0-9a-f]{64}$'),
  id_hash_key_version text NOT NULL DEFAULT 'v1',
  compat_id_hashes text[] NOT NULL DEFAULT '{}'::text[],
  front_file_id uuid REFERENCES public.trust_private_files(id) ON DELETE SET NULL,
  back_file_id uuid REFERENCES public.trust_private_files(id) ON DELETE SET NULL,
  provider text NOT NULL DEFAULT 'manual_review',
  provider_ref text,
  consent_accepted_at timestamptz NOT NULL DEFAULT now(),
  submitted_at timestamptz NOT NULL DEFAULT now(),
  reviewed_by uuid REFERENCES public.profiles(id) ON DELETE SET NULL,
  reviewed_at timestamptz,
  reject_reason text,
  version integer NOT NULL DEFAULT 1 CHECK (version >= 1),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE public.user_identity_verifications ADD COLUMN IF NOT EXISTS id_hash_key_version text NOT NULL DEFAULT 'v1';
ALTER TABLE public.user_identity_verifications ADD COLUMN IF NOT EXISTS compat_id_hashes text[] NOT NULL DEFAULT '{}'::text[];
CREATE INDEX IF NOT EXISTS idx_user_identity_compat_hashes
  ON public.user_identity_verifications USING gin(compat_id_hashes);
CREATE UNIQUE INDEX IF NOT EXISTS ux_user_identity_approved_hash
  ON public.user_identity_verifications(id_number_hash) WHERE status = 'approved';
CREATE UNIQUE INDEX IF NOT EXISTS ux_user_identity_active_user
  ON public.user_identity_verifications(user_id) WHERE status IN ('pending', 'approved');
CREATE INDEX IF NOT EXISTS idx_user_identity_status_submitted
  ON public.user_identity_verifications(status, submitted_at DESC, id DESC);
ALTER TABLE public.user_identity_verifications ENABLE ROW LEVEL SECURITY;
DO $pol$
BEGIN
  DROP POLICY IF EXISTS user_identity_verifications_owner ON public.user_identity_verifications;
  CREATE POLICY user_identity_verifications_owner ON public.user_identity_verifications FOR SELECT
    USING (user_id = nullif(current_setting('app.account_id', true), '')::uuid);
END $pol$;

CREATE TABLE IF NOT EXISTS public.creator_certifications (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES public.profiles(id) ON DELETE RESTRICT,
  status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'approved', 'rejected')),
  display_title text NOT NULL CHECK (char_length(display_title) BETWEEN 2 AND 40),
  bio text NOT NULL CHECK (char_length(bio) BETWEEN 8 AND 400),
  specialties text[] NOT NULL DEFAULT '{}'::text[],
  portfolio_note text NOT NULL DEFAULT '',
  submitted_at timestamptz NOT NULL DEFAULT now(),
  reviewed_by uuid REFERENCES public.profiles(id) ON DELETE SET NULL,
  reviewed_at timestamptz,
  reject_reason text,
  version integer NOT NULL DEFAULT 1 CHECK (version >= 1),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX IF NOT EXISTS ux_creator_certifications_active_user
  ON public.creator_certifications(user_id) WHERE status IN ('pending', 'approved');
CREATE INDEX IF NOT EXISTS idx_creator_certifications_status_submitted
  ON public.creator_certifications(status, submitted_at DESC, id DESC);
ALTER TABLE public.creator_certifications ENABLE ROW LEVEL SECURITY;
DO $pol$
BEGIN
  DROP POLICY IF EXISTS creator_certifications_owner ON public.creator_certifications;
  CREATE POLICY creator_certifications_owner ON public.creator_certifications FOR SELECT
    USING (user_id = nullif(current_setting('app.account_id', true), '')::uuid);
END $pol$;

CREATE TABLE IF NOT EXISTS public.user_risk_controls (
  user_id uuid PRIMARY KEY REFERENCES public.profiles(id) ON DELETE RESTRICT,
  restrict_review_direct boolean NOT NULL DEFAULT false,
  restrict_fast_refund boolean NOT NULL DEFAULT false,
  restrict_checkout boolean NOT NULL DEFAULT false,
  risk_note text NOT NULL DEFAULT '',
  ai_quota_tier text NOT NULL DEFAULT 'auto' CHECK (ai_quota_tier IN ('auto', 'unverified', 'verified', 'buyer', 'vip', 'restricted')),
  ai_daily_limit_override integer CHECK (ai_daily_limit_override IS NULL OR ai_daily_limit_override BETWEEN 0 AND 10000),
  ai_risk_exempt boolean NOT NULL DEFAULT false,
  version integer NOT NULL DEFAULT 1 CHECK (version >= 1),
  updated_by uuid REFERENCES public.profiles(id) ON DELETE SET NULL,
  updated_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE public.user_risk_controls ENABLE ROW LEVEL SECURITY;
DO $pol$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_policy WHERE polrelid='public.user_risk_controls'::regclass AND polname='user_risk_controls_owner_read') THEN
    CREATE POLICY user_risk_controls_owner_read ON public.user_risk_controls FOR SELECT
      USING (user_id = nullif(current_setting('app.account_id', true), '')::uuid);
  END IF;
END $pol$;

CREATE TABLE IF NOT EXISTS public.trust_ai_quota_alerts (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  kind text NOT NULL CHECK (kind IN ('zero_order_risk', 'buyer_quota_boost')),
  alert_day date NOT NULL,
  status text NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'handled', 'dismissed')),
  tier text NOT NULL CHECK (tier IN ('unverified', 'verified', 'buyer', 'vip', 'restricted')),
  daily_used integer NOT NULL DEFAULT 0 CHECK (daily_used >= 0),
  daily_limit integer NOT NULL DEFAULT 0 CHECK (daily_limit >= 0),
  window_used integer NOT NULL DEFAULT 0 CHECK (window_used >= 0),
  valid_paid_orders integer NOT NULL DEFAULT 0 CHECK (valid_paid_orders >= 0),
  paid_amount_fen bigint NOT NULL DEFAULT 0 CHECK (paid_amount_fen >= 0),
  message text NOT NULL DEFAULT '',
  handled_by uuid REFERENCES public.profiles(id) ON DELETE SET NULL,
  handled_at timestamptz,
  handle_action text CHECK (handle_action IS NULL OR handle_action IN ('upgrade_vip', 'custom_limit', 'degrade_risk', 'exempt_risk', 'dismiss')),
  handle_note text NOT NULL DEFAULT '',
  version integer NOT NULL DEFAULT 1 CHECK (version >= 1),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (user_id, kind, alert_day)
);
CREATE INDEX IF NOT EXISTS idx_trust_ai_quota_alerts_status_created
  ON public.trust_ai_quota_alerts(status, kind, updated_at DESC, id DESC);
ALTER TABLE public.trust_ai_quota_alerts ENABLE ROW LEVEL SECURITY;

CREATE TABLE IF NOT EXISTS public.store_qualification_renewals (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  store_id uuid NOT NULL REFERENCES public.stores(id) ON DELETE RESTRICT,
  submitted_by uuid NOT NULL REFERENCES public.profiles(id) ON DELETE RESTRICT,
  entity_type text NOT NULL CHECK (entity_type IN ('company', 'sole_proprietor')),
  entity_name text NOT NULL CHECK (char_length(entity_name) BETWEEN 2 AND 120),
  credit_code text NOT NULL CHECK (char_length(credit_code) = 18),
  legal_rep_name text NOT NULL CHECK (char_length(legal_rep_name) BETWEEN 2 AND 40),
  license_file_id uuid REFERENCES public.trust_private_files(id) ON DELETE SET NULL,
  requested_expires_at timestamptz NOT NULL,
  note text NOT NULL DEFAULT '',
  status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'approved', 'rejected')),
  reviewed_by uuid REFERENCES public.profiles(id) ON DELETE SET NULL,
  reviewed_at timestamptz,
  review_reason text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX IF NOT EXISTS ux_store_qualification_renewals_pending
  ON public.store_qualification_renewals(store_id) WHERE status = 'pending';
CREATE INDEX IF NOT EXISTS idx_store_qualification_renewals_store
  ON public.store_qualification_renewals(store_id, created_at DESC);
ALTER TABLE public.store_qualification_renewals ENABLE ROW LEVEL SECURITY;
DO $pol$
BEGIN
  DROP POLICY IF EXISTS store_qualification_renewals_submitter ON public.store_qualification_renewals;
  CREATE POLICY store_qualification_renewals_submitter ON public.store_qualification_renewals FOR SELECT
    USING (submitted_by = nullif(current_setting('app.account_id', true), '')::uuid);
END $pol$;
`;

export async function trustGovernanceSchemaAvailable(tx: QueryExecutor): Promise<boolean> {
  const row = (await tx.query<{ ready: boolean }>(`
    SELECT (
      to_regclass('public.trust_ai_quota_settings') IS NOT NULL
      AND to_regclass('public.trust_private_files') IS NOT NULL
      AND to_regclass('public.user_identity_verifications') IS NOT NULL
      AND to_regclass('public.creator_certifications') IS NOT NULL
      AND to_regclass('public.user_risk_controls') IS NOT NULL
      AND to_regclass('public.store_qualification_renewals') IS NOT NULL
    ) AS ready
  `)).rows[0];
  return row?.ready === true;
}

export const TRUST_DAILY_QUOTA_UPGRADE_DDL = `
ALTER TABLE public.trust_ai_quota_settings
  ADD COLUMN IF NOT EXISTS unverified_daily_limit integer NOT NULL DEFAULT 15 CHECK (unverified_daily_limit BETWEEN 0 AND 10000),
  ADD COLUMN IF NOT EXISTS verified_daily_limit integer NOT NULL DEFAULT 30 CHECK (verified_daily_limit BETWEEN 0 AND 10000),
  ADD COLUMN IF NOT EXISTS buyer_daily_limit integer NOT NULL DEFAULT 50 CHECK (buyer_daily_limit BETWEEN 0 AND 10000),
  ADD COLUMN IF NOT EXISTS vip_daily_limit integer NOT NULL DEFAULT 100 CHECK (vip_daily_limit BETWEEN 0 AND 10000),
  ADD COLUMN IF NOT EXISTS zero_order_window_days integer NOT NULL DEFAULT 30 CHECK (zero_order_window_days BETWEEN 1 AND 365),
  ADD COLUMN IF NOT EXISTS unverified_zero_order_real_name_threshold integer NOT NULL DEFAULT 45 CHECK (unverified_zero_order_real_name_threshold BETWEEN 0 AND 100000),
  ADD COLUMN IF NOT EXISTS verified_zero_order_risk_alert_threshold integer NOT NULL DEFAULT 150 CHECK (verified_zero_order_risk_alert_threshold BETWEEN 0 AND 100000),
  ADD COLUMN IF NOT EXISTS auto_degrade_zero_order_risk boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS risk_degraded_daily_limit integer NOT NULL DEFAULT 5 CHECK (risk_degraded_daily_limit BETWEEN 0 AND 1000),
  ADD COLUMN IF NOT EXISTS buyer_alert_usage_percent integer NOT NULL DEFAULT 80 CHECK (buyer_alert_usage_percent BETWEEN 50 AND 100);
DO $chk$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid='public.trust_ai_quota_settings'::regclass AND conname='trust_ai_quota_daily_order_chk') THEN
    ALTER TABLE public.trust_ai_quota_settings
      ADD CONSTRAINT trust_ai_quota_daily_order_chk
      CHECK (verified_daily_limit >= unverified_daily_limit AND buyer_daily_limit >= verified_daily_limit AND vip_daily_limit >= buyer_daily_limit);
  END IF;
END $chk$;
ALTER TABLE public.user_risk_controls
  ADD COLUMN IF NOT EXISTS ai_quota_tier text NOT NULL DEFAULT 'auto' CHECK (ai_quota_tier IN ('auto', 'unverified', 'verified', 'buyer', 'vip', 'restricted')),
  ADD COLUMN IF NOT EXISTS ai_daily_limit_override integer CHECK (ai_daily_limit_override IS NULL OR ai_daily_limit_override BETWEEN 0 AND 10000),
  ADD COLUMN IF NOT EXISTS ai_risk_exempt boolean NOT NULL DEFAULT false;
CREATE TABLE IF NOT EXISTS public.trust_ai_quota_alerts (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  kind text NOT NULL CHECK (kind IN ('zero_order_risk', 'buyer_quota_boost')),
  alert_day date NOT NULL,
  status text NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'handled', 'dismissed')),
  tier text NOT NULL CHECK (tier IN ('unverified', 'verified', 'buyer', 'vip', 'restricted')),
  daily_used integer NOT NULL DEFAULT 0 CHECK (daily_used >= 0),
  daily_limit integer NOT NULL DEFAULT 0 CHECK (daily_limit >= 0),
  window_used integer NOT NULL DEFAULT 0 CHECK (window_used >= 0),
  valid_paid_orders integer NOT NULL DEFAULT 0 CHECK (valid_paid_orders >= 0),
  paid_amount_fen bigint NOT NULL DEFAULT 0 CHECK (paid_amount_fen >= 0),
  message text NOT NULL DEFAULT '',
  handled_by uuid REFERENCES public.profiles(id) ON DELETE SET NULL,
  handled_at timestamptz,
  handle_action text CHECK (handle_action IS NULL OR handle_action IN ('upgrade_vip', 'custom_limit', 'degrade_risk', 'exempt_risk', 'dismiss')),
  handle_note text NOT NULL DEFAULT '',
  version integer NOT NULL DEFAULT 1 CHECK (version >= 1),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (user_id, kind, alert_day)
);
CREATE INDEX IF NOT EXISTS idx_trust_ai_quota_alerts_status_created
  ON public.trust_ai_quota_alerts(status, kind, updated_at DESC, id DESC);
ALTER TABLE public.trust_ai_quota_alerts ENABLE ROW LEVEL SECURITY;
`;

export async function installTrustGovernanceOverlay(db: Database): Promise<"installed" | "present"> {
  return db.run(async tx => {
    await tx.query("SELECT pg_advisory_xact_lock($1)", [1_912_100_301]);
    if (await trustGovernanceSchemaAvailable(tx)) {
      await tx.query(`
        ALTER TABLE public.trust_private_files ADD COLUMN IF NOT EXISTS consent_accepted_at timestamptz;
        ALTER TABLE public.user_identity_verifications ADD COLUMN IF NOT EXISTS id_hash_key_version text NOT NULL DEFAULT 'v1';
        ALTER TABLE public.user_identity_verifications ADD COLUMN IF NOT EXISTS compat_id_hashes text[] NOT NULL DEFAULT '{}'::text[];
        CREATE INDEX IF NOT EXISTS idx_user_identity_compat_hashes ON public.user_identity_verifications USING gin(compat_id_hashes);
      `);
      await tx.query(TRUST_DAILY_QUOTA_UPGRADE_DDL);
      await tx.query(
        "INSERT INTO public.trust_ai_quota_settings(singleton, unverified_monthly_limit, verified_monthly_limit, unverified_daily_limit, verified_daily_limit, buyer_daily_limit, vip_daily_limit) VALUES (true, 15, 30, 15, 30, 50, 100) ON CONFLICT (singleton) DO NOTHING",
      );
      return "present";
    }
    await tx.query(TRUST_GOVERNANCE_OVERLAY_SQL);
    return "installed";
  });
}
