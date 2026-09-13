import { createHash } from "node:crypto";
import { agentAppError } from "../context/agent-app-task.ts";
import { ossPrivateStorageIdentity, privateStorageIdentity } from "../context/ai-private-storage-identity.ts";
import type { PrivateResultStorageConfig } from "../engines/ai-private-result-storage.ts";
import type { OssPrivateResultStorageConfig } from "../engines/oss-private-result-storage.ts";

export type AgentAppResourceComponent = "database" | "identity" | "creative" | "display" | "artifacts" | "storage" | "review" | "issuer" | "models" | "designer";
export interface AgentAppResourceConfiguration {
  readonly databaseUrl: string;
  readonly identity: { readonly issuer: string; readonly audience: string; readonly jwksUrl: string };
  readonly creative: { readonly baseUrl: string; readonly token: string; readonly scopeHash: string };
  readonly display: { readonly baseUrl: string; readonly token: string; readonly scopeHash: string };
  readonly timeoutMs: number;
  readonly artifacts: { readonly origins: readonly string[]; readonly retentionMs: number };
  readonly storage: (PrivateResultStorageConfig & { readonly provider: "s3" }) | OssPrivateResultStorageConfig;
}
type Environment = Readonly<Record<string, string | undefined>>;
const invalid = () => agentAppError("AI_AGENT_APP_RESOURCE_CONFIGURATION_INVALID", 500);

