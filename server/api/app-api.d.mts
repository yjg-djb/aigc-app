import type { Server } from "node:http";
import type { AiEngineStagingAdapter } from "../integrations/ai-engine-staging-adapter.ts";

interface AppApiStartOptions {
  readonly environment?: NodeJS.ProcessEnv;
  readonly createAdapter?: (environment: NodeJS.ProcessEnv) => Pick<AiEngineStagingAdapter, "contract">;
}

export function startAppApi(options?: AppApiStartOptions & {
  readonly loadRuntime?: undefined;
}): Promise<Server>;

export function startAppApi<Result>(options: AppApiStartOptions & {
  readonly loadRuntime: () => Promise<{
    startServer(): Result | Promise<Result>;
  }>;
}): Promise<Awaited<Result>>;
