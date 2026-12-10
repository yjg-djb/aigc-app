import { isMobileApiSessionRecoveryError, type MobileApiAccessSession, type MobileApiSessionProvider } from "../auth/sessionContract.ts";
import type { MobileApiConfiguration } from "../../shared/config/mobileRuntime.ts";
import { MobileApiError } from "./apiError.ts";
import { createMobileRequestLifetime } from "./requestLifetime.ts";
import { readPrivateImage } from "./privateImageResponse.ts";
import { isAgentPrivateImagePath } from "../../shared/ai/agentClient/images.ts";

export type MobileApiMethod = "GET" | "HEAD" | "POST" | "PUT" | "PATCH" | "DELETE";
export type MobileApiAuthMode = "none" | "optional" | "required";

export type MobileApiRequestOptions = {
  readonly responseType?: "json" | "private-image";
  readonly method?: MobileApiMethod;
  readonly body?: unknown;
  /** In-memory bytes from the approved media adapter; only the authenticated personal-photo endpoint accepts these. */
  readonly photoUpload?: { readonly bytes: Uint8Array; readonly contentType: "image/jpeg" | "image/png" | "image/webp" };
  /** In-memory bytes from the approved media adapter; only the authenticated after-sales evidence endpoint accepts these. */
  readonly binaryUpload?: { readonly bytes: Uint8Array; readonly contentType: "image/jpeg" | "image/png" | "image/webp"; readonly fileName: string };
  readonly headers?: Readonly<Record<string, string>>;
  readonly auth?: MobileApiAuthMode;
  readonly idempotencyKey?: string;
  readonly replayPolicy?: "never" | "safe-read";
  readonly signal?: AbortSignal;
  readonly timeoutMs?: number;
  /** Local lifecycle fence around token/recovery, network attempts and response decoding. Never sent on the wire. */
  readonly assertSessionBinding?: () => void;
  /** Bind a sequence of requests to the originating view's verified account session. Never sent as a header. */
  readonly expectedSessionBinding?: string;
};

export type MobileApiClientMetadata = {
  readonly platform: "android" | "ios" | "web" | "unknown";
  readonly version: string;
};

export interface MobileApiClient {
  request<T>(path: string, options?: MobileApiRequestOptions): Promise<T>;
  requestWithMetadata<T>(path: string, options?: MobileApiRequestOptions): Promise<MobileApiResponse<T>>;
}

export type MobileApiResponse<T> = {
  readonly data: T;
  readonly status: number;
  readonly clientRequestId: string;
  readonly requestId: string | null;
  readonly traceId: string | null;
  readonly idempotencyKey: string | null;
  readonly idempotencyReplayed: boolean | null;
};

export type CreateMobileApiClientOptions = {
  readonly configuration: MobileApiConfiguration;
  readonly metadata: MobileApiClientMetadata;
  readonly sessionProvider?: MobileApiSessionProvider;
  readonly fetchImplementation?: typeof fetch;
  readonly privateImageFetchImplementation?: typeof fetch;
  readonly createRequestId?: () => string;
};

type ErrorPayload = {
  readonly code?: unknown;
  readonly message?: unknown;
  readonly traceId?: unknown;
  readonly retryable?: unknown;
  readonly details?: unknown;
};

const PROTECTED_HEADERS = new Set(["authorization", "cookie", "idempotency-key", "x-request-id"]);
const IDEMPOTENCY_KEY = /^[A-Za-z0-9._:-]{8,128}$/u;
const SERVER_REQUEST_ID = /^[A-Za-z0-9][A-Za-z0-9._:-]{7,63}$/u;
let requestSequence = 0;

function defaultRequestId(): string {
  requestSequence = (requestSequence + 1) % Number.MAX_SAFE_INTEGER;
  return `mobile-${Date.now().toString(36)}-${requestSequence.toString(36)}`;
}

