import type { Database,QueryExecutor } from "../../core/database.ts";
import { AccountErasureError,type AccountErasureClaim } from "../../context/account-erasure.ts";
import { captureDesignerDeliveryCopy,type DesignerDeliveryCopy } from "../../context/designer-delivery-copy.ts";
import type { RetainedDesignerCopyProof } from "../../orchestration/account-retained-copy-verifier.ts";
import { purchaseErasureRole,verifyPurchaseAuthority,verifyPurchaseSourceCatalog } from "./account-purchase-erasure-schema.ts";

const fail=(s:string)=>new AccountErasureError("ACCOUNT_ERASURE_TRADE_"+s);
const integer=(x:unknown)=>{const n=Number(x);if(!Number.isSafeInteger(n)||n<0)throw fail("COUNT_INVALID");return n;};
const id=(x:string)=>/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/iu.test(x);
export interface AccountTradeRetentionProgress {
 readonly scope:"settled-orders-and-final-designs";readonly planReady:boolean;readonly complete:boolean;
 readonly retainedOrders:number;readonly retainedVersions:number;readonly remainingSources:number;readonly unverifiedCopies:number;
}
export interface AccountTradeRetentionRepository {
 prepare(c:AccountErasureClaim,originalStoreIds:readonly string[]):Promise<AccountTradeRetentionProgress>;
 pending(c:AccountErasureClaim):Promise<readonly DesignerDeliveryCopy[]>;
 acknowledge(c:AccountErasureClaim,proof:RetainedDesignerCopyProof):Promise<void>;
 detach(c:AccountErasureClaim):Promise<AccountTradeRetentionProgress>;
}
/** No HTTP assembly or default connection. All DML is under the existing narrowly bound
 * purchase capability; the retained payload tables have no source-worker write grants. */
