import { designerRuntimeModeAllowed } from "./designer-deployment-profile.mjs";
import { loadAiServiceAdmission, type AiServiceAdmission } from "./ai-service-admission.ts";
import { agentAppError, captureAgentAppPolicy, type AgentAppPolicy } from "../context/agent-app-task.ts";
import { requirePrivateStorageIdentity } from "../context/ai-private-storage-identity.ts";
import { AGENT_APP_SCHEMA, DESIGNER_APP_SCHEMA, TRY_ON_APP_SCHEMA, HELD_APP_SCHEMA, TRY_ON_V2_APP_SCHEMA } from "./agent-app-migrations.ts";

import { managementAppEnabled, MANAGEMENT_APP_SCHEMA } from "./management-app-configuration.mjs";
import { selectDesignerOrderHostProfile } from "./designer-order-host-profile.ts";

export interface AgentAppHostConfiguration {
  readonly serviceAdmission: AiServiceAdmission;
  readonly managementEnabled: boolean;
  readonly outputReviewResolutionEnabled: boolean;
  readonly tryOnV2Enabled: boolean;
  readonly heldAdjudicationEnabled: boolean;
  readonly host: "127.0.0.1" | "::1";
  readonly port: number;
  readonly appOrigin: string;
  readonly workerId: string;
  readonly pollIntervalMs: number;
  readonly workerStaleMs: number;
  readonly shutdownTimeoutMs: number;
  readonly storageIdentity: string;
  readonly designerEnabled: boolean;
  readonly tryOnEnabled: boolean;
  readonly policies: Readonly<{ creative: AgentAppPolicy; display: AgentAppPolicy }>;
}
const invalid = () => agentAppError("AI_AGENT_APP_HOST_CONFIGURATION_INVALID", 500);
const required = Object.freeze({
  SKIP_LOCAL_ENV_FILE: "true", CANDIDATE_AGENT_APP_ENABLED: "local-acceptance-only",
  AI_ENGINE_REAL_USER_TRAFFIC_ALLOWED: "false", AI_ENGINE_ENABLED: "false",
  AI_INLINE_WORKER: "false", OBSERVABILITY_INLINE_WORKER: "false", PAYMENT_QUERY_INLINE_WORKER: "false", REFUND_COMMAND_INLINE_WORKER: "false",
});