function errorCodeForStatus(status: number): string {
  if (status === 400) return "BAD_REQUEST";
  if (status === 401) return "UNAUTHORIZED";
  if (status === 403) return "FORBIDDEN";
  if (status === 404) return "NOT_FOUND";
  if (status === 409) return "CONFLICT";
  if (status === 413) return "PAYLOAD_TOO_LARGE";
  if (status === 422) return "UNPROCESSABLE_ENTITY";
  if (status === 429) return "RATE_LIMITED";
  return status >= 500 ? "INTERNAL_ERROR" : "REQUEST_FAILED";
}

function safeText(value: unknown): string | null {
  return typeof value === "string" && value.trim() ? value.trim() : null;
}

function errorPayload(value: unknown): ErrorPayload {
  return value !== null && typeof value === "object" && !Array.isArray(value) ? value as ErrorPayload : {};
}

function canReplayAfterAuthentication(
  method: MobileApiMethod,
  idempotencyKey: string | undefined,
  replayPolicy: MobileApiRequestOptions["replayPolicy"],
): boolean {
  if (replayPolicy === "never") return false;
  return method === "GET" || method === "HEAD" || replayPolicy === "safe-read" || Boolean(idempotencyKey);
}

function validatedHeaders(values: Readonly<Record<string, string>> | undefined): Headers {
  const headers = new Headers({ Accept: "application/json" });
  for (const [name, value] of Object.entries(values ?? {})) {
    if (PROTECTED_HEADERS.has(name.toLowerCase())) {
      throw new MobileApiError({
        kind: "configuration",
        code: "PROTECTED_HEADER_OVERRIDE",
        message: `请求头 ${name} 必须由统一网络层管理。`,
      });
    }
    headers.set(name, value);
  }
  return headers;
}

function validatedPath(path: string): string {
  if (!path.startsWith("/") || path.startsWith("//")) {
    throw new MobileApiError({
      kind: "configuration",
      code: "INVALID_API_PATH",
      message: "API 路径必须是以单个 / 开头的站内路径。",
    });
  }
  return path;
}

function validatedTimeout(value: number, fallback: number): number {
  const timeoutMs = Number.isFinite(value) ? value : fallback;
  if (!Number.isInteger(timeoutMs) || timeoutMs < 1_000 || timeoutMs > 60_000) {
    throw new MobileApiError({
      kind: "configuration",
      code: "INVALID_REQUEST_TIMEOUT",
      message: "请求超时时间必须是 1000–60000 毫秒之间的整数。",
    });
  }
  return timeoutMs;
}

function validatedIdempotencyKey(value: string | undefined): string | undefined {
  if (value === undefined) return undefined;
  const normalized = value.trim();
  if (!IDEMPOTENCY_KEY.test(normalized)) {
    throw new MobileApiError({
      kind: "configuration",
      code: "INVALID_IDEMPOTENCY_KEY",
      message: "幂等键格式无效。",
    });
  }
  return normalized;
}

async function parsedResponse(response: Response): Promise<unknown> {
  if (response.status === 204 || response.status === 205) return undefined;
  let serialized: string;
  try {
    serialized = await response.text();
  } catch (cause) {
    throw new MobileApiError({ kind: "network", code: "RESPONSE_BODY_READ_FAILED", message: "响应内容读取中断，请检查网络后重试。", retryable: true, cause });
  }
  if (!serialized.trim()) return undefined;
  try {
    return JSON.parse(serialized) as unknown;
  } catch (cause) {
    if (!response.ok) return {};
    const requestId = safeText(response.headers.get("X-Request-Id"));
    throw new MobileApiError({
      kind: "protocol",
      code: "INVALID_JSON_RESPONSE",
      message: "服务返回了无法识别的数据。",
      status: response.status,
      traceId: response.headers.get("X-Trace-Id"),
      details: { requestId: requestId && SERVER_REQUEST_ID.test(requestId) ? requestId : null },
      cause,
    });
  }
}

const MAX_RATE_LIMIT_WAIT_MS = 10_000;
/** Seconds from Retry-After (the API sends seconds), bounded; 2 s when absent or unreadable. */
export function rateLimitWaitMs(value: string | null): number {
  const seconds = value === null ? NaN : Number(value.trim());
  if (!Number.isFinite(seconds) || seconds < 0) return 2_000;
  return Math.min(MAX_RATE_LIMIT_WAIT_MS, Math.max(250, Math.round(seconds * 1000)));
}

