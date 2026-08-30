import { createHash } from "node:crypto";

import type { IdentityPrincipal } from "./account.ts";
import type { OrderStatus,PaymentStatus } from "./commerce.ts";

export type PaymentAttemptStatus="pending"|"succeeded"|"failed"|"partially_refunded"|"refunded";
export type PaymentFactStatus="pending"|"succeeded"|"failed";
export type PaymentVerificationMethod="webhook_signature"|"provider_query";
export type PaymentAnomalyOutcome="amount_mismatch"|"duplicate_succeeded"|"late_succeeded";
export type PaymentAnomalyScope="all"|PaymentAnomalyOutcome;

export interface PaymentGatewayState { readonly configured:boolean;readonly providers:readonly string[]; }
export interface PaymentOrderAuthority { readonly id:string;readonly orderNo:string;readonly status:OrderStatus;readonly paymentStatus:PaymentStatus;readonly totalMinor:number;readonly currency:string;readonly paymentDueAt:string|null;readonly paymentAnomaly:string|null; }
export interface PaymentAttempt { readonly id:string;readonly orderId:string;readonly provider:string;readonly providerPaymentId:string|null;readonly amountMinor:number;readonly currency:string;readonly status:PaymentAttemptStatus;readonly clientAction:Readonly<Record<string,unknown>>;readonly providerExpiresAt:string|null;readonly failureCode:string|null;readonly createdAt:string;readonly updatedAt:string; }
export interface PaymentAuthority { readonly order:PaymentOrderAuthority;readonly attempts:readonly PaymentAttempt[];readonly hasMoreAttempts:boolean; }
export interface PaymentIntentReservation { readonly attempt:PaymentAttempt;readonly order:PaymentOrderAuthority;readonly created:boolean; }
export interface PaymentIntentInput { readonly provider:string; }
export interface ProviderIntentRequest { readonly localPaymentId:string;readonly orderId:string;readonly orderNo:string;readonly provider:string;readonly amountMinor:number;readonly currency:string;readonly expiresAt:string|null;readonly idempotencyKey:string; }
export interface ProviderIntentResult { readonly provider:string;readonly providerPaymentId:string;readonly clientAction:Readonly<Record<string,unknown>>;readonly expiresAt:string|null; }
export interface ProviderPaymentQuery { readonly localPaymentId:string;readonly orderId:string;readonly provider:string;readonly providerPaymentId:string;readonly amountMinor:number;readonly currency:string; }
export interface ProviderWebhookRequest { readonly provider:string;readonly rawBody:Buffer;readonly headers:Readonly<Record<string,string|readonly string[]|undefined>>; }
export interface VerifiedPaymentFact { readonly provider:string;readonly providerPaymentId:string;readonly providerEventId:string;readonly status:PaymentFactStatus;readonly amountMinor:number;readonly currency:string;readonly occurredAt:string;readonly payloadHash:string;readonly verificationMethod:PaymentVerificationMethod;readonly signatureVerified:boolean;readonly failureCode:string|null;readonly metadata:Readonly<Record<string,unknown>>; }
export interface PaymentFactResult { readonly applied:boolean;readonly replayed:boolean;readonly outcome:"pending"|"failed"|"succeeded"|"late_succeeded"|"duplicate_succeeded"|"amount_mismatch"|"orphaned";readonly orderId:string|null; }
export interface PaymentMutationResult { readonly status:200|201;readonly item:PaymentAuthority;readonly replayed:boolean; }
export interface PaymentAnomalyCursor { readonly at:string;readonly id:string; }
export interface PaymentAnomalyQuery { readonly outcome:PaymentAnomalyScope;readonly cursor:PaymentAnomalyCursor|null;readonly limit:number; }
export interface PaymentAnomalyItem { readonly id:string;readonly outcome:PaymentAnomalyOutcome;readonly receivedAt:string;readonly occurredAt:string;readonly provider:string;readonly providerEventId:string;readonly providerPaymentId:string;readonly payloadHash:string;readonly verificationMethod:PaymentVerificationMethod;readonly signatureVerified:boolean;readonly amountMinor:number;readonly currency:string;readonly orderId:string;readonly orderNo:string;readonly orderStatus:OrderStatus;readonly orderPaymentStatus:PaymentStatus;readonly orderPaymentAnomaly:string|null;readonly paymentId:string;readonly paymentStatus:PaymentAttemptStatus; }
export interface PaymentAnomalyPage { readonly items:readonly PaymentAnomalyItem[];readonly nextCursor:string|null; }
export interface PaymentAnomalySummary { readonly windowDays:number;readonly windowStartedAt:string;readonly windowEndedAt:string;readonly totalEvents:number;readonly distinctOrders:number;readonly outcomes:Readonly<Record<PaymentAnomalyOutcome,number>>; }
export interface PaymentAnomalyAttemptEvidence { readonly id:string;readonly orderId:string;readonly provider:string;readonly providerPaymentId:string|null;readonly amountMinor:number;readonly currency:string;readonly status:PaymentAttemptStatus;readonly providerExpiresAt:string|null;readonly failureCode:string|null;readonly createdAt:string;readonly updatedAt:string; }
export interface PaymentProviderEvidence { readonly id:string;readonly outcome:PaymentFactResult["outcome"];readonly receivedAt:string;readonly occurredAt:string;readonly provider:string;readonly providerEventId:string;readonly providerPaymentId:string;readonly payloadHash:string;readonly verificationMethod:PaymentVerificationMethod;readonly signatureVerified:boolean;readonly amountMinor:number;readonly currency:string;readonly paymentId:string|null; }
export interface PaymentAnomalyDetail { readonly order:PaymentOrderAuthority;readonly attempts:readonly PaymentAnomalyAttemptEvidence[];readonly hasMoreAttempts:boolean;readonly events:readonly PaymentProviderEvidence[];readonly hasMoreEvents:boolean; }
export interface PaymentOrphanCursor { readonly at:string;readonly id:string; }
export interface PaymentOrphanQuery { readonly provider:string|null;readonly cursor:PaymentOrphanCursor|null;readonly limit:number; }
export interface PaymentOrphanItem { readonly id:string;readonly receivedAt:string;readonly occurredAt:string;readonly provider:string;readonly providerEventId:string;readonly providerPaymentId:string;readonly payloadHash:string;readonly verificationMethod:PaymentVerificationMethod;readonly signatureVerified:boolean;readonly amountMinor:number;readonly currency:string; }
export interface PaymentOrphanPage { readonly items:readonly PaymentOrphanItem[];readonly nextCursor:string|null; }
export interface PaymentQueryBacklogCursor { readonly at:string;readonly id:string;readonly asOf:string; }
export interface PaymentQueryBacklogQuery { readonly provider:string|null;readonly staleMinutes:number;readonly cursor:PaymentQueryBacklogCursor|null;readonly limit:number; }
export interface PaymentQueryBacklogItem { readonly paymentId:string;readonly orderId:string;readonly orderNo:string;readonly provider:string;readonly providerPaymentId:string;readonly amountMinor:number;readonly currency:string;readonly queryAnchorAt:string;readonly queryOverdueSince:string;readonly lastProviderQueryAt:string|null;readonly providerExpiresAt:string|null;readonly orderPaymentDueAt:string|null;readonly orderStatus:OrderStatus;readonly orderPaymentStatus:PaymentStatus;readonly createdAt:string;readonly updatedAt:string; }
export interface PaymentQueryBacklogPage { readonly asOf:string;readonly items:readonly PaymentQueryBacklogItem[];readonly nextCursor:string|null; }
export type PaymentQueryJobStatus="scheduled"|"leased"|"retry_wait"|"completed"|"dead_letter";
export type PaymentQueryJobScope="active"|PaymentQueryJobStatus|"all";
export type PaymentQueryJobOutcome=PaymentFactResult["outcome"];
export interface PaymentQueryJob { readonly id:string;readonly paymentId:string;readonly orderId:string;readonly orderNo:string;readonly provider:string;readonly providerPaymentId:string;readonly amountMinor:number;readonly currency:string;readonly status:PaymentQueryJobStatus;readonly attemptCount:number;readonly maxAttempts:number;readonly nextAttemptAt:string;readonly leaseUntil:string|null;readonly lastErrorCode:string|null;readonly lastErrorRetryable:boolean|null;readonly lastOutcome:PaymentQueryJobOutcome|null;readonly createdAt:string;readonly updatedAt:string; }
export interface PaymentQueryJobCursor { readonly at:string;readonly id:string; }
export interface PaymentQueryJobQuery { readonly status:PaymentQueryJobScope;readonly provider:string|null;readonly cursor:PaymentQueryJobCursor|null;readonly limit:number; }
export interface PaymentQueryJobPage { readonly items:readonly PaymentQueryJob[];readonly nextCursor:string|null; }
export interface PaymentQueryRunResult { readonly gatewayConfigured:boolean;readonly claimed:boolean;readonly jobId:string|null;readonly status:PaymentQueryJobStatus|null;readonly outcome:PaymentQueryJobOutcome|null;readonly errorCode:string|null; }
export interface PaymentOperationsSummary { readonly windowDays:number;readonly staleMinutes:number;readonly asOf:string;readonly windowStartedAt:string;readonly orphaned:Readonly<{totalEvents:number;distinctProviders:number;unverifiedOrQueryFacts:number}>;readonly queryBacklog:Readonly<{totalAttempts:number;neverQueried:number;providerExpired:number;orderDeadlinePassed:number;oldestQueryAnchorAt:string|null}>;readonly queryScheduler:Readonly<{scheduled:number;retryWait:number;leased:number;expiredLeases:number;deadLetter:number;oldestDueAt:string|null}>; }

