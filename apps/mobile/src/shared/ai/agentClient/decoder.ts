import type { AgentAsset, AgentHistoryPage, AgentHistoryQuery, AgentKind, AgentTask, AgentTerms, DesignVersion, SystemModel, TaskReference } from "./types.ts";
import { array, boolean, choice, hash, integer, invalid, nullable, priceVersion, record, text, timestamp, uuid } from "./validation.ts";
import { decodeTryOnInput } from "./tryOn.ts";

const undeliveredPolicies = ["hold_for_review_v1", "release_undelivered_v1"] as const;
export function decodeTerms(value: unknown): AgentTerms {
  const raw = record(value, ["priceVersion", "credits", "dispatchTtlSeconds", "undeliveredPolicy"]);
  return Object.freeze({ priceVersion: priceVersion(raw.priceVersion), credits: integer(raw.credits, 1, 10000),
    dispatchTtlSeconds: integer(raw.dispatchTtlSeconds, 60, 86400), undeliveredPolicy: choice(raw.undeliveredPolicy, undeliveredPolicies) });
}
export function decodePolicies(value: unknown): Readonly<Record<AgentKind, AgentTerms>> {
  const raw = record(value, ["creative", "display"]);
  return Object.freeze({ creative: decodeTerms(raw.creative), display: decodeTerms(raw.display) });
}
export function decodeDesign(value: unknown): DesignVersion {
  const raw = record(value, ["taskId", "taskVersion", "identitySha256"]);
  return Object.freeze({ taskId: uuid(raw.taskId), taskVersion: integer(raw.taskVersion), identitySha256: hash(raw.identitySha256) });
}
export function decodeReference(value: unknown): TaskReference {
  const raw = record(value, ["version", "accountId", "projectId", "agent", "id"]);
  if (raw.version !== 1) return invalid();
  return Object.freeze({ version: 1, accountId: uuid(raw.accountId), projectId: uuid(raw.projectId),
    agent: choice(raw.agent, ["creative", "display"]), id: uuid(raw.id) });
}
export function decodeDisplaySource(value: unknown, expected: Pick<TaskReference, "id" | "projectId" | "agent">) {
  const raw = record(value, ["id", "projectId", "workId", "design", "modelId", "scene", "vehicle"]);
  const id = uuid(raw.id), projectId = uuid(raw.projectId);
  if (expected.agent !== "display" || id !== expected.id || projectId !== expected.projectId) return invalid("AI_AGENT_APP_TASK_BINDING_MISMATCH");
  const vehicle=raw.vehicle===undefined?undefined:record(raw.vehicle,["id","sha256","revision"]);
  const modelId=nullable(raw.modelId,uuid);if(vehicle&&modelId!==null)return invalid();
  return Object.freeze({ id, projectId, workId: uuid(raw.workId), design: decodeDesign(raw.design), modelId, scene: text(raw.scene, 1000),
    ...(vehicle?{vehicle:Object.freeze({id:uuid(vehicle.id),sha256:hash(vehicle.sha256),revision:priceVersion(vehicle.revision)})}:{}) });
}
export function taskReference(accountId: string, task: AgentTask): TaskReference {
  return decodeReference({ version: 1, accountId, projectId: task.projectId, agent: task.agent, id: task.id });
}
export function decodeTask(value: unknown, expected?: Pick<TaskReference, "id" | "projectId" | "agent">): AgentTask {
  const raw = record(value, ["id", "agent", "projectId", "state", "dispatchExpiresAt", "canCancel", "reason", "submissionState", "taskVersion", "updatedAt", "billing", "assets", "design", "tryOn"]);
  const id = uuid(raw.id), agent = choice(raw.agent, ["creative", "display"]), projectId = uuid(raw.projectId);
  if (expected && (id !== expected.id || agent !== expected.agent || projectId !== expected.projectId)) return invalid("AI_AGENT_APP_TASK_BINDING_MISMATCH");
  const billing = record(raw.billing, ["credits", "priceVersion", "state", "undeliveredPolicy", "failurePolicy", "funding"]);
  const design = nullable(raw.design, decodeDesign), taskVersion = nullable(raw.taskVersion, integer);
  const assets = array(raw.assets, agent === "creative" ? 1 : 3).map(item => {
    const asset = record(item, ["id", "kind", "contentPath", "expiresAt"]), assetId = uuid(asset.id);
    const kind = agent === "creative" ? choice(asset.kind, ["design"])
      : choice(asset.kind, ["model_display", "scene", "poster"]);
    const path = agent === "creative" ? `/api/ai/private-results/${id}/content`
      : `/api/ai/display-results/${id}/assets/${assetId}/content`;
    if (asset.contentPath !== path || agent === "creative" && assetId !== id) return invalid("AI_AGENT_APP_ASSET_BINDING_MISMATCH");
    return Object.freeze({ id: assetId, kind, contentPath: path, expiresAt: timestamp(asset.expiresAt) });
  });
  if (new Set(assets.map(a => a.id)).size !== assets.length || new Set(assets.map(a => a.kind)).size !== assets.length) return invalid();
  if (design && (agent !== "creative" || design.taskVersion !== taskVersion)) return invalid();
  const state = choice(raw.state, ["queued", "processing", "delivering", "needs_review", "completed", "unavailable", "cancelled", "failed"]);
  const canCancel = boolean(raw.canCancel), billingState = choice(billing.state, ["reserved", "charged", "released"]);
  const credits = integer(billing.credits, 1, 10000);
  let funding: AgentTask["billing"]["funding"];
  if (billing.funding !== undefined) {
    const source = record(billing.funding, ["source", "reservedCredits", "chargedCredits"]);
    funding = Object.freeze({ source: choice(source.source, ["daily", "purchase", "credits"]),
      reservedCredits: integer(source.reservedCredits, 0, credits), chargedCredits: integer(source.chargedCredits, 0, credits) });
    const paid = funding.source === "credits";
    if (funding.reservedCredits !== (paid && billingState === "reserved" ? credits : 0)
      || funding.chargedCredits !== (paid && billingState === "charged" ? credits : 0)) return invalid();
  }
  if (state === "completed" && (!assets.length || billingState !== "charged" || canCancel || agent === "creative" && !design)) return invalid();
  if (state === "cancelled" && (billingState !== "released" || assets.length || design || canCancel)) return invalid();
  let tryOn: AgentTask["tryOn"];
  if (raw.tryOn !== undefined) {
    if (agent !== "display") return invalid();
    const selection = record(raw.tryOn, ["modelId", "items", "scene"]);
    const input = decodeTryOnInput({ ...selection, projectId, mode: "try_on" });
    tryOn = Object.freeze({ modelId: input.modelId, items: input.items, scene: input.scene });
    if (state === "completed" && (assets.length !== 1 || assets[0]?.kind !== "model_display")) return invalid();
  }
  const code = (value: unknown) => { const result = text(value, 120); return /^[A-Za-z0-9_.:-]+$/u.test(result) ? result : invalid(); };
  return Object.freeze({ id, agent, projectId, state, canCancel, dispatchExpiresAt: nullable(raw.dispatchExpiresAt, timestamp),
    reason: nullable(raw.reason, code), submissionState: nullable(raw.submissionState, code), taskVersion, updatedAt: timestamp(raw.updatedAt),
    billing: Object.freeze({ credits, ...(funding ? { funding } : {}), priceVersion: priceVersion(billing.priceVersion),
      state: billingState, undeliveredPolicy: choice(billing.undeliveredPolicy, undeliveredPolicies), ...(billing.failurePolicy === undefined ? {} : {failurePolicy:choice(billing.failurePolicy,["delivered"] as const)}) }),
    assets: Object.freeze(assets), design, ...(tryOn ? { tryOn } : {}) });
}
export function decodeTaskList(value: unknown, projectId: string): readonly AgentTask[] {
  const raw = record(value, ["items"]), project = uuid(projectId), tasks = array(raw.items, 50).map(item => decodeTask(item));
  if (tasks.some(item => item.projectId !== project) || new Set(tasks.map(item => item.id)).size !== tasks.length) return invalid();
  return Object.freeze(tasks);
}
export function decodeHistoryQuery(value: unknown): AgentHistoryQuery {
  const query = record(value, ["projectId", "after", "creative"]);
  return Object.freeze({ ...(query.projectId === undefined ? {} : { projectId: uuid(query.projectId) }),
    ...(query.after === undefined ? {} : { after: uuid(query.after) }),
    ...(query.creative === undefined ? {} : { creative: choice(query.creative, ["confirmed"]) }) });
}
export function decodeHistory(value: unknown, input: AgentHistoryQuery): AgentHistoryPage {
  const query = decodeHistoryQuery(input), raw = record(value, ["items", "nextAfter"]);
  const items = array(raw.items, 50).map(item => decodeTask(item)), nextAfter = nullable(raw.nextAfter, uuid);
  if (new Set(items.map(item => item.id)).size !== items.length
    || items.some(item => item.id === query.after || query.projectId !== undefined && item.projectId !== query.projectId)
    || nextAfter !== null && (items.length !== 50 || nextAfter !== items.at(-1)!.id)) return invalid();
  return Object.freeze({ items: Object.freeze(items), nextAfter });
}
export function decodeSystemModel(value: unknown): SystemModel {
  const model = record(value, ["id", "title", "contentPath"]), id = uuid(model.id), path = `/api/ai/system-models/${id}/content`;
  if (model.contentPath !== path) return invalid();
  return Object.freeze({ id, title: text(model.title, 200), contentPath: path });
}
export function decodeModels(value: unknown, after?: string): { readonly models: readonly SystemModel[]; readonly nextAfter: string | null } {
  const raw = record(value, ["models", "nextAfter"]);
  const models = array(raw.models, 100).map(decodeSystemModel);
  const nextAfter = nullable(raw.nextAfter, uuid);
  if (models.some((model, index) => model.id <= (models[index - 1]?.id ?? after ?? ""))
    || nextAfter !== (models.length === 100 ? models.at(-1)!.id : null)) return invalid();
  return Object.freeze({ models: Object.freeze(models), nextAfter });
}
/** A task may become unavailable; stale previews never establish completion. */
export function visibleTaskAssets(task: AgentTask, now: number): readonly AgentAsset[] {
  if (!Number.isFinite(now)) return invalid();
  return task.state === "completed" ? Object.freeze(task.assets.filter(asset => Date.parse(asset.expiresAt) > now)) : Object.freeze([]);
}
