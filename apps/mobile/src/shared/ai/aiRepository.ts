import type { MobileApiClient } from "../../platform/network/apiClient.ts";
import { MobileApiError } from "../../platform/network/apiError.ts";
import { mutateDesignApply } from "./aiDesignApplyMutation.ts";
import { mutateDesignCancel } from "./aiDesignCancelMutation.ts";
import { mutateDesignIntent } from "./aiDesignIntentMutation.ts";
import { mutateDesignReset } from "./aiDesignResetMutation.ts";
import { mutateDesignSessionCreate } from "./aiDesignSessionCreateMutation.ts";
import { mutateDesignStrategies } from "./aiDesignStrategiesMutation.ts";
import { mutateDisplayCancel } from "./aiDisplayCancelMutation.ts";
import { mutateGenerationCancel } from "./aiGenerationCancelMutation.ts";
import {
  decodeAiDesignSession,
  decodeAiDisplaySession,
  decodeAiGenerationBudget,
  decodeAiGenerationJob,
  decodeNullableAiDisplaySession,
} from "./aiDecoder.ts";
import type {
  AiDesignSession,
  AiDesignSessionInput,
  AiDesignApplyInput,
  AiDesignCancelInput,
  AiDesignGenerationInput,
  AiDesignIntentInput,
  AiDesignRetryInput,
  AiDesignResetInput,
  AiDesignStrategiesInput,
  AiDisplayAngle,
  AiDisplaySession,
  AiDisplaySessionInput,
  AiGenerationBudget,
  AiGenerationInput,
  AiGenerationJob,
  AiGenerationKind,
} from "./aiTypes.ts";
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/iu;
export interface AiRepository {
  getBudget(kind: AiGenerationKind): Promise<AiGenerationBudget>;
  createGeneration(kind: AiGenerationKind, input: AiGenerationInput, idempotencyKey: string): Promise<AiGenerationJob>;
  getGeneration(generationId: string): Promise<AiGenerationJob>;
  requestGenerationCancellation(generationId: string, expectedStatus: "queued" | "running", expectedAttemptCount: number, idempotencyKey: string): Promise<AiGenerationJob>;
  createDesignSession(input: AiDesignSessionInput, idempotencyKey: string): Promise<AiDesignSession>;
  getDesignSession(sessionId: string): Promise<AiDesignSession>;
  analyzeDesignIntent(sessionId: string, input: AiDesignIntentInput, idempotencyKey: string): Promise<AiDesignSession>;
  generateDesignStrategies(sessionId: string, input: AiDesignStrategiesInput, idempotencyKey: string): Promise<AiDesignSession>;
  generateDesignCandidate(
    sessionId: string,
    input: AiDesignGenerationInput,
    idempotencyKey: string,
  ): Promise<AiDesignSession>;
  retryDesignCandidate(sessionId: string, input: AiDesignRetryInput, idempotencyKey: string): Promise<AiDesignSession>;
  applyDesignCandidate(sessionId: string, input: AiDesignApplyInput, idempotencyKey: string): Promise<AiDesignSession>;
  cancelDesignCandidate(sessionId: string, input: AiDesignCancelInput, idempotencyKey: string): Promise<AiDesignSession>;
  resetDesignCandidate(sessionId: string, input: AiDesignResetInput, idempotencyKey: string): Promise<AiDesignSession>;
  createDisplaySession(input: AiDisplaySessionInput, idempotencyKey: string): Promise<AiDisplaySession>;
  getDisplaySession(sessionId: string): Promise<AiDisplaySession>;
  getLatestDisplaySession(workKey: string): Promise<AiDisplaySession | null>;
  queueDisplayAngle(sessionId: string, angle: AiDisplayAngle, idempotencyKey: string): Promise<AiDisplaySession>;
  cancelDisplaySession(sessionId: string, expectedVersion: number, idempotencyKey: string): Promise<AiDisplaySession>;
}
export type CreateAiRepositoryOptions = { readonly allowDemoMode?: boolean };
function configurationError(code: string, message: string): MobileApiError {
  return new MobileApiError({ kind: "configuration", code, message });
}
function uuid(value: string, label: string): string {
  const normalized = value.trim().toLowerCase();
  if (!UUID.test(normalized)) throw configurationError("AI_ID_INVALID", `${label}无效。`);
  return normalized;
}
function limitedText(value: string, label: string, maximum: number): string {
  const normalized = value.trim();
  if (!normalized || normalized.length > maximum) {
    throw configurationError("AI_INPUT_INVALID", `${label}不能为空且不能超过 ${maximum} 个字符。`);
  }
  return normalized;
}
function safeHttpsUrl(value: string | undefined, label: string): string | undefined {
  if (value === undefined) return undefined;
  try {
    const url = new URL(value.trim());
    if (url.protocol !== "https:" || url.username || url.password) throw new Error("unsafe URL");
    return url.toString();
  } catch {
    throw configurationError("AI_MEDIA_REFERENCE_INVALID", `${label}必须是安全的 HTTPS 素材引用。`);
  }
}
function serializableRecord(value: Readonly<Record<string, unknown>>, label: string): Readonly<Record<string, unknown>> {
  if (value === null || typeof value !== "object" || Array.isArray(value)) {
    throw configurationError("AI_INPUT_INVALID", `${label}格式无效。`);
  }
  try {
    const serialized = JSON.stringify(value);
    if (/data:(?:image|video|audio)\//iu.test(serialized)) {
      throw configurationError("AI_EMBEDDED_MEDIA_FORBIDDEN", "AI 输入不能包含 Base64 媒体，请使用服务端素材引用。");
    }
    if (serialized.length > 256 * 1024) {
      throw configurationError("AI_INPUT_TOO_LARGE", "AI 输入摘要过大，请改用服务端素材引用。");
    }
  } catch (error) {
    if (error instanceof MobileApiError) throw error;
    throw configurationError("AI_INPUT_INVALID", `${label}无法序列化。`);
  }
  return value;
}
function generationBody(input: AiGenerationInput): Readonly<Record<string, unknown>> {
  const extra = serializableRecord(input.extra ?? {}, "AI 附加输入");
  const sourceImageUrl = safeHttpsUrl(input.sourceImageUrl, "源素材");
  const referenceImageUrl = safeHttpsUrl(input.referenceImageUrl, "参考素材");
  return {
    ...extra,
    title: limitedText(input.title, "作品名称", 160),
    productType: limitedText(input.productType, "产品类型", 120),
    prompt: limitedText(input.prompt, "生成要求", 5_000),
    billingPriceVersion: limitedText(input.billingPriceVersion, "AI 价格版本", 160),
    ...(input.templateId ? { templateId: limitedText(input.templateId, "模板标识", 200) } : {}),
    ...(sourceImageUrl ? { sourceImageUrl } : {}),
    ...(referenceImageUrl ? { referenceImage: referenceImageUrl } : {}),
    ...(input.attributes ? { attributes: serializableRecord(input.attributes, "产品属性") } : {}),
  };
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
function liveDesignSession(session: AiDesignSession, allowDemoMode: boolean): AiDesignSession {
  if (session.generationJob) liveJob(session.generationJob, allowDemoMode);
  return session;
}
function liveDisplaySession(session: AiDisplaySession, allowDemoMode: boolean): AiDisplaySession {
  for (const angle of ["front", "side", "back"] as const) {
    const job = session.angles[angle];
    if (job) liveJob(job, allowDemoMode);
  }
  return session;
}
function liveNullableDisplaySession(
  session: AiDisplaySession | null,
  allowDemoMode: boolean,
): AiDisplaySession | null {
  return session ? liveDisplaySession(session, allowDemoMode) : null;
}
function designProtocolError(
  code: string,
  message: string,
  traceId: string | null,
  details?: unknown,
): MobileApiError {
  return new MobileApiError({ kind: "protocol", code, message, traceId, details });
}
async function mutateDesignGeneration(
  client: MobileApiClient,
  sessionIdInput: string,
  input: AiDesignGenerationInput,
  idempotencyKeyInput: string,
  allowDemoMode: boolean,
): Promise<AiDesignSession> {
  const sessionId = uuid(sessionIdInput, "设计会话");
  const idempotencyKey = uuid(idempotencyKeyInput, "设计生成幂等键");
  const strategyId = limitedText(input.strategyId, "设计方向", 200);
  if (!Number.isSafeInteger(input.expectedVersion) || input.expectedVersion < 1) {
    throw configurationError("AI_DESIGN_SESSION_VERSION_INVALID", "设计会话版本无效，请重新读取后再生成。");
  }
  const expectedVersion = input.expectedVersion;
  const response = await client.requestWithMetadata<unknown>(
    `/api/ai/design/sessions/${encodeURIComponent(sessionId)}/generate`,
    {
      method: "POST",
      auth: "required",
      idempotencyKey,
      body: {
        ...serializableRecord(input.extra ?? {}, "设计生成输入"),
        strategyId,
        expected_version: expectedVersion,
        idempotency_key: idempotencyKey,
      },
    },
  );
  if (response.idempotencyKey !== idempotencyKey || response.idempotencyReplayed === null) {
    throw designProtocolError(
      "AI_DESIGN_GENERATION_IDEMPOTENCY_RECEIPT_INVALID",
      "设计生成写入缺少可验证的幂等回执，当前结果尚未确认。",
      response.traceId,
      { expectedKey: idempotencyKey, receivedKey: response.idempotencyKey, replayed: response.idempotencyReplayed },
    );
  }
  if (response.data === null || typeof response.data !== "object" || Array.isArray(response.data)) {
    throw designProtocolError("AI_DESIGN_GENERATION_RECEIPT_INVALID", "设计生成回执格式无效。", response.traceId);
  }
  const rawReceipt = response.data as Readonly<Record<string, unknown>>;
  const receiptStrategy = rawReceipt.strategy;
  if (
    rawReceipt.sessionId !== sessionId
    || rawReceipt.sessionVersion !== expectedVersion + 1
    || receiptStrategy === null
    || typeof receiptStrategy !== "object"
    || Array.isArray(receiptStrategy)
    || (receiptStrategy as Readonly<Record<string, unknown>>).id !== strategyId
  ) {
    throw designProtocolError(
      "AI_DESIGN_GENERATION_RECEIPT_VERSION_MISMATCH",
      "设计生成回执未绑定当前会话版本。",
      response.traceId,
    );
  }
  const receipt = liveJob(decodeAiGenerationJob(rawReceipt), allowDemoMode);
  if (receipt.id !== idempotencyKey) {
    throw designProtocolError(
      "AI_DESIGN_GENERATION_RECEIPT_TARGET_MISMATCH",
      "设计生成回执未绑定当前生成意图。",
      response.traceId,
    );
  }
  const authority = liveDesignSession(decodeAiDesignSession(await client.request<unknown>(
    `/api/ai/design/sessions/${encodeURIComponent(sessionId)}`,
    { auth: "required" },
  )), allowDemoMode);
  const authorityJob = authority.generationJob;
  if (
    authority.id !== sessionId
    || authority.version !== expectedVersion + 1
    || authority.finalDesign.activeGenerationId !== idempotencyKey
    || authority.finalDesign.pendingStrategyId !== strategyId
    || authorityJob === null
    || authorityJob.id !== receipt.id
    || authorityJob.mode !== receipt.mode
    || authorityJob.model !== receipt.model
    || authorityJob.billing.estimatedCredits !== receipt.billing.estimatedCredits
    || authorityJob.billing.priceVersion !== receipt.billing.priceVersion
  ) {
    throw designProtocolError(
      "AI_DESIGN_GENERATION_AUTHORITY_MISMATCH",
      "设计生成权威状态与写入回执不一致，请保留当前意图并重试读取。",
      response.traceId,
    );
  }
  return authority;
}

async function mutateDesignRetry(
  client: MobileApiClient,
  sessionIdInput: string,
  input: AiDesignRetryInput,
  idempotencyKeyInput: string,
  allowDemoMode: boolean,
): Promise<AiDesignSession> {
  const sessionId = uuid(sessionIdInput, "设计会话");
  const generationId = uuid(input.generationId, "设计生成任务");
  const idempotencyKey = uuid(idempotencyKeyInput, "设计重试幂等键");
  const priceVersion = limitedText(input.billingPriceVersion, "AI 价格版本", 160);
  if (!Number.isSafeInteger(input.expectedVersion) || input.expectedVersion < 1) {
    throw configurationError("AI_DESIGN_SESSION_VERSION_INVALID", "设计会话版本无效，请重新读取后再重试。");
  }
  const expectedVersion = input.expectedVersion;
  const response = await client.requestWithMetadata<unknown>(
    `/api/ai/design/sessions/${encodeURIComponent(sessionId)}/retry`,
    {
      method: "POST",
      auth: "required",
      idempotencyKey,
      body: {
        generationId,
        billingPriceVersion: priceVersion,
        expected_version: expectedVersion,
        idempotency_key: idempotencyKey,
      },
    },
  );
  if (response.idempotencyKey !== idempotencyKey || response.idempotencyReplayed === null) {
    throw designProtocolError(
      "AI_DESIGN_RETRY_IDEMPOTENCY_RECEIPT_INVALID",
      "设计重试缺少可验证的幂等回执，当前结果尚未确认。",
      response.traceId,
    );
  }
  if (response.data === null || typeof response.data !== "object" || Array.isArray(response.data)) {
    throw designProtocolError("AI_DESIGN_RETRY_RECEIPT_INVALID", "设计重试回执格式无效。", response.traceId);
  }
  const rawReceipt = response.data as Readonly<Record<string, unknown>>;
  if (rawReceipt.sessionId !== sessionId || rawReceipt.sessionVersion !== expectedVersion + 1) {
    throw designProtocolError(
      "AI_DESIGN_RETRY_RECEIPT_VERSION_MISMATCH",
      "设计重试回执未绑定当前会话版本。",
      response.traceId,
    );
  }
  const receipt = liveJob(decodeAiGenerationJob(rawReceipt), allowDemoMode);
  if (receipt.id !== generationId || receipt.billing.priceVersion !== priceVersion) {
    throw designProtocolError(
      "AI_DESIGN_RETRY_RECEIPT_TARGET_MISMATCH",
      "设计重试回执未绑定当前任务或价格版本。",
      response.traceId,
    );
  }
  const authority = liveDesignSession(decodeAiDesignSession(await client.request<unknown>(
    `/api/ai/design/sessions/${encodeURIComponent(sessionId)}`,
    { auth: "required" },
  )), allowDemoMode);
  const authorityJob = authority.generationJob;
  if (
    authority.id !== sessionId
    || authority.version !== expectedVersion + 1
    || authority.finalDesign.activeGenerationId !== generationId
    || authorityJob === null
    || authorityJob.id !== receipt.id
    || authorityJob.mode !== receipt.mode
    || authorityJob.model !== receipt.model
    || authorityJob.billing.estimatedCredits !== receipt.billing.estimatedCredits
    || authorityJob.billing.priceVersion !== receipt.billing.priceVersion
  ) {
    throw designProtocolError(
      "AI_DESIGN_RETRY_AUTHORITY_MISMATCH",
      "设计重试权威状态与写入回执不一致，请保留当前意图并重试读取。",
      response.traceId,
    );
  }
  return authority;
}

async function mutateGeneration(
  client: MobileApiClient,
  path: string,
  input: AiGenerationInput,
  idempotencyKey: string,
  allowDemoMode: boolean,
): Promise<AiGenerationJob> {
  const response = await client.requestWithMetadata<unknown>(path, {
    method: "POST",
    auth: "required",
    idempotencyKey,
    body: { ...generationBody(input), idempotency_key: idempotencyKey },
  });
  if (response.idempotencyKey !== idempotencyKey || response.idempotencyReplayed === null) {
    throw new MobileApiError({
      kind: "protocol",
      code: "AI_GENERATION_IDEMPOTENCY_RECEIPT_INVALID",
      message: "AI 生成写入缺少可验证的幂等回执，当前结果尚未确认。",
      status: response.status,
      traceId: response.traceId,
      details: { expectedKey: idempotencyKey, receivedKey: response.idempotencyKey, replayed: response.idempotencyReplayed },
    });
  }
  const receipt = liveJob(decodeAiGenerationJob(response.data), allowDemoMode);
  if (receipt.id !== idempotencyKey) {
    throw new MobileApiError({ kind: "protocol", code: "AI_GENERATION_RECEIPT_TARGET_MISMATCH", message: "AI 生成回执未绑定当前生成意图。", traceId: response.traceId });
  }
  if (receipt.status !== "queued" || receipt.attemptCount !== 0
    || receipt.createdAt !== receipt.updatedAt
    || receipt.startedAt !== null
    || receipt.cancelRequestedAt !== null
    || receipt.completedAt !== null
  ) {
    throw new MobileApiError({ kind: "protocol", code: "AI_GENERATION_RECEIPT_SUPERSEDED", message: "AI 生成创建回执已被后续状态取代，请重新读取当前任务。", traceId: response.traceId });
  }
  const authority = liveJob(decodeAiGenerationJob(await client.request<unknown>(
    `/api/ai/generations/${encodeURIComponent(idempotencyKey)}`,
    { auth: "required" },
  )), allowDemoMode);
  if (
    authority.id !== receipt.id
    || authority.billing.estimatedCredits !== receipt.billing.estimatedCredits
    || authority.billing.priceVersion !== receipt.billing.priceVersion
    || authority.mode !== receipt.mode
    || authority.model !== receipt.model
  ) {
    throw new MobileApiError({ kind: "protocol", code: "AI_GENERATION_AUTHORITY_MISMATCH", message: "AI 生成权威状态与写入回执不一致，请保留当前意图并重试读取。", traceId: response.traceId });
  }
  if (authority.billing.priceVersion !== input.billingPriceVersion) {
    throw new MobileApiError({ kind: "protocol", code: "AI_GENERATION_PRICE_AUTHORITY_MISMATCH", message: "AI 生成价格版本与当前预算不一致，请刷新预算后重试。", traceId: response.traceId });
  }
  return authority;
}

async function mutateDisplaySession(
  client: MobileApiClient,
  path: string,
  body: Readonly<Record<string, unknown>>,
  idempotencyKey: string,
  angle: AiDisplayAngle,
  allowDemoMode: boolean,
): Promise<AiDisplaySession> {
  const response = await client.requestWithMetadata<unknown>(path, {
    method: "POST",
    auth: "required",
    idempotencyKey,
    body,
  });
  if (response.idempotencyKey !== idempotencyKey || response.idempotencyReplayed === null) {
    throw new MobileApiError({
      kind: "protocol",
      code: "AI_DISPLAY_IDEMPOTENCY_RECEIPT_INVALID",
      message: "AI 展示写入缺少可验证的幂等回执，当前结果尚未确认。",
      status: response.status,
      traceId: response.traceId,
      details: { expectedKey: idempotencyKey, receivedKey: response.idempotencyKey, replayed: response.idempotencyReplayed },
    });
  }
  const receipt = liveDisplaySession(decodeAiDisplaySession(response.data), allowDemoMode);
  if (receipt.generationIds[angle] !== idempotencyKey) {
    throw new MobileApiError({ kind: "protocol", code: "AI_DISPLAY_RECEIPT_TARGET_MISMATCH", message: "AI 展示回执未绑定当前生成意图。", traceId: response.traceId });
  }
  const authority = liveDisplaySession(decodeAiDisplaySession(await client.request<unknown>(
    `/api/ai/display/sessions/${encodeURIComponent(receipt.id)}`,
    { auth: "required" },
  )), allowDemoMode);
  if (authority.id !== receipt.id || authority.generationIds[angle] !== idempotencyKey) {
    throw new MobileApiError({ kind: "protocol", code: "AI_DISPLAY_AUTHORITY_MISMATCH", message: "AI 展示权威状态与写入回执不一致，请保留当前意图并重试读取。", traceId: response.traceId });
  }
  return authority;
}

export function createAiRepository(client: MobileApiClient, options: CreateAiRepositoryOptions = {}): AiRepository {
  const allowDemoMode = options.allowDemoMode ?? false;
  return {
    async getBudget(kind) {
      const authority=decodeAiGenerationBudget(await client.request<unknown>(`/api/ai/budget?kind=${kind}`, { auth: "required" }));
      if(authority.generationKind!==kind)throw new MobileApiError({kind:"protocol",code:"AI_BUDGET_SCOPE_MISMATCH",message:"AI 预算读取结果未绑定请求类型。"});
      return authority;
    },
    async createGeneration(kind, input, idempotencyKeyInput) {
      const idempotencyKey = uuid(idempotencyKeyInput, "生成幂等键");
      const endpoint = kind === "product" ? "/api/ai/generations" : "/api/ai/scenes";
      return mutateGeneration(client, endpoint, input, idempotencyKey, allowDemoMode);
    },
    async getGeneration(generationId) {
      const target = uuid(generationId, "生成任务"), authority = liveJob(decodeAiGenerationJob(await client.request<unknown>(`/api/ai/generations/${encodeURIComponent(target)}`, { auth: "required" })), allowDemoMode);
      if (authority.id !== target) throw new MobileApiError({ kind:"protocol",code:"AI_GENERATION_READ_TARGET_MISMATCH",message:"AI 生成读取结果未绑定请求目标。" });
      return authority;
    },
    async requestGenerationCancellation(generationId, expectedStatus, expectedAttemptCount, idempotencyKeyInput) {
      return mutateGenerationCancel(client, generationId, expectedStatus, expectedAttemptCount, idempotencyKeyInput, allowDemoMode);
    },
    async createDesignSession(input, idempotencyKey) { return liveDesignSession(await mutateDesignSessionCreate(client, input, idempotencyKey), allowDemoMode); },
    async getDesignSession(sessionId) {
      const target = uuid(sessionId, "设计会话"), authority = liveDesignSession(decodeAiDesignSession(await client.request<unknown>(`/api/ai/design/sessions/${encodeURIComponent(target)}`, { auth: "required" })), allowDemoMode);
      if (authority.id !== target) throw new MobileApiError({ kind:"protocol",code:"AI_DESIGN_SESSION_READ_TARGET_MISMATCH",message:"设计会话读取结果未绑定请求目标。" });
      return authority;
    },
    async analyzeDesignIntent(sessionId, input, idempotencyKey) { return mutateDesignIntent(client, sessionId, input, idempotencyKey); },
    async generateDesignStrategies(sessionId, input, idempotencyKey) { return mutateDesignStrategies(client, sessionId, input, idempotencyKey); },
    async generateDesignCandidate(sessionId, input, idempotencyKey) {
      return mutateDesignGeneration(client, sessionId, input, idempotencyKey, allowDemoMode);
    },
    async retryDesignCandidate(sessionId, input, idempotencyKey) {
      return mutateDesignRetry(client, sessionId, input, idempotencyKey, allowDemoMode);
    },
    async applyDesignCandidate(sessionId, input, idempotencyKey) { return mutateDesignApply(client, sessionId, input, idempotencyKey, allowDemoMode); },
    async cancelDesignCandidate(sessionId, input, idempotencyKey) { return mutateDesignCancel(client, sessionId, input, idempotencyKey, allowDemoMode); },
    async resetDesignCandidate(sessionId, input, idempotencyKey) { return mutateDesignReset(client, sessionId, input, idempotencyKey); },
    async createDisplaySession(input, idempotencyKeyInput) {
      const idempotencyKey = uuid(idempotencyKeyInput, "展示会话幂等键");
      const body = {
        idempotency_key: idempotencyKey,
        workKey: limitedText(input.workKey, "展示作品标识", 200),
        title: limitedText(input.title, "展示名称", 160),
        productType: limitedText(input.productType, "产品类型", 120),
        subjectKind: input.subjectKind,
        scenePreset: limitedText(input.scenePreset, "场景预设", 120),
        generationInput: generationBody(input.generationInput),
      };
      return mutateDisplaySession(client, "/api/ai/display/sessions", body, idempotencyKey, "front", allowDemoMode);
    },
    async getDisplaySession(sessionId) {
      const target = uuid(sessionId, "展示会话"), authority = liveDisplaySession(decodeAiDisplaySession(await client.request<unknown>(`/api/ai/display/sessions/${encodeURIComponent(target)}`, { auth: "required" })), allowDemoMode);
      if (authority.id !== target) throw new MobileApiError({ kind:"protocol",code:"AI_DISPLAY_SESSION_READ_TARGET_MISMATCH",message:"展示会话读取结果未绑定请求目标。" });
      return authority;
    },
    async getLatestDisplaySession(workKey) {
      const key = limitedText(workKey, "展示作品标识", 200);
      const authority = liveNullableDisplaySession(decodeNullableAiDisplaySession(await client.request<unknown>(
        `/api/ai/display/sessions/latest?workKey=${encodeURIComponent(key)}`,
        { auth: "required" },
      )), allowDemoMode);
      if (authority && authority.workKey !== key) throw new MobileApiError({ kind:"protocol",code:"AI_DISPLAY_LATEST_SCOPE_MISMATCH",message:"最新展示会话未绑定请求作品。" });
      return authority;
    },
    async queueDisplayAngle(sessionId, angle, idempotencyKeyInput) {
      const idempotencyKey = uuid(idempotencyKeyInput, "展示角度幂等键");
      return mutateDisplaySession(
        client,
        `/api/ai/display/sessions/${encodeURIComponent(uuid(sessionId, "展示会话"))}/angles/${angle}`,
        { idempotency_key: idempotencyKey },
        idempotencyKey,
        angle,
        allowDemoMode,
      );
    },
    async cancelDisplaySession(sessionId, expectedVersion, idempotencyKeyInput) {
      return mutateDisplayCancel(client, sessionId, expectedVersion, idempotencyKeyInput, allowDemoMode);
    },
  };
}
