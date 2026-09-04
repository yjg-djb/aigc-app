import type { MobileApiClient } from "../../platform/network/apiClient.ts";
import { MobileApiError } from "../../platform/network/apiError.ts";
import { decodeAiDesignSession } from "./aiDecoder.ts";
import { assertAiMutationReceipt } from "./aiMutationReceipt.ts";
import type { AiDesignResetInput, AiDesignSession } from "./aiTypes.ts";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/iu;

function uuid(value: string, label: string): string {
  const normalized = value.trim().toLowerCase();
  if (!UUID.test(normalized)) throw new MobileApiError({ kind: "configuration", code: "AI_ID_INVALID", message: `${label}无效。` });
  return normalized;
}

function protocolError(code: string, message: string, traceId: string | null): MobileApiError {
  return new MobileApiError({ kind: "protocol", code, message, traceId });
}

function verifyResetSession(session: AiDesignSession, sessionId: string, expectedVersion: number, code: string, traceId: string | null): AiDesignSession {
  if (session.id !== sessionId || session.version !== expectedVersion + 1 || session.status !== "active" || session.stage !== "strategy_generation" || Object.keys(session.finalDesign).length !== 0 || session.generationJob !== null) throw protocolError(code, "设计重置未恢复到当前会话的策略阶段。", traceId);
  return session;
}

export async function mutateDesignReset(client: MobileApiClient, sessionIdInput: string, input: AiDesignResetInput, idempotencyKeyInput: string): Promise<AiDesignSession> {
  const sessionId=uuid(sessionIdInput,"设计会话"),generationId=input.generationId===null?null:uuid(input.generationId,"设计重置目标"),idempotencyKey=uuid(idempotencyKeyInput,"设计重置幂等键");
  if(!Number.isSafeInteger(input.expectedVersion)||input.expectedVersion<1)throw new MobileApiError({kind:"configuration",code:"AI_DESIGN_SESSION_VERSION_INVALID",message:"设计会话版本无效，请重新读取后再重置。"});
  const expectedVersion=input.expectedVersion,response=await client.requestWithMetadata<unknown>(`/api/ai/design/sessions/${encodeURIComponent(sessionId)}/reset`,{method:"POST",auth:"required",idempotencyKey,body:{generationId,expected_version:expectedVersion,idempotency_key:idempotencyKey}});
  assertAiMutationReceipt(response,idempotencyKey,{code:"AI_DESIGN_RESET_IDEMPOTENCY_RECEIPT_INVALID",message:"设计重置缺少可验证的幂等回执，当前结果尚未确认。",freshStatus:200});
  if(response.data===null||typeof response.data!=="object"||Array.isArray(response.data))throw protocolError("AI_DESIGN_RESET_RECEIPT_INVALID","设计重置回执格式无效。",response.traceId);
  const raw=response.data as Readonly<Record<string,unknown>>,receiptTarget=raw.resetFromGenerationId??null,receiptStatus=raw.resetFromGenerationStatus;if(receiptTarget!==generationId||(generationId===null?receiptStatus!==null:!['completed','failed','cancelled'].includes(String(receiptStatus))))throw protocolError("AI_DESIGN_RESET_RECEIPT_TARGET_MISMATCH","设计重置回执未绑定调用方观察到的终态任务。",response.traceId);
  verifyResetSession(decodeAiDesignSession(raw),sessionId,expectedVersion,"AI_DESIGN_RESET_RECEIPT_INVALID",response.traceId);
  return verifyResetSession(decodeAiDesignSession(await client.request<unknown>(`/api/ai/design/sessions/${encodeURIComponent(sessionId)}`,{auth:"required"})),sessionId,expectedVersion,"AI_DESIGN_RESET_AUTHORITY_MISMATCH",response.traceId);
}