export interface PaymentGateway {
  readonly configured:boolean;
  readonly state:PaymentGatewayState;
  supports(provider:string):boolean;
  createIntent(input:ProviderIntentRequest):Promise<unknown>;
  queryPayment(input:ProviderPaymentQuery):Promise<unknown>;
  verifyWebhook(input:ProviderWebhookRequest):Promise<unknown>;
}

export interface PaymentRepository {
  ensurePrincipal(principal:IdentityPrincipal):Promise<void>;
  reserveIntent(userId:string,orderId:string,input:PaymentIntentInput,idempotencyKey:string,fingerprint:string):Promise<PaymentIntentReservation>;
  completeIntent(userId:string,paymentId:string,idempotencyKey:string,fingerprint:string,result:ProviderIntentResult):Promise<PaymentAttempt>;
  failIntent(userId:string,paymentId:string,idempotencyKey:string,fingerprint:string,failureCode:string):Promise<void>;
  authority(userId:string,orderId:string):Promise<PaymentAuthority|null>;
  intentByIdempotencyKey(userId:string,orderId:string,idempotencyKey:string):Promise<PaymentAttempt|null>;
  latestQueryable(userId:string,orderId:string):Promise<PaymentAttempt|null>;
  applyProviderFact(fact:VerifiedPaymentFact):Promise<PaymentFactResult>;
  listAnomalies(query:PaymentAnomalyQuery):Promise<PaymentAnomalyPage>;
  anomalySummary(windowDays:number):Promise<PaymentAnomalySummary>;
  anomalyDetail(orderId:string):Promise<PaymentAnomalyDetail|null>;
  listOrphanedFacts(query:PaymentOrphanQuery):Promise<PaymentOrphanPage>;
  listQueryBacklog(query:PaymentQueryBacklogQuery):Promise<PaymentQueryBacklogPage>;
  listQueryJobs(query:PaymentQueryJobQuery):Promise<PaymentQueryJobPage>;
  claimQueryJob(workerId:string,leaseSeconds:number,providers:readonly string[]):Promise<PaymentQueryJob|null>;
  completeQueryJob(jobId:string,workerId:string,attemptCount:number,outcome:PaymentQueryJobOutcome,retryDelaySeconds:number):Promise<PaymentQueryJob>;
  failQueryJob(jobId:string,workerId:string,attemptCount:number,error:{readonly code:string;readonly message:string;readonly retryable:boolean},retryDelaySeconds:number):Promise<PaymentQueryJob>;
  paymentOperationsSummary(windowDays:number,staleMinutes:number):Promise<PaymentOperationsSummary>;
}

