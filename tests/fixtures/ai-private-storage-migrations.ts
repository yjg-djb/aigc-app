import { postgresSchemaMigrations } from "../../server/storage/postgres/schema-migrations.ts";
import { creativeAgentSubmissionCandidateMigration } from "../../server/storage/postgres/creative-agent-submission-candidate.ts";
import { creativeAgentObservationCandidateMigration } from "../../server/storage/postgres/creative-agent-observation-candidate.ts";
import { aiPrivateResultCandidateMigration } from "../../server/storage/postgres/ai-private-result-candidate.ts";
import { aiPrivatePublicationCandidateMigration } from "../../server/storage/postgres/ai-private-publication-candidate.ts";
import { creativeAgentPrivateResultCandidateMigration } from "../../server/storage/postgres/creative-agent-private-result-candidate.ts";
import { aiPrivateCleanupCandidateMigration } from "../../server/storage/postgres/ai-private-cleanup-candidate.ts";
import { aiPrivateRecoveryCandidateMigration } from "../../server/storage/postgres/ai-private-recovery-candidate.ts";
import { aiPrivateOperationsCandidateMigration } from "../../server/storage/postgres/ai-private-operations-candidate.ts";
import { aiPrivateStorageIdentityCandidateMigration } from "../../server/storage/postgres/ai-private-storage-identity-candidate.ts";

/** Explicit test-only candidate list. The production schema manifest remains unchanged. */
export const privateStorageCandidateMigrations = [...postgresSchemaMigrations, creativeAgentSubmissionCandidateMigration, creativeAgentObservationCandidateMigration,
  aiPrivateResultCandidateMigration, aiPrivatePublicationCandidateMigration, creativeAgentPrivateResultCandidateMigration,
  aiPrivateCleanupCandidateMigration, aiPrivateRecoveryCandidateMigration, aiPrivateOperationsCandidateMigration, aiPrivateStorageIdentityCandidateMigration];
