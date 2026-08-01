import { presentationDemoEnabled } from "../runtime/runtimeMode";
import { recordApiMetric } from "./telemetry";

let accessTokenProvider: (() => string | null | Promise<string | null>) | null = null;
let sessionRecoveryProvider: (() => string | null | Promise<string | null>) | null = null;
let sessionRecoveryPromise: Promise<string | null> | null = null;

const configuredApiBaseUrl = String(import.meta.env.VITE_API_BASE_URL ?? "").trim().replace(/\/+$/, "");
const localStaticPreviewApiBaseUrl = typeof window !== "undefined"
  && ["localhost", "127.0.0.1"].includes(window.location.hostname)
  && window.location.port === "5173"
  ? "http://127.0.0.1:8787"
  : "";
const apiBaseUrl = configuredApiBaseUrl || localStaticPreviewApiBaseUrl;

export function setApiAccessTokenProvider(provider: (() => string | null | Promise<string | null>) | null) {
  accessTokenProvider = provider;
}

export function setApiSessionRecoveryProvider(provider: (() => string | null | Promise<string | null>) | null) {
  sessionRecoveryProvider = provider;
  sessionRecoveryPromise = null;
}

async function recoverSession(): Promise<string | null> {
  if (!sessionRecoveryProvider) return null;
  if (!sessionRecoveryPromise) {
    sessionRecoveryPromise = Promise.resolve(sessionRecoveryProvider()).finally(() => {
      sessionRecoveryPromise = null;
    });
  }
  return sessionRecoveryPromise;
}

async function sendRequest(path: string,init: RequestInit | undefined,accessToken: string | null): Promise<Response> {
  return fetch(`${apiBaseUrl}${path}`, {
    ...init,
    headers: {
      "Content-Type": "application/json",
      ...(accessToken ? { Authorization: `Bearer ${accessToken}` } : {}),
      ...(presentationDemoEnabled ? { "X-Zdy-Presentation-Demo": "1" } : {}),
      ...(init?.headers ?? {}),
    },
  });
}

export async function apiRequest<T>(path: string, init?: RequestInit): Promise<T> {
  const started=performance.now();
  let response:Response;
  try { response=await sendRequest(path,init,await accessTokenProvider?.() ?? null); }
  catch(error){ recordApiMetric(path,performance.now()-started,0);throw error; }
  if (response.status === 401 && !presentationDemoEnabled && sessionRecoveryProvider) {
    const recoveredToken = await recoverSession();
    if (recoveredToken) response = await sendRequest(path,init,recoveredToken);
  }
  recordApiMetric(path,performance.now()-started,response.status);
  const payload = await response.json().catch(() => ({}));
  if (!response.ok) {
    throw new Error(payload?.message || "服务暂时不可用，请稍后重试");
  }
  return payload as T;
}