async function throwResponseError(response: Response): Promise<never> {
  const payload = errorPayload(await parsedResponse(response));
  const traceId = safeText(payload.traceId) ?? response.headers.get("X-Trace-Id");
  const requestId = response.headers.get("X-Request-Id");
  throw new MobileApiError({
    kind: response.status === 401 ? "authentication" : "server",
    code: safeText(payload.code) ?? errorCodeForStatus(response.status),
    message: safeText(payload.message) ?? (response.status >= 500 ? "服务处理失败，请稍后重试。" : "请求失败，请检查后重试。"),
    status: response.status,
    traceId,
    requestId: requestId && SERVER_REQUEST_ID.test(requestId) ? requestId : null,
    retryable: typeof payload.retryable === "boolean"
      ? payload.retryable
      : response.status === 408 || response.status === 425 || response.status === 429 || response.status >= 500,
    details: payload.details,
  });
}

function idempotencyReplayHeader(response: Response): boolean | null {
  const value = safeText(response.headers.get("X-Idempotency-Replayed"));
  if (value === null) return null;
  if (value === "true") return true;
  if (value === "false") return false;
  throw new MobileApiError({
    kind: "protocol",
    code: "INVALID_IDEMPOTENCY_RECEIPT",
    message: "服务返回了无效的幂等回执。",
    status: response.status,
    traceId: response.headers.get("X-Trace-Id"),
  });
}

function capturedAccessSession(value: MobileApiAccessSession | null): MobileApiAccessSession | null {
  if (value === null) return null;
  if (!value || typeof value.accessToken !== "string" || !value.accessToken
    || typeof value.sessionBinding !== "string" || value.sessionBinding.length < 16 || value.sessionBinding.length > 512) {
    throw new MobileApiError({ kind: "protocol", code: "ACCESS_SESSION_INVALID", message: "安全会话未提供有效的请求归属。" });
  }
  return Object.freeze({ accessToken: value.accessToken, sessionBinding: value.sessionBinding });
}

async function accessSession(provider: MobileApiSessionProvider | undefined, auth: MobileApiAuthMode): Promise<MobileApiAccessSession | null> {
  if (auth === "none") return null;
  if (!provider) {
    if (auth === "required") {
      throw new MobileApiError({
        kind: "authentication",
        code: "AUTHENTICATION_UNAVAILABLE",
        message: "安全登录能力尚未接入当前构建。",
      });
    }
    return null;
  }
  try {
    const session = capturedAccessSession(await provider.readAccessSession());
    if (auth === "required" && !session) {
      throw new MobileApiError({
        kind: "authentication",
        code: "AUTHENTICATION_REQUIRED",
        message: "请先登录后再继续。",
      });
    }
    return session;
  } catch (error) {
    if (error instanceof MobileApiError) throw error;
    if (isMobileApiSessionRecoveryError(error)) {
      throw new MobileApiError({
        kind: error.sessionInvalidated ? "authentication" : error.kind === "network" ? "network" : "server",
        code: error.code,
        message: error.message,
        retryable: error.retryable,
        cause: error,
      });
    }
    throw new MobileApiError({
      kind: "authentication",
      code: "SESSION_READ_FAILED",
      message: "无法读取安全会话，请重新登录。",
      cause: error,
    });
  }
}

