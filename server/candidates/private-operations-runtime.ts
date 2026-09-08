import type { IncomingMessage, ServerResponse } from "node:http";
import type { IdentityPrincipal } from "../context/account.ts";
import { requireAgentScope } from "../context/creative-agent-submission.ts";
import type { Database } from "../core/database.ts";
import { createPrivateOperationsCandidateRoutes } from "../api/routes/ai-private-operations-candidate-routes.ts";
import { createPrivateOperationsService } from "../orchestration/ai-private-operations-service.ts";
import { createPostgresPrivateOperationsRepository } from "../storage/postgres/ai-private-operations-repository.ts";
import { postgresSchemaMigrations } from "../storage/postgres/schema-migrations.ts";
import { creativeAgentSubmissionCandidateMigration } from "../storage/postgres/creative-agent-submission-candidate.ts";
import { creativeAgentObservationCandidateMigration } from "../storage/postgres/creative-agent-observation-candidate.ts";
import { aiPrivateResultCandidateMigration } from "../storage/postgres/ai-private-result-candidate.ts";
import { aiPrivatePublicationCandidateMigration } from "../storage/postgres/ai-private-publication-candidate.ts";
import { creativeAgentPrivateResultCandidateMigration } from "../storage/postgres/creative-agent-private-result-candidate.ts";
import { aiPrivateCleanupCandidateMigration } from "../storage/postgres/ai-private-cleanup-candidate.ts";
import { aiPrivateRecoveryCandidateMigration } from "../storage/postgres/ai-private-recovery-candidate.ts";
import { aiPrivateOperationsCandidateMigration } from "../storage/postgres/ai-private-operations-candidate.ts";
import { aiPrivateStorageIdentityCandidateMigration } from "../storage/postgres/ai-private-storage-identity-candidate.ts";

/** Explicit installation input for the owning composition root, never applied by this module. */
export const privateOperationsRuntimeMigrations = Object.freeze([
  ...postgresSchemaMigrations, creativeAgentSubmissionCandidateMigration, creativeAgentObservationCandidateMigration,
  aiPrivateResultCandidateMigration, aiPrivatePublicationCandidateMigration, creativeAgentPrivateResultCandidateMigration,
  aiPrivateCleanupCandidateMigration, aiPrivateRecoveryCandidateMigration, aiPrivateOperationsCandidateMigration,
  aiPrivateStorageIdentityCandidateMigration,
]);

export interface PrivateOperationsRuntimeDependencies {
  readonly database: Database;
  /** Original Agent scope for task snapshots/reviews; ownership diagnostics remain candidate-database-wide. */
  readonly submissionScope: string;
  /** Must return the host's verified OIDC principal, never a default or request-body identity. */
  authenticate(request: IncomingMessage): Promise<IdentityPrincipal>;
  /** Host owns the existing bounded JSON reader and error/response serialization. */
  readJsonBody(request: IncomingMessage): Promise<unknown>;
  send(response: ServerResponse, status: number, payload: unknown): void;
}

const unavailable = () => Object.assign(new Error("私有任务管理候选迁移尚未就绪"), {
  code: "AI_PRIVATE_OPERATIONS_RUNTIME_SCHEMA_REQUIRED", statusCode: 503, expose: true,
});

/** Composition root only: no env reads, default principal, migration writes, listener, worker or object-storage port. */
export async function createPrivateOperationsRuntime(dependencies: PrivateOperationsRuntimeDependencies) {
  const scope = requireAgentScope(dependencies.submissionScope);
  if (typeof dependencies.authenticate !== "function" || typeof dependencies.readJsonBody !== "function" || typeof dependencies.send !== "function") {
    throw Object.assign(new Error("私有任务管理候选依赖不完整"), { code: "AI_PRIVATE_OPERATIONS_RUNTIME_DEPENDENCIES_REQUIRED" });
  }
  let installed: ReadonlyMap<string, string>;
  try {
    const rows = await dependencies.database.query<{ id: string; checksum: string }>(
      "select id,checksum from app_schema_migrations where id=any($1::text[])", [privateOperationsRuntimeMigrations.map(m => m.id)],
    );
    installed = new Map(rows.rows.map(row => [row.id, row.checksum]));
  } catch { throw unavailable(); }
  if (privateOperationsRuntimeMigrations.some(m => installed.get(m.id) !== m.checksum)) throw unavailable();
  const operations = createPrivateOperationsService(createPostgresPrivateOperationsRepository(dependencies.database), scope);
  return Object.freeze({ handle: createPrivateOperationsCandidateRoutes({
    operations, authenticate: request => {
      // The host helper also serves local demos. Never let its absent-token fallback reach this candidate.
      if (typeof request.headers.authorization !== "string" || !/^Bearer\s+[^\s]+$/iu.test(request.headers.authorization)) {
        throw Object.assign(new Error("请先登录"), { code: "AUTHENTICATION_REQUIRED", statusCode: 401, expose: true });
      }
      return dependencies.authenticate(request);
    },
    readJsonBody: request => dependencies.readJsonBody(request), send: (response, status, payload) => dependencies.send(response, status, payload),
  }) });
}
