import { savedWorkReadTable } from "./saved-work-retention-schema.ts";
import { createHash } from "node:crypto";
import type { QueryExecutor } from "../../core/database.ts";
import { designerError, designerFingerprint } from "../../context/designer-session.ts";
import { displayIdentityDigest } from "../../context/display-agent-command.ts";
import { privateResultId, privateResultKey, validatePrivateResult, type PrivateResultRecord } from "../../context/ai-private-result.ts";
import { requirePrivateStorageIdentity } from "../../context/ai-private-storage-identity.ts";

export interface DesignerPurchaseSelection {
  readonly confirmationId: string;
  readonly generationId: string;
  readonly taskId: string;
  readonly taskVersion: number;
  readonly identitySha256: string;
}
export interface DesignerPurchaseSource extends DesignerPurchaseSelection {
  readonly userId: string;
  readonly sessionId: string;
  readonly sessionVersion: number;
  readonly productId: string;
  readonly storeId: string;
  readonly templateId: string;
  readonly productType: string;
  readonly briefJson: string;
  readonly identityJson: string;
  readonly asset: PrivateResultRecord;
}
type SourceRow = {
  session_id: string; session_version: number; snapshot: unknown; job_input: unknown; command_fingerprint: string;
  task_id: string; task_version: number; identity_sha256: string; identity_json: string; brief_json: string;
  request_fingerprint: string; asset_sha256: string; object_key: string; storage_identity: string;
  byte_length: string; content_type: PrivateResultRecord["contentType"]; expires_at: Date;
};
const conflict = () => designerError("PURCHASE_SOURCE_CONFLICT");
function object(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value)) throw conflict();
  return value as Record<string, unknown>;
}

/** Internal source resolution, not a purchase authorization or delivery receipt.
 * Caller owns the transaction and authenticated user. Keep this lock through any
 * subsequent capture; a later transaction must resolve again before using the asset.
 * No public URL, creationId, quote, order or object-storage operation is produced.
 * Current catalog eligibility/price must be checked separately when quoting.
 */
export async function resolveDesignerPurchaseSource(
  tx: QueryExecutor, user: string, selection: DesignerPurchaseSelection,
  observeSnapshot?: (snapshot: unknown) => void,
): Promise<DesignerPurchaseSource> {
  const userId = privateResultId(user), choice = Object.freeze({
    confirmationId: selection.confirmationId, generationId: selection.generationId,
    taskId: selection.taskId, taskVersion: selection.taskVersion, identitySha256: selection.identitySha256,
  });
  for (const id of [choice.confirmationId, choice.generationId, choice.taskId]) privateResultId(id);
  if (!Number.isSafeInteger(choice.taskVersion) || choice.taskVersion < 1 || !/^[a-f0-9]{64}$/u.test(choice.identitySha256)) throw conflict();
  // Same lock and row-lock order as private-result revocation/confirmation.
  await tx.query("select pg_advisory_xact_lock(hashtextextended($1,0))", [`ai-private-result:${choice.generationId}`]);
  const row = (process.env.WEB_CONSUMER_IDENTITY_SYNC === "restricted-v1" ? (await tx.query<{source: SourceRow|null}>("select ido_designer_web.purchase_source($1,$2) source",[choice.confirmationId,choice.generationId])).rows[0]?.source : (await tx.query<SourceRow>(`select d.session_id,d.session_version,d.snapshot,j.input job_input,
    a.request_fingerprint command_fingerprint,s.task_id,s.task_version,s.identity_sha256,s.identity_json,s.brief_json,
    c.request_fingerprint,s.asset_sha256,r.object_key,r.storage_identity,r.byte_length,r.content_type,original.expires_at
    from ai_design_confirmations c
    join ai_confirmed_design_sources s on s.generation_id=c.generation_id and s.user_id=c.user_id
    join ai_designer_generations d on d.id=s.generation_id and d.user_id=s.user_id and d.session_id=s.project_id
    join ai_generation_jobs j on j.id=d.id and j.user_id=d.user_id and j.project_id=d.session_id
    join ai_agent_app_tasks a on a.generation_id=j.id and a.user_id=j.user_id and a.project_id=d.session_id and a.agent='creative'
    join ${await savedWorkReadTable(tx)} r on r.generation_id=j.id and r.user_id=j.user_id
    join ai_private_results original on original.generation_id=r.generation_id and original.user_id=r.user_id
    join profiles p on p.id=j.user_id
    where c.id=$1::uuid and c.user_id=$2::uuid and c.generation_id=$3::uuid
      and p.account_status='active' and j.status='completed' and r.state='active' and r.expires_at>clock_timestamp()
      and r.sha256=s.asset_sha256 and j.storage_path=r.object_key
      and j.image_url='/api/ai/private-results/'||j.id::text||'/content'
    for share of p,j,r,original,c,s,d,a`, [choice.confirmationId, userId, choice.generationId])).rows[0]);
  if (!row) throw designerError("PURCHASE_SOURCE_UNAVAILABLE", 404);
  if (row.task_id !== choice.taskId || row.task_version !== choice.taskVersion || row.identity_sha256 !== choice.identitySha256) throw conflict();
  const confirmationFingerprint = createHash("sha256").update(JSON.stringify([
    choice.generationId, row.task_id, row.task_version, row.identity_sha256,
  ])).digest("hex");
  if (confirmationFingerprint !== row.request_fingerprint) throw conflict();

  const snapshot = object(row.snapshot), template = object(snapshot.template), command = object(snapshot.command);
  const input = object(command.input), origin = object(input.designer_origin);
  if (!Number.isSafeInteger(row.session_version) || row.session_version < 1
    || command.id !== choice.generationId || command.agent !== "creative" || command.projectId !== row.session_id
    || origin.session_id !== row.session_id || origin.version !== row.session_version || origin.template_id !== template.id
    || origin.product_id !== template.productId || origin.store_id !== template.storeId
    || typeof template.id !== "string" || !template.id.trim() || typeof template.productType !== "string" || !template.productType.trim()
    || designerFingerprint(input) !== designerFingerprint(row.job_input)
    || command.fingerprint !== row.command_fingerprint
    || designerFingerprint([command.agent, command.projectId, command.expectedPriceVersion, input]) !== row.command_fingerprint) throw conflict();
  // A local template has no merchant origin; never invent one from today's catalog.
  if (template.productId === null && template.storeId === null) throw designerError("MERCHANT_SOURCE_REQUIRED");
  const productId = privateResultId(template.productId), storeId = privateResultId(template.storeId);
  try {
    if (displayIdentityDigest(row.identity_json) !== row.identity_sha256
      || displayIdentityDigest(JSON.stringify(object(JSON.parse(row.brief_json)).identity_fingerprint)) !== row.identity_sha256) throw conflict();
  } catch { throw conflict(); }
  const descriptor = validatePrivateResult({ generationId: choice.generationId, userId, sha256: row.asset_sha256,
    byteLength: Number(row.byte_length), contentType: row.content_type, expiresAt: new Date(row.expires_at).toISOString(),
    storageIdentity: requirePrivateStorageIdentity(row.storage_identity) });
  if (privateResultKey(descriptor) !== row.object_key) throw conflict();
  // Keep the authenticated snapshot out of the immutable version JSON and its digest.
  observeSnapshot?.(row.snapshot);
  return Object.freeze({ ...choice, userId, sessionId: row.session_id, sessionVersion: row.session_version,
    productId, storeId, templateId: template.id, productType: template.productType,
    briefJson: row.brief_json, identityJson: row.identity_json, asset: Object.freeze({ ...descriptor, objectKey: row.object_key }) });
}