export function createMobileApiClient(options: CreateMobileApiClientOptions): MobileApiClient {
  let recovery: { readonly binding: string; readonly result: Promise<MobileApiAccessSession | null> } | null = null;
  const fetchImplementation = options.fetchImplementation ?? fetch;
  const createRequestId = options.createRequestId ?? defaultRequestId;

  async function recoverAccessSession(expected: MobileApiAccessSession): Promise<MobileApiAccessSession | null> {
    const provider = options.sessionProvider;
    if (!provider) return null;
    if (!recovery || recovery.binding !== expected.sessionBinding) {
      const ticket = { binding: expected.sessionBinding, result: Promise.resolve().then(() => provider.recoverAccessSession(expected)) };
      recovery = ticket;
      const finish = () => { if (recovery === ticket) recovery = null; };
      void ticket.result.then(finish, finish);
    }
    try {
      const result = capturedAccessSession(await recovery.result);
      if (result && result.sessionBinding !== expected.sessionBinding) throw new MobileApiError({ kind: "authentication", code: "REQUEST_SESSION_CHANGED", message: "请求所属的安全会话已变化，请重新验证。" });
      return result;
    } catch (error) {
      if (error instanceof MobileApiError) throw error;
      if (isMobileApiSessionRecoveryError(error)) {
        throw new MobileApiError({
          kind: error.sessionInvalidated ? "authentication" : error.kind === "network" ? "network" : "server",
          code: error.code,
          message: error.message,
          retryable: error.retryable,
          cause: error,
        });
      }
      throw new MobileApiError({
        kind: "authentication",
        code: "SESSION_RECOVERY_FAILED",
        message: "登录状态恢复失败，请重新登录。",
        cause: error,
      });
    }
  }

  async function requestWithMetadata<T>(path: string, requestOptions: MobileApiRequestOptions = {}): Promise<MobileApiResponse<T>> {
    requestOptions = { ...requestOptions };
    requestOptions.assertSessionBinding?.();
    if (options.configuration.status === "unavailable") {
      throw new MobileApiError({
        kind: "configuration",
        code: options.configuration.reason === "configuration-missing"
          ? "API_CONFIGURATION_MISSING"
          : "API_CONFIGURATION_INVALID",
        message: options.configuration.message,
      });
    }

    const method = requestOptions.method ?? "GET";
    const auth = requestOptions.auth ?? "required";
    const publicRegistration = /^\/api\/auth\/registration\/(consumer|store)\/(availability|sms|complete)$/u.test(path);
    if (publicRegistration && (auth !== "none" || requestOptions.replayPolicy !== "never" || requestOptions.idempotencyKey)) {
      throw new MobileApiError({ kind: "configuration", code: "REGISTRATION_REQUEST_INVALID", message: "注册请求不能携带已有身份或自动重试。" });
    }
    const privateImage = requestOptions.responseType === "private-image";
    const upload = requestOptions.photoUpload ?? requestOptions.binaryUpload;
    const binaryUpload = requestOptions.binaryUpload;
    const isAfterSaleEvidencePath = /^\/api\/after-sales\/[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}\/evidence$/u.test(path)
      || /^\/api\/after-sales\/fulfillments\/[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}\/staged-evidence$/u.test(path);
    const isRealNameFilePath = /^\/api\/account\/real-name\/files\?purpose=(?:id_front|id_back)$/u.test(path);
    if (binaryUpload && (method !== "POST" || auth !== "required" || requestOptions.body !== undefined || privateImage
      || requestOptions.replayPolicy !== "never" || !requestOptions.idempotencyKey
      || (!isAfterSaleEvidencePath && !isRealNameFilePath)
      || !(binaryUpload.bytes instanceof Uint8Array) || binaryUpload.bytes.byteLength < 16 || binaryUpload.bytes.byteLength > 8 * 1024 * 1024
      || !["image/png", "image/jpeg", "image/webp"].includes(binaryUpload.contentType) || !binaryUpload.fileName.trim() || binaryUpload.fileName.length > 120)) {
      throw new MobileApiError({
        kind: "configuration",
        code: isRealNameFilePath ? "REAL_NAME_FILE_UPLOAD_INVALID" : "AFTER_SALE_EVIDENCE_UPLOAD_INVALID",
        message: isRealNameFilePath ? "实名证件照上传请求不符合要求，请选择 8MB 以内的清晰图片。" : "售后凭证上传请求不符合要求。",
      });
    }
    if (requestOptions.photoUpload && (method !== "POST" || auth !== "required" || requestOptions.body !== undefined || privateImage
      || requestOptions.replayPolicy !== "never" || !requestOptions.idempotencyKey
      || !/^\/api\/ai\/try-on\/person-photos\/[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}\/upload$/u.test(path)
      || !(requestOptions.photoUpload.bytes instanceof Uint8Array) || requestOptions.photoUpload.bytes.byteLength < 16 || requestOptions.photoUpload.bytes.byteLength > 7000000
      || !["image/png", "image/jpeg", "image/webp"].includes(requestOptions.photoUpload.contentType))) {
      throw new MobileApiError({ kind: "configuration", code: "PERSON_PHOTO_UPLOAD_INVALID", message: "本人照片上传请求不符合要求。" });
    }
    if (privateImage && (method !== "GET" || auth !== "required" || !isAgentPrivateImagePath(path))) {
      throw new MobileApiError({ kind: "configuration", code: "PRIVATE_IMAGE_REQUEST_INVALID", message: "私有图片必须通过本人结果入口读取。" });
    }
    const idempotencyKey = validatedIdempotencyKey(requestOptions.idempotencyKey);
    if ((method === "GET" || method === "HEAD") && requestOptions.body !== undefined) {
      throw new MobileApiError({
        kind: "configuration",
        code: "READ_REQUEST_BODY_FORBIDDEN",
        message: `${method} 请求不能携带 JSON body。`,
      });
    }
    const headers = validatedHeaders(requestOptions.headers);
    if (privateImage) { headers.set("Accept", "image/png, image/jpeg, image/webp"); headers.set("Cache-Control", "no-store"); }
    const clientRequestId = createRequestId();
    headers.set("X-Client-Platform", options.metadata.platform);
    headers.set("X-Client-Version", options.metadata.version);
    headers.set("X-Request-Id", clientRequestId);
    if (idempotencyKey) headers.set("Idempotency-Key", idempotencyKey);

    let body: string | ArrayBuffer | undefined;
    if (upload) {
      body = Uint8Array.from(upload.bytes).buffer;
      headers.set("Content-Type", upload.contentType);
      headers.set("Content-Length", String(body.byteLength));
      headers.set("Cache-Control", "no-store");
      if (binaryUpload) headers.set("X-File-Name", encodeURIComponent(binaryUpload.fileName));
    }
    if (requestOptions.body !== undefined) {
      try {
        body = JSON.stringify(requestOptions.body);
      } catch (cause) {
        throw new MobileApiError({
          kind: "configuration",
          code: "REQUEST_BODY_NOT_SERIALIZABLE",
          message: "请求内容无法序列化。",
          cause,
        });
      }
      headers.set("Content-Type", "application/json");
    }

    const timeoutMs = validatedTimeout(requestOptions.timeoutMs ?? options.configuration.timeoutMs, options.configuration.timeoutMs);
    const url = `${options.configuration.baseUrl}${validatedPath(path)}`;
    const lifetime = createMobileRequestLifetime({ timeoutMs, signal: requestOptions.signal, assertSessionBinding: requestOptions.assertSessionBinding });

    async function assertCapturedSession(expected: MobileApiAccessSession | null): Promise<void> {
      const current = await lifetime.wait(() => accessSession(options.sessionProvider, auth === "none" ? "none" : "optional"));
      if ((current?.sessionBinding ?? null) !== (expected?.sessionBinding ?? null)) {
        throw new MobileApiError({ kind: "authentication", code: "REQUEST_SESSION_CHANGED", message: "请求所属的安全会话已变化，请重新验证。" });
      }
    }

    async function send(session: MobileApiAccessSession | null): Promise<Response> {
      await assertCapturedSession(session);
      try {
        const attemptHeaders = new Headers(headers);
        if (session) attemptHeaders.set("Authorization", `Bearer ${session.accessToken}`);
        const transport = privateImage ? options.privateImageFetchImplementation ?? fetchImplementation : fetchImplementation;
        return await lifetime.wait(async () => {
          const response = await transport(url, { method, headers: attemptHeaders, body, signal: lifetime.signal, ...(privateImage || upload || publicRegistration ? { redirect: "error", credentials: "omit", cache: "no-store" } as const : {}) });
          if (publicRegistration && (response.redirected || response.url && response.url !== url)) {
            await response.body?.cancel();
            throw new MobileApiError({ kind: "protocol", code: "REGISTRATION_REDIRECT_FORBIDDEN", message: "注册服务地址无效。" });
          }
          if ((privateImage || upload) && (lifetime.signal.aborted || response.redirected || response.url && response.url !== url)) {
            await response.body?.cancel();
            lifetime.assertActive();
            throw new MobileApiError({ kind: "protocol", code: "PRIVATE_IMAGE_REDIRECT_FORBIDDEN", message: "私有图片来源不符合要求。" });
          }
          if (privateImage) {
            try { lifetime.assertActive(); await assertCapturedSession(session); }
            catch (error) { await response.body?.cancel(); throw error; }
          }
          return response;
        });
      } catch (cause) {
        if (cause instanceof MobileApiError) throw cause;
        throw new MobileApiError({
          kind: "network",
          code: "NETWORK_UNAVAILABLE",
          message: "网络连接不可用，请检查后重试。",
          retryable: true,
          cause,
        });
      }
    }

    try {
      const initialSession = await lifetime.wait(() => accessSession(options.sessionProvider, auth));
      if (requestOptions.expectedSessionBinding !== undefined && (requestOptions.expectedSessionBinding.length < 16
        || requestOptions.expectedSessionBinding !== initialSession?.sessionBinding)) {
        throw new MobileApiError({ kind: "authentication", code: "REQUEST_SESSION_CHANGED", message: "请求所属的安全会话已变化，请重新验证。" });
      }
      let response = await send(initialSession);
      lifetime.assertActive();
      await assertCapturedSession(initialSession);
      if (
        response.status === 401
        && auth !== "none"
        && options.sessionProvider
        && initialSession
        && canReplayAfterAuthentication(method, idempotencyKey, requestOptions.replayPolicy)
      ) {
        if (privateImage) await lifetime.wait(async () => { await response.body?.cancel(); });
        const recoveredSession = await lifetime.wait(() => recoverAccessSession(initialSession));
        if (recoveredSession) response = await send(recoveredSession);
      }
      // Rate limited (2026-11-09: tab switching tripped 180/min and every screen said "无法连接"): a safe read waits
      // the server's Retry-After (at most 10 s) and tries once more; writes are never repeated here.
      if (response.status === 429 && (method === "GET" || method === "HEAD") && requestOptions.replayPolicy !== "never") {
        const waitMs = rateLimitWaitMs(response.headers.get("Retry-After"));
        await lifetime.wait(async () => { await response.body?.cancel(); });
        await lifetime.wait(() => new Promise<void>(resolve => setTimeout(resolve, waitMs)));
        lifetime.assertActive();
        response = await send(initialSession);
      }
      if (!response.ok) {
        if (privateImage) {
          await lifetime.wait(async () => { await response.body?.cancel(); });
          throw new MobileApiError({ kind: response.status === 401 ? "authentication" : "server", code: errorCodeForStatus(response.status), status: response.status, message: "私有结果暂不可访问，请重新读取。", retryable: response.status >= 500 });
        }
        await lifetime.wait(() => throwResponseError(response));
      }
      const data = await lifetime.wait(() => privateImage ? readPrivateImage(response, lifetime.signal) : parsedResponse(response)) as T;
      await assertCapturedSession(initialSession);
      lifetime.assertActive();
      return {
        data,
        status: response.status,
        clientRequestId,
        requestId: safeText(response.headers.get("X-Request-Id")),
        traceId: safeText(response.headers.get("X-Trace-Id")),
        idempotencyKey: safeText(response.headers.get("X-Idempotency-Key")),
        idempotencyReplayed: idempotencyReplayHeader(response),
      };
    } finally {
      lifetime.dispose();
    }
  }

  async function request<T>(path: string, requestOptions: MobileApiRequestOptions = {}): Promise<T> {
    return (await requestWithMetadata<T>(path, requestOptions)).data;
  }

  return { request, requestWithMetadata };
}
