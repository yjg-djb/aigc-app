import type { MobileApiClient } from "../../platform/network/apiClient.ts";
import { MobileApiError } from "../../platform/network/apiError.ts";
import { decodeAiDesignSession } from "./aiDecoder.ts";
import { assertAiMutationReceipt } from "./aiMutationReceipt.ts";
import type { AiDesignApplyInput, AiDesignSession, AiGenerationJob } from "./aiTypes.ts";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/iu;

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

function liveJob(job: AiGenerationJob, allowDemoMode: boolean): AiGenerationJob {
  if (!allowDemoMode && job.mode === "demo") {
    throw new MobileApiError({
      kind: "server",
      code: "AI_PROVIDER_DEMO_MODE_FORBIDDEN",
      message: "真实 AI Provider 尚未配置，当前构建不能使用 Demo 结果。",
      status: 503,
      retryable: false,
    });
  }
  return job;
}

function verifiedAppliedSession(
  session: AiDesignSession,
  sessionId: string,
  generationId: string,
  expectedVersion: number,
  allowDemoMode: boolean,
  code: string,
  message: string,
  traceId: string | null,
): AiDesignSession {
  const job = session.generationJob;
  const finalDesign = session.finalDesign;
  if (
    session.id !== sessionId
    || session.version !== expectedVersion + 1
    || session.status !== "completed"
    || session.stage !== "completed"
    || finalDesign.status !== "completed"
    || finalDesign.generationId !== generationId
    || finalDesign.appliedGenerationId !== generationId
    || finalDesign.activeGenerationId != null
    || job === null
    || job.id !== generationId
    || job.status !== "succeeded"
    || !job.imageUrl
    || finalDesign.imageUrl !== job.imageUrl
  ) {
    throw protocolError(code, message, traceId);
  }
  liveJob(job, allowDemoMode);
  return session;
}

export async function mutateDesignApply(
  client: MobileApiClient,
  sessionIdInput: string,
  input: AiDesignApplyInput,
  idempotencyKeyInput: string,
  allowDemoMode: boolean,
): Promise<AiDesignSession> {
  const sessionId = uuid(sessionIdInput, "设计会话");
  const generationId = uuid(input.generationId, "设计生成任务");
  const idempotencyKey = uuid(idempotencyKeyInput, "设计应用幂等键");
  if (!Number.isSafeInteger(input.expectedVersion) || input.expectedVersion < 1) {
    throw configurationError("AI_DESIGN_SESSION_VERSION_INVALID", "设计会话版本无效，请重新读取后再应用。");
  }
  const expectedVersion = input.expectedVersion;
  const response = await client.requestWithMetadata<unknown>(
    `/api/ai/design/sessions/${encodeURIComponent(sessionId)}/apply`,
    {
      method: "POST",
      auth: "required",
      idempotencyKey,
      body: {
        generationId,
        expected_version: expectedVersion,
        idempotency_key: idempotencyKey,
      },
    },
  );
  assertAiMutationReceipt(response, idempotencyKey, {
    code: "AI_DESIGN_APPLY_IDEMPOTENCY_RECEIPT_INVALID",
    message: "设计应用缺少可验证的幂等回执，当前结果尚未确认。",
    freshStatus: 200,
  });
  const receipt = verifiedAppliedSession(
    decodeAiDesignSession(response.data),
    sessionId,
    generationId,
    expectedVersion,
    allowDemoMode,
    "AI_DESIGN_APPLY_RECEIPT_INVALID",
    "设计应用回执未绑定当前会话、任务或结果。",
    response.traceId,
  );
  const authority = verifiedAppliedSession(
    decodeAiDesignSession(await client.request<unknown>(
      `/api/ai/design/sessions/${encodeURIComponent(sessionId)}`,
      { auth: "required" },
    )),
    sessionId,
    generationId,
    expectedVersion,
    allowDemoMode,
    "AI_DESIGN_APPLY_AUTHORITY_MISMATCH",
    "设计应用权威状态与写入回执不一致，请保留当前意图并重试读取。",
    response.traceId,
  );
  const receiptJob = receipt.generationJob;
  const authorityJob = authority.generationJob;
  if (
    receiptJob === null
    || authorityJob === null
    || authorityJob.id !== receiptJob.id
    || authorityJob.imageUrl !== receiptJob.imageUrl
    || authorityJob.mode !== receiptJob.mode
    || authorityJob.model !== receiptJob.model
    || authorityJob.billing.estimatedCredits !== receiptJob.billing.estimatedCredits
    || authorityJob.billing.priceVersion !== receiptJob.billing.priceVersion
  ) {
    throw protocolError(
      "AI_DESIGN_APPLY_AUTHORITY_MISMATCH",
      "设计应用权威状态与写入回执不一致，请保留当前意图并重试读取。",
      response.traceId,
    );
  }
  return authority;
}
