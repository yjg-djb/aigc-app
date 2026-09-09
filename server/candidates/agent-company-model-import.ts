import type { Database } from "../core/database.ts";
import type { CompanyAssetStore } from "../context/agent-company-asset.ts";
import type { PrivateObjectCleaner } from "../context/ai-private-cleanup.ts";
import { privateResultId, type PrivateResultReader } from "../context/ai-private-result.ts";
import { agentMediaSnapshot } from "../context/agent-app-media.ts";
import { safetyError, safetyHash } from "../context/agent-safety-review.ts";
import { createPostgresCompanyAssetRepository, lockCompanyAsset } from "../storage/postgres/agent-company-asset-repository.ts";
import { createCompanyAssetService, type CompanyAssetReview } from "../orchestration/agent-company-asset-service.ts";
import { readAuthorizedAgentMedia } from "../orchestration/agent-media-read.ts";

function object(value: unknown, keys: readonly string[]): Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value) || Object.keys(value).some(key => !keys.includes(key))) throw safetyError("AI_COMPANY_IMPORT_INPUT_INVALID", 400);
  return value as Record<string, unknown>;
}
export function captureCompanyModelImport(value: unknown) {
  const raw = object(value, ["version", "batchId", "ownerId", "models"]);
  if (raw.version !== 1 || !Array.isArray(raw.models) || raw.models.length < 1 || raw.models.length > 50) throw safetyError("AI_COMPANY_IMPORT_INPUT_INVALID", 400);
  const batchId = privateResultId(raw.batchId), ownerId = privateResultId(raw.ownerId);
  const models = raw.models.map(item => {
    const model = object(item, ["id", "title", "approvalRef", "assetId", "sha256"]);
    if (typeof model.title !== "string" || !model.title || model.title !== model.title.trim() || model.title.length > 120
      || [...model.title].some(character => character.charCodeAt(0) < 32 || character.charCodeAt(0) === 127)
      || typeof model.approvalRef !== "string" || !/^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/u.test(model.approvalRef)
      || typeof model.sha256 !== "string" || !/^[a-f0-9]{64}$/u.test(model.sha256)) throw safetyError("AI_COMPANY_IMPORT_INPUT_INVALID", 400);
    return Object.freeze({ id: privateResultId(model.id), title: model.title, approvalRef: model.approvalRef, assetId: privateResultId(model.assetId), sha256: model.sha256 });
  }).sort((left, right) => left.id.localeCompare(right.id));
  if (new Set(models.map(model => model.id)).size !== models.length || new Set(models.map(model => model.assetId)).size !== models.length) throw safetyError("AI_COMPANY_IMPORT_DUPLICATE", 400);
  return Object.freeze({ version: 1, batchId, ownerId, models: Object.freeze(models) });
}
const conflict = () => safetyError("AI_COMPANY_IMPORT_CONFLICT", 409);
/** Read-only plan. Its digest excludes mutable catalog presence, so a lost commit reply can be retried exactly. */
export async function prepareCompanyModelImport(database: Database, reader: PrivateResultReader, input: unknown, signal: AbortSignal) {
  const manifest = captureCompanyModelImport(input), assets = createPostgresCompanyAssetRepository(database), models = [];
  for (const model of manifest.models) {
    signal.throwIfAborted(); const source = await assets.authorize(manifest.ownerId, model.assetId);
    if (source.sha256 !== model.sha256 || source.rightsRef !== model.approvalRef) throw conflict();
    await readAuthorizedAgentMedia(() => assets.authorize(manifest.ownerId, model.assetId), reader, signal, 5000);
    models.push(Object.freeze({ ...model, source }));
  }
  const captured = Object.freeze({ ...manifest, models: Object.freeze(models) });
  signal.throwIfAborted(); return Object.freeze({ ...captured, planSha256: safetyHash(JSON.stringify(captured)) });
}
export async function executeCompanyModelImport(database: Database, reader: PrivateResultReader, input: unknown, expectedPlanSha256: string, signal: AbortSignal) {
  if (!/^[a-f0-9]{64}$/u.test(expectedPlanSha256)) throw conflict();
  const plan = await prepareCompanyModelImport(database, reader, input, signal);
  if (plan.planSha256 !== expectedPlanSha256) throw conflict();
  return database.run(async tx => {
    signal.throwIfAborted();
    await tx.query("insert into ai_agent_company_imports(batch_id,owner_id,plan_sha256) values($1::uuid,$2::uuid,$3) on conflict(batch_id) do nothing", [plan.batchId, plan.ownerId, plan.planSha256]);
    const prior = (await tx.query<{ owner_id: string; plan_sha256: string }>("select owner_id,plan_sha256 from ai_agent_company_imports where batch_id=$1::uuid", [plan.batchId])).rows[0];
    if (!prior || prior.owner_id !== plan.ownerId || prior.plan_sha256 !== plan.planSha256) throw conflict();
    // Stable lock order across overlapping batches. All catalog changes roll back on any conflict.
    for (const model of [...plan.models].sort((a, b) => a.assetId.localeCompare(b.assetId))) {
      signal.throwIfAborted(); if ((await lockCompanyAsset(tx, model.source)).state !== "available") throw conflict();
    }
    for (const model of plan.models) {
      signal.throwIfAborted();
      await tx.query(`insert into ai_agent_system_models(id,title,approval_ref,source_user_id,company_asset_id,source_json,state)
        values($1::uuid,$2,$3,$4::uuid,$5::uuid,$6,'approved') on conflict(id) do nothing`,
      [model.id, model.title, model.approvalRef, plan.ownerId, model.assetId, agentMediaSnapshot(model.source)]);
      const row = (await tx.query("select title,approval_ref,source_json,state from ai_agent_system_models where id=$1::uuid for share", [model.id])).rows[0];
      if (!row || row.title !== model.title || row.approval_ref !== model.approvalRef || row.source_json !== agentMediaSnapshot(model.source) || row.state !== "approved") throw conflict();
    }
    signal.throwIfAborted(); return { batchId: plan.batchId, planSha256: plan.planSha256, modelCount: plan.models.length };
  });
}

/** Candidate operator assembly; never mounted on public App HTTP routes or executed during startup. */
export function createAgentCompanyAssetOperations(database: Database, storage: CompanyAssetStore & PrivateObjectCleaner, review: CompanyAssetReview) {
  const operations = createCompanyAssetService(createPostgresCompanyAssetRepository(database), storage, review);
  return { ...operations,
    prepareImport: (input: unknown, signal: AbortSignal) => prepareCompanyModelImport(database, storage, input, signal),
    executeImport: (input: unknown, digest: string, signal: AbortSignal) => executeCompanyModelImport(database, storage, input, digest, signal),
  };
}
