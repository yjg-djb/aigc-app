import { createHash } from "node:crypto";
import { GENERATION_SAFETY_POLICY_VERSION, generationSafetyFindings } from "./ai-generation-safety-text.ts";

import type { IdentityPrincipal } from "./account.ts";
import type { AiGuideCommand,AiGuideCommandStatus,AiGuideResult } from "./ai-guide.ts";

export type GenerationKind="product"|"scene";
export type AiImageProvider="doubao"|"openai";
export type GenerationStatus="queued"|"processing"|"completed"|"failed"|"cancel_requested"|"cancelled";
export interface GenerationJob{
  readonly id:string;readonly user_id:string;readonly project_id:string|null;readonly kind:GenerationKind;readonly status:GenerationStatus;
  readonly provider:string;readonly model:string;readonly mode:"live"|"demo";readonly prompt:string;readonly input:Readonly<Record<string,unknown>>;
  readonly input_fingerprint:string;readonly billing_price_version:string;readonly billing_failure_policy?:"provider_invoked"|"delivered";readonly estimated_credits:number;readonly provider_invoked:boolean;
  readonly attempt_count:number;readonly max_attempts:number;readonly available_at:string;readonly lease_owner:string|null;readonly lease_until:string|null;
  readonly image_url:string|null;readonly storage_path:string|null;readonly error_code:string|null;readonly error_message:string|null;readonly retryable:boolean;
  readonly cancel_requested_at:string|null;readonly started_at:string|null;readonly completed_at:string|null;readonly created_at:string;readonly updated_at:string;
}
export interface GenerationBudget{
  readonly availableCredits:number;readonly reservedCredits:number;readonly lifetimeChargedCredits:number;readonly planKey:string;readonly cycleEndsAt:string;
  readonly dailyUsed:number;readonly dailyLimit:number;readonly activeCount:number;readonly activeLimit:number;readonly queueDepth:number;readonly generationKind:GenerationKind;
  readonly estimatedCredits:number;readonly priceVersion:string;readonly failurePolicy:"provider_invoked"|"delivered";readonly provider:string;readonly model:string;
  readonly experience?: import("../../shared/ai-experience-policy.ts").ExperienceAvailability;
  readonly identityQuota?: {
    readonly level: "L1" | "L2";
    readonly tier?: "unverified" | "verified" | "buyer" | "vip" | "restricted";
    readonly tierLabel?: string;
    readonly dailyLimit?: number;
    readonly dailyUsed?: number;
    readonly dailyRemaining?: number;
    readonly day?: string;
    readonly unverifiedDailyLimit?: number;
    readonly verifiedDailyLimit?: number;
    readonly buyerDailyLimit?: number;
    readonly vipDailyLimit?: number;
    readonly isBuyer?: boolean;
    readonly requiresRealNameForQuota?: boolean;
    readonly zeroOrderRiskFlagged?: boolean;
    readonly riskDegraded?: boolean;
    readonly monthlyLimit: number;
    readonly monthlyUsed: number;
    readonly monthlyRemaining: number;
    readonly unverifiedMonthlyLimit: number;
    readonly verifiedMonthlyLimit: number;
    readonly month: string;
    readonly canUpgradeByRealName: boolean;
  };
  readonly canGenerate:boolean;readonly blockedReason:"AI_CREDITS_INSUFFICIENT"|"AI_DAILY_QUOTA_EXCEEDED"|"AI_ACTIVE_LIMIT_EXCEEDED"|"AI_EXPERIENCE_LIMIT"|"AI_EXPERIENCE_RATE_LIMIT"|"AI_MONTHLY_IDENTITY_QUOTA_EXCEEDED"|"AI_DAILY_IDENTITY_QUOTA_EXCEEDED"|"AI_REAL_NAME_REQUIRED_FOR_QUOTA"|null;readonly refreshedAt:string;
}
export interface SafetyAssessment{readonly decision:"allow"|"review"|"block";readonly categories:readonly string[];readonly ruleIds:readonly string[];readonly policyVersion:string;readonly fingerprint:string;}
export interface GenerationAdmission{readonly id:string;readonly kind:GenerationKind;readonly prompt:string;readonly input:Readonly<Record<string,unknown>>;readonly fingerprint:string;readonly priceVersion:string;readonly estimatedCredits:number;readonly provider:string;readonly model:string;readonly mode:"live"|"demo";readonly safety:SafetyAssessment;}
export interface GenerationCancellationResult{readonly job:GenerationJob;readonly replayed:boolean;}
export interface DisplayAngleAdmissionResult{readonly session:Record<string,unknown>;readonly job:GenerationJob;readonly replayed:boolean;}
export interface DisplaySessionCancelResult{readonly session:Record<string,unknown>;readonly jobs:readonly GenerationJob[];readonly replayed:boolean;}
export interface DesignGenerationAdmissionResult{readonly session:Record<string,unknown>;readonly job:GenerationJob;readonly strategy:Record<string,unknown>;readonly replayed:boolean;}
export interface DesignGenerationRetryResult{readonly session:Record<string,unknown>;readonly job:GenerationJob;readonly replayed:boolean;}
export interface DesignGenerationApplyResult{readonly session:Record<string,unknown>;readonly job:GenerationJob;readonly replayed:boolean;}
export interface DesignGenerationCancelResult{readonly session:Record<string,unknown>;readonly job:GenerationJob;readonly replayed:boolean;}
export interface DesignSessionResetResult{readonly session:Record<string,unknown>;readonly previousJob:GenerationJob|null;readonly replayed:boolean;}
export interface DesignIntentUpdateResult{readonly session:Record<string,unknown>;readonly replayed:boolean;}
export interface DesignStrategiesUpdateResult{readonly session:Record<string,unknown>;readonly replayed:boolean;}
export interface DesignSessionCreateInput{readonly template:Readonly<Record<string,unknown>>;readonly manufacturingProfile:Readonly<Record<string,unknown>>;}
export interface DesignSessionCreateResult{readonly session:Record<string,unknown>;readonly replayed:boolean;}
export interface AiDesignListCursor{readonly at:string;readonly key:string;}
export interface AiDesignListQuery{readonly userId:string;readonly limit:number;readonly cursor:AiDesignListCursor|null;}
export interface AiDesignSessionSummary{readonly id:string;readonly title:string;readonly productType:string;readonly status:"active"|"completed"|"failed"|"abandoned";readonly version:number;readonly createdAt:string;readonly updatedAt:string;}
export interface AiDesignSessionPage{readonly items:readonly AiDesignSessionSummary[];readonly nextCursor:string|null;}
export interface DisplaySessionCreateInput{readonly workKey:string;readonly title:string;readonly productType:string;readonly subjectKind:"person"|"vehicle"|"device"|"sport"|"scene";readonly scenePreset:string;readonly generationInput:Readonly<Record<string,unknown>>;}
export interface TemplateUsageInput{readonly templateKey:string;readonly templateTitle:string;readonly productType:string;readonly sourceType:string;readonly previewUrl:string|null;}
export interface TemplateUsage extends TemplateUsageInput{readonly useCount:number;readonly lastUsedAt:string;}
export interface TemplateUsageMutationResult{readonly usage:TemplateUsage;readonly replayed:boolean;}
export type ManualTaskStatus="open"|"in_progress"|"resolved"|"dismissed";
export const MANUAL_TASK_TYPES=["generation_failure","safety_review","cost_anomaly","worker_incident","quota_review","guide_outcome_unknown"] as const;
export type ManualTaskType=(typeof MANUAL_TASK_TYPES)[number];
export const MANUAL_TASK_ACTIVE_PRODUCER_TYPES:readonly ManualTaskType[]=["generation_failure","safety_review","guide_outcome_unknown"];
export type ManualTaskAction="claim"|"resolve"|"dismiss"|"retry_generation";
export interface ManualTaskOperationInput{readonly action:ManualTaskAction;readonly reason:string;readonly expectedTaskVersion:number;readonly expectedTaskStatus:"open"|"in_progress";readonly idempotencyKey:string;readonly expectedGenerationStatus:"failed"|null;readonly expectedGenerationAttemptCount:number|null;}
export interface ManualTaskOperationResult{readonly task:Record<string,unknown>;readonly replayed:boolean;}
export interface ManualTaskCursor{readonly priorityRank:number;readonly at:string;readonly id:string;}
export interface ManualTaskListQuery{readonly actorId:string;readonly status:ManualTaskStatus|"all";readonly taskType:ManualTaskType|"all";readonly cursor:ManualTaskCursor|null;readonly limit:number;}
export interface ManualTaskPage{readonly items:readonly Record<string,unknown>[];readonly nextCursor:string|null;}
export interface ManualTaskEventCursor{readonly at:string;readonly id:string;}
export interface ManualTaskEventListQuery{readonly actorId:string;readonly taskId:string;readonly cursor:ManualTaskEventCursor|null;readonly limit:number;}
export interface ManualTaskEventPage{readonly items:readonly Record<string,unknown>[];readonly nextCursor:string|null;}
export interface AiWorkerCursor{readonly id:string;}
export interface AiWorkerListQuery{readonly actorId:string;readonly cursor:AiWorkerCursor|null;readonly limit:number;}
export interface AiWorkerPage{readonly items:readonly Record<string,unknown>[];readonly nextCursor:string|null;}
export type AiGenerationOperationsStatus=GenerationStatus|"all";
export type AiGenerationOperationsRecord=Omit<GenerationJob,"prompt"|"input"|"image_url"|"storage_path"|"error_message">&{readonly result_available:boolean;};
export interface AiGenerationOperationsCursor{readonly at:string;readonly id:string;}
export interface AiGenerationOperationsListQuery{readonly actorId:string;readonly status:AiGenerationOperationsStatus;readonly cursor:AiGenerationOperationsCursor|null;readonly limit:number;}
export interface AiGenerationOperationsPage{readonly items:readonly Record<string,unknown>[];readonly nextCursor:string|null;}
export type AiGenerationEvidenceKind="attempt"|"safety";
export interface AiGenerationEvidenceCursor{readonly at:string;readonly id:string;}
export interface AiGenerationEvidenceListQuery{readonly actorId:string;readonly generationId:string;readonly kind:AiGenerationEvidenceKind;readonly cursor:AiGenerationEvidenceCursor|null;readonly limit:number;}
export interface AiGenerationEvidencePage{readonly items:readonly Record<string,unknown>[];readonly nextCursor:string|null;}
export type AiGuideOperationsStatus=AiGuideCommandStatus|"all";
export interface AiGuideOperationsCursor{readonly at:string;readonly userId:string;readonly idempotencyKey:string;}
export interface AiGuideOperationsListQuery{readonly actorId:string;readonly status:AiGuideOperationsStatus;readonly cursor:AiGuideOperationsCursor|null;readonly limit:number;}
export interface AiGuideOperationsPage{readonly items:readonly Record<string,unknown>[];readonly nextCursor:string|null;}
export interface AiGuideRecoverySummary{readonly expiredBefore:string;readonly scanned:number;readonly failedBeforeProvider:number;readonly outcomeUnknown:number;readonly incidentTasksCreated:number;}
export interface AiGenerationAttemptEvidenceRecord{readonly id:string;readonly generation_id:string;readonly attempt_count:number;readonly provider:string;readonly model:string;readonly status:"started"|"completed"|"failed"|"timeout"|"cancelled";readonly estimated_cost_micros:string;readonly provider_invoked:boolean;readonly error_code:string|null;readonly started_at:string;readonly finished_at:string|null;}
export interface AiGenerationSafetyEvidenceRecord{readonly id:string;readonly generation_id:string|null;readonly request_type:string;readonly stage:string;readonly decision:"allow"|"review"|"block";readonly policy_version:string;readonly categories:readonly string[];readonly rule_ids:readonly string[];readonly input_fingerprint:string;readonly created_at:string;}
export interface AiProviderResult{readonly imageUrl:string;readonly storagePath?:string|null;readonly provider:string;readonly model:string;readonly mode:"live"|"demo";readonly providerRequestId?:string|null;}
export interface AiProviderEngine{readonly configured:boolean;readonly provider:string;readonly model:string;readonly guideConfigured?:boolean;readonly guideDemoAllowed?:boolean;readonly designDemoAllowed?:boolean;readonly guideProvider?:string;readonly guideModel?:string;generate(input:Readonly<Record<string,unknown>>,kind:GenerationKind,userId:string,generationId:string):Promise<AiProviderResult>;guide(input:Readonly<Record<string,unknown>>):Promise<unknown>;}
export interface GenerationAttemptFence{readonly generationId:string;readonly userId:string;readonly attemptCount:number;readonly workerId:string;}
export interface AiGenerationRepository{
  ensurePrincipal(principal:IdentityPrincipal):Promise<void>;
  getBudget(userId:string,kind:GenerationKind,provider:string,model:string):Promise<GenerationBudget>;
  recordTemplateUsage(userId:string,input:TemplateUsageInput,idempotencyKey:string,requestFingerprint:string):Promise<TemplateUsageMutationResult>;
  getTemplateUsage(userId:string,templateKey:string):Promise<TemplateUsage|null>;
  listRecentTemplates(userId:string,limit:number):Promise<readonly unknown[]>;
  beginGuide(userId:string,idempotencyKey:string,requestFingerprint:string,provider:string,model:string):Promise<{readonly command:AiGuideCommand;readonly replayed:boolean}>;
  markGuideProviderInvoked(userId:string,idempotencyKey:string,requestFingerprint:string):Promise<void>;
  completeGuide(userId:string,idempotencyKey:string,requestFingerprint:string,result:AiGuideResult):Promise<AiGuideCommand>;
  failGuide(userId:string,idempotencyKey:string,requestFingerprint:string,failureCode:string):Promise<AiGuideCommand>;
  getGuide(userId:string,idempotencyKey:string):Promise<AiGuideCommand|null>;
  recoverStaleGuides(staleBefore:string,limit:number):Promise<AiGuideRecoverySummary>;
  getAdminGuide(userId:string,idempotencyKey:string):Promise<Record<string,unknown>|null>;
  listAdminGuides(query:AiGuideOperationsListQuery):Promise<AiGuideOperationsPage>;
  recordSafety(userId:string,generationId:string|null,requestType:string,stage:string,assessment:SafetyAssessment):Promise<void>;
  admit(userId:string,input:GenerationAdmission):Promise<{readonly job:GenerationJob;readonly replayed:boolean}>;
  findJob(userId:string,generationId:string):Promise<GenerationJob|null>;
  findJobs(userId:string,generationIds:readonly string[]):Promise<readonly GenerationJob[]>;
  requestCancellation(userId:string,generationId:string,expectedStatus:"queued"|"processing",expectedAttemptCount:number,idempotencyKey:string,requestFingerprint:string):Promise<GenerationCancellationResult>;
  claimNext(workerId:string,leaseSeconds:number):Promise<GenerationJob|null>;
  markProviderInvoked(fence:GenerationAttemptFence):Promise<void>;
  complete(fence:GenerationAttemptFence,result:AiProviderResult):Promise<GenerationJob>;
  fail(fence:GenerationAttemptFence,error:{readonly code:string;readonly message:string;readonly retryable:boolean}):Promise<GenerationJob>;
  recoverStale(staleBefore:string):Promise<readonly GenerationJob[]>;
  heartbeat(workerId:string,event:"idle"|"processed"|"failed",releaseSha:string|null):Promise<void>;
  createDesignSession(userId:string,input:DesignSessionCreateInput,idempotencyKey:string,requestFingerprint:string):Promise<DesignSessionCreateResult>;
  getDesignSession(userId:string,sessionId:string):Promise<Record<string,unknown>|null>;
  getDesignSessionByCreateKey(userId:string,idempotencyKey:string):Promise<Record<string,unknown>|null>;
  listDesignSessions(query:AiDesignListQuery):Promise<AiDesignSessionPage>;
  updateDesignIntent(userId:string,sessionId:string,intent:Readonly<Record<string,unknown>>,expectedVersion:number,idempotencyKey:string,requestFingerprint:string):Promise<DesignIntentUpdateResult>;
  updateDesignStrategies(userId:string,sessionId:string,strategies:readonly Readonly<Record<string,unknown>>[],expectedVersion:number,idempotencyKey:string,requestFingerprint:string,intentFingerprint:string):Promise<DesignStrategiesUpdateResult>;
  admitDesignGeneration(userId:string,sessionId:string,expectedVersion:number,strategy:Readonly<Record<string,unknown>>,requestFingerprint:string,admission:GenerationAdmission):Promise<DesignGenerationAdmissionResult>;
  retryDesignGeneration(userId:string,sessionId:string,generationId:string,expectedSessionVersion:number,expectedPriceVersion:string,idempotencyKey:string,requestFingerprint:string,safety:SafetyAssessment):Promise<DesignGenerationRetryResult>;
  applyDesignGeneration(userId:string,sessionId:string,generationId:string,expectedSessionVersion:number,idempotencyKey:string,requestFingerprint:string):Promise<DesignGenerationApplyResult>;
  cancelDesignGeneration(userId:string,sessionId:string,generationId:string,expectedSessionVersion:number,idempotencyKey:string,requestFingerprint:string):Promise<DesignGenerationCancelResult>;
  resetDesignSession(userId:string,sessionId:string,expectedGenerationId:string|null,expectedSessionVersion:number,idempotencyKey:string,requestFingerprint:string):Promise<DesignSessionResetResult>;
  createDisplaySessionWithFront(userId:string,input:DisplaySessionCreateInput,idempotencyKey:string,admission:GenerationAdmission):Promise<DisplayAngleAdmissionResult>;
  getDisplaySession(userId:string,sessionId:string):Promise<Record<string,unknown>|null>;
  getLatestDisplaySession(userId:string,workKey:string):Promise<Record<string,unknown>|null>;
  admitDisplayAngle(userId:string,sessionId:string,angle:"front"|"side"|"back",admission:GenerationAdmission):Promise<DisplayAngleAdmissionResult>;
  cancelDisplaySession(userId:string,sessionId:string,expectedSessionVersion:number,idempotencyKey:string,requestFingerprint:string):Promise<DisplaySessionCancelResult>;
  getManualTask(taskId:string):Promise<Record<string,unknown>|null>;
  listManualTasks(query:ManualTaskListQuery):Promise<ManualTaskPage>;
  listManualTaskEvents(query:ManualTaskEventListQuery):Promise<ManualTaskEventPage>;
  operateManualTask(actorId:string,taskId:string,input:ManualTaskOperationInput,requestFingerprint:string):Promise<ManualTaskOperationResult>;
  getWorker(workerId:string):Promise<Record<string,unknown>|null>;
  listWorkers(query:AiWorkerListQuery):Promise<AiWorkerPage>;
  getAdminGeneration(generationId:string):Promise<Record<string,unknown>|null>;
  listAdminGenerations(query:AiGenerationOperationsListQuery):Promise<AiGenerationOperationsPage>;
  listAdminGenerationEvidence(query:AiGenerationEvidenceListQuery):Promise<AiGenerationEvidencePage>;
  operationsDashboard():Promise<Record<string,unknown>>;
}

