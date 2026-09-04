import type { MobileApiClient } from "../../platform/network/apiClient.ts";
import { MobileApiError } from "../../platform/network/apiError.ts";
import { decodeAiGenerationJob } from "./aiDecoder.ts";
import { assertAiMutationReceipt } from "./aiMutationReceipt.ts";
import type { AiGenerationJob } from "./aiTypes.ts";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/iu;
type CancellationStatus = "queued" | "running";

function configurationError(code: string, message: string): MobileApiError {
  return new MobileApiError({ kind: "configuration", code, message });
}

function protocolError(code: string, message: string, traceId: string | null): MobileApiError {
  return new MobileApiError({ kind: "protocol", code, message, traceId });
}

function uuid(value: string, label: string): string {
  const normalized = value.trim().toLowerCase();
  if (!UUID.test(normalized)) throw configurationError("AI_ID_INVALID", `${label}无效。`);
  return normalized;
}

function verifyLive(job: AiGenerationJob, allowDemoMode: boolean): void {
  if (!allowDemoMode && job.mode === "demo") throw new MobileApiError({ kind: "server", code: "AI_PROVIDER_DEMO_MODE_FORBIDDEN", message: "真实 AI Provider 尚未配置，当前构建不能使用 Demo 结果。", status: 503, retryable: false });
}

function sameAuthority(receipt: AiGenerationJob, authority: AiGenerationJob): boolean {
  return receipt.id === authority.id
    && receipt.attemptCount === authority.attemptCount
    && receipt.mode === authority.mode
    && receipt.model === authority.model
    && receipt.billing.estimatedCredits === authority.billing.estimatedCredits
    && receipt.billing.priceVersion === authority.billing.priceVersion
    && (receipt.status === authority.status || receipt.status === "cancelling" && authority.status === "cancelled");
}

export async function mutateGenerationCancel(client: MobileApiClient, generationIdInput: string, expectedStatus: CancellationStatus, expectedAttemptCount: number, idempotencyKeyInput: string, allowDemoMode: boolean): Promise<AiGenerationJob> {
  const generationId = uuid(generationIdInput, "生成任务"), idempotencyKey = uuid(idempotencyKeyInput, "生成取消幂等键");
  if (expectedStatus !== "queued" && expectedStatus !== "running") throw configurationError("AI_GENERATION_CANCEL_STATUS_INVALID", "生成任务状态无效，请重新读取后再取消。");
  if (!Number.isSafeInteger(expectedAttemptCount) || expectedAttemptCount < 0 || expectedAttemptCount > 3) throw configurationError("AI_GENERATION_CANCEL_ATTEMPT_INVALID", "生成任务代次无效，请重新读取后再取消。");
  const wireStatus = expectedStatus === "running" ? "processing" : "queued", expectedResult = expectedStatus === "running" ? "cancelling" : "cancelled";
  const response = await client.requestWithMetadata<unknown>(
    `/api/ai/generations/${encodeURIComponent(generationId)}/cancel`,
    { method: "POST", auth: "required", idempotencyKey, body: { expected_status: wireStatus, expected_attempt_count: expectedAttemptCount, idempotency_key: idempotencyKey } },
  );
  assertAiMutationReceipt(response, idempotencyKey, { code: "AI_GENERATION_CANCEL_IDEMPOTENCY_RECEIPT_INVALID", message: "AI 生成取消缺少可验证的幂等回执，当前结果尚未确认。", freshStatus: 200 });
  const receipt = decodeAiGenerationJob(response.data);
  verifyLive(receipt, allowDemoMode);
  if (receipt.id !== generationId || receipt.attemptCount !== expectedAttemptCount || receipt.status !== expectedResult) throw protocolError("AI_GENERATION_CANCEL_RECEIPT_TARGET_MISMATCH", "AI 生成取消回执未绑定当前任务状态和代次。", response.traceId);
  const authority = decodeAiGenerationJob(await client.request<unknown>(`/api/ai/generations/${encodeURIComponent(generationId)}`, { auth: "required" }));
  verifyLive(authority, allowDemoMode);
  if (!sameAuthority(receipt, authority)) throw protocolError("AI_GENERATION_CANCEL_AUTHORITY_MISMATCH", "AI 生成取消权威状态与写入回执不一致，请保留当前意图并重试读取。", response.traceId);
  return authority;
}
