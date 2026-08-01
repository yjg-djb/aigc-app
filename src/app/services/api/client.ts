import { isPresentationDemoMode } from "../../utils/runtimeMode";
import { recordApiMetric } from "../telemetry";
import { ApiRequestError } from "./errors";

export { ApiRequestError } from "./errors";

type ApiAccessTokenProvider = () => string | null | Promise<string | null>;
type ApiAuthRequiredListener = (error: ApiRequestError) => void;

let accessTokenProvider: ApiAccessTokenProvider | null = null;
let sessionRecoveryProvider: ApiAccessTokenProvider | null = null;
let sessionRecoveryPromise: Promise<string | null> | null = null;
let lastRejectedAccessToken: string | null | undefined;
const authRequiredListeners = new Set<ApiAuthRequiredListener>();

const configuredApiBaseUrl = String(import.meta.env.VITE_API_BASE_URL ?? "").trim().replace(/\/+$/, "");
const configuredApiRequestTimeoutMs = Number(import.meta.env.VITE_API_REQUEST_TIMEOUT_MS);
export const apiRequestTimeoutMs = Number.isFinite(configuredApiRequestTimeoutMs)
  ? Math.min(120_000, Math.max(5_000, configuredApiRequestTimeoutMs))
  : 20_000;
export const presentationDemoRequest = isPresentationDemoMode();
const localStaticPreviewApiBaseUrl = typeof window !== "undefined"
  && ["localhost", "127.0.0.1"].includes(window.location.hostname)
  && window.location.port === "5173"
  ? "http://127.0.0.1:8787"
  : "";
export const apiBaseUrl = configuredApiBaseUrl || localStaticPreviewApiBaseUrl;

export function setApiAccessTokenProvider(provider: ApiAccessTokenProvider | null) {
  accessTokenProvider = provider;
}

export function setApiSessionRecoveryProvider(provider: ApiAccessTokenProvider | null) {
  sessionRecoveryProvider = provider;
  sessionRecoveryPromise = null;
  lastRejectedAccessToken = undefined;
}

export function onApiAuthRequired(listener: ApiAuthRequiredListener) {
  authRequiredListeners.add(listener);
  return () => {
    authRequiredListeners.delete(listener);
  };
}

async function recoverApiAccessToken() {
  if (!sessionRecoveryProvider) return null;
  if (!sessionRecoveryPromise) {
    sessionRecoveryPromise = Promise.resolve()
      .then(() => sessionRecoveryProvider?.() ?? null)
      .finally(() => {
        sessionRecoveryPromise = null;
      });
  }
  return sessionRecoveryPromise;
}

type ApiTransportResponse = {
  response: Response;
  bodyText: string;
};

type ApiResponsePayload = {
  message?: string;
  generationId?: string;
  retryable?: boolean;
  code?: string;
  retryAfterSeconds?: number;
  requestId?: string;
  [key: string]: unknown;
};

function parseJsonBody(bodyText: string): ApiResponsePayload {
  if (!bodyText) return {};
  try {
    return JSON.parse(bodyText) as ApiResponsePayload;
  } catch {
    return {};
  }
}

