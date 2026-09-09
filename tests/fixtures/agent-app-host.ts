import type { AgentAppPolicy } from "../../server/context/agent-app-task.ts";
import { AGENT_APP_SCHEMA } from "../../server/candidates/agent-app-migrations.ts";
import { syntheticStorageIdentity } from "./private-result-s3.ts";

export function agentAppHostEnvironment(policies: Readonly<{ creative: AgentAppPolicy; display: AgentAppPolicy }>): Record<string, string> {
  return { APP_RUNTIME_MODE: "staging", SKIP_LOCAL_ENV_FILE: "true", CANDIDATE_AGENT_APP_ENABLED: "local-acceptance-only",
    APP_SCHEMA_VERSION: AGENT_APP_SCHEMA, AI_ENGINE_REAL_USER_TRAFFIC_ALLOWED: "false", AI_ENGINE_ENABLED: "false",
    AI_INLINE_WORKER: "false", OBSERVABILITY_INLINE_WORKER: "false", PAYMENT_QUERY_INLINE_WORKER: "false", REFUND_COMMAND_INLINE_WORKER: "false",
    API_HOST: "127.0.0.1", API_PORT: "0", APP_ORIGIN: "http://127.0.0.1:5173", AGENT_APP_WORKER_ID: "candidate-host-test",
    AGENT_APP_POLL_INTERVAL_MS: "100", AGENT_APP_WORKER_STALE_MS: "1000", API_SHUTDOWN_TIMEOUT_MS: "100",
    AGENT_APP_STORAGE_IDENTITY: syntheticStorageIdentity, AGENT_APP_POLICIES: JSON.stringify(policies),
  };
}
