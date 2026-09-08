import { createHash, randomUUID } from "node:crypto";
import { capturePrivateReview, type PrivateOperationsRepository, type PrivateRecoveryOperation, type PrivateRecoveryReview, type PrivateRecoverySnapshot } from "../../context/ai-private-operations.ts";
import { privateResultError, privateResultId } from "../../context/ai-private-result.ts";
import { requireAgentScope } from "../../context/creative-agent-submission.ts";
import type { Database, QueryExecutor } from "../../core/database.ts";
import { pagePrivateCleanupOwnershipBlocks } from "./ai-private-cleanup-repository.ts";

const hash = (value: unknown) => createHash("sha256").update(JSON.stringify(value)).digest("hex");
const fail = (code = "AI_PRIVATE_OPERATIONS_CONFLICT", status = 409) => privateResultError(code, status);
async function admin(tx: QueryExecutor, actor: string) {
  if (!(await tx.query("select p.id from profiles p join account_roles r on r.user_id=p.id where p.id=$1::uuid and p.account_status='active' and r.role='admin' and r.active for share of p,r", [actor])).rows.length) throw fail("AI_PRIVATE_OPERATIONS_ADMIN_REQUIRED", 403);
}
const operation = (snapshot: PrivateRecoverySnapshot): PrivateRecoveryOperation => ({ snapshot, revision: hash(snapshot) });
function review(row: Record<string, unknown>): PrivateRecoveryReview {
  return { reviewId: String(row.id), generationId: String(row.generation_id), actorId: String(row.actor_id), note: String(row.note), revision: String(row.snapshot_hash), createdAt: new Date(row.created_at as string).toISOString() };
}
async function current(tx: QueryExecutor, scope: string, id: string) {
  const row = (await tx.query<{ snapshot: PrivateRecoverySnapshot }>("select snapshot from ai_private_recovery_operations where scope_hash=$1 and generation_id=$2::uuid", [scope, id])).rows[0];
  if (!row) throw fail("AI_PRIVATE_OPERATIONS_NOT_FOUND", 404); return operation(row.snapshot);
}
export function createPostgresPrivateOperationsRepository(database: Database): PrivateOperationsRepository {
  return {
    async ownershipBlocks(actor, limit, after) {
      const actorId = privateResultId(actor);
      return database.run(async tx => { await admin(tx, actorId); return pagePrivateCleanupOwnershipBlocks(tx, limit, after); });
    },
    async list(actor, scope, limit, after) {
      const actorId = privateResultId(actor), scopeHash = requireAgentScope(scope), cursor = after === null ? null : privateResultId(after);
      if (!Number.isSafeInteger(limit) || limit < 1 || limit > 50) throw fail("AI_PRIVATE_OPERATIONS_INPUT_INVALID", 400);
      return database.run(async tx => {
        await admin(tx, actorId);
        const rows = (await tx.query<{ snapshot: PrivateRecoverySnapshot }>("select snapshot from ai_private_recovery_operations where scope_hash=$1 and ($2::uuid is null or generation_id>$2::uuid) order by generation_id limit $3", [scopeHash, cursor, limit + 1])).rows;
        const items = rows.slice(0, limit).map(r => operation(r.snapshot));
        return { items, nextCursor: rows.length > limit ? items.at(-1)!.snapshot.generationId : null };
      });
    },
    async read(actor, scope, id) {
      const actorId = privateResultId(actor), scopeHash = requireAgentScope(scope), generationId = privateResultId(id);
      return database.run(async tx => {
        await admin(tx, actorId); const item = await current(tx, scopeHash, generationId);
        const rows = await tx.query("select id,generation_id,actor_id,note,snapshot_hash,created_at from ai_private_recovery_reviews where generation_id=$1::uuid and scope_hash=$2 order by created_at desc,id desc limit 20", [generationId, scopeHash]);
        return { ...item, reviews: rows.rows.map(review) };
      });
    },
    async review(actor, scope, id, key, revision, note) {
      const actorId = privateResultId(actor), scopeHash = requireAgentScope(scope), input = capturePrivateReview(id, key, revision, note);
      const fingerprint = hash({ actorId, scopeHash, ...input });
      return database.run(async tx => {
        await admin(tx, actorId);
        await tx.query("select pg_advisory_xact_lock(hashtextextended($1,0))", [`ai-private-review:${actorId}:${input.key}`]);
        const prior = (await tx.query("select * from ai_private_recovery_reviews where actor_id=$1::uuid and idempotency_key=$2::uuid", [actorId, input.key])).rows[0];
        if (prior) {
          if (prior.request_fingerprint !== fingerprint) throw fail("AI_PRIVATE_REVIEW_IDEMPOTENCY_CONFLICT");
          return { replayed: true, review: review(prior) };
        }
        await tx.query("select pg_advisory_xact_lock(hashtextextended($1,0))", [`ai-private-result:${input.id}`]);
        await tx.query("select id from ai_generation_jobs where id=$1::uuid for share", [input.id]);
        const item = await current(tx, scopeHash, input.id);
        if (item.revision !== input.revision) throw fail("AI_PRIVATE_REVIEW_SNAPSHOT_CHANGED");
        const saved = (await tx.query(`insert into ai_private_recovery_reviews(id,generation_id,actor_id,scope_hash,idempotency_key,request_fingerprint,snapshot_hash,snapshot,note)
          values($1::uuid,$2::uuid,$3::uuid,$4,$5::uuid,$6,$7,$8::jsonb,$9) returning *`, [randomUUID(), input.id, actorId, scopeHash, input.key, fingerprint, input.revision, JSON.stringify(item.snapshot), input.note])).rows[0]!;
        return { replayed: false, review: review(saved) };
      });
    },
  };
}
