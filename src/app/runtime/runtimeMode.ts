import { isPresentationDemoRequest, resolveRuntimeMode } from "./runtimeModePolicy";

export * from "./runtimeModePolicy";

export const appRuntimeMode = resolveRuntimeMode(
  import.meta.env.VITE_APP_RUNTIME_MODE,
  import.meta.env.MODE,
  import.meta.env.PROD,
);

export const presentationDemoEnabled = typeof window !== "undefined"
  && isPresentationDemoRequest(appRuntimeMode, window.location.search);