const UUID=/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/iu;
const PROVIDER=/^[a-z0-9][a-z0-9_-]{0,39}$/u;
const HASH=/^[a-f0-9]{64}$/u;
const ANOMALY_OUTCOMES:readonly PaymentAnomalyOutcome[]=["amount_mismatch","duplicate_succeeded","late_succeeded"];

function object(value:unknown):Readonly<Record<string,unknown>>{return value&&typeof value==="object"&&!Array.isArray(value)?value as Readonly<Record<string,unknown>>:{};}
function boundedObject(value:unknown,label:string,max=16_000):Readonly<Record<string,unknown>>{const result=object(value);if(JSON.stringify(result).length>max)throw paymentError(`${label}过长`,502,"PAYMENT_PROVIDER_RESPONSE_INVALID");return result;}
function providerText(value:unknown):string{const provider=String(value??"").trim().toLowerCase();if(!PROVIDER.test(provider))throw paymentError("支付渠道标识无效",400,"PAYMENT_PROVIDER_INVALID");return provider;}
function providerReference(value:unknown,label:string):string{const result=String(value??"").trim(),hasControl=[...result].some(character=>{const code=character.charCodeAt(0);return code<32||code===127;});if(!result||result.length>240||hasControl)throw paymentError(`${label}无效`,502,"PAYMENT_PROVIDER_RESPONSE_INVALID");return result;}
function dateText(value:unknown,label:string,nullable=false):string|null{if(nullable&&(value==null||value===""))return null;const result=String(value??"").trim(),date=new Date(result);if(result.length>80||!Number.isFinite(date.getTime()))throw paymentError(`${label}无效`,502,"PAYMENT_PROVIDER_RESPONSE_INVALID");return date.toISOString();}
function amountMinor(value:unknown):number{const result=Number(value);if(!Number.isSafeInteger(result)||result<0)throw paymentError("支付金额无效",502,"PAYMENT_PROVIDER_RESPONSE_INVALID");return result;}
function currencyText(value:unknown):string{const currency=String(value??"").trim().toUpperCase();if(!/^[A-Z]{3}$/u.test(currency))throw paymentError("支付币种无效",502,"PAYMENT_PROVIDER_RESPONSE_INVALID");return currency;}
function canonical(value:unknown):unknown{if(Array.isArray(value))return value.map(canonical);if(!value||typeof value!=="object")return value;return Object.fromEntries(Object.entries(value).filter(([,item])=>item!==undefined).sort(([left],[right])=>left.localeCompare(right)).map(([key,item])=>[key,canonical(item)]));}

