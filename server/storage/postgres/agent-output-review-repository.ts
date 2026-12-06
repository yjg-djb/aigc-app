import {isAgentSchedulerDatabase} from "../../candidates/agent-scheduler-binding.ts";
import {agentExecutionLease} from "../../candidates/agent-execution-lease.ts";
import { randomUUID } from "node:crypto";
import type { Database, QueryExecutor } from "../../core/database.ts";
import { agentAppError } from "../../context/agent-app-task.ts";
import { captureAgentFailure, type AgentFailureEvidence } from "../../context/agent-app-failure.ts";
import { privateResultId } from "../../context/ai-private-result.ts";
import { outputReviewIdentity, type OutputReviewDecision, type OutputReviewMetadata, type OutputReviewSink } from "../../context/agent-output-review.ts";
import { createPostgresAgentAppFailureRepository } from "./agent-app-failure-repository.ts";
import { verifyOutputReviewSchema } from "./agent-output-review-schema.ts";

interface JournalRow { scope_hash: string; data_id: string; input_sha256: string; }
export interface OutputReviewRecovery {
  readonly metadata: OutputReviewMetadata; readonly decision: OutputReviewDecision; readonly taskVersion: number;
  readonly idempotencyKey: string; readonly authorizationRef: string;
}
export function createPostgresOutputReviewRepository(database: Database) {
  const scoped = (tx: QueryExecutor): Database => ({ query: (sql, p) => tx.query(sql, p), run: fn => fn(tx), health: () => database.health(), close: async () => {} });
  async function evidence(tx: QueryExecutor, metadata: OutputReviewMetadata, decision: OutputReviewDecision, taskVersion: number): Promise<AgentFailureEvidence> {
    if (decision.decision !== "review" || decision.sha256 !== metadata.sha256) throw agentAppError("AI_OUTPUT_REVIEW_RECEIPT_REQUIRED", 409);
    const candidates = tx===database && isAgentSchedulerDatabase(database)
      ? (await database.query<JournalRow>("select scope_hash,data_id,input_sha256 from ido_agent_output.reviewed_decision($1,$2,$3,$4,$5,$6,$7,$8,$9,'review')",
        [...agentExecutionLease(metadata.userId,metadata.generationId),metadata.artifactId,decision.reviewId,decision.policyVersion])).rows
      : (await tx.query<JournalRow>(`select scope_hash,data_id,input_sha256 from ai_agent_safety_reviews
      where purpose='asset' and state='completed' and decision='review' and sha256=$1 and review_id=$2 and policy_version=$3`,
    [metadata.sha256, decision.reviewId, decision.policyVersion])).rows;
    const matches = candidates.map(row => ({ row, identity: outputReviewIdentity(metadata, row.scope_hash) }))
      .filter(({ row, identity }) => row.data_id === identity.dataId && row.input_sha256 === identity.inputSha256);
    if (matches.length !== 1) throw agentAppError("AI_OUTPUT_REVIEW_RECEIPT_REQUIRED", 409);
    const { row, identity } = matches[0]!, binding = identity.binding;
    return captureAgentFailure({ taskId: binding.taskId, taskVersion, scopeHash: binding.scopeHash,
      requestFingerprint: binding.requestFingerprint, reason: "review_unavailable",
      proofJson: JSON.stringify({ status: "completed", decision: "review", artifactId: binding.artifactId, sha256: binding.sha256,
        reviewId: decision.reviewId, reviewPolicy: decision.policyVersion, reviewScopeHash: row.scope_hash,
        dataId: identity.dataId, inputSha256: identity.inputSha256, bindingJson: identity.bindingJson }) });
  }
  const record: OutputReviewSink = async (fence, metadata, decision, taskVersion) => {
    if (fence.generationId !== metadata.generationId || fence.userId !== metadata.userId) throw agentAppError("AI_OUTPUT_REVIEW_BINDING_INVALID", 409);
    if(isAgentSchedulerDatabase(database)){
      await createPostgresAgentAppFailureRepository(database).record(fence,await evidence(database,metadata,decision,taskVersion));return;
    }
    await database.run(async tx => {
      await verifyOutputReviewSchema(tx);
      await createPostgresAgentAppFailureRepository(scoped(tx)).record(fence, await evidence(tx, metadata, decision, taskVersion));
    });
  };
  return {
    record,
    /** Operator-only, exact original metadata + durable completed review receipt. Never invoked by API/startup.
     * No new model/review request, no bulk status matching, no override of unknown responses or held billing policy. */
    async recover(command: OutputReviewRecovery): Promise<{ generationId: string; replayed: boolean }> {
      const key = privateResultId(command.idempotencyKey), generationId = privateResultId(command.metadata.generationId), userId = privateResultId(command.metadata.userId);
      if (!command.authorizationRef.trim() || command.authorizationRef.length > 200) throw agentAppError("AI_OUTPUT_REVIEW_AUTHORIZATION_REQUIRED", 409);
      return database.run(async tx => {
        await tx.query("set local lock_timeout='3s'; set local statement_timeout='10s'");
        await verifyOutputReviewSchema(tx);
        await tx.query("select pg_advisory_xact_lock(hashtextextended($1,0))", [`ai-private-result:${generationId}`]);
        const captured = await evidence(tx, command.metadata, command.decision, command.taskVersion);
        const prior = (await tx.query<{ user_id: string; idempotency_key: string; authorization_ref: string; proof_json: string; task_version: number }>(`select r.*,f.proof_json,f.task_version
          from output_review.recoveries r join ai_agent_app_failures f using(generation_id) where r.generation_id=$1::uuid`, [generationId])).rows[0];
        if (prior) {
          if (prior.user_id !== userId || prior.idempotency_key !== key || prior.authorization_ref !== command.authorizationRef
            || prior.proof_json !== captured.proofJson || prior.task_version !== captured.taskVersion)
            throw agentAppError("AI_OUTPUT_REVIEW_RECOVERY_CONFLICT", 409);
          return { generationId, replayed: true };
        }
        await tx.query("select 1 from profiles where id=$1::uuid and account_status='active' for share", [userId]);
        const row = (await tx.query<{ valid: boolean }>(`select j.status='processing' and j.attempt_count=1 and j.provider_invoked
          and (j.lease_until is null or j.lease_until<=clock_timestamp()) and agent_app_has_no_delivery(j.id)
          and a.undelivered_policy='release_undelivered_v1'
          and (a.reason='AI_AGENT_CONTENT_REVIEW_REQUIRED' and a.agent='creative'
            or a.agent='display' and exists(select 1 from ai_display_result_reviews r
              where r.generation_id=j.id and r.user_id=j.user_id and r.task_id=$3::uuid and r.reason='AI_DISPLAY_CONTENT_REVIEW_REQUIRED'))
          and not exists(select 1 from ai_agent_app_failures f where f.generation_id=j.id) valid
          from ai_generation_jobs j join ai_agent_app_tasks a on a.generation_id=j.id and a.user_id=j.user_id
          where j.id=$1::uuid and j.user_id=$2::uuid for update of j,a`, [generationId, userId, captured.taskId])).rows[0];
        if (row?.valid !== true) throw agentAppError("AI_OUTPUT_REVIEW_RECOVERY_NOT_READY", 409);
        const workerId = `review-resolution:${randomUUID()}`;
        await tx.query("update ai_generation_jobs set lease_owner=$2,lease_until=clock_timestamp()+interval '30 seconds' where id=$1::uuid", [generationId, workerId]);
        await createPostgresAgentAppFailureRepository(scoped(tx)).record({ generationId, userId, attemptCount: 1, workerId }, captured);
        await tx.query(`insert into output_review.recoveries(generation_id,user_id,idempotency_key,authorization_ref,evidence_sha256)
          select generation_id,user_id,$2::uuid,$3,evidence_sha256 from ai_agent_app_failures where generation_id=$1::uuid`,
        [generationId, key, command.authorizationRef]);
        return { generationId, replayed: false };
      });
    },
  };
}
