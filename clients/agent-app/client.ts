import type { AgentAppTransport, AgentHistoryQuery, ConfirmCommand, CreateCommand, TaskReference } from "./types.ts";
import { createImageReader, decodeImagePreview } from "./images.ts";
import { commandReference, restoreConfirmCommand, restoreCreateCommand } from "./commands.ts";
import { decodeHistory, decodeHistoryQuery, decodeModels, decodePolicies, decodeReference, decodeTask, decodeTaskList } from "./decoder.ts";
import { boolean, choice, integer, invalid, record, timestamp, uuid } from "./validation.ts";

const root = "/api/ai/agent-tasks";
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
  async function request<T>(path: string, decode: (data: unknown) => T, signal?: AbortSignal, write?: { body: unknown; key: string; status: number }, responseType?: "private-image"): Promise<T> {
    fence();
    try {
      const result = await transport.requestWithMetadata<unknown>(path, { method: write ? "POST" : "GET", auth: "required",
        replayPolicy: write ? "never" : "safe-read", assertSessionBinding: fence, signal, ...(responseType ? { responseType } : {}),
        ...(write ? { body: write.body, idempotencyKey: write.key } : {}) });
      fence();
      if (result.status !== (write?.status ?? 200)) return invalid();
      return decode(result.data);
    } catch (error) { fence(); throw error; }
  }
  function get(value: TaskReference, signal?: AbortSignal) {
    const ref = reference(value); return request(`${root}/${ref.id}`, data => decodeTask(data, ref), signal);
  }
  const images = createImageReader({ get, assertSessionBinding: fence,
    read: (path, signal) => request(path, decodeImagePreview, signal, undefined, "private-image") });
  return Object.freeze({
    policies: (signal?: AbortSignal) => request(`${root}/policies`, decodePolicies, signal),
    create(value: CreateCommand, signal?: AbortSignal) {
      const command = restoreCreateCommand(value); owner(command.accountId);
      const ref = commandReference(command);
      return request(`${root}/${command.agent}`, data => {
        const raw = record(data, ["item", "replayed"]), item = decodeTask(raw.item, ref);
        if (item.billing.priceVersion !== command.terms.priceVersion || item.billing.credits !== command.terms.credits
          || item.billing.undeliveredPolicy !== command.terms.undeliveredPolicy) return invalid("AI_AGENT_APP_TERMS_MISMATCH");
        return Object.freeze({ item, replayed: boolean(raw.replayed), reference: ref });
      }, signal, { body: command.body, key: command.body.idempotencyKey, status: 202 });
    },
    get,
    taskImage(value: TaskReference, assetId: string, signal?: AbortSignal) { return images.task(reference(value), assetId, signal); },
    modelImage: images.model,
    list(projectId: string, signal?: AbortSignal) {
      const project = uuid(projectId); return request(`${root}?projectId=${project}`, data => decodeTaskList(data, project), signal);
    },
    history(input: AgentHistoryQuery = {}, signal?: AbortSignal) {
      const query = decodeHistoryQuery(input), parameters = [
        ...(query.projectId ? [`projectId=${query.projectId}`] : []), ...(query.after ? [`after=${query.after}`] : []),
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
