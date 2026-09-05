import { isMobileApiSessionRecoveryError, type MobileApiSessionProvider } from "../auth/sessionContract.ts";
import type { MobileApiConfiguration } from "../../shared/config/mobileRuntime.ts";
import { MobileApiError } from "./apiError.ts";

export type MobileApiMethod = "GET" | "HEAD" | "POST" | "PUT" | "PATCH" | "DELETE";
export type MobileApiAuthMode = "none" | "optional" | "required";

export type MobileApiRequestOptions = {
  readonly method?: MobileApiMethod;
  readonly body?: unknown;
  readonly headers?: Readonly<Record<string, string>>;
  readonly auth?: MobileApiAuthMode;
  readonly idempotencyKey?: string;
  readonly replayPolicy?: "never" | "safe-read";
  readonly signal?: AbortSignal;
  readonly timeoutMs?: number;
  /** Local lifecycle fence, checked after token acquisition and before every network attempt. Never sent on the wire. */
  readonly assertSessionBinding?: () => void;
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
  const serialized = await response.text();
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

async function throwResponseError(response: Response): Promise<never> {
  const payload = errorPayload(await parsedResponse(response));
  const traceId = safeText(payload.traceId) ?? response.headers.get("X-Trace-Id");
  throw new MobileApiError({
    kind: response.status === 401 ? "authentication" : "server",
    code: safeText(payload.code) ?? errorCodeForStatus(response.status),
    message: safeText(payload.message) ?? (response.status >= 500 ? "服务处理失败，请稍后重试。" : "请求失败，请检查后重试。"),
    status: response.status,
    traceId,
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

async function accessToken(provider: MobileApiSessionProvider | undefined, auth: MobileApiAuthMode): Promise<string | null> {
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
    const token = await provider.readAccessToken();
    if (auth === "required" && !token) {
      throw new MobileApiError({
        kind: "authentication",
        code: "AUTHENTICATION_REQUIRED",
        message: "请先登录后再继续。",
      });
    }
    return token;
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
  let recoveryPromise: Promise<string | null> | null = null;
  const fetchImplementation = options.fetchImplementation ?? fetch;
  const createRequestId = options.createRequestId ?? defaultRequestId;

  async function recoverAccessToken(): Promise<string | null> {
    if (!options.sessionProvider) return null;
    if (!recoveryPromise) {
      recoveryPromise = options.sessionProvider.recoverAccessToken().finally(() => {
        recoveryPromise = null;
      });
    }
    try {
      return await recoveryPromise;
    } catch (error) {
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
    const idempotencyKey = validatedIdempotencyKey(requestOptions.idempotencyKey);
    if ((method === "GET" || method === "HEAD") && requestOptions.body !== undefined) {
      throw new MobileApiError({
        kind: "configuration",
        code: "READ_REQUEST_BODY_FORBIDDEN",
        message: `${method} 请求不能携带 JSON body。`,
      });
    }
    const headers = validatedHeaders(requestOptions.headers);
    const clientRequestId = createRequestId();
    headers.set("X-Client-Platform", options.metadata.platform);
    headers.set("X-Client-Version", options.metadata.version);
    headers.set("X-Request-Id", clientRequestId);
    if (idempotencyKey) headers.set("Idempotency-Key", idempotencyKey);

    let body: string | undefined;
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
    const initialToken = await accessToken(options.sessionProvider, auth);
    const url = `${options.configuration.baseUrl}${validatedPath(path)}`;

    async function send(token: string | null): Promise<Response> {
      requestOptions.assertSessionBinding?.();
      const controller = new AbortController();
      let timedOut = false;
      const cancel = () => controller.abort();
      requestOptions.signal?.addEventListener("abort", cancel, { once: true });
      if (requestOptions.signal?.aborted) controller.abort();
      const timer = setTimeout(() => {
        timedOut = true;
        controller.abort();
      }, timeoutMs);
      try {
        const attemptHeaders = new Headers(headers);
        if (token) attemptHeaders.set("Authorization", `Bearer ${token}`);
        return await fetchImplementation(url, { method, headers: attemptHeaders, body, signal: controller.signal });
      } catch (cause) {
        if (timedOut) {
          throw new MobileApiError({
            kind: "timeout",
            code: "REQUEST_TIMEOUT",
            message: "请求超时，请检查网络后重试。",
            retryable: true,
            cause,
          });
        }
        if (requestOptions.signal?.aborted) {
          throw new MobileApiError({
            kind: "cancelled",
            code: "REQUEST_CANCELLED",
            message: "请求已取消。",
            cause,
          });
        }
        throw new MobileApiError({
          kind: "network",
          code: "NETWORK_UNAVAILABLE",
          message: "网络连接不可用，请检查后重试。",
          retryable: true,
          cause,
        });
      } finally {
        clearTimeout(timer);
        requestOptions.signal?.removeEventListener("abort", cancel);
      }
    }

    let response = await send(initialToken);
    requestOptions.assertSessionBinding?.();
    if (
      response.status === 401
      && auth !== "none"
      && options.sessionProvider
      && canReplayAfterAuthentication(method, idempotencyKey, requestOptions.replayPolicy)
    ) {
      const recoveredToken = await recoverAccessToken();
      if (recoveredToken) response = await send(recoveredToken);
    }
    if (!response.ok) await throwResponseError(response);
    return {
      data: await parsedResponse(response) as T,
      status: response.status,
      clientRequestId,
      requestId: safeText(response.headers.get("X-Request-Id")),
      traceId: safeText(response.headers.get("X-Trace-Id")),
      idempotencyKey: safeText(response.headers.get("X-Idempotency-Key")),
      idempotencyReplayed: idempotencyReplayHeader(response),
    };
  }

  async function request<T>(path: string, requestOptions: MobileApiRequestOptions = {}): Promise<T> {
    return (await requestWithMetadata<T>(path, requestOptions)).data;
  }

  return { request, requestWithMetadata };
}