/** Pure inspection: reports component names/codes, never values, URLs or credentials. */
function inspectAgentAppResourceConfiguration(environment: Environment) {
  const issues: { component: AgentAppResourceComponent; code: string }[] = [];
  function text(name: string) { const value = environment[name]; if (!value || value !== value.trim()) throw invalid(); return value; }
  function url(name: string, originOnly = false) {
    const value = new URL(text(name));
    if (value.protocol !== "https:" || value.username || value.password || value.search || value.hash || (originOnly && value.pathname !== "/")) throw invalid();
    return originOnly ? value.origin : value.toString().replace(/\/+$/u, "");
  }
  function integer(name: string, min: number, max: number) {
    const raw = text(name), value = Number(raw);
    if (!/^[1-9][0-9]*$/u.test(raw) || !Number.isSafeInteger(value) || value < min || value > max) throw invalid(); return value;
  }
  function component<T>(name: AgentAppResourceComponent, read: () => T): T | undefined {
    try { return read(); } catch { issues.push({ component: name, code: "CONFIGURATION_REQUIRED" }); return undefined; }
  }
  const databaseUrl = component("database", () => {
    const raw = text("DATABASE_URL"), parsed = new URL(raw);
    if (!["postgres:", "postgresql:"].includes(parsed.protocol) || !parsed.hostname || !parsed.username || !parsed.password || parsed.pathname.length < 2 || parsed.hash) throw invalid(); return raw;
  });
  const identity = component("identity", () => {
    const audience = text("OIDC_AUDIENCE"); if (!/^[\x21-\x7e]{1,255}$/u.test(audience)) throw invalid();
    return Object.freeze({ issuer: url("OIDC_ISSUER_URL"), audience, jwksUrl: url("OIDC_JWKS_URL") });
  });
  const agent = (kind: "creative" | "display") => component(kind, () => {
    if (environment.AI_ENGINE_REAL_USER_TRAFFIC_ALLOWED !== undefined && environment.AI_ENGINE_REAL_USER_TRAFFIC_ALLOWED !== "false") throw invalid();
    const prefix = `AGENT_APP_${kind.toUpperCase()}`, baseUrl = url(`${prefix}_BASE_URL`), token = text(`${prefix}_SERVICE_TOKEN`);
    if (!/^[\x21-\x7e]{32,4096}$/u.test(token)) throw invalid();
    const scopeHash = createHash("sha256").update(JSON.stringify({ baseUrl, contractVersion: "1.0.0", releaseScope: "pre_integration_only", ...(kind === "display" ? { operation: "presentation.create" } : {}) })).digest("hex");
    return Object.freeze({ baseUrl, token, scopeHash });
  });
  const creative = agent("creative"), display = agent("display");
  const artifacts = component("artifacts", () => {
    const raw: unknown = JSON.parse(text("AGENT_APP_ARTIFACT_ORIGINS"));
    if (!Array.isArray(raw) || raw.length < 1 || raw.length > 20 || raw.some(value => typeof value !== "string")) throw invalid();
    const origins = raw.map((value: string) => {
      const parsed = new URL(value);
      if (value !== value.trim() || parsed.protocol !== "https:" || parsed.username || parsed.password || parsed.search || parsed.hash || parsed.pathname !== "/") throw invalid(); return parsed.origin;
    });
    return Object.freeze({ origins: Object.freeze([...new Set(origins)]), retentionMs: integer("AGENT_APP_ARTIFACT_RETENTION_MS", 60000, 86400000), timeoutMs: integer("AGENT_APP_UPSTREAM_TIMEOUT_MS", 1000, 30000) });
  });
  const storage = component("storage", () => {
    if (environment.AGENT_APP_STORAGE_PROVIDER === "aliyun-oss") {
      if (Object.entries(environment).some(([name, value]) => name.startsWith("AGENT_APP_S3_") && value !== undefined)) throw invalid();
      const internal = text("AGENT_APP_OSS_INTERNAL"); if (internal !== "true" && internal !== "false") throw invalid();
      const accessKeyId = text("AGENT_APP_OSS_ACCESS_KEY_ID"), secretAccessKey = text("AGENT_APP_OSS_SECRET_ACCESS_KEY");
      if (!/^[A-Za-z0-9]{8,128}$/u.test(accessKeyId) || !/^[\x21-\x7e]{16,256}$/u.test(secretAccessKey)) throw invalid();
      const sessionToken = environment.AGENT_APP_OSS_SESSION_TOKEN;
      if (sessionToken !== undefined && !/^[\x21-\x7e]{1,8192}$/u.test(sessionToken)) throw invalid();
      const result = Object.freeze({ provider: "aliyun-oss" as const, region: text("AGENT_APP_OSS_REGION"), bucket: text("AGENT_APP_OSS_BUCKET"), expectedBucketOwner: text("AGENT_APP_OSS_EXPECTED_OWNER"), internal: internal === "true",
        timeoutMs: integer("AGENT_APP_OSS_TIMEOUT_MS", 1, 30000), credentials: Object.freeze({ accessKeyId, secretAccessKey, ...(sessionToken ? { sessionToken } : {}) }) });
      ossPrivateStorageIdentity(result); return result;
    }
    if (environment.AGENT_APP_STORAGE_PROVIDER !== undefined && environment.AGENT_APP_STORAGE_PROVIDER !== "s3" ||
      Object.entries(environment).some(([name, value]) => name.startsWith("AGENT_APP_OSS_") && value !== undefined)) throw invalid();
    const result = Object.freeze({ provider: "s3" as const, endpoint: url("AGENT_APP_S3_ENDPOINT", true), region: text("AGENT_APP_S3_REGION"), bucket: text("AGENT_APP_S3_BUCKET"), expectedBucketOwner: text("AGENT_APP_S3_EXPECTED_OWNER"),
      timeoutMs: integer("AGENT_APP_S3_TIMEOUT_MS", 1, 30000), credentials: Object.freeze({ accessKeyId: text("AGENT_APP_S3_ACCESS_KEY_ID"), secretAccessKey: text("AGENT_APP_S3_SECRET_ACCESS_KEY"),
        ...(environment.AGENT_APP_S3_SESSION_TOKEN ? { sessionToken: text("AGENT_APP_S3_SESSION_TOKEN") } : {}),
      }),
    }); privateStorageIdentity(result); return result;
  });
  const configuration: AgentAppResourceConfiguration | null = databaseUrl && identity && creative && display && artifacts && storage
    ? Object.freeze({ databaseUrl, identity, creative, display, artifacts, storage, timeoutMs: artifacts.timeoutMs }) : null;
  // Secret configuration is available only through the explicit loader below, never through diagnostics.
  return { report: Object.freeze({ ready: issues.length === 0, issues: Object.freeze(issues.map(issue => Object.freeze(issue))) }), configuration };
}

export function diagnoseAgentAppResources(environment: Environment) { return inspectAgentAppResourceConfiguration(environment).report; }
export function loadAgentAppResourceConfiguration(environment: Environment): AgentAppResourceConfiguration {
  const result = inspectAgentAppResourceConfiguration(environment); if (!result.configuration) throw invalid(); return result.configuration;
}
