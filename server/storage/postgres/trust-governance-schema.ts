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
  unverified_monthly_limit integer NOT NULL DEFAULT 10 CHECK (unverified_monthly_limit BETWEEN 0 AND 10000),
  verified_monthly_limit integer NOT NULL DEFAULT 30 CHECK (verified_monthly_limit BETWEEN 0 AND 10000),
  version integer NOT NULL DEFAULT 1 CHECK (version >= 1),
  updated_by uuid REFERENCES public.profiles(id) ON DELETE SET NULL,
  updated_at timestamptz NOT NULL DEFAULT now(),
  CHECK (verified_monthly_limit >= unverified_monthly_limit)
);
INSERT INTO public.trust_ai_quota_settings(singleton, unverified_monthly_limit, verified_monthly_limit)
VALUES (true, 10, 30) ON CONFLICT (singleton) DO NOTHING;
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
      await tx.query(
        "INSERT INTO public.trust_ai_quota_settings(singleton, unverified_monthly_limit, verified_monthly_limit) VALUES (true, 10, 30) ON CONFLICT (singleton) DO NOTHING",
      );
      return "present";
    }
    await tx.query(TRUST_GOVERNANCE_OVERLAY_SQL);
    return "installed";
  });
}