export function paymentError(message:string,statusCode=400,code="PAYMENT_INPUT_INVALID",retryable=false):Error{return Object.assign(new Error(message),{statusCode,code,retryable,expose:true});}
export function requirePaymentUuid(value:unknown,label="资源"):string{const result=String(value??"").trim().toLowerCase();if(!UUID.test(result))throw paymentError(`${label}标识无效`,400,"INVALID_RESOURCE_ID");return result;}
export function requirePaymentIdempotencyKey(value:unknown):string{return requirePaymentUuid(value,"幂等键");}
export function normalizePaymentIntent(value:unknown):PaymentIntentInput{return{provider:providerText(object(value).provider)};}
export function paymentFingerprint(value:unknown):string{return createHash("sha256").update(JSON.stringify(canonical(value))).digest("hex");}

function anomalyScope(value:unknown):PaymentAnomalyScope{const result=String(value??"all").trim().toLowerCase()||"all";if(result!=="all"&&!ANOMALY_OUTCOMES.includes(result as PaymentAnomalyOutcome))throw paymentError("支付异常筛选无效",400,"PAYMENT_ANOMALY_SCOPE_INVALID");return result as PaymentAnomalyScope;}
function anomalyScopeHash(scope:PaymentAnomalyScope):string{return createHash("sha256").update(`payment-anomaly:${scope}`).digest("hex").slice(0,24);}
export function normalizePaymentAnomalyLimit(value:unknown):number{if(value==null||value==="")return 20;const result=Number(value);if(!Number.isInteger(result)||result<1||result>50)throw paymentError("支付异常分页大小必须为 1 至 50",400,"PAYMENT_ANOMALY_LIMIT_INVALID");return result;}
export function normalizePaymentAnomalyWindowDays(value:unknown):number{if(value==null||value==="")return 30;const result=Number(value);if(!Number.isInteger(result)||result<1||result>90)throw paymentError("支付异常统计窗口必须为 1 至 90 天",400,"PAYMENT_ANOMALY_WINDOW_INVALID");return result;}
export function encodePaymentAnomalyCursor(at:string,id:string,scopeValue:unknown):string{const scope=anomalyScope(scopeValue),cursorAt=String(at??"").trim(),cursorId=requirePaymentUuid(id,"支付异常事件");if(cursorAt.length>80||!Number.isFinite(new Date(cursorAt).getTime()))throw paymentError("支付异常分页游标时间无效",400,"PAYMENT_ANOMALY_CURSOR_INVALID");return Buffer.from(JSON.stringify({v:1,at:cursorAt,id:cursorId,scope:anomalyScopeHash(scope)})).toString("base64url");}
export function decodePaymentAnomalyCursor(value:unknown,scopeValue:unknown):PaymentAnomalyCursor|null{if(value==null||value==="")return null;const scope=anomalyScope(scopeValue);try{const parsed=JSON.parse(Buffer.from(String(value),"base64url").toString("utf8")) as Record<string,unknown>,at=String(parsed.at??"").trim(),id=String(parsed.id??"").trim().toLowerCase();if(parsed.v!==1||parsed.scope!==anomalyScopeHash(scope)||at.length>80||!Number.isFinite(new Date(at).getTime())||!UUID.test(id))throw new Error("invalid");return{at,id};}catch{throw paymentError("支付异常分页游标无效或与当前筛选不匹配",400,"PAYMENT_ANOMALY_CURSOR_INVALID");}}
export function normalizePaymentAnomalyQuery(input:{readonly outcome:unknown;readonly cursor:unknown;readonly limit:unknown}):PaymentAnomalyQuery{const outcome=anomalyScope(input.outcome);return{outcome,cursor:decodePaymentAnomalyCursor(input.cursor,outcome),limit:normalizePaymentAnomalyLimit(input.limit)};}

