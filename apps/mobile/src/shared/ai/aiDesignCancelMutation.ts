import type { MobileApiClient } from "../../platform/network/apiClient.ts";
import { MobileApiError } from "../../platform/network/apiError.ts";
import { decodeAiDesignSession } from "./aiDecoder.ts";
import { assertAiMutationReceipt } from "./aiMutationReceipt.ts";
import type { AiDesignCancelInput, AiDesignSession, AiGenerationJob } from "./aiTypes.ts";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/iu;

function invalidId(value: string, label: string): string {
  const normalized = value.trim().toLowerCase();
  if (!UUID.test(normalized)) throw new MobileApiError({ kind: "configuration", code: "AI_ID_INVALID", message: `${label}无效。` });
  return normalized;
}

function protocolError(code: string, message: string, traceId: string | null): MobileApiError {
  return new MobileApiError({ kind: "protocol", code, message, traceId });
}

function verifyLive(job: AiGenerationJob, allowDemoMode: boolean): void {
  if (!allowDemoMode && job.mode === "demo") throw new MobileApiError({ kind: "server", code: "AI_PROVIDER_DEMO_MODE_FORBIDDEN", message: "真实 AI Provider 尚未配置，当前构建不能使用 Demo 结果。", status: 503, retryable: false });
}

function verifyCancellation(
  session: AiDesignSession,
  sessionId: string,
  generationId: string,
  expectedVersion: number,
  allowDemoMode: boolean,
  code: string,
  traceId: string | null,
): AiDesignSession {
  const job = session.generationJob;
  const terminal = job?.status === "cancelled";
  if (
    session.id !== sessionId
    || session.version !== expectedVersion + 1
    || job === null
    || job.id !== generationId
    || (!terminal && job.status !== "cancelling")
    || session.finalDesign.status !== (terminal ? "cancelled" : "cancelling")
    || session.finalDesign.cancelledGenerationId !== generationId
    || (terminal ? session.finalDesign.activeGenerationId != null : session.finalDesign.activeGenerationId !== generationId)
  ) {
    throw protocolError(code, "设计取消未绑定当前会话、任务或状态。", traceId);
  }
  verifyLive(job, allowDemoMode);
  return session;
}

export async function mutateDesignCancel(
  client: MobileApiClient,
  sessionIdInput: string,
  input: AiDesignCancelInput,
  idempotencyKeyInput: string,
  allowDemoMode: boolean,
): Promise<AiDesignSession> {
  const sessionId = invalidId(sessionIdInput, "设计会话");
  const generationId = invalidId(input.generationId, "设计生成任务");
  const idempotencyKey = invalidId(idempotencyKeyInput, "设计取消幂等键");
  if (!Number.isSafeInteger(input.expectedVersion) || input.expectedVersion < 1) throw new MobileApiError({ kind: "configuration", code: "AI_DESIGN_SESSION_VERSION_INVALID", message: "设计会话版本无效，请重新读取后再取消。" });
  const expectedVersion = input.expectedVersion;
  const response = await client.requestWithMetadata<unknown>(
    `/api/ai/design/sessions/${encodeURIComponent(sessionId)}/cancel`,
    { method: "POST", auth: "required", idempotencyKey, body: { generationId, expected_version: expectedVersion, idempotency_key: idempotencyKey } },
  );
  assertAiMutationReceipt(response, idempotencyKey, { code: "AI_DESIGN_CANCEL_IDEMPOTENCY_RECEIPT_INVALID", message: "设计取消缺少可验证的幂等回执，当前结果尚未确认。", freshStatus: 200 });
  const receipt = verifyCancellation(decodeAiDesignSession(response.data), sessionId, generationId, expectedVersion, allowDemoMode, "AI_DESIGN_CANCEL_RECEIPT_INVALID", response.traceId);
  const authority = verifyCancellation(
    decodeAiDesignSession(await client.request<unknown>(`/api/ai/design/sessions/${encodeURIComponent(sessionId)}`, { auth: "required" })),
    sessionId,
    generationId,
    expectedVersion,
    allowDemoMode,
    "AI_DESIGN_CANCEL_AUTHORITY_MISMATCH",
    response.traceId,
  );
  const receiptJob = receipt.generationJob;
  const authorityJob = authority.generationJob;
  if (receiptJob === null || authorityJob === null || authorityJob.id !== receiptJob.id || authorityJob.status !== receiptJob.status || authorityJob.mode !== receiptJob.mode || authorityJob.model !== receiptJob.model || authorityJob.billing.estimatedCredits !== receiptJob.billing.estimatedCredits || authorityJob.billing.priceVersion !== receiptJob.billing.priceVersion) throw protocolError("AI_DESIGN_CANCEL_AUTHORITY_MISMATCH", "设计取消权威状态与写入回执不一致，请保留当前意图并重试读取。", response.traceId);
  return authority;
}
