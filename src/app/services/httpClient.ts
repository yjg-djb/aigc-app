import { presentationDemoEnabled } from "../runtime/runtimeMode";

let accessTokenProvider: (() => string | null | Promise<string | null>) | null = null;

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

export async function apiRequest<T>(path: string, init?: RequestInit): Promise<T> {
  const accessToken = await accessTokenProvider?.();
  const response = await fetch(`${apiBaseUrl}${path}`, {
    ...init,
    headers: {
      "Content-Type": "application/json",
      ...(accessToken ? { Authorization: `Bearer ${accessToken}` } : {}),
      ...(presentationDemoEnabled ? { "X-Zdy-Presentation-Demo": "1" } : {}),
      ...(init?.headers ?? {}),
    },
  });
  const payload = await response.json().catch(() => ({}));
  if (!response.ok) {
    throw new Error(payload?.message || "服务暂时不可用，请稍后重试");
  }
  return payload as T;
}
