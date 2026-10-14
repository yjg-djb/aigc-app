import { existsSync,readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { createPostgresRuntime,loadPostgresRuntimeConfiguration } from "./bootstrap.ts";
import { serializeError } from "./api/observability.ts";
import { AI_GENERATION_RECOVERY_INTERVAL_MS,aiGenerationStaleBefore,aiGuideStaleBefore,deriveAiGenerationLeaseSeconds,requireAiImageProvider,requireAiImageTimeoutMs } from "./context/ai-generation.ts";
import { createProviderAiEngine } from "./engines/provider-ai-engine.ts";
import { createAiGenerationService } from "./orchestration/ai-generation-service.ts";
import { createPostgresAiGenerationRepository } from "./storage/postgres/ai-generation-repository.ts";
import { createPostgresCommerceRepository } from "./storage/postgres/commerce-repository.ts";
import { ORDER_AUTO_RECEIPT_DAYS } from "./context/commerce.ts";
import { createPostgresContentRepository } from "./storage/postgres/content-community-repository.ts";
import { postgresSchemaMigrations } from "./storage/postgres/schema-migrations.ts";

function loadLocalEnvironment():void {
  if(process.env.SKIP_LOCAL_ENV_FILE==="true")return;
  const root=path.resolve(path.dirname(fileURLToPath(import.meta.url)),"..");
  const filename=path.join(root,".env.local");
  if(!existsSync(filename))return;
  for(const line of readFileSync(filename,"utf8").split(/\r?\n/u)){
    const match=line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*)\s*$/iu);
    if(!match||match[1]?.startsWith("#"))continue;
    const key=match[1];if(!key)continue;let value=match[2]??"";
    if((value.startsWith('"')&&value.endsWith('"'))||(value.startsWith("'")&&value.endsWith("'")))value=value.slice(1,-1);
    if(!(key in process.env))process.env[key]=value;
  }
}

function positiveInteger(value:string|undefined,fallback:number):number {
  const parsed=Number(value||fallback);
  return Number.isInteger(parsed)&&parsed>0?parsed:fallback;
}

loadLocalEnvironment();
const runtime=createPostgresRuntime(loadPostgresRuntimeConfiguration(process.env),postgresSchemaMigrations);
const imageTimeoutMs=requireAiImageTimeoutMs(process.env.AI_IMAGE_TIMEOUT_MS);
const generationLeaseSeconds=deriveAiGenerationLeaseSeconds(imageTimeoutMs);
const doubaoApiKey=String(process.env.DOUBAO_API_KEY||"").trim();
const openAiApiKey=String(process.env.OPENAI_API_KEY||"").trim();
const imageProvider=requireAiImageProvider(process.env.IMAGE_AI_PROVIDER,doubaoApiKey?"doubao":"openai");
const engine=createProviderAiEngine({
  imageProvider,
  imageModel:imageProvider==="doubao"?String(process.env.DOUBAO_IMAGE_MODEL||"doubao-seedream-5-0-pro-260628"):String(process.env.OPENAI_IMAGE_MODEL||"gpt-image-2"),
  imageEndpoint:process.env.DOUBAO_IMAGE_ENDPOINT,
  imageApiKey:imageProvider==="doubao"?doubaoApiKey:openAiApiKey,
  imageSize:process.env.DOUBAO_IMAGE_SIZE,
  imageWatermark:String(process.env.DOUBAO_IMAGE_WATERMARK||"false").toLowerCase()==="true",
  openAiQuality:process.env.OPENAI_IMAGE_QUALITY,
  textEndpoint:process.env.DOUBAO_RESPONSES_ENDPOINT,
  textModel:process.env.DOUBAO_TEXT_MODEL,
  textApiKey:doubaoApiKey,
  timeoutMs:imageTimeoutMs,
  allowDemo:String(process.env.ENABLE_PRESENTATION_DEMO||"false").toLowerCase()==="true",
});
const service=createAiGenerationService(createPostgresAiGenerationRepository(runtime.database),engine);
const commerceRepository=createPostgresCommerceRepository(runtime.database);
const contentRepository=createPostgresContentRepository(runtime.database);
const workerId=String(process.env.AI_WORKER_ID||`worker-${process.pid}`);
const pollMs=positiveInteger(process.env.AI_WORKER_POLL_MS,1_000);
const notificationPollMs=positiveInteger(process.env.NOTIFICATION_OUTBOX_POLL_MS,1_000);
const notificationBatchSize=Math.min(200,positiveInteger(process.env.NOTIFICATION_OUTBOX_BATCH_SIZE,100));
const once=process.argv.includes("--once");
let stopping=false;
let lastHeartbeat=0;
let lastGenerationRecovery=0;
let lastCommerceMaintenance=0;
let lastReceiptConfirmation=0;
let lastNotificationDispatch=0;
function writeWorkerError(event:string,error:unknown,fallbackCode:string,fields:Readonly<Record<string,unknown>>={}):void{process.stderr.write(`${JSON.stringify({level:"error",event,workerId,...fields,error:serializeError(error,fallbackCode)})}\n`);}
for(const signal of ["SIGINT","SIGTERM"] as const)process.once(signal,()=>{stopping=true;});

