import { allowedMediaPathPrefix } from "../context/ai-media-path.ts";
import { agentAppError } from "../context/agent-app-task.ts";

export function loadAgentAppMediaConfiguration(environment: Readonly<Record<string, string | undefined>>) {
  try {
    const raw = environment.AGENT_APP_MEDIA_ORIGIN, url = new URL(raw ?? ""), ttl = environment.AGENT_APP_MEDIA_TTL_MS ?? "";
    if (environment.AGENT_APP_MEDIA_MODE !== "private-gateway" || raw !== raw?.trim() || url.protocol !== "https:" || url.username || url.password
      || url.pathname !== "/" || url.search || url.hash || !/^[1-9][0-9]*$/u.test(ttl) || Number(ttl) < 60000 || Number(ttl) > 3600000) throw Error();
    const pathPrefix = environment.AGENT_APP_MEDIA_PATH_PREFIX ?? "";
    if (!allowedMediaPathPrefix(url.origin, pathPrefix)) throw Error();
    return Object.freeze({ origin: url.origin, pathPrefix, ttlMs: Number(ttl) });
  } catch { throw agentAppError("AI_AGENT_APP_MEDIA_CONFIGURATION_REQUIRED", 500); }
}
