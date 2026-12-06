import {agentExecutionLease} from "../../candidates/agent-execution-lease.ts";
import { createHash } from "node:crypto";
import type { Database, QueryExecutor } from "../../core/database.ts";
import { privateResultId, privateResultKey, validatePrivateResult, type PrivateResultRecord } from "../../context/ai-private-result.ts";
import { tryOnError, type TryOnSource } from "../../context/display-try-on.ts";
import { wearableSnapshotSha256, type WearableOverallRecord, type WearableSlot } from "../../context/wearable-display.ts";
import { validateWearableSubmission } from "../../context/wearable-submission.ts";

type Row = { user_id: string; generation_id: string; scope_hash: string; idempotency_key: string; intent_json: string;
  request_body: string; request_fingerprint: string; design_reference_expires_at: Date; sha256: string; byte_length: number;
  content_type: PrivateResultRecord["contentType"]; expires_at: Date; storage_identity: string; object_key: string };
type Item = { source: TryOnSource; source_id: string; slot: WearableSlot; garment_key: string; snapshot_json: string };
const unavailable = () => tryOnError("AI_WEARABLE_ANCHOR_CHANGED", 409);
function object(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value)) throw unavailable();
  return value as Record<string, unknown>;
}

/** Caller can hold the parent locks in the same admission or dispatch transaction. */
export async function readWearableOverall(tx: QueryExecutor, user: string, generation: string, leased = false): Promise<{ record: WearableOverallRecord; asset: PrivateResultRecord }> {
  const userId = privateResultId(user), generationId = privateResultId(generation);
  const entry = leased ? (await tx.query<{entry:{asset:Row;items:Item[]}|null}>(
    "select ido_agent_runtime.specialist_parent($1,$2,$3,$4,$5,$6,$7) entry", [...agentExecutionLease(userId),generationId])).rows[0]?.entry : null;
  if (leased && !entry) throw unavailable();
  const row = entry ? entry.asset : (await tx.query<Row>(`select s.user_id,s.generation_id,s.scope_hash,s.idempotency_key,s.intent_json,s.request_body,s.request_fingerprint,
    s.design_reference_expires_at,r.sha256,r.byte_length,r.content_type,r.expires_at,r.storage_identity,r.object_key
    from ai_display_agent_submissions s join ai_generation_jobs j on j.id=s.generation_id and j.user_id=s.user_id
    join ai_display_publications p on p.generation_id=s.generation_id and p.user_id=s.user_id
    join ai_private_results r on r.generation_id=s.generation_id and r.user_id=s.user_id
    join profiles owner on owner.id=s.user_id and owner.account_status='active'
    where s.generation_id=$1::uuid and s.user_id=$2::uuid and s.state='bound' and p.state='published'
      and j.status='completed' and r.state='active' and r.expires_at>clock_timestamp() and j.storage_path=r.object_key
      and j.image_url='/api/ai/private-results/'||j.id::text||'/content' and j.input->'display_agent'=s.intent_json::jsonb
      and not exists(select 1 from ai_display_result_reviews review where review.generation_id=j.id)
      and exists(select 1 from ai_display_publication_objects a where a.generation_id=j.id and a.user_id=j.user_id
        and a.state='published' and a.is_primary and a.sha256=r.sha256 and a.object_key=r.object_key)
    for share of s,j,p,r,owner`, [generationId, userId])).rows[0];
  if (!row) throw unavailable();
  const intent = validateWearableSubmission({ scopeHash: row.scope_hash, idempotencyKey: row.idempotency_key,
    intentJson: row.intent_json, requestBody: row.request_body, requestFingerprint: row.request_fingerprint,
    designReferenceExpiresAt: new Date(row.design_reference_expires_at).toISOString() }, userId);
  if (intent.view !== "overall" || intent.overallGenerationId !== null) throw unavailable();
  const body = object(object(JSON.parse(row.request_body)).wearable), person = object(body.person);
  if (!Array.isArray(body.items)) throw unavailable();
  const references: readonly unknown[] = body.items;
  const items = entry ? entry.items : (await tx.query<Item>(`select source,source_id,slot,garment_key,snapshot_json from ai_wearable_items
    where generation_id=$1::uuid and user_id=$2::uuid order by position`, [generationId, userId])).rows;
  if (items.length !== intent.items.length || items.length !== references.length) throw unavailable();
  const sources = items.map((item, index) => {
    const reference = object(references[index]), image = object(reference.image), snapshot = object(JSON.parse(item.snapshot_json));
    if (reference.item_id !== item.garment_key || reference.slot !== item.slot || snapshot.source !== item.source
      || snapshot.id !== item.source_id || snapshot.slot !== item.slot || snapshot.garmentKey !== item.garment_key) throw unavailable();
    const asset = object(snapshot.asset);
    if (asset.kind === "private_result" && object(asset.record).sha256 !== image.content_sha256) throw unavailable();
    return { source: item.source, id: item.source_id, slot: item.slot, productKey: item.garment_key,
      contentSha256: String(image.content_sha256), snapshotSha256: createHash("sha256").update(item.snapshot_json).digest("hex") };
  });
  const asset = { ...validatePrivateResult({ generationId, userId, sha256: row.sha256, byteLength: Number(row.byte_length),
    contentType: row.content_type, expiresAt: new Date(row.expires_at).toISOString(), storageIdentity: row.storage_identity }), objectKey: row.object_key };
  if (privateResultKey(asset) !== asset.objectKey) throw unavailable();
  return { record: { userId, generationId, status: "completed", reviewPassed: true, resultSha256: asset.sha256,
    sourceSnapshotSha256: wearableSnapshotSha256(intent, String(person.content_sha256), sources), intent }, asset };
}
export function createPostgresWearableOverallRepository(database: Database) {
  return { overall: (user: string, generation: string) => database.run(tx => readWearableOverall(tx, user, generation)) };
}