function operationsProvider(value:unknown):string|null{const result=String(value??"").trim().toLowerCase();if(!result||result==="all")return null;if(!PROVIDER.test(result))throw paymentError("支付运营渠道筛选无效",400,"PAYMENT_OPERATIONS_PROVIDER_INVALID");return result;}
function operationsScopeHash(kind:"orphan"|"query_backlog",provider:string|null,staleMinutes?:number):string{return createHash("sha256").update(`payment-operations:${kind}:${provider??"all"}:${staleMinutes??"na"}`).digest("hex").slice(0,24);}
function operationsTimestamp(value:unknown,code:string):string{const result=String(value??"").trim();if(result.length>80||!Number.isFinite(new Date(result).getTime()))throw paymentError("支付运营分页游标时间无效",400,code);return result;}
function operationsLimit(value:unknown):number{if(value==null||value==="")return 20;const result=Number(value);if(!Number.isInteger(result)||result<1||result>50)throw paymentError("支付运营分页大小必须为 1 至 50",400,"PAYMENT_OPERATIONS_LIMIT_INVALID");return result;}
export function normalizePaymentQueryStaleMinutes(value:unknown):number{if(value==null||value==="")return 15;const result=Number(value);if(!Number.isInteger(result)||result<1||result>1_440)throw paymentError("支付查单积压阈值必须为 1 至 1440 分钟",400,"PAYMENT_QUERY_STALE_MINUTES_INVALID");return result;}
export function encodePaymentOrphanCursor(at:string,id:string,providerValue:unknown):string{const provider=operationsProvider(providerValue),cursorAt=operationsTimestamp(at,"PAYMENT_ORPHAN_CURSOR_INVALID"),cursorId=requirePaymentUuid(id,"孤儿支付事实");return Buffer.from(JSON.stringify({v:1,at:cursorAt,id:cursorId,scope:operationsScopeHash("orphan",provider)})).toString("base64url");}
export function decodePaymentOrphanCursor(value:unknown,providerValue:unknown):PaymentOrphanCursor|null{if(value==null||value==="")return null;const provider=operationsProvider(providerValue);try{const parsed=JSON.parse(Buffer.from(String(value),"base64url").toString("utf8")) as Record<string,unknown>,at=operationsTimestamp(parsed.at,"PAYMENT_ORPHAN_CURSOR_INVALID"),id=String(parsed.id??"").trim().toLowerCase();if(parsed.v!==1||parsed.scope!==operationsScopeHash("orphan",provider)||!UUID.test(id))throw new Error("invalid");return{at,id};}catch{throw paymentError("孤儿支付事实分页游标无效或与当前渠道不匹配",400,"PAYMENT_ORPHAN_CURSOR_INVALID");}}
export function normalizePaymentOrphanQuery(input:{readonly provider:unknown;readonly cursor:unknown;readonly limit:unknown}):PaymentOrphanQuery{const provider=operationsProvider(input.provider);return{provider,cursor:decodePaymentOrphanCursor(input.cursor,provider),limit:operationsLimit(input.limit)};}
export function encodePaymentQueryBacklogCursor(at:string,id:string,asOf:string,providerValue:unknown,staleMinutesValue:unknown):string{const provider=operationsProvider(providerValue),staleMinutes=normalizePaymentQueryStaleMinutes(staleMinutesValue),cursorAt=operationsTimestamp(at,"PAYMENT_QUERY_BACKLOG_CURSOR_INVALID"),cursorAsOf=operationsTimestamp(asOf,"PAYMENT_QUERY_BACKLOG_CURSOR_INVALID"),cursorId=requirePaymentUuid(id,"支付查单意图");return Buffer.from(JSON.stringify({v:1,at:cursorAt,id:cursorId,as_of:cursorAsOf,scope:operationsScopeHash("query_backlog",provider,staleMinutes)})).toString("base64url");}
export function decodePaymentQueryBacklogCursor(value:unknown,providerValue:unknown,staleMinutesValue:unknown):PaymentQueryBacklogCursor|null{if(value==null||value==="")return null;const provider=operationsProvider(providerValue),staleMinutes=normalizePaymentQueryStaleMinutes(staleMinutesValue);try{const parsed=JSON.parse(Buffer.from(String(value),"base64url").toString("utf8")) as Record<string,unknown>,at=operationsTimestamp(parsed.at,"PAYMENT_QUERY_BACKLOG_CURSOR_INVALID"),asOf=operationsTimestamp(parsed.as_of,"PAYMENT_QUERY_BACKLOG_CURSOR_INVALID"),id=String(parsed.id??"").trim().toLowerCase();if(parsed.v!==1||parsed.scope!==operationsScopeHash("query_backlog",provider,staleMinutes)||!UUID.test(id))throw new Error("invalid");return{at,id,asOf};}catch{throw paymentError("支付查单积压分页游标无效或与当前渠道、阈值不匹配",400,"PAYMENT_QUERY_BACKLOG_CURSOR_INVALID");}}
export function normalizePaymentQueryBacklogQuery(input:{readonly provider:unknown;readonly staleMinutes:unknown;readonly cursor:unknown;readonly limit:unknown}):PaymentQueryBacklogQuery{const provider=operationsProvider(input.provider),staleMinutes=normalizePaymentQueryStaleMinutes(input.staleMinutes);return{provider,staleMinutes,cursor:decodePaymentQueryBacklogCursor(input.cursor,provider,staleMinutes),limit:operationsLimit(input.limit)};}

