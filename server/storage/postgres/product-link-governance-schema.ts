import type { Database, QueryExecutor } from "../../core/database.ts";

const PRODUCT_LINK_GOVERNANCE_OVERLAY_SQL = `
CREATE TABLE IF NOT EXISTS public.store_product_link_policies (
  store_id uuid PRIMARY KEY REFERENCES public.stores(id) ON DELETE CASCADE,
  default_policy text NOT NULL DEFAULT 'buyers_and_authorized'
    CHECK (default_policy IN ('buyers_and_authorized', 'authorized_only', 'open')),
  updated_by uuid REFERENCES public.profiles(id) ON DELETE SET NULL,
  version integer NOT NULL DEFAULT 1 CHECK (version >= 1),
  updated_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE public.store_product_link_policies ENABLE ROW LEVEL SECURITY;
DO $pol$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_policy WHERE polrelid='public.store_product_link_policies'::regclass AND polname='store_product_link_policies_read') THEN
    CREATE POLICY store_product_link_policies_read ON public.store_product_link_policies FOR SELECT USING (true);
  END IF;
END $pol$;

CREATE TABLE IF NOT EXISTS public.product_link_policy_overrides (
  product_id uuid PRIMARY KEY REFERENCES public.products(id) ON DELETE CASCADE,
  store_id uuid NOT NULL REFERENCES public.stores(id) ON DELETE CASCADE,
  policy text NOT NULL DEFAULT 'inherit'
    CHECK (policy IN ('inherit', 'buyers_and_authorized', 'authorized_only', 'open', 'disabled')),
  updated_by uuid REFERENCES public.profiles(id) ON DELETE SET NULL,
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_product_link_policy_overrides_store
  ON public.product_link_policy_overrides(store_id);
ALTER TABLE public.product_link_policy_overrides ENABLE ROW LEVEL SECURITY;
DO $pol$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_policy WHERE polrelid='public.product_link_policy_overrides'::regclass AND polname='product_link_policy_overrides_read') THEN
    CREATE POLICY product_link_policy_overrides_read ON public.product_link_policy_overrides FOR SELECT USING (true);
  END IF;
END $pol$;

CREATE TABLE IF NOT EXISTS public.store_product_link_authorizations (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  store_id uuid NOT NULL REFERENCES public.stores(id) ON DELETE CASCADE,
  product_id uuid REFERENCES public.products(id) ON DELETE CASCADE,
  scope text NOT NULL CHECK (scope IN ('store', 'product')),
  creator_user_id uuid NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'approved', 'rejected', 'revoked')),
  note text NOT NULL DEFAULT '',
  expires_at timestamptz,
  reviewed_by uuid REFERENCES public.profiles(id) ON DELETE SET NULL,
  reviewed_at timestamptz,
  review_reason text,
  version integer NOT NULL DEFAULT 1 CHECK (version >= 1),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT store_product_link_auth_scope_check CHECK (
    (scope = 'store' AND product_id IS NULL) OR (scope = 'product' AND product_id IS NOT NULL)
  )
);
CREATE UNIQUE INDEX IF NOT EXISTS ux_store_product_link_auth_active
  ON public.store_product_link_authorizations(
    store_id,
    coalesce(product_id, '00000000-0000-0000-0000-000000000000'::uuid),
    creator_user_id
  )
  WHERE status IN ('pending', 'approved');
CREATE INDEX IF NOT EXISTS idx_store_product_link_auth_store_status
  ON public.store_product_link_authorizations(store_id, status, created_at DESC, id DESC);
CREATE INDEX IF NOT EXISTS idx_store_product_link_auth_creator
  ON public.store_product_link_authorizations(creator_user_id, updated_at DESC, id DESC);
ALTER TABLE public.store_product_link_authorizations ENABLE ROW LEVEL SECURITY;
DO $pol$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_policy WHERE polrelid='public.store_product_link_authorizations'::regclass AND polname='store_product_link_auth_creator') THEN
    CREATE POLICY store_product_link_auth_creator ON public.store_product_link_authorizations
      USING (creator_user_id = nullif(current_setting('app.account_id', true), '')::uuid)
      WITH CHECK (creator_user_id = nullif(current_setting('app.account_id', true), '')::uuid);
  END IF;
END $pol$;

CREATE TABLE IF NOT EXISTS public.store_product_link_events (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  store_id uuid NOT NULL REFERENCES public.stores(id) ON DELETE CASCADE,
  actor_id uuid NOT NULL REFERENCES public.profiles(id) ON DELETE RESTRICT,
  action text NOT NULL CHECK (action IN ('policy_update', 'override_update', 'auth_approve', 'auth_reject', 'auth_revoke', 'creation_unlink')),
  target_type text NOT NULL CHECK (target_type IN ('store_policy', 'product_override', 'authorization', 'creation')),
  target_id uuid NOT NULL,
  reason text NOT NULL DEFAULT '',
  source_event_key text UNIQUE,
  request_fingerprint text,
  metadata jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_store_product_link_events_store
  ON public.store_product_link_events(store_id, created_at DESC);
ALTER TABLE public.store_product_link_events ENABLE ROW LEVEL SECURITY;
`;

export async function installProductLinkGovernanceOverlay(database: Database): Promise<void> {
  await database.run(async (tx) => {
    await tx.query("select pg_advisory_xact_lock(hashtextextended('product-link-governance-overlay-v1', 0))");
    await tx.query(PRODUCT_LINK_GOVERNANCE_OVERLAY_SQL);
  });
}

export async function productLinkGovernanceSchemaAvailable(tx: QueryExecutor): Promise<boolean> {
  const row = (await tx.query<{ ok: boolean }>(
    `select
      to_regclass('public.store_product_link_policies') is not null
      and to_regclass('public.product_link_policy_overrides') is not null
      and to_regclass('public.store_product_link_authorizations') is not null
      and to_regclass('public.store_product_link_events') is not null as ok`,
  )).rows[0];
  return row?.ok === true;
}
