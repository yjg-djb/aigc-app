import type { AgentAppTransport, AgentDraft, AgentDraftPage, AgentHistoryQuery, ConfirmCommand, CreateCommand, TaskReference } from "./types.ts";
import { createImageReader, decodeImagePreview } from "./images.ts";
import { commandReference, decodeDisplayVehicle, restoreConfirmCommand, restoreCreateCommand } from "./commands.ts";
import { decodeDisplaySource, decodeHistory, decodeHistoryQuery, decodeModels, decodePolicies, decodeReference, decodeTask, decodeTaskList } from "./decoder.ts";
import { array, boolean, choice, integer, invalid, nullable, record, text, timestamp, uuid } from "./validation.ts";
import { decodeTryOnSourceItem, decodeTryOnSourcePage, tryOnSources, type TryOnSource, type TryOnSourceItem } from "./tryOn.ts";
import { createPersonalPhotoClient } from "./personPhotos.ts";
import { agentReadCacheable, cachedAgentRead, clearAgentReads, rememberAgentRead } from "../agentReadCache.ts";
import { decodeProgress } from "./progress.ts";
import { decodeDisplayProductProfile } from "./displayProductProfile.ts";
import { decodeWearableInput, decodeWearableSourceItem, decodeWearableSourcePage, type WearableSourceItem } from "./wearable.ts";
import { decodeWearableDraft, restoreWearableCommand, wearableCommandReference, type WearableCommand, type WearableDraft } from "./wearableCommand.ts";
import { decodeVehicleProductDraft, decodeVehicleProductInput, decodeVehicleProductSource, restoreVehicleProductCommand,
  vehicleProductCommandReference, type VehicleProductCommand, type VehicleProductDraft, type VehicleProductSource } from "./vehicleProduct.ts";

