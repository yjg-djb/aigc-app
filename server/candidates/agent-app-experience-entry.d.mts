import type { ApiServerRuntime } from "../api/server.ts";
import type { startConfiguredAgentAppHost } from "./agent-app-resources.ts";
import type { validateAgentAppApiEnvironment } from "./agent-app-api-configuration.mjs";

type AgentHost = Awaited<ReturnType<typeof startConfiguredAgentAppHost>>;
export function startAgentAppExperience(options?: {
  startHost?: typeof startConfiguredAgentAppHost;
  loadRuntime?: () => Promise<{
    startServer(options: {
      readonly agentAppCompanion: ReturnType<typeof validateAgentAppApiEnvironment>;
      readonly agentApp: AgentHost;
      readonly returnRuntime: true;
      readonly manageSignals: false;
    }): ApiServerRuntime | Promise<ApiServerRuntime>;
  }>;
}): Promise<Readonly<{
  address: ReturnType<ApiServerRuntime["server"]["address"]>;
  snapshot: AgentHost["snapshot"];
  shutdown(signal?: string): Promise<void>;
}>>;
