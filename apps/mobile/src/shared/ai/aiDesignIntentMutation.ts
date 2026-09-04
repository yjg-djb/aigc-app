import type { MobileApiClient } from "../../platform/network/apiClient.ts";
import { MobileApiError } from "../../platform/network/apiError.ts";
import { decodeAiDesignSession } from "./aiDecoder.ts";
import { assertAiMutationReceipt } from "./aiMutationReceipt.ts";
import type { AiDesignIntentInput, AiDesignSession } from "./aiTypes.ts";

const UUID=/^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/iu;
function configurationError(code:string,message:string):MobileApiError{return new MobileApiError({kind:"configuration",code,message});}
function protocolError(code:string,message:string,traceId:string|null):MobileApiError{return new MobileApiError({kind:"protocol",code,message,traceId});}
function uuid(value:string,label:string):string{const normalized=value.trim().toLowerCase();if(!UUID.test(normalized))throw configurationError("AI_ID_INVALID",`${label}无效。`);return normalized;}
function sameIntent(left:Readonly<Record<string,unknown>>,right:Readonly<Record<string,unknown>>):boolean{return JSON.stringify(left)===JSON.stringify(right);}
function verifyIntentSession(session:AiDesignSession,sessionId:string,expectedVersion:number,intent:Readonly<Record<string,unknown>>,code:string,traceId:string|null):AiDesignSession{if(session.id!==sessionId||session.version!==expectedVersion+1||session.status!=="active"||session.stage!=="strategy_generation"||session.strategies.length!==0||Object.keys(session.finalDesign).length!==0||session.generationJob!==null||!sameIntent(session.intent,intent))throw protocolError(code,"设计意图未绑定当前会话版本、输入或清空后的派生状态。",traceId);return session;}

export async function mutateDesignIntent(client:MobileApiClient,sessionIdInput:string,input:AiDesignIntentInput,idempotencyKeyInput:string):Promise<AiDesignSession>{
  const sessionId=uuid(sessionIdInput,"设计会话"),idempotencyKey=uuid(idempotencyKeyInput,"设计意图幂等键"),prompt=String(input.prompt).slice(0,5000),history=Array.isArray(input.history)?input.history.slice(-10):[];if(!Number.isSafeInteger(input.expectedVersion)||input.expectedVersion<1)throw configurationError("AI_DESIGN_SESSION_VERSION_INVALID","设计会话版本无效，请重新读取后再更新意图。");
  const expectedVersion=input.expectedVersion,response=await client.requestWithMetadata<unknown>(`/api/ai/design/sessions/${encodeURIComponent(sessionId)}/intent`,{method:"POST",auth:"required",idempotencyKey,body:{prompt,history,expected_version:expectedVersion,idempotency_key:idempotencyKey}});assertAiMutationReceipt(response,idempotencyKey,{code:"AI_DESIGN_INTENT_IDEMPOTENCY_RECEIPT_INVALID",message:"设计意图更新缺少可验证的幂等回执，当前结果尚未确认。",freshStatus:200});
  const receipt=decodeAiDesignSession(response.data),receiptIntent=receipt.intent;if(receiptIntent.prompt!==prompt||JSON.stringify(receiptIntent.history)!==JSON.stringify(history)||typeof receiptIntent.updatedAt!=="string"||!Number.isFinite(Date.parse(receiptIntent.updatedAt)))throw protocolError("AI_DESIGN_INTENT_RECEIPT_INVALID","设计意图回执未绑定当前输入。",response.traceId);verifyIntentSession(receipt,sessionId,expectedVersion,receiptIntent,"AI_DESIGN_INTENT_RECEIPT_INVALID",response.traceId);
  return verifyIntentSession(decodeAiDesignSession(await client.request<unknown>(`/api/ai/design/sessions/${encodeURIComponent(sessionId)}`,{auth:"required"})),sessionId,expectedVersion,receiptIntent,"AI_DESIGN_INTENT_AUTHORITY_MISMATCH",response.traceId);
}