try {
  await runtime.initialize();
  do {
    if(Date.now()-lastGenerationRecovery>=AI_GENERATION_RECOVERY_INTERVAL_MS){lastGenerationRecovery=Date.now();try{await service.recoverStale(aiGenerationStaleBefore());}catch(error){writeWorkerError("ai_generation_recovery_failed",error,"AI_GENERATION_RECOVERY_FAILED");}try{const guides=await service.recoverStaleGuides(aiGuideStaleBefore());if(guides.scanned>0)process.stdout.write(`${JSON.stringify({level:"warn",event:"ai_guide_recovery_completed",workerId,...guides})}\n`);}catch(error){writeWorkerError("ai_guide_recovery_failed",error,"AI_GUIDE_RECOVERY_FAILED");}}
    if(Date.now()-lastHeartbeat>=15_000){await service.heartbeat(workerId);lastHeartbeat=Date.now();}
    if(Date.now()-lastCommerceMaintenance>=15_000){try{await commerceRepository.expirePendingOrders(100);}catch(error){writeWorkerError("commerce_pending_order_expiry_failed",error,"COMMERCE_PENDING_ORDER_EXPIRY_FAILED");}lastCommerceMaintenance=Date.now();}
    if(Date.now()-lastReceiptConfirmation>=300_000){try{const confirmed=await commerceRepository.autoConfirmReceipts(100,ORDER_AUTO_RECEIPT_DAYS);if(confirmed>0)process.stdout.write(`${JSON.stringify({level:"info",event:"commerce_receipts_auto_confirmed",workerId,count:confirmed})}\n`);}catch(error){writeWorkerError("commerce_receipt_auto_confirmation_failed",error,"COMMERCE_RECEIPT_AUTO_CONFIRMATION_FAILED");}lastReceiptConfirmation=Date.now();}
    if(Date.now()-lastNotificationDispatch>=notificationPollMs){
      for(const [channel,repository] of [["transactional",commerceRepository],["content",contentRepository]] as const){
        try{const result=await repository.dispatchOutbox(notificationBatchSize,workerId);if(result.deadLettered>0)process.stderr.write(`${JSON.stringify({level:"error",event:"notification_outbox_dead_lettered",workerId,channel,count:result.deadLettered})}\n`);}
        catch(error){writeWorkerError("notification_outbox_dispatch_failed",error,"NOTIFICATION_OUTBOX_DISPATCH_FAILED",{channel});}
      }
      lastNotificationDispatch=Date.now();
    }
    try { await service.processNext(workerId,generationLeaseSeconds); }
    catch(error){writeWorkerError("ai_worker_job_failed",error,"AI_WORKER_JOB_FAILED");}
    if(!once&&!stopping)await new Promise(resolve=>setTimeout(resolve,pollMs));
  } while(!once&&!stopping);
} finally {
  await runtime.close();
}