async function fetchApiResponse(
  path: string,
  init: RequestInit | undefined,
  accessToken: string | null,
): Promise<ApiTransportResponse> {
  const startedAt = typeof performance === "undefined" ? Date.now() : performance.now();
  const requestId = `web-${crypto.randomUUID()}`;
  const controller = new AbortController();
  const callerSignal = init?.signal;
  let timedOut = false;
  const abortFromCaller = () => controller.abort(callerSignal?.reason);
  if (callerSignal?.aborted) abortFromCaller();
  else callerSignal?.addEventListener("abort", abortFromCaller, { once:true });
  const timeoutId = setTimeout(() => {
    timedOut = true;
    controller.abort();
  }, apiRequestTimeoutMs);
  try {
    const response = await fetch(`${apiBaseUrl}${path}`, {
      ...init,
      signal:controller.signal,
      headers: {
        "Content-Type": "application/json",
        "X-Request-Id": requestId,
        ...(accessToken ? { Authorization: `Bearer ${accessToken}` } : {}),
        ...(presentationDemoRequest ? { "X-Zdy-Presentation-Demo": "1" } : {}),
        ...(init?.headers ?? {}),
      },
    });
    const bodyText = await response.text();
    recordApiMetric(
      path,
      (typeof performance === "undefined" ? Date.now() : performance.now()) - startedAt,
      response.status,
    );
    return { response, bodyText };
  } catch (error) {
    recordApiMetric(
      path,
      (typeof performance === "undefined" ? Date.now() : performance.now()) - startedAt,
      0,
    );
    if (!timedOut && callerSignal?.aborted) throw error;
    if (timedOut) {
      throw new ApiRequestError(
        "请求等待时间过长，服务器可能仍在处理；请重试并保持当前操作内容不变",
        0,
        { retryable:true, code:"REQUEST_TIMEOUT", requestId },
      );
    }
    throw new ApiRequestError(
      "服务暂时无法连接，请检查网络后重试",
      0,
      { retryable:true, code:"NETWORK_ERROR", requestId },
    );
  } finally {
    clearTimeout(timeoutId);
    callerSignal?.removeEventListener("abort", abortFromCaller);
  }
}

function notifyApiAuthRequired(error: ApiRequestError, rejectedAccessToken: string | null) {
  if (lastRejectedAccessToken === rejectedAccessToken) return;
  lastRejectedAccessToken = rejectedAccessToken;
  authRequiredListeners.forEach(listener => listener(error));
}

export async function apiRequest<T>(path: string, init?: RequestInit): Promise<T> {
  let accessToken = await accessTokenProvider?.() ?? null;
  let transport = await fetchApiResponse(path, init, accessToken);
  let { response, bodyText } = transport;

  if (response.status === 401 && !presentationDemoRequest && sessionRecoveryProvider) {
    try {
      const recoveredAccessToken = await recoverApiAccessToken();
      if (recoveredAccessToken) {
        accessToken = recoveredAccessToken;
        transport = await fetchApiResponse(path, init, accessToken);
        response = transport.response;
        bodyText = transport.bodyText;
      }
    } catch {
      throw new ApiRequestError(
        "登录状态暂时无法校验，请检查网络后重试",
        0,
        {
          retryable: true,
          code: "SESSION_REFRESH_FAILED",
          requestId: response.headers.get("x-request-id") || undefined,
        },
      );
    }
  }

  const payload = parseJsonBody(bodyText);
  if (!response.ok) {
    const error = new ApiRequestError(
      payload?.message || "服务暂时不可用，请稍后重试",
      response.status,
      {
        generationId: payload?.generationId,
        retryable: payload?.retryable,
        code: payload?.code,
        retryAfterSeconds: payload?.retryAfterSeconds,
        requestId: payload?.requestId || response.headers.get("x-request-id") || undefined,
      },
    );
    if (response.status === 401 && !presentationDemoRequest && sessionRecoveryProvider) {
      notifyApiAuthRequired(error, accessToken);
    }
    throw error;
  }
  lastRejectedAccessToken = undefined;
  return payload as T;
}

export async function apiTextRequest(path: string, init?: RequestInit): Promise<{ text: string; filename?: string }> {
  let accessToken = await accessTokenProvider?.() ?? null;
  let transport = await fetchApiResponse(path, init, accessToken);
  let { response, bodyText } = transport;
  if (response.status === 401 && !presentationDemoRequest && sessionRecoveryProvider) {
    const recoveredAccessToken = await recoverApiAccessToken();
    if (recoveredAccessToken) {
      accessToken = recoveredAccessToken;
      transport = await fetchApiResponse(path, init, accessToken);
      response = transport.response;
      bodyText = transport.bodyText;
    }
  }
  if (!response.ok) {
    const payload = parseJsonBody(bodyText);
    throw new ApiRequestError(payload?.message || "文件导出失败，请稍后重试", response.status, {
      code:payload?.code,
      requestId:payload?.requestId || response.headers.get("x-request-id") || undefined,
    });
  }
  const disposition = response.headers.get("content-disposition") || "";
  const filename = disposition.match(/filename="?([^";]+)"?/iu)?.[1];
  return { text:bodyText, filename };
}
