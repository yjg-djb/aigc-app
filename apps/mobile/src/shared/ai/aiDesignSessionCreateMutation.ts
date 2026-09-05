import type { MobileApiClient } from "../../platform/network/apiClient.ts";
import { MobileApiError } from "../../platform/network/apiError.ts";
import { decodeAiDesignSession } from "./aiDecoder.ts";
import { assertAiMutationReceipt } from "./aiMutationReceipt.ts";
import type { AiDesignSession, AiDesignSessionInput } from "./aiTypes.ts";

const UUID=/^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/iu;
function configurationError(code:string,message:string):MobileApiError{return new MobileApiError({kind:"configuration",code,message});}
function protocolError(code:string,message:string,traceId:string|null):MobileApiError{return new MobileApiError({kind:"protocol",code,message,traceId});}
function uuid(value:string):string{const normalized=value.trim().toLowerCase();if(!UUID.test(normalized))throw configurationError("AI_ID_INVALID","设计会话创建幂等键无效。");return normalized;}
function text(value:unknown,label:string,maximum:number):string{const normalized=typeof value==="string"?value.trim():"";if(!normalized||normalized.length>maximum)throw configurationError("AI_INPUT_INVALID",`${label}不能为空且不能超过 ${maximum} 个字符。`);return normalized;}
function record(value:unknown,label:string):Readonly<Record<string,unknown>>{if(!value||typeof value!=="object"||Array.isArray(value))throw configurationError("AI_INPUT_INVALID",`${label}格式无效。`);return value as Readonly<Record<string,unknown>>;}
function canonical(value:unknown):unknown{if(Array.isArray(value))return value.map(canonical);if(!value||typeof value!=="object")return value;const source=value as Readonly<Record<string,unknown>>;return Object.fromEntries(Object.keys(source).sort().filter(key=>source[key]!==undefined).map(key=>[key,canonical(source[key])]));}
function sameJson(left:unknown,right:unknown):boolean{return JSON.stringify(canonical(left))===JSON.stringify(canonical(right));}
export function normalizeAiDesignSessionInput(input:AiDesignSessionInput):Required<AiDesignSessionInput>{
  const source=record(input,"设计会话"),templateSource=record(source.template,"设计模板"),manufacturingProfile=source.manufacturingProfile===undefined?{}:record(source.manufacturingProfile,"制造约束"),prompt=templateSource.prompt;
  const template={...templateSource,title:text(templateSource.title,"作品名称",160),productType:text(templateSource.productType,"产品类型",120),...(prompt===undefined?{}:{prompt:text(prompt,"设计要求",5000)})};
  let serialized:string;try{serialized=JSON.stringify({template,manufacturingProfile});}catch{throw configurationError("AI_INPUT_INVALID","设计会话无法序列化。");}
  if(/data:(?:image|video|audio)\//iu.test(serialized))throw configurationError("AI_EMBEDDED_MEDIA_FORBIDDEN","设计会话不能包含 Base64 媒体，请使用服务端素材引用。");if(serialized.length>256*1024)throw configurationError("AI_INPUT_TOO_LARGE","设计会话输入过大，请改用服务端素材引用。");return{template,manufacturingProfile};
}
function verifyInput(session:AiDesignSession,input:Required<AiDesignSessionInput>,fresh:boolean,code:string,traceId:string|null):AiDesignSession{if(!UUID.test(session.id)||!sameJson(session.template,input.template)||!sameJson(session.manufacturingProfile,input.manufacturingProfile)||fresh&&(session.version!==1||session.status!=="active"||session.stage!=="intent"||Object.keys(session.intent).length!==0||session.strategies.length!==0||Object.keys(session.finalDesign).length!==0||session.generationJob!==null))throw protocolError(code,"设计会话创建结果未绑定当前输入或合法初始状态。",traceId);return session;}

export async function mutateDesignSessionCreate(client:MobileApiClient,inputValue:AiDesignSessionInput,idempotencyKeyValue:string):Promise<AiDesignSession>{
  const idempotencyKey=uuid(idempotencyKeyValue),input=normalizeAiDesignSessionInput(inputValue),response=await client.requestWithMetadata<unknown>("/api/ai/design/sessions",{method:"POST",auth:"required",idempotencyKey,body:{...input,idempotency_key:idempotencyKey}}),replayed=assertAiMutationReceipt(response,idempotencyKey,{code:"AI_DESIGN_SESSION_CREATE_IDEMPOTENCY_RECEIPT_INVALID",message:"设计会话创建缺少可验证的幂等回执，当前结果尚未确认。",freshStatus:201});
  const receipt=verifyInput(decodeAiDesignSession(response.data),input,!replayed,"AI_DESIGN_SESSION_CREATE_RECEIPT_INVALID",response.traceId),authority=verifyInput(decodeAiDesignSession(await client.request<unknown>(`/api/ai/design/sessions/${encodeURIComponent(receipt.id)}`,{auth:"required"})),input,false,"AI_DESIGN_SESSION_CREATE_AUTHORITY_MISMATCH",response.traceId);
  if(!sameJson(authority,receipt))throw protocolError("AI_DESIGN_SESSION_CREATE_AUTHORITY_MISMATCH","设计会话权威状态与创建回执不一致，请保留当前意图并重试读取。",response.traceId);return authority;
}

/** Read the original creation receipt and its current owned session without replaying a POST. */
export async function readDesignSessionCreation(client:MobileApiClient,inputValue:AiDesignSessionInput,idempotencyKeyValue:string):Promise<AiDesignSession>{
  const idempotencyKey=uuid(idempotencyKeyValue),input=normalizeAiDesignSessionInput(inputValue);
  const response=await client.requestWithMetadata<unknown>(`/api/ai/design/sessions/by-idempotency/${encodeURIComponent(idempotencyKey)}`,{auth:"required"});
  const data=response.data;
  if(response.status!==200||!response.requestId||!data||typeof data!=="object"||Array.isArray(data)
    ||!("idempotencyKey" in data)||data.idempotencyKey!==idempotencyKey||!("session" in data)){
    throw protocolError("AI_DESIGN_CREATE_LOOKUP_INVALID","原保存请求的查询结果无法核对，请保留当前请求。",response.traceId);
  }
  return verifyInput(decodeAiDesignSession(data.session),input,false,"AI_DESIGN_CREATE_LOOKUP_INPUT_MISMATCH",response.traceId);
}
