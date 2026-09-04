import type { MobileApiClient } from "../../platform/network/apiClient.ts";
import { MobileApiError } from "../../platform/network/apiError.ts";
import { decodeAiDesignSession } from "./aiDecoder.ts";
import { assertAiMutationReceipt } from "./aiMutationReceipt.ts";
import type { AiDesignSession, AiDesignStrategiesInput } from "./aiTypes.ts";

const UUID=/^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/iu;
function configurationError(code:string,message:string):MobileApiError{return new MobileApiError({kind:"configuration",code,message});}
function protocolError(code:string,message:string,traceId:string|null):MobileApiError{return new MobileApiError({kind:"protocol",code,message,traceId});}
function uuid(value:string,label:string):string{const normalized=value.trim().toLowerCase();if(!UUID.test(normalized))throw configurationError("AI_ID_INVALID",`${label}无效。`);return normalized;}
function validStrategies(values:readonly Readonly<Record<string,unknown>>[]):boolean{const ids=values.map(value=>String(value.id||""));return values.length===3&&ids.every(Boolean)&&new Set(ids).size===ids.length;}
function verifyStrategiesSession(session:AiDesignSession,sessionId:string,expectedVersion:number,code:string,traceId:string|null):AiDesignSession{if(session.id!==sessionId||session.version!==expectedVersion+1||session.status!=="active"||session.stage!=="strategy_generation"||!validStrategies(session.strategies)||Object.keys(session.finalDesign).length!==0||session.generationJob!==null)throw protocolError(code,"设计策略未绑定当前会话版本或完整策略集合。",traceId);return session;}

export async function mutateDesignStrategies(client:MobileApiClient,sessionIdInput:string,input:AiDesignStrategiesInput,idempotencyKeyInput:string):Promise<AiDesignSession>{
  const sessionId=uuid(sessionIdInput,"设计会话"),idempotencyKey=uuid(idempotencyKeyInput,"设计策略幂等键");if(!Number.isSafeInteger(input.expectedVersion)||input.expectedVersion<1)throw configurationError("AI_DESIGN_SESSION_VERSION_INVALID","设计会话版本无效，请重新读取后再生成策略。");const expectedVersion=input.expectedVersion;
  const response=await client.requestWithMetadata<unknown>(`/api/ai/design/sessions/${encodeURIComponent(sessionId)}/strategies`,{method:"POST",auth:"required",idempotencyKey,body:{expected_version:expectedVersion,idempotency_key:idempotencyKey}});assertAiMutationReceipt(response,idempotencyKey,{code:"AI_DESIGN_STRATEGIES_IDEMPOTENCY_RECEIPT_INVALID",message:"设计策略生成缺少可验证的幂等回执，当前结果尚未确认。",freshStatus:200});
  const receipt=verifyStrategiesSession(decodeAiDesignSession(response.data),sessionId,expectedVersion,"AI_DESIGN_STRATEGIES_RECEIPT_INVALID",response.traceId),authority=verifyStrategiesSession(decodeAiDesignSession(await client.request<unknown>(`/api/ai/design/sessions/${encodeURIComponent(sessionId)}`,{auth:"required"})),sessionId,expectedVersion,"AI_DESIGN_STRATEGIES_AUTHORITY_MISMATCH",response.traceId);
  if(JSON.stringify(authority.intent)!==JSON.stringify(receipt.intent)||JSON.stringify(authority.strategies)!==JSON.stringify(receipt.strategies))throw protocolError("AI_DESIGN_STRATEGIES_AUTHORITY_MISMATCH","设计策略权威状态与写入回执不一致，请保留当前意图并重试读取。",response.traceId);return authority;
}