/** Explicit public configuration only. Never loads .env, opens resources, or returns secrets. */
export function loadAgentAppHostConfiguration(environment: Readonly<Record<string, string | undefined>>): AgentAppHostConfiguration {
  const serviceAdmission = loadAiServiceAdmission(environment);
  try {
    if (!designerRuntimeModeAllowed(environment) || Object.entries(required).some(([name, value]) => environment[name] !== value)) throw invalid();
    const profile = selectDesignerOrderHostProfile(environment);
    const workerOptIn = environment.CANDIDATE_DESIGNER_ORDER_WORKER_ENABLED;
    if (profile ? workerOptIn !== "local-acceptance-only" : workerOptIn !== undefined && workerOptIn !== "false") throw invalid();
    const outputReviewResolutionEnabled = environment.AGENT_APP_OUTPUT_REVIEW_RESOLUTION_ENABLED === "true";
    if (environment.AGENT_APP_OUTPUT_REVIEW_RESOLUTION_ENABLED !== undefined && !["true", "false"].includes(environment.AGENT_APP_OUTPUT_REVIEW_RESOLUTION_ENABLED)) throw invalid();
    const designerEnabled=environment.AGENT_APP_DESIGNER_ENABLED==="true";
    const tryOnEnabled = environment.AGENT_APP_TRY_ON_ENABLED === "true";
    const heldAdjudicationEnabled = environment.AGENT_APP_HELD_ADJUDICATION_ENABLED === "true";
    const tryOnV2Enabled = environment.AGENT_APP_TRY_ON_V2_ENABLED === "true";
    const managementEnabled = managementAppEnabled(environment);
    if (managementEnabled && !tryOnV2Enabled) throw invalid();
    if (environment.AGENT_APP_TRY_ON_V2_ENABLED !== undefined && !["true", "false"].includes(environment.AGENT_APP_TRY_ON_V2_ENABLED)
      || tryOnV2Enabled && !heldAdjudicationEnabled) throw invalid();
    if (environment.AGENT_APP_HELD_ADJUDICATION_ENABLED !== undefined && !["true", "false"].includes(environment.AGENT_APP_HELD_ADJUDICATION_ENABLED)
      || heldAdjudicationEnabled && !tryOnEnabled) throw invalid();
    if (environment.AGENT_APP_TRY_ON_ENABLED !== undefined && !["true", "false"].includes(environment.AGENT_APP_TRY_ON_ENABLED)
      || tryOnEnabled && !designerEnabled) throw invalid();
    if(environment.AGENT_APP_DESIGNER_ENABLED!==undefined&&!['true','false'].includes(environment.AGENT_APP_DESIGNER_ENABLED)
      ||environment.APP_SCHEMA_VERSION!==(profile?.schema ?? (managementEnabled?MANAGEMENT_APP_SCHEMA:tryOnV2Enabled?TRY_ON_V2_APP_SCHEMA:heldAdjudicationEnabled?HELD_APP_SCHEMA:tryOnEnabled?TRY_ON_APP_SCHEMA:designerEnabled?DESIGNER_APP_SCHEMA:AGENT_APP_SCHEMA)))throw invalid();
    function integer(name: string, min: number, max: number) {
      const raw = environment[name];
      if (typeof raw !== "string" || !/^(0|[1-9][0-9]*)$/u.test(raw)) throw invalid();
      const value = Number(raw); if (!Number.isSafeInteger(value) || value < min || value > max) throw invalid(); return value;
    }
    const host = environment.API_HOST;
    if (host !== "127.0.0.1" && host !== "::1") throw invalid();
    const rawOrigin = environment.APP_ORIGIN;
    if (!rawOrigin || rawOrigin !== rawOrigin.trim()) throw invalid();
    const origin = new URL(rawOrigin);
    if (!["http:", "https:"].includes(origin.protocol) || origin.username || origin.password || origin.search || origin.hash || origin.pathname !== "/") throw invalid();
    const workerId = environment.AGENT_APP_WORKER_ID;
    if (!workerId || !/^[A-Za-z0-9._:-]{1,100}$/u.test(workerId)) throw invalid();
    const pollIntervalMs = integer("AGENT_APP_POLL_INTERVAL_MS", 100, 60000);
    const workerStaleMs = integer("AGENT_APP_WORKER_STALE_MS", 1000, 900000);
    if (workerStaleMs < pollIntervalMs * 2) throw invalid();
    if (designerEnabled && workerStaleMs < 120000) throw invalid();
    const raw: unknown = JSON.parse(environment.AGENT_APP_POLICIES ?? "");
    if (!raw || typeof raw !== "object" || Array.isArray(raw) || Object.keys(raw).sort().join(",") !== "creative,display") throw invalid();
    const policies = raw as { creative: AgentAppPolicy; display: AgentAppPolicy };
    return Object.freeze({ serviceAdmission, host, outputReviewResolutionEnabled, managementEnabled, heldAdjudicationEnabled, tryOnV2Enabled, port: integer("API_PORT", 0, 65535), appOrigin: origin.origin, workerId, pollIntervalMs, workerStaleMs,
      shutdownTimeoutMs: integer("API_SHUTDOWN_TIMEOUT_MS", 100, 30000), storageIdentity: requirePrivateStorageIdentity(environment.AGENT_APP_STORAGE_IDENTITY), designerEnabled, tryOnEnabled,
      policies: Object.freeze({ creative: captureAgentAppPolicy(policies.creative), display: captureAgentAppPolicy(policies.display) }),
    });
  } catch { throw invalid(); }
}
