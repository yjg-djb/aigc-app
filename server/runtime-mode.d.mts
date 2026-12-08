type RuntimeMode = "production" | "staging" | "development" | "demo";
export const RUNTIME_MODES: readonly RuntimeMode[];
export function resolveServerRuntimeMode(configuredMode?: string, nodeEnv?: string): RuntimeMode;
export function isPresentationDemoAllowed(runtimeMode: RuntimeMode): boolean;
export function isLocalAdapterAllowed(runtimeMode: RuntimeMode): boolean;
export function requiresCloudDatabase(runtimeMode: RuntimeMode): boolean;
