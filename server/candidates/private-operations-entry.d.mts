import type { Server } from "node:http";
import type { PrivateOperationsCandidateConfiguration } from "./private-operations-configuration.mjs";

export function startPrivateOperationsCandidate<Result = Server>(options?: {
  loadRuntime: () => Promise<{
    startServer(options: { readonly privateOperationsCandidate: PrivateOperationsCandidateConfiguration }): Result | Promise<Result>;
  }>;
}): Promise<Result>;
