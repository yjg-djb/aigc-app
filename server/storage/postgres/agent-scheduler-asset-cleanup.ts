import type {Database,QueryExecutor} from "../../core/database.ts";
import {requireAiGenerationLeaseSeconds,requireAiWorkerId} from "../../context/ai-generation.ts";
import {capturePrivateCleanupClaim,type PrivateCleanupClaim,type PrivateCleanupRepository} from "../../context/ai-private-cleanup.ts";
import {requirePrivateStorageIdentity} from "../../context/ai-private-storage-identity.ts";
import {privateResultError} from "../../context/ai-private-result.ts";
import {displayResultError} from "../../context/display-agent-result.ts";

export function createSchedulerResultCleanup(db:Database,lane:"primary"|"display"):PrivateCleanupRepository {
  async function check(input:PrivateCleanupClaim,outcome:"retry"|"absence_observed"|null) {
    const claim=capturePrivateCleanupClaim(input);
    const result=await db.query<{ok:boolean}>("select ido_agent_asset_cleanup.check_result($1,$2,$3,$4,$5,$6,$7,$8) ok",
      [lane,claim.generationId,claim.userId,claim.objectKey,requirePrivateStorageIdentity(claim.storageIdentity),claim.token,claim.workerId,outcome]);
    if(!result.rows[0]?.ok)throw lane==="primary"?privateResultError("AI_PRIVATE_CLEANUP_LEASE_INVALID",409):displayResultError("AI_DISPLAY_CLEANUP_LEASE_INVALID",409);
  }
  return {
    claimNext(worker,seconds){return db.run(async tx=>{
      const row=(await tx.query<{item:PrivateCleanupClaim|null}>("select ido_agent_asset_cleanup.claim_result($1,$2,$3) item",
        [lane,requireAiWorkerId(worker),requireAiGenerationLeaseSeconds(seconds)])).rows[0];
      if(!row?.item)return null;
      requirePrivateStorageIdentity(row.item.storageIdentity);
      return capturePrivateCleanupClaim(row.item);
    });},
    assertClaim:claim=>check(claim,null),
    async finish(claim,outcome){
      if(outcome!=="retry" && outcome!=="absence_observed")throw lane==="primary"?privateResultError("AI_PRIVATE_CLEANUP_LEASE_INVALID",409):displayResultError();
      await check(claim,outcome);
    },
  };
}

export async function claimSchedulerInput<T>(db:Database,lane:"company"|"photo",decode:(source:string)=>T){
  return db.run(async tx=>{
    const row=(await tx.query<{source_json:string;token:string}>("select * from ido_agent_asset_cleanup.claim_input($1)",[lane])).rows[0];
    return row?{source:decode(row.source_json),token:row.token}:null;
  });
}
export async function finishSchedulerInput(db:QueryExecutor,lane:"company"|"photo",id:string,snapshot:string,token:string){
  return (await db.query<{ok:boolean}>("select ido_agent_asset_cleanup.finish_input($1,$2,$3,$4) ok",[lane,id,snapshot,token])).rows[0]?.ok===true;
}
export async function pruneSchedulerGrants(db:QueryExecutor,lane:"media"|"designer"|"tryon"|"wearable"){
  const count=(await db.query<{changed:number}>("select ido_agent_asset_cleanup.prune_grants($1) changed",[lane])).rows[0]?.changed;
  if(typeof count!=="number"||!Number.isInteger(count)||count<0||count>1000)throw Error("AGENT_GRANT_CLEANUP_RESULT_INVALID");
  return count;
}
