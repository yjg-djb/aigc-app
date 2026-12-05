export const DEFAULT_API_TIMEOUT_MS = 12_000;

export type MobileApiConfiguration =
  | {
      readonly status: "configured";
      readonly baseUrl: string;
      readonly timeoutMs: number;
    }
  | {
      readonly status: "unavailable";
      readonly reason: "configuration-missing" | "configuration-invalid";
      readonly message: string;
    };

export type MobilePublicEnvironment = {
  readonly apiBaseUrl?: string;
  readonly apiTimeoutMs?: string;
};

declare const process: {
  readonly env: {
    readonly EXPO_PUBLIC_API_BASE_URL?: string;
    readonly EXPO_PUBLIC_API_TIMEOUT_MS?: string;
    readonly EXPO_PUBLIC_MOBILE_ENV?: string;
    readonly EXPO_PUBLIC_PUBLIC_WEB_BASE_URL?: string;
  };
};

function isLoopback(hostname: string): boolean {
  return hostname === "localhost" || hostname === "127.0.0.1" || hostname === "[::1]";
}

function normalizedTimeout(value: string | undefined): number | null {
  if (!value?.trim()) return DEFAULT_API_TIMEOUT_MS;
  const parsed = Number(value);
  return Number.isInteger(parsed) && parsed >= 1_000 && parsed <= 60_000 ? parsed : null;
}

export function resolveMobileApiConfiguration(environment: MobilePublicEnvironment): MobileApiConfiguration {
  const candidate = environment.apiBaseUrl?.trim();
  if (!candidate) {
    return {
      status: "unavailable",
      reason: "configuration-missing",
      message: "移动端 API 地址尚未配置。",
    };
  }

  const timeoutMs = normalizedTimeout(environment.apiTimeoutMs);
  if (timeoutMs === null) {
    return {
      status: "unavailable",
      reason: "configuration-invalid",
      message: "移动端 API 超时时间必须是 1000–60000 毫秒之间的整数。",
    };
  }

  try {
    const url = new URL(candidate);
    const protocolAllowed = url.protocol === "https:" || (url.protocol === "http:" && isLoopback(url.hostname));
    if (!protocolAllowed || url.username || url.password || url.search || url.hash) {
      throw new Error("unsafe public API URL");
    }
    return {
      status: "configured",
      baseUrl: url.toString().replace(/\/+$/u, ""),
      timeoutMs,
    };
  } catch {
    return {
      status: "unavailable",
      reason: "configuration-invalid",
      message: "移动端 API 地址无效；非本机环境必须使用 HTTPS，且不能包含凭证、查询或锚点。",
    };
  }
}

export const mobileApiConfiguration = resolveMobileApiConfiguration({
  apiBaseUrl: process.env.EXPO_PUBLIC_API_BASE_URL,
  apiTimeoutMs: process.env.EXPO_PUBLIC_API_TIMEOUT_MS,
});

export function resolveMobilePublicWebBaseUrl(value: string | undefined): string | null {
  const candidate = value?.trim();
  if (!candidate) return null;
  try {
    const url = new URL(candidate);
    if (url.protocol !== "https:" || url.username || url.password || url.search || url.hash) return null;
    return url.toString().replace(/\/+$/u, "");
  } catch {
    return null;
  }
}

export const mobilePublicWebBaseUrl = resolveMobilePublicWebBaseUrl(process.env.EXPO_PUBLIC_PUBLIC_WEB_BASE_URL);

export type MobileBuildEnvironment = "development" | "staging" | "production";
export type MobileBuildEnvironmentConfiguration =
  | { readonly status: "configured"; readonly environment: MobileBuildEnvironment }
  | { readonly status: "unavailable"; readonly reason: "configuration-missing" | "configuration-invalid" };

/** This is the checked public mirror of MOBILE_ENV, never a native capability or release admission. */
export function resolveMobileBuildEnvironment(value: string | undefined): MobileBuildEnvironmentConfiguration {
  if (value === undefined) return { status: "unavailable", reason: "configuration-missing" };
  if (value !== "development" && value !== "staging" && value !== "production") {
    return { status: "unavailable", reason: "configuration-invalid" };
  }
  return { status: "configured", environment: value };
}

export const mobileBuildEnvironment = resolveMobileBuildEnvironment(process.env.EXPO_PUBLIC_MOBILE_ENV);
export const INTERNAL_TEST_API_BASE_URL = "https://staging.fcztcx.com/mobile-candidate/app-api";
/** A host change cannot hide internal diagnostics. Old/misconfigured packages retain them conservatively.
 * Production eligibility is enforced independently by app.config and the native candidate gates. */
export function isInternalTestBuild(
  configuration: MobileApiConfiguration = mobileApiConfiguration,
  buildEnvironment: MobileBuildEnvironmentConfiguration = mobileBuildEnvironment,
): boolean {
  return configuration.status !== "configured" || buildEnvironment.status !== "configured"
    || buildEnvironment.environment !== "production";
}