const root = "/api/ai/agent-tasks";
/** Account ownership comes from the authenticated server, never from parsing a token. */
export async function connectAgentAppClient(options: {
  readonly transport: AgentAppTransport; readonly assertSessionBinding: () => void;
  /** The sign-in session this client serves; lets a return to a screen reuse the session read of the last 30 s. */
  readonly sessionScope?: string;
}, signal?: AbortSignal) {
  const fence = options.assertSessionBinding;
  fence();
  const cacheKey = options.sessionScope ? `session:${options.sessionScope}:${root}/session` : null;
  const cached = cacheKey ? cachedAgentRead(cacheKey) : null;
  let data: unknown;
  if (cached) data = cached.data;
  else {
    const response = await options.transport.requestWithMetadata<unknown>(`${root}/session`, {
      method: "GET", auth: "required", replayPolicy: "safe-read", assertSessionBinding: fence, signal,
    });
    fence();
    if (response.status !== 200) return invalid();
    data = response.data;
  }
  fence();
  const client = createAgentAppClient({ transport: options.transport, assertSessionBinding: options.assertSessionBinding, accountId: uuid(record(data, ["accountId"]).accountId) });
  if (cacheKey && !cached) rememberAgentRead(cacheKey, data);
  return client;
}
export function createAgentAppClient(options: {
  readonly accountId: string;
  readonly transport: AgentAppTransport;
  /** Throw after logout, account/session replacement, or disposal. Required even for the same account logging in again. */
  readonly assertSessionBinding: () => void;
}) {
  const accountId = uuid(options.accountId), transport = options.transport, fence = options.assertSessionBinding;
  function owner(account: string) {
    fence();
    if (account !== accountId) return invalid("AI_AGENT_APP_ACCOUNT_MISMATCH");
  }
  function reference(value: TaskReference) { const ref = decodeReference(value); owner(ref.accountId); return ref; }
  function draft(value: unknown): AgentDraft {
    const raw = record(value, ["command", "createdAt", "expiresAt"]), command = restoreCreateCommand(raw.command);
    owner(command.accountId);
    const createdAt = timestamp(raw.createdAt), expiresAt = timestamp(raw.expiresAt);
    if (Date.parse(expiresAt) <= Date.parse(createdAt)) return invalid();
    return Object.freeze({ command, createdAt, expiresAt });
  }
  function receipt(value: unknown, command: CreateCommand) {
    const ref = commandReference(command), raw = record(value, ["item", "replayed"]), item = decodeTask(raw.item, ref);
    if (item.billing.priceVersion !== command.terms.priceVersion || item.billing.credits !== command.terms.credits
      || item.billing.undeliveredPolicy !== command.terms.undeliveredPolicy) return invalid("AI_AGENT_APP_TERMS_MISMATCH");
    return Object.freeze({ item, replayed: boolean(raw.replayed), reference: ref });
  }
  async function request<T>(path: string, decode: (data: unknown) => T, signal?: AbortSignal, write?: { body: unknown; key: string; status: number }, responseType?: "private-image", recent = false): Promise<T> {
    fence();
    const cacheKey = !write && !responseType && (recent || agentReadCacheable(path)) ? `${accountId}:billing-v1:${path}` : null;
    const cached = cacheKey ? cachedAgentRead(cacheKey) : null;
    if (cached) return decode(cached.data);
    try {
      const result = await transport.requestWithMetadata<unknown>(path, { method: write ? "POST" : "GET", auth: "required", headers: { "X-IDO-Agent-Billing": "1" },
        replayPolicy: write ? "never" : "safe-read", assertSessionBinding: fence, signal, ...(responseType ? { responseType } : {}),
        ...(write ? { body: write.body, idempotencyKey: write.key } : {}) });
      fence();
      if (write) clearAgentReads();
      if (result.status !== (write?.status ?? 200)) return invalid();
      const value = decode(result.data);
      if (cacheKey) rememberAgentRead(cacheKey, result.data);
      return value;
    } catch (error) { if (write) clearAgentReads(); fence(); throw error; }
  }
  function get(value: TaskReference, signal?: AbortSignal) {
    const ref = reference(value); return request(`${root}/${ref.id}`, data => decodeTask(data, ref), signal);
  }
  const images = createImageReader({ get, assertSessionBinding: fence,
    read: (path, signal) => request(path, decodeImagePreview, signal, undefined, "private-image") });
  return Object.freeze({
    accountId,
    async vehicleCatalog(signal?:AbortSignal) {
      return request("/api/ai/display-vehicles",data=>{
        const raw=record(data,["items"]);
        return array(raw.items,10).map(item=>{
          const v=record(item,["id","sha256","revision","title","contentPath"]);
          if(v.contentPath!=="/api/ai/display-vehicles/platform-v1/content")return invalid();
          return Object.freeze({...decodeDisplayVehicle({id:v.id,sha256:v.sha256,revision:v.revision}),title: text(v.title,100),contentPath:v.contentPath});
        });
      },signal);
    },
    async vehicle(id:string,signal?:AbortSignal) {
      const target=uuid(id);
      return request(`/api/ai/display-vehicles/${target}`,data=>{
        const value=decodeDisplayVehicle(data);if(value.id!==target)return invalid();return value;
      },signal);
    },
    personalPhotos: createPersonalPhotoClient(transport, fence),
    saveDraft(value: CreateCommand, signal?: AbortSignal) {
      const command = restoreCreateCommand(value); owner(command.accountId);
      return request(`${root}/drafts`, data => {
        const saved = draft(data);
        if (JSON.stringify(saved.command) !== JSON.stringify(command)) return invalid("AI_AGENT_APP_DRAFT_MISMATCH");
        return saved;
      }, signal, { body: command, key: command.body.idempotencyKey, status: 200 });
    },
    drafts(after?: string, signal?: AbortSignal): Promise<AgentDraftPage> {
      return request(`${root}/drafts${after === undefined ? "" : `?after=${uuid(after)}`}`, data => {
        const raw = record(data, ["items", "nextAfter"]), items = Object.freeze(array(raw.items, 50).map(draft));
        const nextAfter = nullable(raw.nextAfter, uuid), ids = items.map(item => item.command.body.idempotencyKey);
        if (new Set(ids).size !== ids.length || ids.includes(after ?? "") || nextAfter !== null && (items.length !== 50 || nextAfter !== ids.at(-1))) return invalid();
        return Object.freeze({ items, nextAfter });
      }, signal);
    },
    submitDraft(value: AgentDraft, signal?: AbortSignal) {
      const saved = draft(value), command = saved.command;
      return request(`${root}/drafts/${command.body.idempotencyKey}/submit`, data => receipt(data, command), signal,
        { body: {}, key: command.body.idempotencyKey, status: 202 });
    },
    policies: (signal?: AbortSignal) => request(`${root}/policies`, decodePolicies, signal),
    create(value: CreateCommand, signal?: AbortSignal) {
      const command = restoreCreateCommand(value); owner(command.accountId);
      return request(`${root}/${command.agent}`, data => receipt(data, command), signal, { body: command.body, key: command.body.idempotencyKey, status: 202 });
    },
    get,
    /** Which model step a running task is on; shown in the canvas status line only. */
    progress(value: TaskReference, signal?: AbortSignal) {
      const ref = reference(value); return request(`${root}/${ref.id}/progress`, data => decodeProgress(data, ref.id), signal);
    },
    displaySource(value: TaskReference, signal?: AbortSignal) {
      const ref = reference(value);
      if (ref.agent !== "display") return invalid();
      return request(`${root}/${ref.id}/display-source`, data => decodeDisplaySource(data, ref), signal);
    },
    /** Catalog work IDs come from the server; read their owned task before confirming a design. */
    getOwnedTask(id: string, signal?: AbortSignal) {
      const identifier = uuid(id);
      return request(`${root}/${identifier}`, data => {
        const task = decodeTask(data);
        if (task.id !== identifier) return invalid("AI_AGENT_APP_TASK_MISMATCH");
        return task;
      }, signal);
    },
    /** `recent`: a display-only reader may reuse a confirmation read in the last 30 s; submissions never do. */
    getConfirmedWork(id: string, signal?: AbortSignal, options?: { readonly recent?: boolean }) {
      const identifier = uuid(id);
      return request(`${root}/${identifier}/confirmation`, data => {
        const raw = record(data, ["item", "confirmationId"]), item = decodeTask(raw.item);
        if (item.id !== identifier || item.agent !== "creative" || item.state !== "completed" || !item.design
          || !item.assets.some(asset => asset.kind === "design" && Date.parse(asset.expiresAt) > Date.now())) return invalid("AI_AGENT_DESIGN_CONFIRMATION_UNAVAILABLE");
        const source: TaskReference = Object.freeze({ version: 1, accountId, agent: "creative", projectId: item.projectId, id: item.id });
        return Object.freeze({ item, confirmed: Object.freeze({ source, design: item.design, confirmationId: uuid(raw.confirmationId), replayed: true }) });
      }, signal, undefined, undefined, options?.recent === true);
    },
    /** Explicit user deletion by App generation ID. Revocation is idempotent on the server. */
    async removeWork(id: string, signal?: AbortSignal): Promise<void> {
      fence();
      const identifier = uuid(id);
      try {
        const response = await transport.requestWithMetadata<unknown>(`/api/ai/private-results/${identifier}`, {
          method: "DELETE", auth: "required", replayPolicy: "never", assertSessionBinding: fence, signal,
        }).finally(clearAgentReads);
        fence();
        if (response.status !== 204 || response.data !== undefined) return invalid();
      } catch (error) { fence(); throw error; }
    },
    taskImage(value: TaskReference, assetId: string, signal?: AbortSignal) { return images.task(reference(value), assetId, signal); },
    modelImage: images.model,
    modelCard: images.modelCard,
    vehicleProductAvailability(signal?: AbortSignal) {
      return request("/api/ai/vehicle-product/capability", data => {
        const raw = record(data, ["version", "available"]);
        if (raw.version !== "vehicle_catalog_film_v1" || raw.available !== true) return invalid("AI_VEHICLE_PRODUCT_UNAVAILABLE");
        return Object.freeze({ available: true as const });
      }, signal);
    },
    vehicleProductSource(source: TryOnSource, id: string, signal?: AbortSignal) {
      const kind = choice(source, tryOnSources), identifier = uuid(id);
      return request(`/api/ai/vehicle-product/sources/${kind}/${identifier}`, data => {
        const item = decodeVehicleProductSource(data);
        if (item.source !== kind || item.id !== identifier) return invalid(); return item;
      }, signal);
    },
    vehicleProductSourceImage(value: VehicleProductSource, signal?: AbortSignal) {
      const item = decodeVehicleProductSource(value);
      return request(item.contentPath, data => {
        const preview = decodeImagePreview(data);
        return Object.freeze({ ...preview, expiresAt: new Date(Math.min(Date.parse(preview.expiresAt), Date.now() + 60000)).toISOString() });
      }, signal, undefined, "private-image");
    },
    saveVehicleProductDraft(value: VehicleProductCommand, signal?: AbortSignal) {
      const command = restoreVehicleProductCommand(value); owner(command.accountId);
      return request("/api/ai/vehicle-product/drafts", data => {
        const draft = decodeVehicleProductDraft(data); owner(draft.command.accountId);
        if (JSON.stringify(draft.command) !== JSON.stringify(command)) return invalid("AI_AGENT_APP_DRAFT_MISMATCH"); return draft;
      }, signal, { body: command, key: command.body.idempotencyKey, status: 200 });
    },
    vehicleProductDrafts(after?: string, signal?: AbortSignal) {
      const cursor = after === undefined ? undefined : uuid(after);
      return request(`/api/ai/vehicle-product/drafts${cursor ? `?after=${cursor}` : ""}`, data => {
        const raw = record(data, ["items", "nextAfter"]), items = Object.freeze(array(raw.items, 50).map(value => {
          const draft = decodeVehicleProductDraft(value); owner(draft.command.accountId); return draft;
        }));
        const nextAfter = nullable(raw.nextAfter, uuid), ids = items.map(item => item.command.body.idempotencyKey);
        if (new Set(ids).size !== ids.length || ids.includes(cursor ?? "") || nextAfter !== null && (items.length !== 50 || nextAfter !== ids.at(-1))) return invalid();
        return Object.freeze({ items, nextAfter });
      }, signal);
    },
    submitVehicleProductDraft(value: VehicleProductDraft, signal?: AbortSignal) {
      const draft = decodeVehicleProductDraft(value), command = draft.command; owner(command.accountId);
      const ref = vehicleProductCommandReference(command);
      return request(`/api/ai/vehicle-product/drafts/${command.body.idempotencyKey}/submit`, data => {
        const raw = record(data, ["item", "replayed"]), item = decodeTask(raw.item, ref);
        if (item.billing.priceVersion !== command.terms.priceVersion || item.billing.credits !== command.terms.credits
          || item.billing.undeliveredPolicy !== command.terms.undeliveredPolicy) return invalid("AI_AGENT_APP_TERMS_MISMATCH");
        return Object.freeze({ item, replayed: boolean(raw.replayed), reference: ref });
      }, signal, { body: {}, key: command.body.idempotencyKey, status: 202 });
    },
    vehicleProductTaskSource(value: TaskReference, signal?: AbortSignal) {
      const ref = reference(value); if (ref.agent !== "display") return invalid();
      return request(`/api/ai/vehicle-product/tasks/${ref.id}/source`, data => {
        const raw = record(data, ["id", "intent"]), intent = decodeVehicleProductInput(raw.intent);
        if (uuid(raw.id) !== ref.id || intent.projectId !== ref.projectId) return invalid("AI_AGENT_APP_TASK_BINDING_MISMATCH");
        return Object.freeze({ id: ref.id, intent });
      }, signal);
    },
    wearableAvailability(signal?: AbortSignal) {
      return request("/api/ai/wearable/capability", data => {
        const raw = record(data, ["version", "available"]);
        if (raw.version !== "wearable_display_v1" || raw.available !== true) return invalid("AI_WEARABLE_UNAVAILABLE");
        return Object.freeze({ available: true as const });
      }, signal);
    },
    saveWearableDraft(value: WearableCommand, signal?: AbortSignal) {
      const command = restoreWearableCommand(value); owner(command.accountId);
      return request("/api/ai/wearable/drafts", data => {
        const draft = decodeWearableDraft(data); owner(draft.command.accountId);
        if (JSON.stringify(draft.command) !== JSON.stringify(command)) return invalid("AI_AGENT_APP_DRAFT_MISMATCH");
        return draft;
      }, signal, { body: command, key: command.body.idempotencyKey, status: 200 });
    },
    wearableDrafts(after?: string, signal?: AbortSignal) {
      const cursor = after === undefined ? undefined : uuid(after);
      return request(`/api/ai/wearable/drafts${cursor ? `?after=${cursor}` : ""}`, data => {
        const raw = record(data, ["items", "nextAfter"]), items = Object.freeze(array(raw.items, 50).map(value => {
          const draft = decodeWearableDraft(value); owner(draft.command.accountId); return draft;
        }));
        const nextAfter = nullable(raw.nextAfter, uuid), ids = items.map(item => item.command.body.idempotencyKey);
        if (new Set(ids).size !== ids.length || ids.includes(cursor ?? "") || nextAfter !== null && (items.length !== 50 || nextAfter !== ids.at(-1))) return invalid();
        return Object.freeze({ items, nextAfter });
      }, signal);
    },
    submitWearableDraft(value: WearableDraft, signal?: AbortSignal) {
      const draft = decodeWearableDraft(value), command = draft.command; owner(command.accountId);
      const ref = wearableCommandReference(command);
      return request(`/api/ai/wearable/drafts/${command.body.idempotencyKey}/submit`, data => {
        const raw = record(data, ["item", "replayed"]), item = decodeTask(raw.item, ref);
        if (item.billing.priceVersion !== command.terms.priceVersion || item.billing.credits !== command.terms.credits
          || item.billing.undeliveredPolicy !== command.terms.undeliveredPolicy) return invalid("AI_AGENT_APP_TERMS_MISMATCH");
        return Object.freeze({ item, replayed: boolean(raw.replayed), reference: ref });
      }, signal, { body: {}, key: command.body.idempotencyKey, status: 202 });
    },
    createWearable(value: WearableCommand, signal?: AbortSignal) {
      const command = restoreWearableCommand(value); owner(command.accountId);
      const ref = wearableCommandReference(command);
      return request("/api/ai/wearable/tasks", data => {
        const raw = record(data, ["item", "replayed"]), item = decodeTask(raw.item, ref);
        if (item.billing.priceVersion !== command.terms.priceVersion || item.billing.credits !== command.terms.credits
          || item.billing.undeliveredPolicy !== command.terms.undeliveredPolicy) return invalid("AI_AGENT_APP_TERMS_MISMATCH");
        return Object.freeze({ item, replayed: boolean(raw.replayed), reference: ref });
      }, signal, { body: command.body, key: command.body.idempotencyKey, status: 202 });
    },
    wearableTaskSource(value: TaskReference, signal?: AbortSignal) {
      const ref = reference(value); if (ref.agent !== "display") return invalid();
      return request(`/api/ai/wearable/tasks/${ref.id}/source`, data => {
        const raw = record(data, ["id", "intent"]), intent = decodeWearableInput(raw.intent);
        if (uuid(raw.id) !== ref.id || intent.projectId !== ref.projectId) return invalid("AI_AGENT_APP_TASK_BINDING_MISMATCH");
        return Object.freeze({ id: ref.id, intent });
      }, signal);
    },
    wearableSources(source: TryOnSource, after?: string, signal?: AbortSignal) {
      const kind = choice(source, tryOnSources), cursor = after === undefined ? undefined : uuid(after);
      return request(`/api/ai/wearable/sources?source=${kind}${cursor ? `&after=${cursor}` : ""}`,
        data => decodeWearableSourcePage(data, kind, cursor), signal);
    },
    wearableSource(source: TryOnSource, id: string, signal?: AbortSignal) {
      const kind = choice(source, tryOnSources), identifier = uuid(id);
      return request(`/api/ai/wearable/sources/${kind}/${identifier}`, data => {
        const item = decodeWearableSourceItem(data);
        if (item.source !== kind || item.id !== identifier) return invalid();
        return item;
      }, signal);
    },
    wearableSourceImage(value: WearableSourceItem, signal?: AbortSignal) {
      const item = decodeWearableSourceItem(value);
      if (item.unavailableReason || !item.contentPath) return invalid("AI_TRY_ON_SOURCE_UNAVAILABLE");
      return request(item.contentPath, data => {
        const preview = decodeImagePreview(data);
        return Object.freeze({ ...preview, expiresAt: new Date(Math.min(Date.parse(preview.expiresAt), Date.now() + 60000)).toISOString() });
      }, signal, undefined, "private-image");
    },
    tryOnSources(source: TryOnSource, after?: string, signal?: AbortSignal) {
      const kind = choice(source, tryOnSources), cursor = after === undefined ? undefined : uuid(after);
      return request(`/api/ai/try-on/sources?source=${kind}${cursor ? `&after=${cursor}` : ""}`,
        data => decodeTryOnSourcePage(data, kind, cursor), signal);
    },
    tryOnSource(source: TryOnSource, id: string, signal?: AbortSignal) {
      const kind = choice(source, tryOnSources), identifier = uuid(id);
      return request(`/api/ai/try-on/sources/${kind}/${identifier}`, data => {
        const item = decodeTryOnSourceItem(data);
        if (item.source !== kind || item.id !== identifier) return invalid();
        return item;
      }, signal);
    },
    displayProductProfile(source: TryOnSource, id: string, signal?: AbortSignal) {
      const kind = choice(source, tryOnSources), identifier = uuid(id);
      return request(`/api/ai/try-on/display-profile/${kind}/${identifier}`, data => decodeDisplayProductProfile(data, kind, identifier), signal);
    },
    tryOnSourceImage(value: TryOnSourceItem, signal?: AbortSignal) {
      const item = decodeTryOnSourceItem(value);
      if (item.unavailableReason || !item.contentPath) return invalid("AI_TRY_ON_SOURCE_UNAVAILABLE");
      return request(item.contentPath, data => {
        const preview = decodeImagePreview(data);
        return Object.freeze({ ...preview, expiresAt: new Date(Math.min(Date.parse(preview.expiresAt), Date.now() + 60000)).toISOString() });
      }, signal, undefined, "private-image");
    },
    list(projectId: string, signal?: AbortSignal) {
      const project = uuid(projectId); return request(`${root}?projectId=${project}`, data => decodeTaskList(data, project), signal);
    },
    history(input: AgentHistoryQuery = {}, signal?: AbortSignal) {
      const query = decodeHistoryQuery(input), parameters = [
        ...(query.projectId ? [`projectId=${query.projectId}`] : []), ...(query.after ? [`after=${query.after}`] : []),
        ...(query.creative ? [`creative=${query.creative}`] : []),
      ].join("&");
      return request(`${root}/history${parameters ? `?${parameters}` : ""}`, data => decodeHistory(data, query), signal);
    },
    confirm(value: ConfirmCommand, signal?: AbortSignal) {
      const command = restoreConfirmCommand(value); reference(command.source);
      return request(`${root}/${command.source.id}/confirm`, data => {
        const raw = record(data, ["confirmationId", "replayed"]);
        return Object.freeze({ source: command.source, design: Object.freeze({ taskId: command.body.taskId,
          taskVersion: command.body.taskVersion, identitySha256: command.body.identitySha256 }),
        confirmationId: uuid(raw.confirmationId), replayed: boolean(raw.replayed) });
      }, signal, { body: command.body, key: command.body.idempotencyKey, status: 200 });
    },
    /** Persist the cancellation key with the task reference before explicitly calling this method. */
    cancel(value: TaskReference, idempotencyKey: string, signal?: AbortSignal) {
      const ref = reference(value), key = uuid(idempotencyKey);
      return request(`${root}/${ref.id}/cancel`, data => {
        const raw = record(data, ["resolution", "replayed", "item"]), item = decodeTask(raw.item, ref);
        const resolution = record(raw.resolution, ["generationId", "reason", "resolvedAt", "releasedCredits"]);
        const receipt = Object.freeze({ generationId: uuid(resolution.generationId), reason: choice(resolution.reason, ["user_cancelled", "dispatch_expired"]),
          resolvedAt: timestamp(resolution.resolvedAt), releasedCredits: integer(resolution.releasedCredits, 1, 10000) });
        if (receipt.generationId !== ref.id || item.state !== "cancelled" || receipt.releasedCredits !== item.billing.credits) return invalid();
        return Object.freeze({ resolution: receipt, replayed: boolean(raw.replayed), item });
      }, signal, { body: Object.freeze({ idempotencyKey: key }), key, status: 200 });
    },
    models(after?: string, signal?: AbortSignal) {
      const cursor = after === undefined ? undefined : uuid(after);
      return request(`/api/ai/system-models${cursor ? `?after=${cursor}` : ""}`, data => decodeModels(data, cursor), signal);
    },
  });
}
