export const RUNTIME_MODES = ["production", "staging", "development", "demo"];

export function resolveServerRuntimeMode(configuredMode, nodeEnv) {
  const normalizedMode = String(configuredMode || "").trim().toLowerCase();
  if (normalizedMode && !RUNTIME_MODES.includes(normalizedMode)) {
    throw new Error(`Unsupported APP_RUNTIME_MODE: ${configuredMode}`);
  }
  if (nodeEnv === "production" && (normalizedMode === "development" || normalizedMode === "demo")) {
    throw new Error(`NODE_ENV=production cannot use APP_RUNTIME_MODE=${normalizedMode}`);
  }
  if (normalizedMode) return normalizedMode;
  return nodeEnv === "production" ? "production" : "development";
}

export function isPresentationDemoAllowed(runtimeMode) {
  return runtimeMode === "demo";
}

export function isLocalAdapterAllowed(runtimeMode) {
  return runtimeMode === "development" || runtimeMode === "demo";
}

export function requiresCloudDatabase(runtimeMode) {
  return runtimeMode === "production" || runtimeMode === "staging";
}
