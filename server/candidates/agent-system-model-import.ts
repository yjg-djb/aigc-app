import type { Database } from "../core/database.ts";
import { privateResultId, type PrivateResultReader } from "../context/ai-private-result.ts";
import { agentMediaSnapshot } from "../context/agent-app-media.ts";
import { safetyError, safetyHash } from "../context/agent-safety-review.ts";
import { createPostgresAgentMediaRepository } from "../storage/postgres/agent-app-media-repository.ts";
import { createPostgresPrivateResultRepository } from "../storage/postgres/ai-private-result-repository.ts";
import { createPrivateResultReadService } from "../orchestration/ai-private-result-service.ts";

function object(value: unknown, keys: readonly string[]): Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value) || Object.keys(value).some(key => !keys.includes(key))) throw safetyError("AI_MODEL_IMPORT_MANIFEST_INVALID", 400);
  return value as Record<string, unknown>;
}
export function captureAgentModelImport(value: unknown) {
  const raw = object(value, ["version", "batchId", "ownerId", "models"]);
  if (raw.version !== 1 || !Array.isArray(raw.models) || raw.models.length < 1 || raw.models.length > 50) throw safetyError("AI_MODEL_IMPORT_MANIFEST_INVALID", 400);
  const batchId = privateResultId(raw.batchId), ownerId = privateResultId(raw.ownerId);
  const models = raw.models.map(item => {
    const model = object(item, ["id", "title", "approvalRef", "generationId", "sha256"]);
    if (typeof model.title !== "string" || !model.title || model.title !== model.title.trim() || model.title.length > 120
      || [...model.title].some(character => character.charCodeAt(0) < 32 || character.charCodeAt(0) === 127)
      || typeof model.approvalRef !== "string" || !/^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/u.test(model.approvalRef)
      || typeof model.sha256 !== "string" || !/^[a-f0-9]{64}$/u.test(model.sha256)) throw safetyError("AI_MODEL_IMPORT_MANIFEST_INVALID", 400);
    return Object.freeze({ id: privateResultId(model.id), title: model.title, approvalRef: model.approvalRef, generationId: privateResultId(model.generationId), sha256: model.sha256 });
  }).sort((left, right) => left.id.localeCompare(right.id));
  if (new Set(models.map(model => model.id)).size !== models.length || new Set(models.map(model => model.generationId)).size !== models.length) throw safetyError("AI_MODEL_IMPORT_DUPLICATE", 400);
  return Object.freeze({ version: 1, batchId, ownerId, models: Object.freeze(models) });
}

/** Read-only preparation for company material already published privately. Does not manufacture AI jobs, upload files or grant reuse rights. */
export async function prepareAgentModelImport(database: Database, reader: PrivateResultReader, input: unknown, signal: AbortSignal) {
  const manifest = captureAgentModelImport(input), repository = createPostgresAgentMediaRepository(database);
  const access = createPrivateResultReadService(createPostgresPrivateResultRepository(database), reader);
  const models = [];
  for (const model of manifest.models) {
    signal.throwIfAborted();
    const source = await repository.source(manifest.ownerId, model.generationId), snapshot = agentMediaSnapshot(source);
    if (source.sha256 !== model.sha256) throw safetyError("AI_MODEL_IMPORT_SOURCE_CONFLICT", 409);
    await access.read(manifest.ownerId, model.generationId, signal);
    const prior = (await database.query("select title,approval_ref,source_json,state from ai_agent_system_models where id=$1::uuid", [model.id])).rows[0];
    if (prior && (prior.title !== model.title || prior.approval_ref !== model.approvalRef || prior.source_json !== snapshot || prior.state !== "approved")) throw safetyError("AI_MODEL_IMPORT_CATALOG_CONFLICT", 409);
    models.push(Object.freeze({ ...model, source, catalogState: prior ? "already_registered" : "not_registered" }));
  }
  for (const model of models) {
    signal.throwIfAborted();
    if (agentMediaSnapshot(await repository.source(manifest.ownerId, model.generationId)) !== agentMediaSnapshot(model.source)) throw safetyError("AI_MODEL_IMPORT_SOURCE_CONFLICT", 409);
  }
  signal.throwIfAborted();
  return Object.freeze({ version: 1, batchId: manifest.batchId, ownerId: manifest.ownerId, models: Object.freeze(models),
    planSha256: safetyHash(JSON.stringify({ batchId: manifest.batchId, ownerId: manifest.ownerId, models })) });
}
