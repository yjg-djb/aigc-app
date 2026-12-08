import {isAgentSchedulerDatabase} from "../../candidates/agent-scheduler-binding.ts";
import {agentExecutionLease} from "../../candidates/agent-execution-lease.ts";
import { savedWorkReadTable, savedWorkRetentionChecksum } from "./saved-work-retention-schema.ts";
import { createHash,randomUUID } from "node:crypto";
import type { Database,QueryExecutor } from "../../core/database.ts";
import { displayIdentityDigest } from "../../context/display-agent-command.ts";
import { privateResultError,privateResultId } from "../../context/ai-private-result.ts";
import type { ReviewedDesignSource } from "../../context/confirmed-design.ts";
export type { ReviewedDesignSource } from "../../context/confirmed-design.ts";
export interface DesignConfirmationChoice {
  readonly generationId:string;readonly taskId:string;readonly taskVersion:number;readonly identitySha256:string;readonly idempotencyKey:string;
}
type SourceRow={generation_id:string;user_id:string;project_id:string;task_id:string;task_version:number;brief_json:string;identity_json:string;identity_sha256:string;asset_sha256:string;quality_review_id:string};
const conflict=()=>privateResultError("AI_DESIGN_CONFIRMATION_CONFLICT",409);
const missing=()=>privateResultError("AI_DESIGN_CONFIRMATION_UNAVAILABLE",404);
const digest=(value:string)=>createHash("sha256").update(value).digest("hex");
async function active(tx:QueryExecutor,userId:string,generationId:string){
  // Same advisory lock as revocation, before account/job/result row locks.
  await tx.query("select pg_advisory_xact_lock(hashtextextended($1,0))",[`ai-private-result:${generationId}`]);
  const row=(await tx.query(`select r.sha256 from profiles p join ai_generation_jobs j on j.user_id=p.id
    join ${await savedWorkReadTable(tx)} r on r.generation_id=j.id and r.user_id=j.user_id
    where p.id=$1::uuid and j.id=$2::uuid and p.account_status='active' and j.status='completed'
    and r.state='active' and r.expires_at>clock_timestamp()
    and j.image_url='/api/ai/private-results/'||j.id::text||'/content' and j.storage_path=r.object_key for share of p,j,r`,[userId,generationId])).rows[0];
  if(!row)throw missing();return row;
}
export function createPostgresConfirmedDesignRepository(database:Database){
  return {
    /** Internal trusted Agent ingestion only. qualityReviewId must identify an
     * actual design-quality review; the image safety receipt alone is insufficient.
     * No HTTP route may pass client-authored metadata into this method. */
    async registerReviewedSource(input:ReviewedDesignSource){
      const value=Object.freeze({...input});
      for(const id of [value.generationId,value.userId,value.projectId,value.taskId])privateResultId(id);
      if(!Number.isSafeInteger(value.taskVersion)||value.taskVersion<1||typeof value.briefJson!=="string"||Buffer.byteLength(value.briefJson)>262144
        ||!/^[a-f0-9]{64}$/u.test(value.assetSha256)||!/^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/u.test(value.qualityReviewId))throw conflict();
      const identitySha256=displayIdentityDigest(value.identityJson);
      let brief:Record<string,unknown>;try{brief=JSON.parse(value.briefJson);}catch{throw conflict();}
      if(!brief||typeof brief!=="object"||Array.isArray(brief)||typeof brief.title!=="string"||!brief.title.trim()
        ||typeof brief.user_request!=="string"||!brief.user_request.trim()
        ||displayIdentityDigest(JSON.stringify(brief.identity_fingerprint))!==identitySha256)throw conflict();
      if(isAgentSchedulerDatabase(database)){
        const row=await database.query<{replayed:boolean}>("select ido_agent_output.design($1,$2,$3,$4,$5,$6,$7::jsonb,$8) as replayed",
          [...agentExecutionLease(value.userId,value.generationId),JSON.stringify({...value,canonicalIdentity:JSON.stringify(JSON.parse(value.identityJson),Object.keys(JSON.parse(value.identityJson)).sort())}),identitySha256]);
        if(!row.rows[0])throw conflict();return {identitySha256,replayed:row.rows[0].replayed};
      }
      return database.run(async tx=>{
        if((await active(tx,value.userId,value.generationId)).sha256!==value.assetSha256)throw conflict();
        const params=[value.generationId,value.userId,value.projectId,value.taskId,value.taskVersion,value.briefJson,value.identityJson,identitySha256,value.assetSha256,value.qualityReviewId];
        const old=(await tx.query<SourceRow>("select * from ai_confirmed_design_sources where generation_id=$1::uuid",[value.generationId])).rows[0];
        if(old){
          const stored=[old.generation_id,old.user_id,old.project_id,old.task_id,old.task_version,old.brief_json,old.identity_json,old.identity_sha256,old.asset_sha256,old.quality_review_id];
          if(JSON.stringify(stored)!==JSON.stringify(params))throw conflict();return {identitySha256,replayed:true};
        }
        await tx.query(`insert into ai_confirmed_design_sources(generation_id,user_id,project_id,task_id,task_version,brief_json,identity_json,identity_sha256,asset_sha256,quality_review_id)
          values($1::uuid,$2::uuid,$3::uuid,$4::uuid,$5,$6,$7,$8,$9,$10)`,params);
        return {identitySha256,replayed:false};
      });
    },
    async confirm(user:string,input:DesignConfirmationChoice){
      const userId=privateResultId(user),choice=Object.freeze({...input});
      for(const id of [choice.generationId,choice.taskId,choice.idempotencyKey])privateResultId(id);
      if(!Number.isSafeInteger(choice.taskVersion)||choice.taskVersion<1||!/^[a-f0-9]{64}$/u.test(choice.identitySha256))throw conflict();
      const fingerprint=digest(JSON.stringify([choice.generationId,choice.taskId,choice.taskVersion,choice.identitySha256]));
      return database.run(async tx=>{
        await tx.query("select pg_advisory_xact_lock(hashtextextended($1,0))",[`design-confirm:${userId}:${choice.idempotencyKey}`]);
        await active(tx,userId,choice.generationId);
        const source=(await tx.query<SourceRow>("select * from ai_confirmed_design_sources where generation_id=$1::uuid and user_id=$2::uuid",[choice.generationId,userId])).rows[0];
        if(!source)throw missing();
        if(source.task_id!==choice.taskId||source.task_version!==choice.taskVersion||source.identity_sha256!==choice.identitySha256)throw conflict();
        const prior=(await tx.query<{id:string;request_fingerprint:string}>("select id,request_fingerprint from ai_design_confirmations where user_id=$1::uuid and idempotency_key=$2::uuid",[userId,choice.idempotencyKey])).rows[0];
        if(prior){
          if(prior.request_fingerprint!==fingerprint)throw conflict();
          // An explicit replay after rollout must preserve an unexpired legacy work
          // too. active() has already locked and authorized the exact source.
          if((await savedWorkReadTable(tx))==="saved_work.private_results")
            await tx.query("select saved_work.preserve($1::uuid,$2::uuid,$3::uuid)",[userId,choice.generationId,prior.id]);
          return {confirmationId:prior.id,replayed:true};
        }
        const id=randomUUID();await tx.query("insert into ai_design_confirmations(id,user_id,generation_id,idempotency_key,request_fingerprint) values($1::uuid,$2::uuid,$3::uuid,$4::uuid,$5)",[id,userId,choice.generationId,choice.idempotencyKey,fingerprint]);
        return {confirmationId:id,replayed:false};
      });
    },
    async read(user:string,generation:string){
      const userId=privateResultId(user),id=privateResultId(generation);
      type Saved = {id:string;task_id:string;task_version:number;identity_sha256:string};
      const row = process.env.WEB_CONSUMER_IDENTITY_SYNC === "restricted-v1" && !isAgentSchedulerDatabase(database)
        ? await database.run(async tx => {
          await tx.query("select set_config('app.account_id',$1,true)",[userId]);
          return (await tx.query<Saved>("select * from ido_designer_web.phone_confirmation($1,$2)",[id,savedWorkRetentionChecksum])).rows[0];
        }) : (await database.query<Saved>(`select c.id,s.task_id,s.task_version,s.identity_sha256
        from ai_design_confirmations c join ai_confirmed_design_sources s on s.generation_id=c.generation_id and s.user_id=c.user_id
        join ${await savedWorkReadTable(database)} r on r.generation_id=s.generation_id and r.user_id=s.user_id
        join profiles p on p.id=s.user_id join ai_generation_jobs j on j.id=s.generation_id and j.user_id=s.user_id
        where c.generation_id=$1::uuid and c.user_id=$2::uuid and p.account_status='active'
          and r.state='active' and r.expires_at>clock_timestamp() and r.sha256=s.asset_sha256
          and j.status='completed' and j.storage_path=r.object_key and j.image_url='/api/ai/private-results/'||j.id::text||'/content'
        order by c.confirmed_at,c.id limit 1`,[id,userId])).rows[0];
      return row ? {confirmationId:row.id,design:{taskId:row.task_id,taskVersion:row.task_version,identitySha256:row.identity_sha256}} : null;
    },
    async find(user:string,confirmation:string){
      const userId=privateResultId(user),id=privateResultId(confirmation);
      if(isAgentSchedulerDatabase(database)){
        const [record]=(await database.query<{source:(SourceRow & {id:string;confirmed_at:Date})|null}>(
          "select ido_agent_execution.display_selection($1,$2,$3,$4,$5,$6,$7)->'source' source",[...agentExecutionLease(userId),id])).rows;
        return record?.source??null;
      }
      // Always reauthorize. Historical confirmations never revive revoked images.
      const row=(await database.query<SourceRow&{id:string;confirmed_at:Date}>(`select s.*,c.id,c.confirmed_at from ai_design_confirmations c
        join ai_confirmed_design_sources s on s.generation_id=c.generation_id and s.user_id=c.user_id
        join ${await savedWorkReadTable(database)} r on r.generation_id=s.generation_id and r.user_id=s.user_id
        join profiles p on p.id=s.user_id join ai_generation_jobs j on j.id=s.generation_id and j.user_id=s.user_id
        where c.id=$1::uuid and c.user_id=$2::uuid and p.account_status='active' and r.state='active' and r.expires_at>clock_timestamp()
        and j.status='completed' and j.storage_path=r.object_key and j.image_url='/api/ai/private-results/'||j.id::text||'/content'`,[id,userId])).rows[0];
      return row??null;
    },
  };
}