export function aiGenerationError(message:string,statusCode=400,code="AI_INPUT_INVALID"):Error{return Object.assign(new Error(message),{statusCode,code,expose:true});}
export const AI_IMAGE_TIMEOUT_DEFAULT_MS=120_000;
export const AI_IMAGE_TIMEOUT_MIN_MS=1_000;
export const AI_IMAGE_TIMEOUT_MAX_MS=120_000;
export const AI_GENERATION_LEASE_SAFETY_MS=60_000;
export const AI_GENERATION_DEFAULT_LEASE_SECONDS=Math.ceil((AI_IMAGE_TIMEOUT_DEFAULT_MS*2+AI_GENERATION_LEASE_SAFETY_MS)/1_000);
export const AI_GENERATION_RECOVERY_GRACE_MS=30_000;
export const AI_GENERATION_RECOVERY_INTERVAL_MS=15_000;
export const AI_GUIDE_RECOVERY_GRACE_MS=5*60_000;
export const AI_GUIDE_RECOVERY_LIMIT=100;
export const AI_GENERATION_MAX_LEASE_SECONDS=900;
export function requireAiImageProvider(value:unknown,fallback?:AiImageProvider):AiImageProvider{const source=value===undefined||value===null||value===""?fallback:String(value).trim().toLowerCase();if(source!=="doubao"&&source!=="openai")throw aiGenerationError("AI 图片 Provider 必须为 doubao 或 openai",500,"AI_IMAGE_PROVIDER_INVALID");return source;}
export function requireAiImageTimeoutMs(value:unknown):number{const timeout=value===undefined?AI_IMAGE_TIMEOUT_DEFAULT_MS:Number(value);if(!Number.isInteger(timeout)||timeout<AI_IMAGE_TIMEOUT_MIN_MS||timeout>AI_IMAGE_TIMEOUT_MAX_MS)throw aiGenerationError(`AI 图片超时必须为 ${AI_IMAGE_TIMEOUT_MIN_MS} 至 ${AI_IMAGE_TIMEOUT_MAX_MS} 毫秒的整数`,500,"AI_IMAGE_TIMEOUT_INVALID");return timeout;}
export function deriveAiGenerationLeaseSeconds(timeoutValue:unknown):number{const timeout=requireAiImageTimeoutMs(timeoutValue);return Math.ceil((timeout*2+AI_GENERATION_LEASE_SAFETY_MS)/1_000);}
export function requireAiGenerationLeaseSeconds(value:unknown):number{const lease=Number(value);if(!Number.isInteger(lease)||lease<1||lease>AI_GENERATION_MAX_LEASE_SECONDS)throw aiGenerationError(`AI Worker 租约必须为 1 至 ${AI_GENERATION_MAX_LEASE_SECONDS} 秒的整数`,500,"AI_GENERATION_LEASE_SECONDS_INVALID");return lease;}
export function aiGenerationStaleBefore(now=Date.now()):string{if(!Number.isFinite(now))throw aiGenerationError("AI Worker 恢复时间无效",500,"AI_GENERATION_RECOVERY_TIME_INVALID");return new Date(now-AI_GENERATION_RECOVERY_GRACE_MS).toISOString();}
export function aiGuideStaleBefore(now=Date.now()):string{if(!Number.isFinite(now))throw aiGenerationError("AI 引导恢复时间无效",500,"AI_GUIDE_RECOVERY_TIME_INVALID");return new Date(now-AI_GUIDE_RECOVERY_GRACE_MS).toISOString();}
const UUID=/^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/iu;
export function requireAiUuid(value:unknown,label="标识"):string{const result=String(value||"").trim().toLowerCase();if(!UUID.test(result))throw aiGenerationError(`${label}无效`,400,"AI_ID_INVALID");return result;}
function canonical(value:unknown):unknown{if(Array.isArray(value))return value.map(canonical);if(!value||typeof value!=="object")return value;return Object.fromEntries(Object.keys(value as Record<string,unknown>).sort().filter(key=>(value as Record<string,unknown>)[key]!==undefined).map(key=>[key,canonical((value as Record<string,unknown>)[key])]));}
export function generationFingerprint(value:unknown):string{return createHash("sha256").update(JSON.stringify(canonical(value))).digest("hex");}
export function normalizeAiFailureCode(value:unknown):string{const candidate=String(value||"").trim().toUpperCase();if(candidate==="TIMEOUTERROR")return"AI_PROVIDER_TIMEOUT";if(candidate==="ERROR"||!candidate)return"AI_PROVIDER_FAILURE";return/^[A-Z][A-Z0-9_]{2,79}$/u.test(candidate)?candidate:"AI_PROVIDER_FAILURE";}
export function assertAiGenerationJobAuthority(job:GenerationJob):GenerationJob{const hasLeaseOwner=Boolean(job.lease_owner),hasLeaseUntil=Boolean(job.lease_until),activeLease=hasLeaseOwner&&hasLeaseUntil,idleLease=!hasLeaseOwner&&!hasLeaseUntil,hasResult=Boolean(job.image_url?.trim()),hasStorage=Boolean(job.storage_path),hasError=Boolean(job.error_code?.trim()&&job.error_message?.trim()),terminal=Boolean(job.completed_at);let valid:boolean;if(job.status==="queued")valid=idleLease&&!hasResult&&!hasStorage&&!job.error_code&&!job.error_message&&job.retryable&&!job.cancel_requested_at&&!terminal;else if(job.status==="processing")valid=activeLease&&Boolean(job.started_at)&&!hasResult&&!hasStorage&&!job.error_code&&!job.error_message&&job.retryable&&!job.cancel_requested_at&&!terminal;else if(job.status==="cancel_requested")valid=activeLease&&Boolean(job.started_at)&&!hasResult&&!hasStorage&&!job.error_code&&!job.error_message&&job.retryable&&Boolean(job.cancel_requested_at)&&!terminal;else if(job.status==="completed")valid=idleLease&&hasResult&&!job.error_code&&!job.error_message&&!job.retryable&&!job.cancel_requested_at&&terminal;else if(job.status==="failed")valid=idleLease&&!hasResult&&!hasStorage&&hasError&&!job.cancel_requested_at&&terminal;else valid=idleLease&&!hasResult&&!hasStorage&&!job.retryable&&Boolean(job.cancel_requested_at)&&terminal;if(!valid)throw aiGenerationError("AI 生成任务权威状态无效",500,"AI_GENERATION_AUTHORITY_INVALID");return job;}
function manualTaskStatus(value:unknown):ManualTaskStatus|"all"{const status=String(value||"all");if(!["all","open","in_progress","resolved","dismissed"].includes(status))throw aiGenerationError("人工任务状态筛选无效",400,"AI_MANUAL_TASK_STATUS_INVALID");return status as ManualTaskStatus|"all";}
function manualTaskType(value:unknown):ManualTaskType|"all"{const taskType=String(value||"all");if(taskType!=="all"&&!MANUAL_TASK_TYPES.includes(taskType as ManualTaskType))throw aiGenerationError("人工任务类型筛选无效",400,"AI_MANUAL_TASK_TYPE_INVALID");return taskType as ManualTaskType|"all";}
function manualTaskTimestamp(value:unknown):string{const at=String(value||"");if(at.length>80||!/^[0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9]{2}:[0-9]{2}:[0-9]{2}(?:[.][0-9]{1,6})?Z$/u.test(at)||!Number.isFinite(new Date(at).getTime()))throw new Error("invalid");return at;}
export function encodeManualTaskCursor(priorityRank:number,at:unknown,id:unknown,actorId:string,statusValue:unknown,taskTypeValue:unknown="all"):string{const status=manualTaskStatus(statusValue),taskType=manualTaskType(taskTypeValue),actor=requireAiUuid(actorId,"管理员账号"),rank=Number(priorityRank);if(!Number.isInteger(rank)||rank<1||rank>4)throw aiGenerationError("人工任务分页游标无效",400,"AI_MANUAL_TASK_CURSOR_INVALID");return Buffer.from(JSON.stringify({v:2,p:rank,at:manualTaskTimestamp(at),id:requireAiUuid(id,"人工任务"),scope:generationFingerprint({actor,status,taskType})})).toString("base64url");}
export function decodeManualTaskCursor(value:unknown,actorId:string,statusValue:unknown,taskTypeValue:unknown="all"):ManualTaskCursor|null{if(value==null||value==="")return null;const status=manualTaskStatus(statusValue),taskType=manualTaskType(taskTypeValue),actor=requireAiUuid(actorId,"管理员账号");try{const parsed=JSON.parse(Buffer.from(String(value),"base64url").toString("utf8")) as Record<string,unknown>,rank=Number(parsed.p),id=String(parsed.id||"").toLowerCase();if(parsed.v!==2||parsed.scope!==generationFingerprint({actor,status,taskType})||!Number.isInteger(rank)||rank<1||rank>4||!UUID.test(id))throw new Error("invalid");return{priorityRank:rank,at:manualTaskTimestamp(parsed.at),id};}catch{throw aiGenerationError("人工任务分页游标无效或与当前管理员、状态、类型筛选不匹配",400,"AI_MANUAL_TASK_CURSOR_INVALID");}}
export function normalizeManualTaskListQuery(input:{readonly status:unknown;readonly taskType?:unknown;readonly cursor:unknown;readonly limit:unknown},actorId:string):ManualTaskListQuery{const status=manualTaskStatus(input.status),taskType=manualTaskType(input.taskType),limit=Number(input.limit??20);if(!Number.isInteger(limit)||limit<1||limit>50)throw aiGenerationError("人工任务页大小必须为 1 至 50",400,"AI_MANUAL_TASK_PAGE_LIMIT_INVALID");return{actorId:requireAiUuid(actorId,"管理员账号"),status,taskType,cursor:decodeManualTaskCursor(input.cursor,actorId,status,taskType),limit};}
export function encodeManualTaskEventCursor(at:unknown,id:unknown,actorId:string,taskId:string):string{const actor=requireAiUuid(actorId,"管理员账号"),task=requireAiUuid(taskId,"人工任务");return Buffer.from(JSON.stringify({v:1,at:manualTaskTimestamp(at),id:requireAiUuid(id,"人工任务事件"),scope:generationFingerprint({actor,task})})).toString("base64url");}
export function decodeManualTaskEventCursor(value:unknown,actorId:string,taskId:string):ManualTaskEventCursor|null{if(value==null||value==="")return null;const actor=requireAiUuid(actorId,"管理员账号"),task=requireAiUuid(taskId,"人工任务");try{const parsed=JSON.parse(Buffer.from(String(value),"base64url").toString("utf8")) as Record<string,unknown>,id=String(parsed.id||"").toLowerCase();if(parsed.v!==1||parsed.scope!==generationFingerprint({actor,task})||!UUID.test(id))throw new Error("invalid");return{at:manualTaskTimestamp(parsed.at),id};}catch{throw aiGenerationError("人工任务事件分页游标无效或与当前管理员、任务不匹配",400,"AI_MANUAL_TASK_EVENT_CURSOR_INVALID");}}
export function normalizeManualTaskEventListQuery(input:{readonly cursor:unknown;readonly limit:unknown},actorId:string,taskId:string):ManualTaskEventListQuery{const limit=Number(input.limit??20),task=requireAiUuid(taskId,"人工任务");if(!Number.isInteger(limit)||limit<1||limit>50)throw aiGenerationError("人工任务事件页大小必须为 1 至 50",400,"AI_MANUAL_TASK_EVENT_PAGE_LIMIT_INVALID");return{actorId:requireAiUuid(actorId,"管理员账号"),taskId:task,cursor:decodeManualTaskEventCursor(input.cursor,actorId,task),limit};}
export function requireAiWorkerId(value:unknown):string{const result=String(value||"").trim(),hasControl=Array.from(result).some(character=>{const code=character.charCodeAt(0);return code<32||code===127;});if(!result||result.length>512||hasControl)throw aiGenerationError("AI Worker 标识无效",400,"AI_WORKER_ID_INVALID");return result;}
export function generationAttemptFence(job:GenerationJob,workerId:unknown):GenerationAttemptFence{const owner=requireAiWorkerId(workerId);if(job.status!=="processing"||job.attempt_count<1||job.lease_owner!==owner)throw aiGenerationError("AI Worker 租约与领取结果不一致",409,"AI_GENERATION_LEASE_FENCE_CONFLICT");return{generationId:job.id,userId:job.user_id,attemptCount:job.attempt_count,workerId:owner};}
export function encodeAiWorkerCursor(workerId:unknown,actorId:string):string{const actor=requireAiUuid(actorId,"管理员账号"),id=requireAiWorkerId(workerId);return Buffer.from(JSON.stringify({v:1,id,scope:generationFingerprint({actor})})).toString("base64url");}
export function decodeAiWorkerCursor(value:unknown,actorId:string):AiWorkerCursor|null{if(value==null||value==="")return null;const actor=requireAiUuid(actorId,"管理员账号");try{const parsed=JSON.parse(Buffer.from(String(value),"base64url").toString("utf8")) as Record<string,unknown>;if(parsed.v!==1||parsed.scope!==generationFingerprint({actor}))throw new Error("invalid");return{id:requireAiWorkerId(parsed.id)};}catch{throw aiGenerationError("AI Worker 分页游标无效或与当前管理员不匹配",400,"AI_WORKER_CURSOR_INVALID");}}
export function normalizeAiWorkerListQuery(input:{readonly cursor:unknown;readonly limit:unknown},actorId:string):AiWorkerListQuery{const limit=Number(input.limit??20);if(!Number.isInteger(limit)||limit<1||limit>50)throw aiGenerationError("AI Worker 页大小必须为 1 至 50",400,"AI_WORKER_PAGE_LIMIT_INVALID");return{actorId:requireAiUuid(actorId,"管理员账号"),cursor:decodeAiWorkerCursor(input.cursor,actorId),limit};}
function generationOperationsStatus(value:unknown):AiGenerationOperationsStatus{const status=String(value||"all");if(!["all","queued","processing","completed","failed","cancel_requested","cancelled"].includes(status))throw aiGenerationError("AI 生成任务状态筛选无效",400,"AI_GENERATION_OPERATIONS_STATUS_INVALID");return status as AiGenerationOperationsStatus;}
export function encodeAiGenerationOperationsCursor(at:unknown,id:unknown,actorId:string,statusValue:unknown):string{const status=generationOperationsStatus(statusValue),actor=requireAiUuid(actorId,"管理员账号");return Buffer.from(JSON.stringify({v:1,at:manualTaskTimestamp(at),id:requireAiUuid(id,"AI 生成任务"),scope:generationFingerprint({actor,status})})).toString("base64url");}
export function decodeAiGenerationOperationsCursor(value:unknown,actorId:string,statusValue:unknown):AiGenerationOperationsCursor|null{if(value==null||value==="")return null;const status=generationOperationsStatus(statusValue),actor=requireAiUuid(actorId,"管理员账号");try{const parsed=JSON.parse(Buffer.from(String(value),"base64url").toString("utf8")) as Record<string,unknown>,id=String(parsed.id||"").toLowerCase();if(parsed.v!==1||parsed.scope!==generationFingerprint({actor,status})||!UUID.test(id))throw new Error("invalid");return{at:manualTaskTimestamp(parsed.at),id};}catch{throw aiGenerationError("AI 生成任务分页游标无效或与当前管理员、状态筛选不匹配",400,"AI_GENERATION_OPERATIONS_CURSOR_INVALID");}}
export function normalizeAiGenerationOperationsListQuery(input:{readonly status:unknown;readonly cursor:unknown;readonly limit:unknown},actorId:string):AiGenerationOperationsListQuery{const status=generationOperationsStatus(input.status),limit=Number(input.limit??20);if(!Number.isInteger(limit)||limit<1||limit>50)throw aiGenerationError("AI 生成任务页大小必须为 1 至 50",400,"AI_GENERATION_OPERATIONS_PAGE_LIMIT_INVALID");return{actorId:requireAiUuid(actorId,"管理员账号"),status,cursor:decodeAiGenerationOperationsCursor(input.cursor,actorId,status),limit};}
function guideOperationsStatus(value:unknown):AiGuideOperationsStatus{const status=String(value||"all");if(!["all","processing","completed","failed","outcome_unknown"].includes(status))throw aiGenerationError("AI 引导命令状态筛选无效",400,"AI_GUIDE_OPERATIONS_STATUS_INVALID");return status as AiGuideOperationsStatus;}
export function encodeAiGuideOperationsCursor(at:unknown,userId:unknown,idempotencyKey:unknown,actorId:string,statusValue:unknown):string{const status=guideOperationsStatus(statusValue),actor=requireAiUuid(actorId,"管理员账号"),user=requireAiUuid(userId,"AI 引导用户"),key=requireAiUuid(idempotencyKey,"AI 引导幂等键");return Buffer.from(JSON.stringify({v:1,at:manualTaskTimestamp(at),user,key,scope:generationFingerprint({actor,status})})).toString("base64url");}
export function decodeAiGuideOperationsCursor(value:unknown,actorId:string,statusValue:unknown):AiGuideOperationsCursor|null{if(value==null||value==="")return null;const status=guideOperationsStatus(statusValue),actor=requireAiUuid(actorId,"管理员账号");try{const parsed=JSON.parse(Buffer.from(String(value),"base64url").toString("utf8")) as Record<string,unknown>;if(parsed.v!==1||parsed.scope!==generationFingerprint({actor,status}))throw new Error("invalid");return{at:manualTaskTimestamp(parsed.at),userId:requireAiUuid(parsed.user,"AI 引导用户"),idempotencyKey:requireAiUuid(parsed.key,"AI 引导幂等键")};}catch{throw aiGenerationError("AI 引导命令分页游标无效或与当前管理员、状态筛选不匹配",400,"AI_GUIDE_OPERATIONS_CURSOR_INVALID");}}
export function normalizeAiGuideOperationsListQuery(input:{readonly status:unknown;readonly cursor:unknown;readonly limit:unknown},actorId:string):AiGuideOperationsListQuery{const status=guideOperationsStatus(input.status),limit=Number(input.limit??20);if(!Number.isInteger(limit)||limit<1||limit>50)throw aiGenerationError("AI 引导命令页大小必须为 1 至 50",400,"AI_GUIDE_OPERATIONS_PAGE_LIMIT_INVALID");return{actorId:requireAiUuid(actorId,"管理员账号"),status,cursor:decodeAiGuideOperationsCursor(input.cursor,actorId,status),limit};}
function generationEvidenceKind(value:unknown):AiGenerationEvidenceKind{if(value==="attempt"||value==="safety")return value;throw aiGenerationError("AI 生成证据类型必须为 attempt 或 safety",400,"AI_GENERATION_EVIDENCE_KIND_INVALID");}
export function encodeAiGenerationEvidenceCursor(at:unknown,id:unknown,actorId:string,generationId:string,kindValue:unknown):string{const actor=requireAiUuid(actorId,"管理员账号"),generation=requireAiUuid(generationId,"AI 生成任务"),kind=generationEvidenceKind(kindValue);return Buffer.from(JSON.stringify({v:1,at:manualTaskTimestamp(at),id:requireAiUuid(id,"AI 生成证据"),scope:generationFingerprint({actor,generation,kind})})).toString("base64url");}
export function decodeAiGenerationEvidenceCursor(value:unknown,actorId:string,generationId:string,kindValue:unknown):AiGenerationEvidenceCursor|null{if(value==null||value==="")return null;const actor=requireAiUuid(actorId,"管理员账号"),generation=requireAiUuid(generationId,"AI 生成任务"),kind=generationEvidenceKind(kindValue);try{const parsed=JSON.parse(Buffer.from(String(value),"base64url").toString("utf8")) as Record<string,unknown>,id=String(parsed.id||"").toLowerCase();if(parsed.v!==1||parsed.scope!==generationFingerprint({actor,generation,kind})||!UUID.test(id))throw new Error("invalid");return{at:manualTaskTimestamp(parsed.at),id};}catch{throw aiGenerationError("AI 生成证据分页游标无效或与当前管理员、任务、类型不匹配",400,"AI_GENERATION_EVIDENCE_CURSOR_INVALID");}}
export function normalizeAiGenerationEvidenceListQuery(input:{readonly kind:unknown;readonly cursor:unknown;readonly limit:unknown},actorId:string,generationId:string):AiGenerationEvidenceListQuery{const actor=requireAiUuid(actorId,"管理员账号"),generation=requireAiUuid(generationId,"AI 生成任务"),kind=generationEvidenceKind(input.kind),limit=Number(input.limit??20);if(!Number.isInteger(limit)||limit<1||limit>50)throw aiGenerationError("AI 生成证据页大小必须为 1 至 50",400,"AI_GENERATION_EVIDENCE_PAGE_LIMIT_INVALID");return{actorId:actor,generationId:generation,kind,cursor:decodeAiGenerationEvidenceCursor(input.cursor,actor,generation,kind),limit};}
export function normalizeGenerationKind(value:unknown):GenerationKind{if(value==="product"||value==="scene")return value;throw aiGenerationError("不支持的 AI 生成类型");}
export function generationCredits(kind:GenerationKind):number{return kind==="product"?4:3;}
export function generationPriceVersion(kind:GenerationKind):string{return`2026-08-02-${kind}-v1`;}
function boundedTemplateText(value:unknown,label:string,maximum:number):string{const normalized=String(value??"").trim();if(!normalized||normalized.length>maximum)throw aiGenerationError(`${label}不能为空且不能超过 ${maximum} 个字符`);return normalized;}
export function normalizeTemplateUsageKey(value:unknown):string{return boundedTemplateText(value,"模板标识",200);}
export function normalizeTemplateUsageInput(value:unknown):TemplateUsageInput{
  if(!value||typeof value!=="object"||Array.isArray(value))throw aiGenerationError("模板使用内容格式无效");const input=value as Record<string,unknown>,templateKey=normalizeTemplateUsageKey(input.templateKey??input.templateId),templateTitle=boundedTemplateText(input.templateTitle??input.title??templateKey,"模板名称",160),productType=boundedTemplateText(input.productType,"产品类型",120),sourceType=boundedTemplateText(input.sourceType??input.source??"template","模板来源",120),previewSource=input.previewUrl??input.sourceImageUrl;
  if(previewSource===undefined||previewSource===null||String(previewSource).trim()==="")return{templateKey,templateTitle,productType,sourceType,previewUrl:null};const previewUrl=String(previewSource).trim();if(previewUrl.length>2048||/^(?:data|javascript):/iu.test(previewUrl)||!(/^(?:https?:\/\/|\/)/iu.test(previewUrl)))throw aiGenerationError("模板预览地址无效",400,"AI_TEMPLATE_PREVIEW_INVALID");return{templateKey,templateTitle,productType,sourceType,previewUrl};
}
function boundedDesignRecord(value:unknown,label:string):Readonly<Record<string,unknown>>{if(!value||typeof value!=="object"||Array.isArray(value))throw aiGenerationError(`${label}格式无效`);let serialized:string;try{serialized=JSON.stringify(value);}catch{throw aiGenerationError(`${label}无法序列化`);}if(/data:(?:image|video|audio)\//iu.test(serialized))throw aiGenerationError("设计会话不能包含 Base64 媒体，请使用服务端素材引用",400,"AI_EMBEDDED_MEDIA_FORBIDDEN");if(serialized.length>256*1024)throw aiGenerationError("设计会话输入过大，请改用服务端素材引用",413,"AI_INPUT_TOO_LARGE");return value as Readonly<Record<string,unknown>>;}
function boundedDesignText(value:unknown,label:string,maximum:number):string{const normalized=typeof value==="string"?value.trim():"";if(!normalized||normalized.length>maximum)throw aiGenerationError(`${label}不能为空且不能超过 ${maximum} 个字符`);return normalized;}
export function normalizeDesignSessionInput(value:unknown):DesignSessionCreateInput{
  const input=boundedDesignRecord(value,"设计会话"),templateSource=boundedDesignRecord(input.template,"设计模板"),manufacturingProfile=input.manufacturingProfile===undefined?{}:boundedDesignRecord(input.manufacturingProfile,"制造约束"),prompt=templateSource.prompt;
  const template={...templateSource,title:boundedDesignText(templateSource.title,"作品名称",160),productType:boundedDesignText(templateSource.productType,"产品类型",120),...(prompt===undefined?{}:{prompt:boundedDesignText(prompt,"设计要求",5000)})};
  boundedDesignRecord({template,manufacturingProfile},"设计会话");return{template,manufacturingProfile};
}
export function normalizeGenerationInput(value:unknown):Readonly<Record<string,unknown>>{
  if(!value||typeof value!=="object"||Array.isArray(value))throw aiGenerationError("AI 输入内容格式无效");const input=value as Record<string,unknown>;let serialized:string;try{serialized=JSON.stringify(input);}catch{throw aiGenerationError("AI 输入内容无法序列化");}if(serialized.length>14*1024*1024)throw aiGenerationError("AI 输入内容过大",413,"AI_INPUT_TOO_LARGE");
  const title=boundedTemplateText(input.title,"商品名称",160),productType=boundedTemplateText(input.productType,"品类",120),prompt=boundedTemplateText(input.prompt,"生成要求",5000);
  return{...input,title,productType,prompt};
}
export function normalizeDisplaySessionInput(value:unknown):DisplaySessionCreateInput{
  if(!value||typeof value!=="object"||Array.isArray(value))throw aiGenerationError("展示会话内容格式无效");const input=value as Record<string,unknown>,subjectKind=String(input.subjectKind||"");
  if(!(["person","vehicle","device","sport","scene"] as string[]).includes(subjectKind))throw aiGenerationError("展示主体类型无效",400,"AI_DISPLAY_SUBJECT_KIND_INVALID");
  return{workKey:boundedTemplateText(input.workKey,"展示作品标识",200),title:boundedTemplateText(input.title,"展示名称",160),productType:boundedTemplateText(input.productType,"产品类型",120),subjectKind:subjectKind as DisplaySessionCreateInput["subjectKind"],scenePreset:boundedTemplateText(input.scenePreset,"场景预设",120),generationInput:normalizeGenerationInput(input.generationInput)};
}
export function buildGenerationPrompt(input:Readonly<Record<string,unknown>>,kind:GenerationKind):string{
  const title=String(input.title),productType=String(input.productType),prompt=String(input.prompt);
  const productTextPolicy = kind === "scene"
    ? "Preserve existing on-product lettering, engraving and graphics from the supplied design."
    : "Honor requested on-product lettering, engraving and original graphics.";
  const overlayPolicy = "Do not add unrequested captions, labels or graphic marks outside the product.";
  return kind === "scene"
    ? `Create a realistic presentation scene for ${title} (${productType}). Preserve the exact product design. ${prompt}. ${productTextPolicy} ${overlayPolicy}`
    : `Create a production-feasible product design for ${title} (${productType}). Preserve its category and functional structure. ${prompt}. ${productTextPolicy} ${overlayPolicy}`;
}
export function assessGenerationSafety(input:Readonly<Record<string,unknown>>):SafetyAssessment{
  const findings=generationSafetyFindings(input),blocked=findings.some(value=>value.decision==="block");
  const relevant=findings.filter(value=>value.decision===(blocked?"block":"review"));
  return{decision:blocked?"block":relevant.length?"review":"allow",
    categories:[...new Set(relevant.map(value=>value.category))],ruleIds:[...new Set(relevant.map(value=>value.ruleId))],
    policyVersion:GENERATION_SAFETY_POLICY_VERSION,fingerprint:generationFingerprint(input)};
}
export function publicGenerationJob(job:GenerationJob):Record<string,unknown>{assertAiGenerationJobAuthority(job);const errorMessage=job.status!=="failed"?null:job.error_code==="AI_WORKER_LEASE_EXPIRED"?"生成任务处理超时，请重试":job.retryable?"生成暂时未完成，请重试":"生成未完成，请重新提交";return{generationId:job.id,status:job.status,mode:job.mode,model:job.model,imageUrl:job.image_url,errorMessage,retryable:job.retryable,createdAt:job.created_at,updatedAt:job.updated_at,startedAt:job.started_at,cancelRequestedAt:job.cancel_requested_at,attemptCount:job.attempt_count,completedAt:job.completed_at,billing:{estimatedCredits:job.estimated_credits,priceVersion:job.billing_price_version,failurePolicy:job.billing_failure_policy??"provider_invoked"}};}
export function adminGenerationOperationsView(job:GenerationJob|AiGenerationOperationsRecord):Record<string,unknown>{const resultAvailable="result_available" in job?job.result_available:Boolean(job.image_url||job.storage_path);return{generationId:job.id,userRef:job.user_id,projectRef:job.project_id,kind:job.kind,status:job.status,provider:job.provider,model:job.model,mode:job.mode,inputFingerprint:job.input_fingerprint,billing:{estimatedCredits:job.estimated_credits,priceVersion:job.billing_price_version,failurePolicy:job.billing_failure_policy??"provider_invoked"},providerInvoked:job.provider_invoked,attemptCount:job.attempt_count,maxAttempts:job.max_attempts,availableAt:job.available_at,leaseOwner:job.lease_owner,leaseUntil:job.lease_until,resultAvailable,errorCode:job.error_code,retryable:job.retryable,cancelRequestedAt:job.cancel_requested_at,startedAt:job.started_at,completedAt:job.completed_at,createdAt:job.created_at,updatedAt:job.updated_at};}
export function aiGenerationAttemptEvidenceView(value:AiGenerationAttemptEvidenceRecord):Record<string,unknown>{return{evidenceKind:"attempt",evidenceId:value.id,generationId:value.generation_id,attemptCount:value.attempt_count,provider:value.provider,model:value.model,status:value.status,estimatedCostMicros:value.estimated_cost_micros,providerInvoked:value.provider_invoked,errorCode:value.error_code,startedAt:value.started_at,finishedAt:value.finished_at};}
export function aiGenerationSafetyEvidenceView(value:AiGenerationSafetyEvidenceRecord):Record<string,unknown>{return{evidenceKind:"safety",evidenceId:value.id,generationId:value.generation_id,requestType:value.request_type,stage:value.stage,decision:value.decision,policyVersion:value.policy_version,categories:[...value.categories],ruleIds:[...value.rule_ids],inputFingerprint:value.input_fingerprint,createdAt:value.created_at};}
