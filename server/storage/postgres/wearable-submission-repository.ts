import { routeDisplaySubmission } from "./display-agent-submission-repository.ts";
import { createHash, randomUUID } from "node:crypto";
import type { Database, QueryExecutor } from "../../core/database.ts";
import { captureAgentFence, requireAgentScope } from "../../context/creative-agent-submission.ts";
import { requireCreativeAgentId } from "../../context/creative-agent-task.ts";
import type { GenerationAttemptFence } from "../../context/ai-generation.ts";
import { displaySubmissionError, type DisplaySubmission, type DisplaySubmissionRepository } from "../../context/display-agent-submission.ts";
import { wearableSnapshotSha256, verifyWearableOverall } from "../../context/wearable-display.ts";
import { validateWearableSubmission } from "../../context/wearable-submission.ts";
import { assertWearableAdmission } from "./display-try-on-repository.ts";
import { readWearableOverall } from "./wearable-overall-repository.ts";

interface Row { generation_id: string; user_id: string; project_id: string; scope_hash: string; idempotency_key: string;
  intent_json: string; request_body: string; request_fingerprint: string; design_reference_expires_at: Date;
  state: DisplaySubmission["state"]; dispatch_token: string | null; task_id: string | null }
const map = (r: Row): DisplaySubmission => Object.freeze({ generationId: r.generation_id, userId: r.user_id, projectId: r.project_id,
  scopeHash: r.scope_hash, idempotencyKey: r.idempotency_key, intentJson: r.intent_json, requestBody: r.request_body,
  requestFingerprint: r.request_fingerprint, designReferenceExpiresAt: r.design_reference_expires_at.toISOString(),
  state: r.state, dispatchToken: r.dispatch_token, taskId: r.task_id });