function queryJobScope(value:unknown):PaymentQueryJobScope{const result=String(value??"active").trim().toLowerCase()||"active";if(!["active","scheduled","leased","retry_wait","completed","dead_letter","all"].includes(result))throw paymentError("支付查单任务状态筛选无效",400,"PAYMENT_QUERY_JOB_SCOPE_INVALID");return result as PaymentQueryJobScope;}
function queryJobScopeHash(status:PaymentQueryJobScope,provider:string|null):string{return createHash("sha256").update(`payment-query-job:${status}:${provider??"all"}`).digest("hex").slice(0,24);}
export function encodePaymentQueryJobCursor(at:string,id:string,statusValue:unknown,providerValue:unknown):string{const status=queryJobScope(statusValue),provider=operationsProvider(providerValue),cursorAt=operationsTimestamp(at,"PAYMENT_QUERY_JOB_CURSOR_INVALID"),cursorId=requirePaymentUuid(id,"支付查单任务");return Buffer.from(JSON.stringify({v:1,at:cursorAt,id:cursorId,scope:queryJobScopeHash(status,provider)})).toString("base64url");}
export function decodePaymentQueryJobCursor(value:unknown,statusValue:unknown,providerValue:unknown):PaymentQueryJobCursor|null{if(value==null||value==="")return null;const status=queryJobScope(statusValue),provider=operationsProvider(providerValue);try{const parsed=JSON.parse(Buffer.from(String(value),"base64url").toString("utf8")) as Record<string,unknown>,at=operationsTimestamp(parsed.at,"PAYMENT_QUERY_JOB_CURSOR_INVALID"),id=String(parsed.id??"").trim().toLowerCase();if(parsed.v!==1||parsed.scope!==queryJobScopeHash(status,provider)||!UUID.test(id))throw new Error("invalid");return{at,id};}catch{throw paymentError("支付查单任务分页游标无效或与当前状态、渠道不匹配",400,"PAYMENT_QUERY_JOB_CURSOR_INVALID");}}
export function normalizePaymentQueryJobQuery(input:{readonly status:unknown;readonly provider:unknown;readonly cursor:unknown;readonly limit:unknown}):PaymentQueryJobQuery{const status=queryJobScope(input.status),provider=operationsProvider(input.provider);return{status,provider,cursor:decodePaymentQueryJobCursor(input.cursor,status,provider),limit:operationsLimit(input.limit)};}

