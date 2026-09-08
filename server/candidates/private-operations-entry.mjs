import { pathToFileURL } from "node:url";
import { startAppApi } from "../api/app-api.mjs";
import { validatePrivateOperationsCandidateEnvironment } from "./private-operations-configuration.mjs";

/** Explicit candidate executable. No seed, pool, listener, worker or alternative authentication.
 * @param {{loadRuntime?: () => Promise<{startServer: (options: {privateOperationsCandidate: Readonly<{submissionScope: string}>}) => unknown}>}} [options]
 */
export async function startPrivateOperationsCandidate({ loadRuntime = () => import("../bootstrap.mjs") } = {}) {
  const candidate = validatePrivateOperationsCandidateEnvironment(process.env);
  return startAppApi({ loadRuntime: async () => {
    const runtime = await loadRuntime();
    if (!runtime || typeof runtime.startServer !== "function") throw Object.assign(new Error("候选运行模块缺少 startServer 入口。"), {
      code: "PRIVATE_OPERATIONS_CANDIDATE_RUNTIME_INVALID", statusCode: 500,
    });
    return { startServer: () => runtime.startServer({ privateOperationsCandidate: candidate }) };
  } });
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
  await startPrivateOperationsCandidate();
}
