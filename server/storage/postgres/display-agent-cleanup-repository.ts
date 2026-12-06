import {isAgentSchedulerDatabase} from "../../candidates/agent-scheduler-binding.ts";
import {createSchedulerResultCleanup} from "./agent-scheduler-asset-cleanup.ts";
import { randomUUID } from "node:crypto";
import type { Database,QueryExecutor } from "../../core/database.ts";
import { requireAiGenerationLeaseSeconds,requireAiWorkerId } from "../../context/ai-generation.ts";
import { capturePrivateCleanupClaim,type PrivateCleanupClaim,type PrivateCleanupRepository } from "../../context/ai-private-cleanup.ts";
import { assertPrivateStorageIdentity } from "../../context/ai-private-storage-identity.ts";
import { displayResultError } from "../../context/display-agent-result.ts";

type Source={generation_id:string;user_id:string;object_key:string;storage_identity:string};
export function createPostgresDisplayCleanupRepository(database:Database):PrivateCleanupRepository {
 if(isAgentSchedulerDatabase(database))return createSchedulerResultCleanup(database,"display");
 async function eligible(tx:QueryExecutor,id:string,key:string){
  await tx.query("select id from ai_generation_jobs where id=$1::uuid for share",[id]);
  return (await tx.query<Source>("select * from ai_display_cleanup_sources where generation_id=$1::uuid and object_key=$2 and eligible_at<=clock_timestamp()",[id,key])).rows[0];
 }
 async function locked(tx:QueryExecutor,claim:PrivateCleanupClaim){
  await tx.query("select pg_advisory_xact_lock(hashtextextended($1,0))",[`ai-private-result:${claim.generationId}`]);
  const source=await eligible(tx,claim.generationId,claim.objectKey);
  if(!source||source.user_id!==claim.userId)throw displayResultError("AI_DISPLAY_CLEANUP_LEASE_INVALID",409);
  assertPrivateStorageIdentity(source.storage_identity,claim.storageIdentity);
  const row=(await tx.query(`select object_key from ai_display_cleanup_jobs where object_key=$1 and generation_id=$2::uuid and user_id=$3::uuid
   and storage_identity=$4 and token=$5::uuid and worker_id=$6 and state='leased' and lease_until>clock_timestamp() for update`,
  [claim.objectKey,claim.generationId,claim.userId,claim.storageIdentity,claim.token,claim.workerId])).rows[0];
  if(!row)throw displayResultError("AI_DISPLAY_CLEANUP_LEASE_INVALID",409);
 }
 return {
  async claimNext(worker,seconds){
   const workerId=requireAiWorkerId(worker),leaseSeconds=requireAiGenerationLeaseSeconds(seconds);
   return database.run(async tx=>{
    const candidates=(await tx.query<Source>(`select s.* from ai_display_cleanup_sources s left join ai_display_cleanup_jobs c on c.object_key=s.object_key
     where s.eligible_at<=clock_timestamp() and (c.object_key is null or (c.storage_identity=s.storage_identity
      and c.next_at<=clock_timestamp() and (c.state<>'leased' or c.lease_until<=clock_timestamp())))
     order by coalesce(c.next_at,s.eligible_at),s.generation_id,s.object_key limit 25`)).rows;
    for(const candidate of candidates){
     const acquired=(await tx.query<{acquired:boolean}>("select pg_try_advisory_xact_lock(hashtextextended($1,0)) as acquired",[`ai-private-result:${candidate.generation_id}`])).rows[0]?.acquired;
     if(!acquired)continue;
     const source=await eligible(tx,candidate.generation_id,candidate.object_key);if(!source)continue;
     const current=(await tx.query<{due:boolean;storage_identity:string}>("select storage_identity,next_at<=clock_timestamp() and (state<>'leased' or lease_until<=clock_timestamp()) as due from ai_display_cleanup_jobs where object_key=$1 for update",[source.object_key])).rows[0];
     if(current&&(!current.due||current.storage_identity!==source.storage_identity))continue;
     const claim=capturePrivateCleanupClaim({userId:source.user_id,generationId:source.generation_id,objectKey:source.object_key,storageIdentity:source.storage_identity,token:randomUUID(),workerId});
     await tx.query(`insert into ai_display_cleanup_jobs(object_key,generation_id,user_id,storage_identity,state,token,worker_id,lease_until,attempts,next_at)
      values($1,$2::uuid,$3::uuid,$4,'leased',$5::uuid,$6,clock_timestamp()+$7*interval '1 second',1,clock_timestamp())
      on conflict(object_key) do update set state='leased',token=excluded.token,worker_id=excluded.worker_id,lease_until=excluded.lease_until,
       attempts=ai_display_cleanup_jobs.attempts+1,next_at=clock_timestamp()`,[claim.objectKey,claim.generationId,claim.userId,claim.storageIdentity,claim.token,workerId,leaseSeconds]);
     return claim;
    }
    return null;
   });
  },
  async assertClaim(value){const claim=capturePrivateCleanupClaim(value);await database.run(tx=>locked(tx,claim));},
  async finish(value,outcome){
   const claim=capturePrivateCleanupClaim(value);if(outcome!=="retry"&&outcome!=="absence_observed")throw displayResultError();
   await database.run(async tx=>{await locked(tx,claim);await tx.query("update ai_display_cleanup_jobs set state=$2,next_at=clock_timestamp()+$3*interval '1 second' where object_key=$1",
    [claim.objectKey,outcome,outcome==="retry"?60:86400]);});
  },
 };
}
