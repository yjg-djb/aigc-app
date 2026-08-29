import { createHash } from "node:crypto";

import type { IdentityPrincipal } from "./account.ts";
import type { OrderStatus,PaymentStatus } from "./commerce.ts";

export type PaymentAttemptStatus="pending"|"succeeded"|"failed"|"partially_refunded"|"refunded";
export type PaymentFactStatus="pending"|"succeeded"|"failed";
export type PaymentVerificationMethod="webhook_signature"|"provider_query";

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
}

const UUID=/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/iu;
const PROVIDER=/^[a-z0-9][a-z0-9_-]{0,39}$/u;
const HASH=/^[a-f0-9]{64}$/u;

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
