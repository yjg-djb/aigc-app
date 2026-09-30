import type { Server } from "node:http";
import type { ApiServerRuntime } from "./api/server.ts";
import type { startAgentAppHost } from "./candidates/agent-app-host.ts";
import type { createDesignerOrderRuntimeFromEnvironment } from "./candidates/designer-order-resources.ts";

type AgentHost = Awaited<ReturnType<typeof startAgentAppHost>>;
export interface StartServerOptions {
  readonly agentAppCompanion?: Readonly<{ submissionScope: string }>;
  /** Validated by the existing candidate configuration boundary before use. */
  readonly privateOperationsCandidate?: unknown;
  readonly agentApp?: Pick<AgentHost, "handleRequest" | "snapshot" | "shutdown"> & Partial<Pick<AgentHost, "readiness">>;
  readonly designerOrderTransports?: Parameters<typeof createDesignerOrderRuntimeFromEnvironment>[0]["transports"];
  readonly manageSignals?: boolean;
  readonly returnRuntime?: boolean;
}
export function startServer(options: StartServerOptions & { readonly returnRuntime: true }): Promise<ApiServerRuntime>;
export function startServer(options?: StartServerOptions & { readonly returnRuntime?: false }): Promise<Server>;
export function startServer(options: StartServerOptions): Promise<ApiServerRuntime | Server>;
