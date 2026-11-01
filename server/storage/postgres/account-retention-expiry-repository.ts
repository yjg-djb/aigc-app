import type { Database,QueryExecutor } from "../../core/database.ts";
import { AccountErasureError } from "../../context/account-erasure.ts";
import type { RetentionExpiryClaim,RetentionExpiryRepository } from "../../context/account-retention-expiry.ts";
import { captureDesignerDeliveryCopy } from "../../context/designer-delivery-copy.ts";
import { privateResultId } from "../../context/ai-private-result.ts";
import { purchaseErasureRole,verifyPurchaseAuthority,verifyPurchaseSourceCatalog } from "./account-purchase-erasure-schema.ts";
import { accountRetentionExpiryRole } from "./account-purchase-expiry-sql.ts";
const fail=(s:string)=>new AccountErasureError("ACCOUNT_ERASURE_RETENTION_"+s);
const integer=(x:unknown)=>{const n=Number(x);if(!Number.isSafeInteger(n)||n<0)throw fail("COUNT_INVALID");return n;};
/** The process login is explicitly provisioned to SET ROLE to both metadata verification and
 * expiry capabilities. It is not an API login; there is no default connection or superuser fallback. */
export function createPostgresRetentionExpiryRepository(db:Database):RetentionExpiryRepository {
 async function run<T>(work:(tx:QueryExecutor)=>Promise<T>):Promise<T>{
  try{return await db.run(async tx=>{
   await tx.query(`set local role ${purchaseErasureRole};set local search_path=public,pg_catalog;set local timezone='UTC';set local lock_timeout='2s';set local statement_timeout='10s'`);
   await verifyPurchaseAuthority(tx);await verifyPurchaseSourceCatalog(tx,true);
   await tx.query(`set local role ${accountRetentionExpiryRole}`);await verifyPurchaseAuthority(tx);
   await tx.query('select account_erasure.purchase_expiry_lock()');await verifyPurchaseAuthority(tx);
   return work(tx);
  });}catch(e){if(e instanceof AccountErasureError)throw e;if(e instanceof Error&&/^ACCOUNT_ERASURE_RETENTION_[A-Z_]{1,100}$/u.test(e.message))throw new AccountErasureError(e.message);throw fail("STEP_UNCONFIRMED");}
 }
 const checked=(c:RetentionExpiryClaim)=>{
  [c.requestId,c.ownerId,c.versionId,c.token].forEach(privateResultId);const copy=captureDesignerDeliveryCopy(c.copy);
  if(c.ownerId!==copy.userId||c.versionId!==copy.designVersionId||JSON.stringify(copy)!==JSON.stringify(c.copy)||typeof c.needsNativeProof!=="boolean"||!Number.isFinite(Date.parse(c.retainUntil))||Date.parse(c.retainUntil)>Date.now())throw fail("BINDING_INVALID");
  return [c.requestId,c.versionId,c.token] as const;
 };
 return {
  claim(ids){return run(async tx=>{
   const rows=(await tx.query<{request_id:string;owner_id:string;version_id:string;copy_json:string;source_sha256:string;token:string;needs_native_proof:boolean;retained_until:Date}>('select * from account_erasure.purchase_expiry_claim()')).rows;
   if(rows.length>3)throw fail("BATCH_INVALID");
   return rows.map(r=>{const source:unknown=JSON.parse(r.copy_json);if(!source||typeof source!=="object"||Array.isArray(source))throw fail("BINDING_INVALID");
    const copy=captureDesignerDeliveryCopy(source as Parameters<typeof captureDesignerDeliveryCopy>[0]);
    const c={requestId:r.request_id,ownerId:r.owner_id,versionId:r.version_id,token:r.token,copy,needsNativeProof:r.needs_native_proof,retainUntil:r.retained_until.toISOString()};checked(c);
    if(JSON.stringify(copy)!==r.copy_json||copy.sourceSha256!==r.source_sha256||!ids.includes(copy.storageIdentity))throw fail("ORIGINAL_STORE_REQUIRED");
    return Object.freeze(c);
   });
  });},
  async acknowledge(c){if(!c.needsNativeProof)throw fail("PROOF_INVALID");const args=checked(c);await run(tx=>tx.query('select account_erasure.purchase_expiry_ack($1::uuid,$2::uuid,$3::uuid,$4)',[...args,JSON.stringify(c.copy)]));},
  finish(c){const args=checked(c);return run(async tx=>{const r=(await tx.query<{done:boolean}>('select account_erasure.purchase_expiry_finish($1::uuid,$2::uuid,$3::uuid) done',args)).rows[0];if(typeof r?.done!=="boolean")throw fail("PROGRESS_INVALID");return r.done;});},
  async fail(c){const args=checked(c);await run(tx=>tx.query('select account_erasure.purchase_expiry_failure($1::uuid,$2::uuid,$3::uuid)',args));},
  expireContacts(){return run(async tx=>integer((await tx.query<{n:string}>('select account_erasure.purchase_expiry_contacts() n')).rows[0]?.n));},
  status(){return run(async tx=>{const r=(await tx.query<{copies:string;contacts:string;review_required:string;next_check:Date|null}>('select * from account_erasure.purchase_expiry_status()')).rows[0];if(!r)throw fail("PROGRESS_INVALID");
   return {remainingExpiredCopies:integer(r.copies),remainingExpiredContactRecords:integer(r.contacts),reviewRequired:integer(r.review_required),nextCheckAt:r.next_check?.toISOString()??null};});},
 };
}
