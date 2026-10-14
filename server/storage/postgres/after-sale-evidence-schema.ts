import { createHash } from "node:crypto";
import type { Database, QueryExecutor } from "../../core/database.ts";
import { afterSaleError } from "../../context/after-sales.ts";

// Explicit additive overlay (same rule as refund item allocation): never applied by app startup or a business
// request, and not part of the migration ledger, so a runtime without evidence support stays ledger-compatible.
const sql = `
create table after_sale_evidence(
 id uuid primary key default gen_random_uuid(),request_id uuid not null references after_sale_requests(id) on delete restrict,
 owner_id uuid not null references profiles(id) on delete restrict,file_name text not null,
 content_type text not null check(content_type in('image/jpeg','image/png','image/webp')),
 byte_length integer not null check(byte_length between 16 and 8388608),sha256 text not null check(sha256~'^[0-9a-f]{64}$'),
 bytes bytea not null check(octet_length(bytes)=byte_length),source_event_key text not null unique,created_at timestamptz not null default now(),
 unique(request_id,sha256)
);
create index after_sale_evidence_request_idx on after_sale_evidence(request_id,created_at asc,id asc);
alter table after_sale_evidence enable row level security;
create policy after_sale_evidence_owner on after_sale_evidence using(owner_id=nullif(current_setting('app.account_id',true),'')::uuid or exists(select 1 from after_sale_requests r where r.id=request_id and r.user_id=nullif(current_setting('app.account_id',true),'')::uuid));
create table after_sale_evidence_schema_version(version integer primary key check(version=1),checksum text not null);
`;
const checksum = createHash("sha256").update(sql).digest("hex");

export async function afterSaleEvidenceSchemaAvailable(tx: QueryExecutor): Promise<boolean> {
  const present = (await tx.query<{ table: boolean; version: boolean }>(`select to_regclass('public.after_sale_evidence') is not null as table,
    to_regclass('public.after_sale_evidence_schema_version') is not null as version`)).rows[0];
  if (present?.table !== true && present?.version !== true) return false;
  if (present?.table !== true || present.version !== true) throw afterSaleError("售后凭证结构不完整", 503, "AFTER_SALE_EVIDENCE_SCHEMA_REQUIRED");
  const version = (await tx.query<{ version: number; checksum: string }>("select version,checksum from public.after_sale_evidence_schema_version")).rows;
  const policy = (await tx.query<{ count: number }>(`select count(*)::int count from pg_policies where schemaname='public'
    and tablename='after_sale_evidence' and policyname='after_sale_evidence_owner'`)).rows[0];
  if (version.length !== 1 || version[0]?.version !== 1 || version[0].checksum !== checksum || policy?.count !== 1)
    throw afterSaleError("售后凭证结构尚未通过核对", 503, "AFTER_SALE_EVIDENCE_SCHEMA_REQUIRED");
  return true;
}

export async function requireAfterSaleEvidenceSchema(tx: QueryExecutor): Promise<void> {
  if (!await afterSaleEvidenceSchemaAvailable(tx)) throw afterSaleError("售后凭证功能尚未开通", 503, "AFTER_SALE_EVIDENCE_UNAVAILABLE");
}

export async function installAfterSaleEvidenceSchema(db: Database): Promise<"installed" | "present"> {
  return db.run(async tx => {
    await tx.query("set local search_path=public,pg_catalog");
    await tx.query("select pg_advisory_xact_lock($1)", [1_908_202_608]);
    if (await afterSaleEvidenceSchemaAvailable(tx)) return "present";
    await tx.query(sql);
    await tx.query("insert into public.after_sale_evidence_schema_version values(1,$1)", [checksum]);
    await requireAfterSaleEvidenceSchema(tx);
    return "installed";
  });
}
