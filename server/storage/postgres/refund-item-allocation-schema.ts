import { createHash } from "node:crypto";
import type { Database, QueryExecutor } from "../../core/database.ts";
import { allocationError } from "../../context/refund-item-allocation.ts";

// Explicit additive overlay: never apply DDL as part of app startup or a business request.
const sql = `
create schema refund_item_allocation;
create table refund_item_allocation.schema_version(version integer primary key check(version=1),checksum text not null);
create table refund_item_allocation.proposals(
 id uuid primary key, refund_id uuid not null references payment_refunds(id), fulfillment_id uuid not null references order_fulfillments(id),
 source jsonb not null, source_fingerprint text not null check(source_fingerprint~'^[a-f0-9]{64}$'),
 items jsonb not null check(jsonb_typeof(items)='array' and jsonb_array_length(items) between 2 and 100),
 reason text not null check(length(reason) between 8 and 1000), evidence_ref text not null check(length(evidence_ref) between 8 and 200),
 requested_by uuid not null, idempotency_key uuid not null, request_fingerprint text not null,
 created_at timestamptz not null default now(), unique(requested_by,idempotency_key), unique(id,refund_id)
);
create index refund_item_allocation_proposals_refund on refund_item_allocation.proposals(refund_id,created_at,id);
create table refund_item_allocation.reviews(
 proposal_id uuid primary key, refund_id uuid not null, decision text not null check(decision in('approve','reject')),
 reviewed_by uuid not null, note text not null check(length(note) between 8 and 1000), idempotency_key uuid not null, request_fingerprint text not null,
 created_at timestamptz not null default now(), unique(reviewed_by,idempotency_key),
 foreign key(proposal_id,refund_id) references refund_item_allocation.proposals(id,refund_id)
);
create unique index refund_item_allocation_approved_refund on refund_item_allocation.reviews(refund_id) where decision='approve';
create function refund_item_allocation.guard() returns trigger language plpgsql as $$begin
 if tg_op<>'INSERT' then raise exception 'REFUND_ALLOCATION_IMMUTABLE' using errcode='23514'; end if;
 if tg_table_name='reviews' and exists(select 1 from refund_item_allocation.proposals where id=new.proposal_id and requested_by=new.reviewed_by)
 then raise exception 'REFUND_ALLOCATION_SELF_REVIEW_FORBIDDEN' using errcode='23514'; end if;
 return new;
end;$$;
create trigger allocation_proposal_immutable before update or delete on refund_item_allocation.proposals for each row execute function refund_item_allocation.guard();
create trigger allocation_review_immutable before insert or update or delete on refund_item_allocation.reviews for each row execute function refund_item_allocation.guard();
create trigger allocation_version_immutable before update or delete on refund_item_allocation.schema_version for each row execute function refund_item_allocation.guard();
`;
const checksum = createHash("sha256").update(sql).digest("hex");
const guardBody = sql.slice(sql.indexOf("as $$") + 5, sql.indexOf("$$;"));
export async function refundItemAllocationSchemaAvailable(tx: QueryExecutor): Promise<boolean> {
  const exists = (await tx.query<{ present: boolean }>("select to_regnamespace('refund_item_allocation') is not null present")).rows[0]?.present;
  if (exists === false) return false;
  const tables = (await tx.query<{ ready: boolean }>(`select to_regclass('refund_item_allocation.schema_version') is not null
    and to_regclass('refund_item_allocation.proposals') is not null and to_regclass('refund_item_allocation.reviews') is not null ready`)).rows[0];
  if (tables?.ready !== true) throw allocationError("退款金额分配结构不完整", "REFUND_ALLOCATION_SCHEMA_REQUIRED", 503);
  const version = (await tx.query<{ version: number; checksum: string }>("select version,checksum from refund_item_allocation.schema_version")).rows;
  const triggers = (await tx.query<{ count: number }>(`select count(*)::int count from pg_trigger t join pg_proc p on p.oid=t.tgfoid
    where not tgisinternal and tgenabled='O' and p.pronamespace='refund_item_allocation'::regnamespace and p.proname='guard' and p.prosrc=$1 and not p.prosecdef
    and (tgrelid,tgname) in (('refund_item_allocation.proposals'::regclass,'allocation_proposal_immutable'),
      ('refund_item_allocation.reviews'::regclass,'allocation_review_immutable'),('refund_item_allocation.schema_version'::regclass,'allocation_version_immutable'))`, [guardBody])).rows[0];
  if (version.length !== 1 || version[0]?.version !== 1 || version[0].checksum !== checksum || triggers?.count !== 3) throw allocationError("退款金额分配结构尚未通过核对", "REFUND_ALLOCATION_SCHEMA_REQUIRED", 503);
  return true;
}
export async function requireRefundItemAllocationSchema(tx: QueryExecutor) {
  if (!await refundItemAllocationSchemaAvailable(tx)) throw allocationError("退款金额分配结构尚未安装", "REFUND_ALLOCATION_SCHEMA_REQUIRED", 503);
}
export async function installRefundItemAllocationSchema(db: Database) {
  await db.run(async tx => {
    await tx.query("select pg_advisory_xact_lock($1)", [1_908_202_608]);
    if (await refundItemAllocationSchemaAvailable(tx)) return;
    await tx.query(sql);
    await tx.query("insert into refund_item_allocation.schema_version values(1,$1)", [checksum]);
    await requireRefundItemAllocationSchema(tx);
  });
}
