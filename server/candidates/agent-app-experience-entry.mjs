import { pathToFileURL } from "node:url";
import { startAppApi } from "../api/app-api.mjs";
import { startConfiguredAgentAppHost } from "./agent-app-resources.ts";
import { validateAgentAppApiEnvironment } from "./agent-app-api-configuration.mjs";

/** One lifecycle and public App API. Agent routes execute through the managed host before the legacy AI gate. */
export async function startAgentAppExperience({ startHost = startConfiguredAgentAppHost, loadRuntime = () => import("../bootstrap.mjs") } = {}) {
  const environment = Object.freeze({ ...process.env });
  const companion = validateAgentAppApiEnvironment(environment);
  // Both components capture the same DB/OIDC values. Only the Agent's private listener is overridden.
  const agent = await startHost({ environment: { ...environment, API_HOST: "127.0.0.1", API_PORT: "0" }, services: {} });
  try {
    const api = await startAppApi({ environment, loadRuntime: async () => {
      const runtime = await loadRuntime();
      return { startServer: () => runtime.startServer({ agentAppCompanion: companion, agentApp: agent, returnRuntime: true, manageSignals: false }) };
    } });
    return Object.freeze({ address: api.server.address(), snapshot: agent.snapshot,
      async shutdown(signal = "manual") { await api.shutdown(signal); } });
  } catch (cause) {
    try { await agent.shutdown("app-api-startup-failure"); }
    catch (cleanupError) { throw new AggregateError([cause, cleanupError], "AGENT_EXPERIENCE_START_AND_CLEANUP_FAILED", { cause: cleanupError }); }
    throw cause;
  }
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
  try {
    const runtime = await startAgentAppExperience();
    const close = signal => { void runtime.shutdown(signal).catch(() => { console.error("AGENT_EXPERIENCE_SHUTDOWN_FAILED"); process.exitCode = 1; }); };
    process.once("SIGINT", () => close("SIGINT")); process.once("SIGTERM", () => close("SIGTERM"));
    console.log(JSON.stringify({ event: "agent_experience_started", address: runtime.address }));
  } catch { console.error("AGENT_EXPERIENCE_START_FAILED"); process.exitCode = 1; }
}
