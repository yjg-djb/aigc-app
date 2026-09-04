import type { MobileApiClient } from "../../platform/network/apiClient.ts";
import { MobileApiError } from "../../platform/network/apiError.ts";
import { decodeAiDisplaySession } from "./aiDecoder.ts";
import { assertAiMutationReceipt } from "./aiMutationReceipt.ts";
import type { AiDisplaySession, AiGenerationJob } from "./aiTypes.ts";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/iu;
const ANGLES = ["front", "side", "back"] as const;

function configurationError(code: string, message: string): MobileApiError {
  return new MobileApiError({ kind: "configuration", code, message });
}

function uuid(value: string, label: string): string {
  const normalized = value.trim().toLowerCase();
  if (!UUID.test(normalized)) throw configurationError("AI_ID_INVALID", `${label}无效。`);
  return normalized;
}

function protocolError(code: string, message: string, traceId: string | null): MobileApiError {
  return new MobileApiError({ kind: "protocol", code, message, traceId });
}

function verifyLive(job: AiGenerationJob, allowDemoMode: boolean): void {
  if (!allowDemoMode && job.mode === "demo") throw new MobileApiError({ kind: "server", code: "AI_PROVIDER_DEMO_MODE_FORBIDDEN", message: "真实 AI Provider 尚未配置，当前构建不能使用 Demo 结果。", status: 503, retryable: false });
}

function verifiedCancellation(session: AiDisplaySession, sessionId: string, expectedVersion: number, allowDemoMode: boolean, code: string, traceId: string | null): AiDisplaySession {
  const valid = session.id === sessionId && session.version === expectedVersion + 1 && session.status === "cancelled" && ANGLES.every(angle => {
    const generationId = session.generationIds[angle], job = session.angles[angle];
    if (!generationId) return job === null || job === undefined;
    if (!job || job.id !== generationId || !["succeeded", "failed", "cancelling", "cancelled"].includes(job.status)) return false;
    verifyLive(job, allowDemoMode);
    return true;
  });
  if (!valid) throw protocolError(code, "AI 展示取消未绑定当前会话版本和全部角度任务。", traceId);
  return session;
}

function sameCancellation(receipt: AiDisplaySession, authority: AiDisplaySession): boolean {
  return ANGLES.every(angle => {
    if (receipt.generationIds[angle] !== authority.generationIds[angle]) return false;
    const left = receipt.angles[angle], right = authority.angles[angle];
    if (!left && !right) return true;
    return Boolean(left && right
      && left.id === right.id
      && left.mode === right.mode
      && left.model === right.model
      && left.billing.estimatedCredits === right.billing.estimatedCredits
      && left.billing.priceVersion === right.billing.priceVersion
      && (left.status === right.status || left.status === "cancelling" && right.status === "cancelled"));
  });
}

export async function mutateDisplayCancel(client: MobileApiClient, sessionIdInput: string, expectedVersion: number, idempotencyKeyInput: string, allowDemoMode: boolean): Promise<AiDisplaySession> {
  const sessionId = uuid(sessionIdInput, "展示会话"), idempotencyKey = uuid(idempotencyKeyInput, "展示取消幂等键");
  if (!Number.isSafeInteger(expectedVersion) || expectedVersion < 1) throw configurationError("AI_DISPLAY_SESSION_VERSION_INVALID", "展示会话版本无效，请重新读取后再取消。");
  const response = await client.requestWithMetadata<unknown>(
    `/api/ai/display/sessions/${encodeURIComponent(sessionId)}/cancel`,
    { method: "POST", auth: "required", idempotencyKey, body: { expected_version: expectedVersion, idempotency_key: idempotencyKey } },
  );
  assertAiMutationReceipt(response, idempotencyKey, { code: "AI_DISPLAY_CANCEL_IDEMPOTENCY_RECEIPT_INVALID", message: "AI 展示取消缺少可验证的幂等回执，当前结果尚未确认。", freshStatus: 200 });
  const receipt = verifiedCancellation(decodeAiDisplaySession(response.data), sessionId, expectedVersion, allowDemoMode, "AI_DISPLAY_CANCEL_RECEIPT_TARGET_MISMATCH", response.traceId);
  const authority = verifiedCancellation(decodeAiDisplaySession(await client.request<unknown>(`/api/ai/display/sessions/${encodeURIComponent(sessionId)}`, { auth: "required" })), sessionId, expectedVersion, allowDemoMode, "AI_DISPLAY_CANCEL_AUTHORITY_MISMATCH", response.traceId);
  if (!sameCancellation(receipt, authority)) throw protocolError("AI_DISPLAY_CANCEL_AUTHORITY_MISMATCH", "AI 展示取消权威状态与写入回执不一致，请保留当前意图并重试读取。", response.traceId);
  return authority;
}