export function normalizePaymentQueryWorkerId(value:unknown):string{const result=String(value??"").trim();if(!/^[a-zA-Z0-9][a-zA-Z0-9._:-]{0,127}$/u.test(result))throw paymentError("支付查单 Worker 标识无效",500,"PAYMENT_QUERY_WORKER_ID_INVALID");return result;}
export function normalizePaymentQueryLeaseSeconds(value:unknown):number{const result=Number(value);if(!Number.isInteger(result)||result<5||result>300)throw paymentError("支付查单租约必须为 5 至 300 秒",500,"PAYMENT_QUERY_LEASE_INVALID");return result;}

export function normalizeProviderIntentResult(value:unknown,expected:ProviderIntentRequest):ProviderIntentResult{
  const source=object(value),provider=providerText(source.provider);
  if(provider!==expected.provider)throw paymentError("支付渠道响应与请求不一致",502,"PAYMENT_PROVIDER_RESPONSE_MISMATCH");
  return{provider,providerPaymentId:providerReference(source.providerPaymentId,"支付渠道流水"),clientAction:boundedObject(source.clientAction,"客户端支付参数"),expiresAt:dateText(source.expiresAt,"支付参数有效期",true)};
}

export function normalizeVerifiedPaymentFact(value:unknown,expectedProvider?:string):VerifiedPaymentFact{
  const source=object(value),provider=providerText(source.provider);
  if(expectedProvider&&provider!==providerText(expectedProvider))throw paymentError("支付事实渠道不一致",502,"PAYMENT_PROVIDER_RESPONSE_MISMATCH");
  const status=String(source.status??"") as PaymentFactStatus;if(!["pending","succeeded","failed"].includes(status))throw paymentError("支付事实状态无效",502,"PAYMENT_PROVIDER_RESPONSE_INVALID");
  const verificationMethod=String(source.verificationMethod??"") as PaymentVerificationMethod;if(!["webhook_signature","provider_query"].includes(verificationMethod))throw paymentError("支付事实验证方式无效",502,"PAYMENT_PROVIDER_RESPONSE_INVALID");
  const signatureVerified=source.signatureVerified===true;if(verificationMethod==="webhook_signature"&&!signatureVerified)throw paymentError("支付回调未通过签名验证",401,"PAYMENT_WEBHOOK_SIGNATURE_INVALID");
  const payloadHash=String(source.payloadHash??"").trim().toLowerCase();if(!HASH.test(payloadHash))throw paymentError("支付事实摘要无效",502,"PAYMENT_PROVIDER_RESPONSE_INVALID");
  const failureCode=source.failureCode==null?null:providerReference(source.failureCode,"支付失败代码");
  return{provider,providerPaymentId:providerReference(source.providerPaymentId,"支付渠道流水"),providerEventId:providerReference(source.providerEventId,"支付事件"),status,amountMinor:amountMinor(source.amountMinor),currency:currencyText(source.currency),occurredAt:dateText(source.occurredAt,"支付事实时间")!,payloadHash,verificationMethod,signatureVerified,failureCode,metadata:boundedObject(source.metadata,"支付事实元数据",8_000)};
}

export function paymentGatewayError(error:unknown):Error{
  if(error instanceof Error&&"code" in error&&"statusCode" in error)return error;
  return paymentError(error instanceof Error?error.message:"支付渠道请求失败",502,"PAYMENT_PROVIDER_REQUEST_FAILED",true);
}
