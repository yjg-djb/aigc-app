import type { Server } from "node:http";
import type { validateAgentAppApiEnvironment } from "./agent-app-api-configuration.mjs";

export function startAgentAppApiCompanion(options?: {
  readonly loadRuntime?: undefined;
}): Promise<Server>;

export function startAgentAppApiCompanion<Result>(options: {
  readonly loadRuntime: () => Promise<{
    startServer(options: { readonly agentAppCompanion: ReturnType<typeof validateAgentAppApiEnvironment> }): Result | Promise<Result>;
  }>;
}): Promise<Result>;
