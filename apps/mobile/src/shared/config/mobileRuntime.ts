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

export const INTERNAL_TEST_API_BASE_URL = "https://staging.fcztcx.com/mobile-candidate/app-api";
/** Internal test packages (staging API or a local server) show support diagnostics; a production package never does. */
export function isInternalTestBuild(configuration: MobileApiConfiguration = mobileApiConfiguration): boolean {
  if (configuration.status !== "configured") return true;
  const url = new URL(configuration.baseUrl);
  return configuration.baseUrl === INTERNAL_TEST_API_BASE_URL || isLoopback(url.hostname);
}
