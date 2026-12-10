import type { Database, QueryExecutor } from "../../core/database.ts";
import { afterSaleError } from "../../context/after-sales.ts";
import { afterSaleEvidenceSchemaAvailable, installAfterSaleEvidenceSchema } from "./after-sale-evidence-schema.ts";

// Explicit additive overlay for short-lived staged buyer evidence prior to atomic after-sale creation.
// Never modifies frozen after_sale_evidence_schema_version or schema-migrations ledger.
const stagedSql = `
create table if not exists public.after_sale_staged_evidence(
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null references public.profiles(id) on delete restrict,
  fulfillment_id uuid not null references public.order_fulfillments(id) on delete restrict,
  file_name text not null,
  content_type text not null check(content_type in('image/jpeg','image/png','image/webp')),
  byte_length integer not null check(byte_length between 16 and 8388608),
  sha256 text not null check(sha256~'^[0-9a-f]{64}$'),
  bytes bytea not null check(octet_length(bytes)=byte_length),
  source_event_key text not null unique,
  expires_at timestamptz not null default (now() + interval '24 hours'),
  created_at timestamptz not null default now(),
  unique(owner_id,fulfillment_id,sha256)
);
create index if not exists after_sale_staged_evidence_owner_fulfillment_idx
  on public.after_sale_staged_evidence(owner_id,fulfillment_id,created_at asc,id asc);
create index if not exists after_sale_staged_evidence_expires_idx
  on public.after_sale_staged_evidence(expires_at);
alter table public.after_sale_staged_evidence enable row level security;
do $$
begin
  if not exists (
    select 1 from pg_policies
    where schemaname = 'public'
      and tablename = 'after_sale_staged_evidence'
      and policyname = 'after_sale_staged_evidence_owner'
  ) then
    create policy after_sale_staged_evidence_owner on public.after_sale_staged_evidence
      for select
      using (owner_id = nullif(current_setting('app.account_id', true), '')::uuid);
  end if;
end $$;
`;

export async function afterSaleStagedEvidenceSchemaAvailable(tx: QueryExecutor): Promise<boolean> {
  const present = (await tx.query<{ staged: boolean }>(
    `select to_regclass('public.after_sale_staged_evidence') is not null as staged`,
  )).rows[0];
  if (present?.staged !== true) return false;
  const policy = (await tx.query<{ count: number }>(
    `select count(*)::int as count from pg_policies where schemaname='public'
      and tablename='after_sale_staged_evidence' and policyname='after_sale_staged_evidence_owner'`,
  )).rows[0];
  if (policy?.count !== 1) {
    throw afterSaleError("售后暂存凭证结构尚未通过核对", 503, "AFTER_SALE_EVIDENCE_SCHEMA_REQUIRED");
  }
  return true;
}

export async function requireAfterSaleStagedEvidenceSchema(tx: QueryExecutor): Promise<void> {
  if (!(await afterSaleStagedEvidenceSchemaAvailable(tx))) {
    throw afterSaleError("售后暂存凭证功能尚未开通", 503, "AFTER_SALE_EVIDENCE_UNAVAILABLE");
  }
}

export async function requireAfterSaleEvidenceBundleSchema(tx: QueryExecutor): Promise<void> {
  const evidenceReady = await afterSaleEvidenceSchemaAvailable(tx);
  const stagedReady = await afterSaleStagedEvidenceSchemaAvailable(tx);
  if (!evidenceReady || !stagedReady) {
    throw afterSaleError("售后凭证服务尚未就绪", 503, "AFTER_SALE_EVIDENCE_UNAVAILABLE");
  }
}

export async function installAfterSaleStagedEvidenceSchema(db: Database): Promise<"installed" | "present"> {
  await installAfterSaleEvidenceSchema(db);
  return db.run(async tx => {
    await tx.query("set local search_path=public,pg_catalog");
    await tx.query("select pg_advisory_xact_lock($1)", [1_908_202_610]);
    if (await afterSaleStagedEvidenceSchemaAvailable(tx)) return "present";
    await tx.query(stagedSql);
    await requireAfterSaleStagedEvidenceSchema(tx);
    return "installed";
  });
}

export async function cleanupExpiredAfterSaleStagedEvidence(db: Database): Promise<number> {
  return db.run(async tx => {
    if (!(await afterSaleStagedEvidenceSchemaAvailable(tx))) return 0;
    const result = await tx.query<{ count: number }>(
      `with deleted as (
        delete from public.after_sale_staged_evidence where expires_at <= now() returning 1
      ) select count(*)::int as count from deleted`,
    );
    return Number(result.rows[0]?.count ?? 0);
  });
}
