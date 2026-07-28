export const RUNTIME_MODES = ["production", "staging", "development", "demo"] as const;

export type RuntimeMode = (typeof RUNTIME_MODES)[number];

function isRuntimeMode(value: string): value is RuntimeMode {
  return RUNTIME_MODES.includes(value as RuntimeMode);
}

export function resolveRuntimeMode(
  configuredMode: string | undefined,
  viteMode: string,
  isProductionBuild: boolean,
): RuntimeMode {
  const normalizedMode = configuredMode?.trim().toLowerCase();
  if (normalizedMode && !isRuntimeMode(normalizedMode)) {
    throw new Error(`不支持的 VITE_APP_RUNTIME_MODE：${configuredMode}`);
  }

  const resolvedMode: RuntimeMode = normalizedMode
    ? normalizedMode as RuntimeMode
    : viteMode === "staging"
      ? "staging"
      : isProductionBuild
        ? "production"
        : "development";

  if (viteMode === "production" && resolvedMode !== "production") {
    throw new Error("production 构建必须使用 production 运行模式");
  }

  return resolvedMode;
}

export function isPresentationDemoRequest(runtimeMode: RuntimeMode, search: string): boolean {
  return runtimeMode === "demo" && new URLSearchParams(search).get("demo") === "1";
}

export function requiresCloudConfiguration(runtimeMode: RuntimeMode): boolean {
  return runtimeMode === "production" || runtimeMode === "staging";
}

export function buildAccountStorageKey(
  runtimeMode: RuntimeMode,
  userId: string,
  businessDomain: string,
): string {
  const normalizedUserId = userId.trim();
  const normalizedDomain = businessDomain.trim();
  if (!normalizedUserId || !normalizedDomain) {
    throw new Error("账号存储 key 必须包含用户 ID 和业务域");
  }
  return `atelier:${runtimeMode}:user:${encodeURIComponent(normalizedUserId)}:${normalizedDomain}`;
}

export function buildEnvironmentStorageKey(runtimeMode: RuntimeMode, businessDomain: string): string {
  const normalizedDomain = businessDomain.trim();
  if (!normalizedDomain) throw new Error("环境存储 key 必须包含业务域");
  return `atelier:${runtimeMode}:${normalizedDomain}`;
}