async function owned(tx: QueryExecutor, user: string, generation: string, lock = false) {
  const row = (await tx.query<Row>(`select * from ai_display_agent_submissions where generation_id=$1::uuid and user_id=$2::uuid${lock ? " for update" : ""}`,
    [requireCreativeAgentId(generation, "展示任务"), requireCreativeAgentId(user, "用户")])).rows[0];
  return row ? map(row) : null;
}
async function authority(tx: QueryExecutor, fence: GenerationAttemptFence, record: DisplaySubmission) {
  const intent = validateWearableSubmission(record, fence.userId);
  await tx.query("select id from profiles where id=$1::uuid and account_status='active' for share", [fence.userId]);
  const sources = await assertWearableAdmission(tx, fence.userId, fence.generationId);
  const body = JSON.parse(record.requestBody) as { wearable: { person: { content_sha256: string };
    items: { item_id: string; slot: string; image: { content_sha256: string } }[] } };
  if (sources.length !== body.wearable.items.length || sources.some((source, index) => {
    const item = body.wearable.items[index]!;
    return source.garmentKey !== item.item_id || source.slot !== item.slot
      || source.asset.kind === "private_result" && source.asset.record.sha256 !== item.image.content_sha256;
  })) throw displaySubmissionError("AI_TRY_ON_SOURCE_CHANGED");
  if (intent.overallGenerationId !== null) {
    const parent = await readWearableOverall(tx, fence.userId, intent.overallGenerationId);
    const digest = wearableSnapshotSha256(intent, body.wearable.person.content_sha256, sources.map((source, index) => ({
      source: source.source, id: source.id, slot: source.slot, productKey: source.garmentKey,
      contentSha256: body.wearable.items[index]!.image.content_sha256,
      snapshotSha256: createHash("sha256").update(source.snapshotJson).digest("hex"),
    })));
    verifyWearableOverall(intent, fence.userId, parent.record, digest);
    const anchor = (JSON.parse(record.requestBody) as { wearable: { overall_anchor?: { content_sha256: string } } }).wearable.overall_anchor;
    if (!anchor || anchor.content_sha256 !== parent.asset.sha256) throw displaySubmissionError("AI_WEARABLE_ANCHOR_CHANGED");
  }
  const job = (await tx.query<{ valid: boolean }>(`with locked as materialized (select * from ai_generation_jobs where id=$1::uuid and user_id=$2::uuid for update)
    select status='processing' and attempt_count=$3 and lease_owner=$4 and lease_until>clock_timestamp() as valid from locked`,
  [fence.generationId, fence.userId, fence.attemptCount, fence.workerId])).rows[0];
  if (!job?.valid) throw displaySubmissionError("AI_DISPLAY_LEASE_INVALID");
  await tx.query("select generation_id from ai_credit_reservations where generation_id=$1::uuid and attempt_count=$2 for update", [fence.generationId, fence.attemptCount]);
}
async function unique<T>(fn: () => Promise<T>): Promise<T> {
  try { return await fn(); } catch (error) {
    if (error && typeof error === "object" && "code" in error && error.code === "23505") throw displaySubmissionError("AI_DISPLAY_BINDING_CONFLICT");
    throw error;
  }
}
/** Uses the existing immutable submission journal, but only the new database guard. */
export function createPostgresWearableSubmissionRepository(database: Database): DisplaySubmissionRepository {
  return routeDisplaySubmission(database, {
    prepare(value, command) {
      const fence = captureAgentFence(value), captured = Object.freeze({ ...command }), intent = validateWearableSubmission(captured, fence.userId);
      const draft: DisplaySubmission = { ...captured, generationId: fence.generationId, userId: fence.userId,
        projectId: intent.projectId, state: "prepared", taskId: null, dispatchToken: null };
      return unique(() => database.run(async tx => {
        await authority(tx, fence, draft);
        const prior = await owned(tx, fence.userId, fence.generationId, true);
        if (prior) {
          if (prior.intentJson !== captured.intentJson || prior.scopeHash !== captured.scopeHash || prior.idempotencyKey !== captured.idempotencyKey)
            throw displaySubmissionError("AI_DISPLAY_INTENT_CONFLICT");
          return prior;
        }
        const row = (await tx.query<Row>(`insert into ai_display_agent_submissions(generation_id,user_id,project_id,confirmation_id,scope_hash,idempotency_key,intent_json,request_body,request_fingerprint,design_reference_expires_at,state)
          values($1::uuid,$2::uuid,$3::uuid,null,$4,$5::uuid,$6,$7,$8,$9::timestamptz,'prepared') returning *`,
        [fence.generationId, fence.userId, intent.projectId, captured.scopeHash, captured.idempotencyKey, captured.intentJson,
          captured.requestBody, captured.requestFingerprint, captured.designReferenceExpiresAt])).rows[0];
        if (!row) throw displaySubmissionError(); return map(row);
      }));
    },
    claim(value, scope) {
      const fence = captureAgentFence(value), scopeHash = requireAgentScope(scope);
      return database.run(async tx => {
        const original = await owned(tx, fence.userId, fence.generationId);
        if (!original || original.scopeHash !== scopeHash) throw displaySubmissionError();
        await authority(tx, fence, original);
        const current = await owned(tx, fence.userId, fence.generationId, true);
        if (!current) throw displaySubmissionError();
        if (current.state !== "prepared") return { submission: current, dispatchToken: null };
        const token = randomUUID();
        const row = (await tx.query<Row>(`update ai_display_agent_submissions set state='dispatching',dispatch_token=$3::uuid,dispatch_attempt=$4,dispatch_worker=$5
          where generation_id=$1::uuid and user_id=$2::uuid returning *`, [fence.generationId, fence.userId, token, fence.attemptCount, fence.workerId])).rows[0];
        if (!row) throw displaySubmissionError();
        await tx.query("update ai_generation_jobs set provider_invoked=true,updated_at=clock_timestamp() where id=$1::uuid", [fence.generationId]);
        await tx.query("update ai_generation_cost_events set provider_invoked=true where generation_id=$1::uuid and attempt_count=$2", [fence.generationId, fence.attemptCount]);
        return { submission: map(row), dispatchToken: token };
      });
    },
    find: (user, id) => owned(database, user, id),
    bind(user, id, dispatchToken, upstream) {
      const token = requireCreativeAgentId(dispatchToken, "派发凭据"), taskId = requireCreativeAgentId(upstream, "展示任务");
      return unique(() => database.run(async tx => {
        const prior = await owned(tx, user, id, true);
        if (!prior || prior.dispatchToken !== token || prior.state === "prepared") throw displaySubmissionError();
        if (prior.state === "bound") { if (prior.taskId !== taskId) throw displaySubmissionError("AI_DISPLAY_BINDING_CONFLICT"); return prior; }
        const row = (await tx.query<Row>("update ai_display_agent_submissions set state='bound',task_id=$3::uuid where generation_id=$1::uuid and user_id=$2::uuid returning *", [id, user, taskId])).rows[0];
        if (!row) throw displaySubmissionError(); return map(row);
      }));
    },
    markUnknown(user, id, token) { return database.run(async tx => {
      const prior = await owned(tx, user, id, true);
      if (!prior || prior.dispatchToken !== token || prior.state === "prepared") throw displaySubmissionError();
      if (prior.state !== "dispatching") return prior;
      const row = (await tx.query<Row>("update ai_display_agent_submissions set state='outcome_unknown' where generation_id=$1::uuid and user_id=$2::uuid returning *", [id, user])).rows[0];
      if (!row) throw displaySubmissionError(); return map(row);
    }); },
  }, validateWearableSubmission);
}
