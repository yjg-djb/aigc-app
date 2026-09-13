import { pathToFileURL } from "node:url";
import { startAppApi } from "../api/app-api.mjs";
import { validateAgentAppApiEnvironment } from "./agent-app-api-configuration.mjs";

/** Explicit companion entry. It only accepts an already migrated DB; model execution remains separately gated. */
export async function startAgentAppApiCompanion({ loadRuntime = () => import("../bootstrap.mjs") } = {}) {
  const candidate = validateAgentAppApiEnvironment(process.env);
  return startAppApi({ loadRuntime: async () => {
    const runtime = await loadRuntime();
    if (typeof runtime?.startServer !== "function") throw Error("AGENT_APP_API_RUNTIME_INVALID");
    return { startServer: () => runtime.startServer({ agentAppCompanion: candidate }) };
  } });
}
if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) await startAgentAppApiCompanion();
