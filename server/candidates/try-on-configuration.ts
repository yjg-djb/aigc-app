import { agentAppError } from "../context/agent-app-task.ts";

export function loadTryOnConfiguration(environment: Readonly<Record<string, string | undefined>>) {
  if (environment.AGENT_APP_TRY_ON_ENABLED === undefined || environment.AGENT_APP_TRY_ON_ENABLED === "false") return undefined;
  try {
    if (environment.AGENT_APP_TRY_ON_ENABLED !== "true" || environment.AGENT_APP_DESIGNER_ENABLED !== "true"
      || environment.AGENT_APP_MEDIA_MODE !== "private-gateway" || environment.AGENT_APP_REVIEW_MODE === undefined) throw Error();
    const values: unknown = JSON.parse(environment.AGENT_APP_TRY_ON_CATALOG_ORIGINS ?? "");
    if (!Array.isArray(values) || values.length > 20) throw Error();
    const catalogOrigins = values.map(value => {
      if (typeof value !== "string" || value !== value.trim()) throw Error();
      const url = new URL(value);
      if (url.protocol !== "https:" || url.username || url.password || url.search || url.hash || url.pathname !== "/") throw Error();
      return url.origin;
    });
    return Object.freeze({ catalogOrigins: Object.freeze([...new Set(catalogOrigins)]),
      personalRetentionMs: 86400000, personalUploadTtlMs: 900000, consentVersion: "personal-try-on-v1" });
  } catch { throw agentAppError("AI_TRY_ON_CONFIGURATION_INVALID", 500); }
}
