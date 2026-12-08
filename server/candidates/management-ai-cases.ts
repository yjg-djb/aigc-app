import type {Database,QueryExecutor} from "../core/database.ts";
import {aiGenerationError,type AiGenerationRepository} from "../context/ai-generation.ts";
import {createAiManagementService} from "../orchestration/ai-generation-service.ts";
import {createPostgresAiGenerationRepository,recentManualTaskEvents,taskSummary,taskEvent} from "../storage/postgres/ai-generation-repository.ts";

async function readTicket(tx:QueryExecutor,id:string){
  const row=(await tx.query("select * from ai_manual_tasks where id=$1::uuid",[id])).rows[0];
  if(!row)return null;
  const {events,total}=await recentManualTaskEvents(tx,id);
  const generation=row.generation_id ? (await tx.query(
    'select id as "generationId",status,attempt_count as "attemptCount",retryable from ai_generation_jobs where id=$1::uuid',[row.generation_id])).rows[0] : null;
  return {...taskSummary(row),generation,events:events.map(taskEvent),
    eventHistory:{totalCount:total,recentCount:events.length,hasMore:total>events.length},capabilities:{retryGeneration:false}};
}

export function managementAiCases(db:Database,ensurePrincipal:AiGenerationRepository["ensurePrincipal"]){
  const repo=createPostgresAiGenerationRepository(db);
  return createAiManagementService({...repo,ensurePrincipal,
    getManualTask:id=>db.run(tx=>readTicket(tx,id)),
    async operateManualTask(_actor,id,input,fingerprint){
      if(input.action==="retry_generation")throw aiGenerationError("此岗位当前仅可处理工单",403,"AI_MANUAL_GENERATION_RETRY_DISABLED");
      return db.run(async tx=>{
        const {rows}=await tx.query<{outcome:string}>("select ido_management_ops.process_ai_ticket($1,$2,$3,$4,$5,$6,$7) outcome",
          [id,input.action,input.reason,input.expectedTaskVersion,input.expectedTaskStatus,input.idempotencyKey,fingerprint]);
        const outcome=rows[0]?.outcome;
        switch(outcome){
          case "ok":case "replayed":{
            const task=await readTicket(tx,id);
            if(!task)throw aiGenerationError("工单回执缺少对应任务",409,"AI_MANUAL_TASK_RECEIPT_INVALID");
            return {task,replayed:outcome==="replayed"};
          }
          case "missing":throw aiGenerationError("人工任务不存在",404,"AI_MANUAL_TASK_NOT_FOUND");
          case "stale":throw aiGenerationError("工单已变化，请刷新",409,"AI_MANUAL_TASK_STATE_CONFLICT");
          case "superseded":throw aiGenerationError("工单已更新，请读取最新记录",409,"AI_MANUAL_TASK_RECEIPT_SUPERSEDED");
          case "owner":throw aiGenerationError("仅当前领取人可办理此工单",409,"AI_MANUAL_TASK_OWNER_CONFLICT");
          case "key":throw aiGenerationError("此操作号已用于另一请求",409,"AI_MANUAL_TASK_IDEMPOTENCY_CONFLICT");
          case "excluded":throw aiGenerationError("此岗位当前仅可处理工单",403,"AI_MANUAL_GENERATION_RETRY_DISABLED");
          default:throw Error("AI ticket receipt missing");
        }
      });
    },
  });
}
