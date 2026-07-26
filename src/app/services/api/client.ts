import { isPresentationDemoMode } from "../../utils/runtimeMode";

type ApiAccessTokenProvider = () => string | null | Promise<string | null>;
type ApiAuthRequiredListener = (error: ApiRequestError) => void;

let accessTokenProvider: ApiAccessTokenProvider | null = null;
let sessionRecoveryProvider: ApiAccessTokenProvider | null = null;
let sessionRecoveryPromise: Promise<string | null> | null = null;
let lastRejectedAccessToken: string | null | undefined;
const authRequiredListeners = new Set<ApiAuthRequiredListener>();

const configuredApiBaseUrl = String(import.meta.env.VITE_API_BASE_URL ?? "").trim().replace(/\/+$/, "");
export const presentationDemoRequest = isPresentationDemoMode();
const localStaticPreviewApiBaseUrl = typeof window !== "undefined"
  && ["localhost", "127.0.0.1"].includes(window.location.hostname)
  && window.location.port === "5173"
  ? "http://127.0.0.1:8787"
  : "";
const apiBaseUrl = configuredApiBaseUrl || localStaticPreviewApiBaseUrl;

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

export class ApiRequestError extends Error {
  statusCode: number;
  generationId?: string;
  retryable: boolean;
  code?: string;
  retryAfterSeconds?: number;
  requestId?: string;

  constructor(
    message: string,
    statusCode: number,
    options?: {
      generationId?: string;
      retryable?: boolean;
      code?: string;
      retryAfterSeconds?: number;
      requestId?: string;
    },
  ) {
    super(message);
    this.name = "ApiRequestError";
    this.statusCode = statusCode;
    this.generationId = options?.generationId;
    this.retryable = Boolean(options?.retryable);
    this.code = options?.code;
    this.retryAfterSeconds = options?.retryAfterSeconds;
    this.requestId = options?.requestId;
  }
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

async function fetchApiResponse(path: string, init: RequestInit | undefined, accessToken: string | null) {
  try {
    return await fetch(`${apiBaseUrl}${path}`, {
      ...init,
      headers: {
        "Content-Type": "application/json",
        ...(accessToken ? { Authorization: `Bearer ${accessToken}` } : {}),
        ...(presentationDemoRequest ? { "X-Zdy-Presentation-Demo": "1" } : {}),
        ...(init?.headers ?? {}),
      },
    });
  } catch {
    throw new ApiRequestError(
      "服务暂时无法连接，请检查网络后重试",
      0,
      { retryable: true, code: "NETWORK_ERROR" },
    );
  }
}

function notifyApiAuthRequired(error: ApiRequestError, rejectedAccessToken: string | null) {
  if (lastRejectedAccessToken === rejectedAccessToken) return;
  lastRejectedAccessToken = rejectedAccessToken;
  authRequiredListeners.forEach(listener => listener(error));
}

export async function apiRequest<T>(path: string, init?: RequestInit): Promise<T> {
  let accessToken = await accessTokenProvider?.() ?? null;
  let response = await fetchApiResponse(path, init, accessToken);

  if (response.status === 401 && !presentationDemoRequest && sessionRecoveryProvider) {
    try {
      const recoveredAccessToken = await recoverApiAccessToken();
      if (recoveredAccessToken) {
        accessToken = recoveredAccessToken;
        response = await fetchApiResponse(path, init, accessToken);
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

  const payload = await response.json().catch(() => ({}));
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