export function createPostgresAccountTradeRetentionRepository(db:Database):AccountTradeRetentionRepository{
 async function run<T>(c:AccountErasureClaim,work:(tx:QueryExecutor)=>Promise<T>):Promise<T>{
  if(c.nextStep!=="private_data"||![c.requestId,c.userId,c.token].every(id))throw fail("CLAIM_INVALID");
  try{return await db.run(async tx=>{
   await tx.query(`set local role ${purchaseErasureRole};set local search_path=public,pg_catalog;set local timezone='UTC';set local lock_timeout='2s';set local statement_timeout='10s'`);
   await tx.query("select set_config('app.account_id',$1,true),set_config('app.erasure_request',$2,true),set_config('app.erasure_token',$3,true)",[c.userId,c.requestId,c.token]);
   const p=(await tx.query<{identity_issuer:string;identity_subject:string}>("select identity_issuer,identity_subject from public.profiles where id=$1::uuid for update",[c.userId])).rows[0];
   await verifyPurchaseAuthority(tx);
   if(!p||p.identity_issuer!==c.identity.issuer||p.identity_subject!==c.identity.subject||!(await tx.query<{ok:boolean}>("select account_erasure.purchase_context($1::uuid) ok",[c.userId])).rows[0]?.ok)throw fail("AUTHORITY_REQUIRED");
   await tx.query("select account_erasure.purchase_lock($1::uuid)",[c.userId]);await verifyPurchaseSourceCatalog(tx,true);await verifyPurchaseAuthority(tx);await tx.query("select account_erasure.purchase_preflight($1::uuid)",[c.userId]);
   return work(tx);
  });}catch(e){if(e instanceof AccountErasureError)throw e;if(e instanceof Error&&/^ACCOUNT_ERASURE_(TRADE|PURCHASE)_[A-Z_]{1,100}$/u.test(e.message))throw new AccountErasureError(e.message);throw fail("STEP_UNCONFIRMED");}
 }
 async function status(tx:QueryExecutor,c:AccountErasureClaim):Promise<AccountTradeRetentionProgress>{
  const r=(await tx.query<{plan_ready:boolean;complete:boolean;orders:string;versions:string;remaining_sources:string;unverified_copies:string}>("select * from account_erasure.purchase_retention_status($1::uuid)",[c.userId])).rows[0];
  if(!r||typeof r.plan_ready!=="boolean"||typeof r.complete!=="boolean")throw fail("PROGRESS_UNCONFIRMED");
  return {scope:"settled-orders-and-final-designs",planReady:r.plan_ready,complete:r.complete,retainedOrders:integer(r.orders),retainedVersions:integer(r.versions),remainingSources:integer(r.remaining_sources),unverifiedCopies:integer(r.unverified_copies)};
 }
 return {
  prepare(c,originalStoreIds){return run(c,async tx=>{
   await tx.query("select account_erasure.purchase_retention_capture($1::uuid)",[c.userId]);const progress=await status(tx,c);
   // Validate every original destination before any external read or source detach, not merely
   // the next three copy descriptors. Never infer origin from the deployment's current bucket.
   const stores=(await tx.query<{storage_identity:string}>("select * from account_erasure.purchase_retention_storage($1::uuid)",[c.userId])).rows;
   if(stores.some(r=>!originalStoreIds.includes(r.storage_identity)))throw fail("ORIGINAL_STORE_REQUIRED");return progress;
  });},
  pending(c){return run(c,async tx=>{
   if(!(await status(tx,c)).planReady)return [];
   const rows=(await tx.query<{copy_json:string;source_sha256:string}>("select * from account_erasure.purchase_retention_pending($1::uuid)",[c.userId])).rows;
   if(rows.length>3)throw fail("BATCH_INVALID");return rows.map(r=>{
    const parsed:unknown=JSON.parse(r.copy_json);if(!parsed||typeof parsed!=="object"||Array.isArray(parsed))throw fail("COPY_SOURCE_CHANGED");
    const copy=captureDesignerDeliveryCopy(parsed as Parameters<typeof captureDesignerDeliveryCopy>[0]);
    if(JSON.stringify(copy)!==r.copy_json||copy.userId!==c.userId||copy.sourceSha256!==r.source_sha256)throw fail("COPY_SOURCE_CHANGED");return copy;
   });
  });},
  async acknowledge(c,proof){
   const copy=captureDesignerDeliveryCopy(proof);if(proof.outcome!=="retained_copy_verified"||copy.objectKey!==proof.objectKey||copy.userId!==c.userId)throw fail("COPY_SOURCE_CHANGED");
   await run(c,tx=>tx.query("select account_erasure.purchase_retention_verified($1::uuid,$2::uuid,$3)",[c.userId,copy.designVersionId,JSON.stringify(copy)]));
  },
  detach(c){return run(c,async tx=>{
   const before=await status(tx,c);if(!before.planReady||before.complete)return before;
   const cart=integer((await tx.query<{n:string}>("select account_erasure.purchase_retention_detach_cart($1::uuid) n",[c.userId])).rows[0]?.n);
   let budget=100-cart;if(budget<0)throw fail("BATCH_INVALID");
   const ids=(await tx.query<{id:string}>("select id from public.designer_purchase_versions where user_id=$1::uuid and account_erasure.purchase_retention_delete_allowed(user_id,id) order by id limit $2",[c.userId,Math.floor(budget/2)])).rows.map(r=>r.id);
   if(ids.length){const jobs=await tx.query("delete from public.designer_delivery_jobs where user_id=$1::uuid and design_version_id=any($2::uuid[])",[c.userId,ids]);const versions=await tx.query("delete from public.designer_purchase_versions where user_id=$1::uuid and id=any($2::uuid[])",[c.userId,ids]);if(versions.rowCount!==ids.length)throw fail("DETACH_UNCONFIRMED");budget-=jobs.rowCount+versions.rowCount;}
   await tx.query("select account_erasure.purchase_retention_mark_detached($1::uuid)",[c.userId]);
   // Contact fields are moved to purpose-limited private storage; numeric financial facts stay.
   await tx.query("select account_erasure.purchase_retention_restrict($1::uuid)",[c.userId]);
   if(budget>0)await tx.query("delete from public.designer_order_intents where ctid in(select ctid from public.designer_order_intents where user_id=$1::uuid and order_id is not null and account_erasure.purchase_retention_intent_allowed(user_id,order_id,idempotency_key) order by ctid limit $2)",[c.userId,budget]);
   return status(tx,c);
  });},
 };
}
