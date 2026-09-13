import { platformSupervisionMigration } from "../storage/postgres/platform-supervision-migration.ts";
import { managementAccountMigration } from "../storage/postgres/management-account-migration.ts";
import type { Database } from "../core/database.ts";
import { agentAppError, type AgentAppPolicy } from "../context/agent-app-task.ts";
import { privateOperationsRuntimeMigrations } from "./private-operations-runtime.ts";
import { confirmedDesignCandidateMigration } from "../storage/postgres/confirmed-design-candidate.ts";
import { displayAgentSubmissionCandidateMigration } from "../storage/postgres/display-agent-submission-candidate.ts";
import { displayAgentResultCandidateMigration } from "../storage/postgres/display-agent-result-candidate.ts";
import { displayAgentCleanupCandidateMigration } from "../storage/postgres/display-agent-cleanup-candidate.ts";
import { displayAgentReviewCandidateMigration } from "../storage/postgres/display-agent-review-candidate.ts";
import { agentAppTaskCandidateMigration } from "../storage/postgres/agent-app-task-candidate.ts";
import { agentAppTerminationCandidateMigration } from "../storage/postgres/agent-app-termination-candidate.ts";
import { agentAppFailureCandidateMigration } from "../storage/postgres/agent-app-failure-candidate.ts";
import { agentAppMediaCandidateMigration } from "../storage/postgres/agent-app-media-candidate.ts";
import { agentSafetyReviewCandidateMigration } from "../storage/postgres/agent-safety-review-candidate.ts";
import { agentCompanyAssetCandidateMigration } from "../storage/postgres/agent-company-asset-candidate.ts";
import { agentAppHistoryCandidateMigration } from "../storage/postgres/agent-app-history-candidate.ts";
import { agentAppDraftCandidateMigration } from "../storage/postgres/agent-app-draft-candidate.ts";
import { ossPrivateStorageCandidateMigration } from "../storage/postgres/oss-private-storage-candidate.ts";
import { designerSessionCandidateMigration } from "../storage/postgres/designer-session-candidate.ts";
import { tryOnPersonMediaCandidateMigration } from "../storage/postgres/try-on-person-media-candidate.ts";
import { displayTryOnCandidateMigration } from "../storage/postgres/display-try-on-candidate.ts";
import { agentHeldAdjudicationCandidate } from "../storage/postgres/agent-held-adjudication-candidate.ts";
import { displayTryOnV2Candidate } from "../storage/postgres/display-try-on-v2-candidate.ts";

/** Installation input for the migration owner. The HTTP host only verifies it. */
export const agentAppRuntimeMigrations = Object.freeze([
  ...privateOperationsRuntimeMigrations, confirmedDesignCandidateMigration, displayAgentSubmissionCandidateMigration,
  displayAgentResultCandidateMigration, displayAgentCleanupCandidateMigration, displayAgentReviewCandidateMigration,
  agentAppTaskCandidateMigration, agentAppTerminationCandidateMigration, agentAppFailureCandidateMigration, agentAppMediaCandidateMigration, agentSafetyReviewCandidateMigration, agentCompanyAssetCandidateMigration,
  agentAppHistoryCandidateMigration, agentAppDraftCandidateMigration, ossPrivateStorageCandidateMigration,
]);
export const AGENT_APP_SCHEMA = ossPrivateStorageCandidateMigration.id;
export const designerAppRuntimeMigrations = Object.freeze([...agentAppRuntimeMigrations, designerSessionCandidateMigration]);
export const DESIGNER_APP_SCHEMA = designerSessionCandidateMigration.id;
export const tryOnAppRuntimeMigrations = Object.freeze([...designerAppRuntimeMigrations, tryOnPersonMediaCandidateMigration, displayTryOnCandidateMigration]);
export const TRY_ON_APP_SCHEMA = displayTryOnCandidateMigration.id;
export const heldAppRuntimeMigrations = Object.freeze([...tryOnAppRuntimeMigrations, agentHeldAdjudicationCandidate]);
export const HELD_APP_SCHEMA = agentHeldAdjudicationCandidate.id;
export const tryOnV2AppRuntimeMigrations = Object.freeze([...heldAppRuntimeMigrations, displayTryOnV2Candidate]);
export const TRY_ON_V2_APP_SCHEMA = displayTryOnV2Candidate.id;
export const managementAppRuntimeMigrations = Object.freeze([...tryOnV2AppRuntimeMigrations, platformSupervisionMigration, managementAccountMigration]);

export async function verifyAgentAppSchema(database: Database, designer = false, tryOn = false, held = false, tryOnV2 = false, management = false): Promise<void> {
  try {
    const result = await database.query<{ id: string; checksum: string }>("select id,checksum from app_schema_migrations order by id");
    const installed = new Map(result.rows.map(row => [row.id, row.checksum]));
    if (held && !tryOn) throw Error("held schema requires try-on baseline");
    if (tryOnV2 && !held) throw Error("try-on v2 requires held baseline");
    if (management && !tryOnV2) throw Error("management requires current App baseline");
    const migrations = management ? managementAppRuntimeMigrations : tryOnV2 ? tryOnV2AppRuntimeMigrations : held ? heldAppRuntimeMigrations : tryOn ? tryOnAppRuntimeMigrations : designer ? designerAppRuntimeMigrations : agentAppRuntimeMigrations;
    if (installed.size !== migrations.length
      || migrations.some(migration => installed.get(migration.id) !== migration.checksum)) throw Error("schema mismatch");
  } catch { throw agentAppError("AI_AGENT_APP_HOST_SCHEMA_REQUIRED", 503); }
}

/** A price version already used in this scope cannot silently acquire new billing semantics. */
export async function verifyAgentAppPrices(database: Database, policies: Readonly<{ creative: AgentAppPolicy; display: AgentAppPolicy }>): Promise<void> {
  try {
    for (const agent of ["creative", "display"] as const) {
      const policy = policies[agent];
      const result = await database.query<{ credits: number; provider: string; model: string; undelivered_policy: string }>(
        "select credits,provider,model,undelivered_policy from ai_agent_app_prices where agent=$1 and scope_hash=$2 and price_version=$3",
        [agent, policy.scopeHash, policy.priceVersion],
      );
      const row = result.rows[0];
      if (row && (row.credits !== policy.credits || row.provider !== policy.provider || row.model !== policy.model || row.undelivered_policy !== policy.undeliveredPolicy)) throw Error("price mismatch");
    }
  } catch { throw agentAppError("AI_AGENT_APP_HOST_PRICE_CONFLICT", 503); }
}
