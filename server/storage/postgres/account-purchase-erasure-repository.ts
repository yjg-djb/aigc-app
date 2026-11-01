import type { Database, QueryExecutor } from "../../core/database.ts";
import { AccountErasureError, type AccountErasureClaim } from "../../context/account-erasure.ts";
import type { AccountPurchaseErasureRepository, AccountPurchaseObject, AccountPurchaseProgress } from "../../context/account-purchase-erasure.ts";
import { captureDesignerDeliveryCopy } from "../../context/designer-delivery-copy.ts";
import { purchaseErasureRole, verifyPurchaseAuthority, verifyPurchaseSourceCatalog } from "./account-purchase-erasure-schema.ts";

const error = (code: string) => new AccountErasureError("ACCOUNT_ERASURE_PURCHASE_" + code);
const integer = (raw: unknown) => { const n = Number(raw); if (!Number.isSafeInteger(n) || n < 0) throw error("COUNT_INVALID"); return n; };
type ObjectRow = { copy_json: string; source_sha256: string };
const objectView = (row: ObjectRow): AccountPurchaseObject => {
  const value: unknown = JSON.parse(row.copy_json);
  if (!value || typeof value !== "object" || Array.isArray(value)) throw error("BINDING_INVALID");
  // Persisted source is checked by SQL before it reaches this internal DTO.
  const copy = captureDesignerDeliveryCopy(value as Parameters<typeof captureDesignerDeliveryCopy>[0]);
  if (JSON.stringify(copy) !== row.copy_json) throw error("BINDING_INVALID");
  return { copy, sourceSha256: row.source_sha256 };
};
export function createPostgresAccountPurchaseErasureRepository(db: Database): AccountPurchaseErasureRepository {
  async function run<T>(claim: AccountErasureClaim, work: (tx: QueryExecutor) => Promise<T>): Promise<T> {
    const uuid = /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/iu;
    if (claim.nextStep !== "private_data" || ![claim.userId, claim.requestId, claim.token].every(id => uuid.test(id))) throw error("CLAIM_INVALID");
    try {
      return await db.run(async tx => {
        await tx.query(`set local role ${purchaseErasureRole};set local search_path=public,pg_catalog;set local lock_timeout='2s';set local statement_timeout='10s'`);
        await tx.query("select set_config('app.account_id',$1,true),set_config('app.erasure_request',$2,true),set_config('app.erasure_token',$3,true)", [claim.userId, claim.requestId, claim.token]);
        const profile = (await tx.query<{ identity_issuer: string; identity_subject: string }>("select identity_issuer,identity_subject from public.profiles where id=$1::uuid for update", [claim.userId])).rows[0];
        await verifyPurchaseAuthority(tx); // inspect privileged functions before invoking them
        if (!profile || profile.identity_issuer !== claim.identity.issuer || profile.identity_subject !== claim.identity.subject
          || !(await tx.query<{ ok: boolean }>("select account_erasure.purchase_context($1::uuid) ok", [claim.userId])).rows[0]?.ok) throw error("AUTHORITY_REQUIRED");
        await tx.query("select account_erasure.purchase_lock($1::uuid)", [claim.userId]);
        await verifyPurchaseSourceCatalog(tx, true); await verifyPurchaseAuthority(tx);
        await tx.query("select account_erasure.purchase_preflight($1::uuid)", [claim.userId]);
        return work(tx);
      });
    } catch (cause) {
      if (cause instanceof AccountErasureError) throw cause;
      if (cause instanceof Error && /^ACCOUNT_ERASURE_PURCHASE_[A-Z_]{1,100}$/u.test(cause.message)) throw new AccountErasureError(cause.message);
      throw error("STEP_UNCONFIRMED");
    }
  }
  async function progress(tx: QueryExecutor, c: AccountErasureClaim): Promise<AccountPurchaseProgress> {
    const row = (await tx.query<{ complete: boolean; removed: string; retained: string; confirmed: string; next: Date | null }>(`select b.completed_at is not null complete,
      b.removed_versions removed,b.retained_versions retained,case when b.completed_at is not null then b.planned_versions else
       (select count(*) from account_erasure.purchase_objects o where o.request_id=b.request_id and o.absent_at is not null) end confirmed,
      case when b.completed_at is not null then null else coalesce(least(
        (select min(next_at) from account_erasure.purchase_objects where request_id=b.request_id and absent_at is null),
        (select min(expires_at)+interval '1 second' from public.designer_order_intents where user_id=b.owner_id and order_id is null and expires_at>clock_timestamp())),
        clock_timestamp()+interval '1 second') end next
      from account_erasure.purchase_batches b where b.request_id=$1::uuid and b.owner_id=$2::uuid`, [c.requestId, c.userId])).rows[0];
    if (!row) throw error("RECEIPT_REQUIRED");
    return { scope: "unused-designer-purchase-sources", complete: row.complete, removedVersions: integer(row.removed),
      retainedVersions: integer(row.retained), objectsConfirmed: integer(row.confirmed), nextCheckAt: row.next?.toISOString() ?? null };
  }
  async function waiting(tx: QueryExecutor, c: AccountErasureClaim) {
    return (await tx.query("select 1 from public.designer_order_intents where user_id=$1::uuid and order_id is null and expires_at>clock_timestamp() limit 1", [c.userId])).rows.length > 0;
  }
  return {
    prepare(c, originalStorageIdentities) { return run(c, async tx => {
      // All original destinations must be available before this account's first I/O batch.
      if ((await tx.query(`select 1 from public.designer_purchase_versions v where v.user_id=$1::uuid
        and not account_erasure.purchase_trade_bound(v.id) and not(coalesce(v.source_json::jsonb#>>'{asset,storageIdentity}','')=any($2::text[])) limit 1`,
        [c.userId, originalStorageIdentities])).rows.length) throw error("ORIGINAL_STORE_REQUIRED");
      await tx.query(`insert into account_erasure.purchase_batches(request_id,owner_id,planned_versions,retained_versions)
        select $1::uuid,$2::uuid,count(*) filter(where not account_erasure.purchase_trade_bound(v.id)),count(*) filter(where account_erasure.purchase_trade_bound(v.id))
        from public.designer_purchase_versions v where v.user_id=$2::uuid on conflict do nothing`, [c.requestId, c.userId]);
      const before = await progress(tx, c);
      if (before.complete) {
        if ((await tx.query(`select 1 where exists(select 1 from public.designer_purchase_versions where user_id=$1::uuid and not account_erasure.purchase_trade_bound(id))
          or exists(select 1 from public.designer_order_intents where user_id=$1::uuid and order_id is null)`, [c.userId])).rows.length) throw error("SOURCE_REAPPEARED");
        return before;
      }
      if (await waiting(tx, c)) return before;
      const rows = (await tx.query<{ version_id: string; source_sha256: string; copy: object; job_sha256: string | null }>(`select v.id version_id,v.source_sha256,account_erasure.purchase_copy(v) copy,
        case when j.design_version_id is null then null else encode(sha256(convert_to(to_jsonb(j)::text,'UTF8')),'hex') end job_sha256
        from public.designer_purchase_versions v left join public.designer_delivery_jobs j on j.design_version_id=v.id
        where v.user_id=$1::uuid and not account_erasure.purchase_trade_bound(v.id)
        and not exists(select 1 from account_erasure.purchase_objects o where o.request_id=$2::uuid and o.version_id=v.id)
        order by v.id limit 100`, [c.userId, c.requestId])).rows;
      for (const row of rows) {
        const copy = captureDesignerDeliveryCopy(row.copy as Parameters<typeof captureDesignerDeliveryCopy>[0]);
        if (copy.userId !== c.userId || copy.designVersionId !== row.version_id || copy.sourceSha256 !== row.source_sha256) throw error("BINDING_INVALID");
        await tx.query(`insert into account_erasure.purchase_objects(request_id,owner_id,version_id,source_sha256,copy_json,job_sha256,next_at)
          values($1::uuid,$2::uuid,$3::uuid,$4,$5,$6,clock_timestamp())`, [c.requestId, c.userId, row.version_id, row.source_sha256, JSON.stringify(copy), row.job_sha256]);
      }
      return progress(tx, c);
    }); },
    pending(c) { return run(c, async tx => {
      if (await waiting(tx, c)) return [];
      return (await tx.query<ObjectRow>(`select copy_json,source_sha256 from account_erasure.purchase_objects where request_id=$1::uuid and owner_id=$2::uuid
        and absent_at is null and next_at<=clock_timestamp() order by next_at,version_id limit 3`, [c.requestId, c.userId])).rows.map(objectView);
    }); },
    async acknowledge(c, object) { await run(c, async tx => {
      const copy = captureDesignerDeliveryCopy(object.copy);
      if (copy.userId !== c.userId || copy.objectKey !== object.copy.objectKey || copy.sourceSha256 !== object.sourceSha256) throw error("BINDING_INVALID");
      const result = await tx.query(`update account_erasure.purchase_objects set first_at=clock_timestamp()
        where request_id=$1::uuid and owner_id=$2::uuid and version_id=$3::uuid and source_sha256=$4 and copy_json=$5
        and absent_at is null and next_at<=clock_timestamp()`, [c.requestId, c.userId, copy.designVersionId, object.sourceSha256, JSON.stringify(copy)]);
      if (result.rowCount !== 1) throw error("PROOF_INVALID");
    }); },
    finish(c) { return run(c, async tx => {
      const before = await progress(tx, c); if (before.complete || await waiting(tx, c)) return before;
      await tx.query("select account_erasure.purchase_detach_cart($1::uuid)", [c.userId]);
      const ids = (await tx.query<{ id: string }>(`select v.id from public.designer_purchase_versions v
        where v.user_id=$1::uuid and account_erasure.purchase_delete_allowed(v.user_id,v.id) order by v.id limit 50`, [c.userId])).rows.map(r => r.id);
      let deleted = 0;
      if (ids.length) {
        const jobs = await tx.query("delete from public.designer_delivery_jobs where user_id=$1::uuid and design_version_id=any($2::uuid[])", [c.userId, ids]);
        const versions = await tx.query("delete from public.designer_purchase_versions where user_id=$1::uuid and id=any($2::uuid[])", [c.userId, ids]);
        if (versions.rowCount !== ids.length) throw error("DELETE_UNCONFIRMED"); deleted = versions.rowCount;
        await tx.query(`delete from public.designer_order_intents where ctid in(select ctid from public.designer_order_intents
          where user_id=$1::uuid and order_id is null and state<>'resolved' and expires_at<=clock_timestamp() order by ctid limit $2)`, [c.userId, Math.max(0, 100 - deleted - jobs.rowCount)]);
      } else {
        await tx.query(`delete from public.designer_order_intents where ctid in(select ctid from public.designer_order_intents
          where user_id=$1::uuid and order_id is null and state<>'resolved' and expires_at<=clock_timestamp() order by ctid limit 100)`, [c.userId]);
      }
      const remaining = (await tx.query(`select 1 where exists(select 1 from public.designer_purchase_versions v where v.user_id=$1::uuid and not account_erasure.purchase_trade_bound(v.id))
        or exists(select 1 from public.designer_order_intents where user_id=$1::uuid and order_id is null)`, [c.userId])).rows.length > 0;
      await tx.query(`update account_erasure.purchase_batches set removed_versions=removed_versions+$2,
        completed_at=case when $3 then null else clock_timestamp() end where request_id=$1::uuid`, [c.requestId, deleted, remaining]);
      if (!remaining) await tx.query("delete from account_erasure.purchase_objects where request_id=$1::uuid and owner_id=$2::uuid", [c.requestId, c.userId]);
      return progress(tx, c);
    }); },
  };
}
