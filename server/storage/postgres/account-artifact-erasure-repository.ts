import type { Database, QueryExecutor } from "../../core/database.ts";
import { AccountErasureError, type AccountErasureClaim } from "../../context/account-erasure.ts";
import type { AccountArtifactObject, AccountArtifactProgress, AccountArtifactRepository } from "../../context/account-artifact-erasure.ts";
import { privateResultId } from "../../context/ai-private-result.ts";
const error=(code:string)=>new AccountErasureError("ACCOUNT_ERASURE_ARTIFACT_"+code);
type SourceRow={kind:AccountArtifactObject["kind"];resource_id:string;object_key:string;storage_identity:string;content_type:AccountArtifactObject["contentType"];source_sha256:string};
const view=(r:SourceRow,owner:string):AccountArtifactObject=>({kind:r.kind,id:r.resource_id,ownerId:owner,objectKey:r.object_key,storageIdentity:r.storage_identity,contentType:r.content_type,sourceSha256:r.source_sha256});
const count=(n:unknown)=>{const value=Number(n);if(!Number.isSafeInteger(value)||value<0)throw error("COUNT_INVALID");return value;};
export function createPostgresAccountArtifactRepository(db:Database):AccountArtifactRepository{
 async function run<T>(claim:AccountErasureClaim,work:(tx:QueryExecutor)=>Promise<T>):Promise<T>{
  privateResultId(claim.userId);privateResultId(claim.requestId);privateResultId(claim.token);
  if(claim.nextStep!=="private_data")throw error("PHASE_INVALID");
  try { return await db.run(async tx=>{
   await tx.query("set local lock_timeout='2s';set local statement_timeout='10s';set local role ido_account_erasure_worker");
   await tx.query("select set_config('app.account_id',$1,true),set_config('app.erasure_request',$2,true),set_config('app.erasure_token',$3,true)",[claim.userId,claim.requestId,claim.token]);
   const p=(await tx.query<{identity_issuer:string;identity_subject:string}>("select identity_issuer,identity_subject from public.profiles where id=$1::uuid for update",[claim.userId])).rows[0];
   if(!p||p.identity_issuer!==claim.identity.issuer||p.identity_subject!==claim.identity.subject||!(await tx.query<{allowed:boolean}>("select account_erasure.artifact_context($1::uuid) allowed",[claim.userId])).rows[0]?.allowed)throw error("AUTHORITY_REQUIRED");
   return work(tx);
  }); } catch(cause) {
    if(cause instanceof AccountErasureError)throw cause;
    if(cause instanceof Error && /^ACCOUNT_ERASURE_ARTIFACT_[A-Z_]{1,100}$/u.test(cause.message))throw new AccountErasureError(cause.message);
    throw error("STEP_UNCONFIRMED");
  }
 }
 async function progress(tx:QueryExecutor,c:AccountErasureClaim):Promise<AccountArtifactProgress>{
  const r=(await tx.query<{complete:boolean;total:string;confirmed:string;next:Date|null}>(`select b.completed_at is not null complete,b.object_count total,
    (select count(*) from account_erasure.artifact_objects where request_id=b.request_id and absent_at is not null) confirmed,
    coalesce((select min(next_at) from account_erasure.artifact_objects where request_id=b.request_id and absent_at is null),clock_timestamp()+interval '1 second') next
    from account_erasure.artifact_batches b where b.request_id=$1::uuid and b.owner_id=$2::uuid`,[c.requestId,c.userId])).rows[0];
  if(!r){
   const waiting=(await tx.query<{total:string;next:Date|null}>(`select (select count(*) from account_erasure.artifact_sources($1::uuid)) total,
     (select max(expires_at) from public.ai_designer_reference_grants where owner_id=$1::uuid and expires_at>clock_timestamp()) next`,[c.userId])).rows[0]!;
   if(!waiting.next)throw error("MANIFEST_REQUIRED");
   return {scope:"materials-and-private-result-objects",complete:false,objectsTotal:count(waiting.total),objectsConfirmed:0,nextCheckAt:waiting.next.toISOString()};
  }
  return {scope:"materials-and-private-result-objects",complete:r.complete,objectsTotal:count(r.total),objectsConfirmed:r.complete?count(r.total):count(r.confirmed),nextCheckAt:r.complete?null:r.next!.toISOString()};
 }
 return {
  async prepare(c,stores){return run(c,async tx=>{
   await tx.query("select account_erasure.artifact_preflight($1::uuid)",[c.userId]);
   if((await tx.query(`select 1 from account_erasure.artifact_sources($1::uuid) s
     where not(s.storage_identity=any(case when s.kind='material' then $2::text[] else $3::text[] end)) limit 1`,
     [c.userId,stores.materials,stores.privateResults])).rows.length)throw error("STORAGE_UNBOUND");
   const batch=(await tx.query<{completed_at:Date|null;remaining_sources_sha256:string|null}>("select completed_at,remaining_sources_sha256 from account_erasure.artifact_batches where request_id=$1::uuid for update",[c.requestId])).rows[0];
   if(batch?.completed_at){
    // Private result records remain revoked for the separately required database/domain purge.
    if((await tx.query("select id from public.creative_materials where owner_id=$1::uuid limit 1",[c.userId])).rows.length)throw error("SOURCE_REAPPEARED");
    const current=(await tx.query<{sha:string}>(`select encode(sha256(convert_to(coalesce(jsonb_agg(jsonb_build_array(s.kind,s.resource_id,s.object_key,s.storage_identity,s.source_sha256) order by s.kind,s.resource_id),'[]'::jsonb)::text,'UTF8')),'hex') sha from account_erasure.artifact_sources($1::uuid) s`,[c.userId])).rows[0];
    if(current?.sha!==batch.remaining_sources_sha256)throw error("SOURCE_REAPPEARED");
    return progress(tx,c);
   }
   if((await tx.query("select token_sha256 from public.ai_designer_reference_grants where owner_id=$1::uuid and expires_at>clock_timestamp() limit 1",[c.userId])).rows.length)return progress(tx,c);
   if(!batch)await tx.query("insert into account_erasure.artifact_batches(request_id,owner_id,object_count) select $1::uuid,$2::uuid,count(*) from account_erasure.artifact_sources($2::uuid)",[c.requestId,c.userId]);
   const sources=(await tx.query<SourceRow>(`select s.* from account_erasure.artifact_sources($1::uuid) s where not exists(
    select 1 from account_erasure.artifact_objects o where o.request_id=$2::uuid and o.kind=s.kind and o.resource_id=s.resource_id) order by s.kind,s.resource_id limit 100`,[c.userId,c.requestId])).rows;
   const materials=sources.filter(s=>s.kind==="material").map(s=>s.resource_id),results=sources.filter(s=>s.kind==="private_result").map(s=>s.resource_id);
   if(materials.length)await tx.query("update public.creative_materials set state='revoked' where owner_id=$1::uuid and id=any($2::uuid[]) and state<>'revoked'",[c.userId,materials]);
   if(results.length)await tx.query("update public.ai_private_results set state='revoked',revoked_at=clock_timestamp() where user_id=$1::uuid and generation_id=any($2::uuid[]) and state<>'revoked'",[c.userId,results]);
   if(sources.length)await tx.query(`insert into account_erasure.artifact_objects(request_id,owner_id,kind,resource_id,object_key,storage_identity,content_type,source_sha256,next_at)
     select $1::uuid,$2::uuid,s.kind,s.resource_id,s.object_key,s.storage_identity,s.content_type,s.source_sha256,account_erasure.artifact_clock()
     from account_erasure.artifact_sources($2::uuid) s where (s.kind||':'||s.resource_id::text)=any($3::text[])`,[c.requestId,c.userId,sources.map(s=>s.kind+":"+s.resource_id)]);
   return progress(tx,c);
  });},
  async pending(c,limit){if(!Number.isSafeInteger(limit)||limit<1||limit>3)throw error("BATCH_INVALID");return run(c,async tx=>(await tx.query<SourceRow>(`select * from account_erasure.artifact_objects where request_id=$1::uuid and owner_id=$2::uuid and absent_at is null and next_at<=account_erasure.artifact_clock() order by next_at,kind,resource_id limit $3`,[c.requestId,c.userId,limit])).rows.map(r=>view(r,c.userId)));},
  async acknowledge(c,s){if(s.ownerId!==c.userId)throw error("BINDING_INVALID");await run(c,async tx=>{
   const r=await tx.query(`update account_erasure.artifact_objects set first_at=account_erasure.artifact_clock()
    where request_id=$1::uuid and owner_id=$2::uuid and kind=$3 and resource_id=$4::uuid and object_key=$5 and storage_identity=$6 and source_sha256=$7 and content_type=$8
     and absent_at is null and next_at<=account_erasure.artifact_clock()`,[c.requestId,c.userId,s.kind,s.id,s.objectKey,s.storageIdentity,s.sourceSha256,s.contentType]);
   if(r.rowCount!==1)throw error("PROOF_INVALID");
  });},
  async finish(c){return run(c,async tx=>{
   const before=await progress(tx,c);if(before.complete)return before;
   if(!(await tx.query("select request_id from account_erasure.artifact_batches where request_id=$1::uuid",[c.requestId])).rows.length)return before;
   await tx.query("select account_erasure.artifact_preflight($1::uuid)",[c.userId]);
   const ids=(await tx.query<{id:string}>(`select m.id from public.creative_materials m where m.owner_id=$1::uuid and account_erasure.material_delete_authorized(m.owner_id,m.id) order by m.id limit 100 for update of m`,[c.userId])).rows.map(r=>r.id);
   if(ids.length){
    await tx.query("delete from public.creative_material_previews where material_id=any($1::uuid[])",[ids]);
    await tx.query("delete from material_storage.bindings where owner_id=$1::uuid and material_id=any($2::uuid[])",[c.userId,ids]);
    await tx.query("delete from public.creative_materials where owner_id=$1::uuid and id=any($2::uuid[])",[c.userId,ids]);
   }
   const pending=(await tx.query(`select 1 where exists(select 1 from public.creative_materials where owner_id=$1::uuid)
    or exists(select 1 from account_erasure.artifact_objects where request_id=$2::uuid and absent_at is null)
    or exists(select 1 from account_erasure.artifact_sources($1::uuid) s where not exists(select 1 from account_erasure.artifact_objects o where o.request_id=$2::uuid and o.kind=s.kind and o.resource_id=s.resource_id))`,[c.userId,c.requestId])).rows.length;
   if(!pending){
    await tx.query("update account_erasure.artifact_batches set completed_at=account_erasure.artifact_clock() where request_id=$1::uuid and completed_at is null",[c.requestId]);
    await tx.query("delete from account_erasure.artifact_objects where request_id=$1::uuid",[c.requestId]);
   }
   return progress(tx,c);
  });},
 };
}
