import { randomUUID } from "node:crypto";
import type { Database,QueryExecutor } from "../../server/core/database.ts";
import { assessGenerationSafety,generationAttemptFence } from "../../server/context/ai-generation.ts";
import { captureDisplayIntent } from "../../server/context/display-agent-submission.ts";
import type { DisplayOutputKind } from "../../server/context/display-agent-result.ts";
import { createPostgresAiGenerationRepository } from "../../server/storage/postgres/ai-generation-repository.ts";
import { createPostgresConfirmedDesignRepository } from "../../server/storage/postgres/confirmed-design-repository.ts";
import { createPostgresPrivateResultRepository } from "../../server/storage/postgres/ai-private-result-repository.ts";
import { createPostgresDisplayPreparationRepository } from "../../server/storage/postgres/confirmed-design-display-repository.ts";
import { createPostgresDisplaySubmissionRepository } from "../../server/storage/postgres/display-agent-submission-repository.ts";
import { createDisplayAgentPreparationService } from "../../server/orchestration/display-agent-preparation-service.ts";
import { createDisplayAgentSubmissionService } from "../../server/orchestration/display-agent-submission-service.ts";
import { privateStorageLifecycle } from "./ai-private-storage-lifecycle.ts";
import { displayTransport,displayWire } from "./display-agent-submission.ts";

export async function displayPlatform(database:Database,outputs:readonly DisplayOutputKind[]=["model_display","scene"]){
 const source=await privateStorageLifecycle(database,undefined,randomUUID());
 await source.expire();await source.fresh().scheduler.runOnce();
 const wire=displayWire(),designs=createPostgresConfirmedDesignRepository(database);
 const saved=await designs.registerReviewedSource({generationId:source.generationId,userId:source.userId,projectId:source.artifact.projectId,
  taskId:source.artifact.taskId,taskVersion:3,briefJson:JSON.stringify(wire.record.design_brief),identityJson:JSON.stringify(wire.record.identity_fingerprint),
  assetSha256:source.artifact.sha256,qualityReviewId:randomUUID()});
 const confirmed=await designs.confirm(source.userId,{generationId:source.generationId,taskId:source.artifact.taskId,taskVersion:3,identitySha256:saved.identitySha256,idempotencyKey:randomUUID()});
 const intent=captureDisplayIntent({...wire.intent,projectId:source.artifact.projectId,modelId:outputs.includes("model_display")?wire.intent.modelId:null,selection:{...wire.intent.selection,outputs,
  confirmationId:confirmed.confirmationId,sourceTaskId:source.artifact.taskId,identityFingerprintSha256:saved.identitySha256}});
 const generationId=randomUUID();
 const wrapped=(tx:QueryExecutor):QueryExecutor=>({query:<Row extends object>(sql:string,p?:readonly unknown[])=>
  tx.query<Row>(sql.replace("where status='queued' and available_at",`where id='${generationId}'::uuid and status='queued' and available_at`),p)});
 const scoped:Database={query:(sql,p)=>wrapped(database).query(sql,p),run:fn=>database.run(tx=>fn(wrapped(tx))),health:()=>database.health(),close:async()=>{}};
 const generations=createPostgresAiGenerationRepository(scoped);
 await generations.admit(source.userId,{id:generationId,kind:"scene",prompt:"synthetic display",input:{display_agent:intent},fingerprint:"d".repeat(64),priceVersion:"synthetic-display",estimatedCredits:2,
  provider:"presentation-agent",model:"synthetic",mode:"live",safety:assessGenerationSafety({})});
 await database.query("update ai_generation_jobs set project_id=$2::uuid where id=$1::uuid",[generationId,intent.projectId]);
 const job=await generations.claimNext("display-test",300),fence=generationAttemptFence(job!,"display-test");
 const prepare=createDisplayAgentPreparationService(createPostgresDisplayPreparationRepository(database,{async issue(result){return {url:"https://synthetic.invalid/confirmed-design",expiresAt:result.expiresAt};}}),
  createPostgresPrivateResultRepository(database),{async resolve(){return {url:"https://synthetic.invalid/owned-model"};}});
 const transport=displayTransport(),repository=createPostgresDisplaySubmissionRepository(database);
 const service=createDisplayAgentSubmissionService(repository,prepare,transport.agent);
 const credit=async()=>(await database.query("select available_credits,reserved_credits,lifetime_charged_credits from ai_credit_accounts where user_id=$1::uuid",[source.userId])).rows[0]!;
 return {source,intent,generationId,fence,repository,service,prepare,generations,transport,credit};
}
