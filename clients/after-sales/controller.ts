import { AfterSaleClientError, afterSaleId, assertRefundEligibility, normalizeAfterSaleInput, normalizeConsumerAction, type AfterSaleActionInput, type AfterSaleCreateInput, type AfterSaleRequest } from "./contract.ts";
import type { AfterSaleClient } from "./client.ts";

/** One controller per account/session and order; pending writes retain their exact idempotency intent until authority is read. */
export function createAfterSaleApplicationController(client: AfterSaleClient, options: { isCurrent(): boolean; createKey(purpose?: string): string }) {
  let pending: { fingerprint: string; key: string; input: ReturnType<typeof normalizeAfterSaleInput>; attempted: boolean } | null = null;
  let flight: { fingerprint: string; promise: Promise<AfterSaleRequest> } | null = null;
  const check = () => { if (!options.isCurrent()) throw new AfterSaleClientError("AFTER_SALE_SESSION_CHANGED", "账号或订单已变化，请重新打开售后。"); };
  const actionIntents = new Map<string, { fingerprint: string; key: string }>();
  const actionFlights = new Map<string, Promise<unknown>>();
  function mutate<T>(scope: string, fingerprint: string, write: (key: string) => Promise<T>): Promise<T> {
    try {
      check(); const retained = actionIntents.get(scope);
      if (retained && retained.fingerprint !== fingerprint) throw new AfterSaleClientError("AFTER_SALE_PENDING_INTENT", "上一笔操作尚未确认，请保留原内容重试。");
      const running = actionFlights.get(scope); if (running) return running as Promise<T>;
      const intent = retained ?? { fingerprint, key: options.createKey(scope) }; actionIntents.set(scope, intent);
      const promise = (async () => {
        try { const value = await write(intent.key); check(); actionIntents.delete(scope); return value; }
        catch (error) {
          const status = error && typeof error === "object" && "status" in error ? error.status : null;
          if (!(error instanceof AfterSaleClientError && error.pending) && [400, 401, 403, 404, 409, 422, 429].includes(Number(status))) actionIntents.delete(scope);
          throw error;
        }
      })().finally(() => { if (actionFlights.get(scope) === promise) actionFlights.delete(scope); });
      actionFlights.set(scope, promise); return promise;
    } catch (error) { return Promise.reject(error); }
  }
  async function execute(input: ReturnType<typeof normalizeAfterSaleInput>, fingerprint: string, explicitKey?: string, replayPending = false) {
    check();
    const intent = pending ?? {
      fingerprint,
      key: explicitKey ? afterSaleId(explicitKey) : options.createKey(),
      input,
      attempted: Boolean(replayPending && explicitKey),
    };
    pending = intent;
    try {
      if (!intent.attempted && ["cancel_refund", "refund_only", "return_refund"].includes(input.requestType)) {
        const eligibility = await client.eligibility(input.fulfillmentId); check(); assertRefundEligibility(eligibility);
      }
      check(); intent.attempted = true;
      const authority = await client.create(intent.input, intent.key); check(); pending = null; return authority;
    } catch (error) {
      const status = error && typeof error === "object" && "status" in error ? error.status : null;
      // A successful write followed by a failed read is still uncertain, even if that read was 404/409.
      const unconfirmed = error instanceof AfterSaleClientError && error.pending;
      if (!intent.attempted || (!unconfirmed && [400, 401, 403, 404, 409, 422].includes(Number(status)))) pending = null;
      throw error;
    }
  }
  return {
    async get(id: string) { check(); const value = await client.get(id); check(); return value; },
    async readEligibility(fulfillmentId: string) { check(); const value = await client.eligibility(fulfillmentId); check(); return value; },
    async list(cursor: string | null = null) { check(); const value = await client.list(cursor); check(); return value; },
    async messages(id: string, cursor: string | null = null) { check(); const value = await client.messages(id, cursor); check(); return value; },
    async evidence(id: string) { check(); const value = await client.evidence(id); check(); return value; },
    async listStagedEvidence(fulfillmentId: string) { check(); const value = await client.listStagedEvidence(fulfillmentId); check(); return value; },
    uploadEvidence(id: string, bytes: Uint8Array, contentType: "image/jpeg" | "image/png" | "image/webp", fileName: string) {
      try { const requestId = afterSaleId(id); return mutate("after-sale-evidence:" + requestId + ":" + fileName + ":" + bytes.byteLength, fileName + ":" + contentType + ":" + bytes.byteLength, key => client.uploadEvidence(requestId, bytes, contentType, fileName, key)); }
      catch (error) { return Promise.reject(error); }
    },
    stageEvidence(fulfillmentId: string, bytes: Uint8Array, contentType: "image/jpeg" | "image/png" | "image/webp", fileName: string) {
      try { const targetId = afterSaleId(fulfillmentId); return mutate("after-sale-staged-evidence:" + targetId + ":" + fileName + ":" + bytes.byteLength, fileName + ":" + contentType + ":" + bytes.byteLength, key => client.stageEvidence(targetId, bytes, contentType, fileName, key)); }
      catch (error) { return Promise.reject(error); }
    },
    act(id: string, input: AfterSaleActionInput) {
      try {
        const requestId = afterSaleId(id), normalized = normalizeConsumerAction(input);
        return mutate("after-sale-action:" + requestId, JSON.stringify(normalized), key => client.act(requestId, normalized, key));
      } catch (error) { return Promise.reject(error); }
    },
    sendMessage(id: string, body: string) {
      try {
        const requestId = afterSaleId(id), note = body.trim();
        if (note.length < 1 || note.length > 1000) throw new AfterSaleClientError("AFTER_SALE_INPUT_INVALID", "留言内容需为 1 至 1000 个字符。");
        return mutate("after-sale-message:" + requestId, note, key => client.sendMessage(requestId, note, key));
      } catch (error) { return Promise.reject(error); }
    },
    submit(input: AfterSaleCreateInput, submitOptions?: { readonly idempotencyKey?: string; readonly replayPending?: boolean }): Promise<AfterSaleRequest> {
      try {
        check(); const normalized = normalizeAfterSaleInput(input), fingerprint = JSON.stringify(normalized);
        if ((pending && pending.fingerprint !== fingerprint) || (flight && flight.fingerprint !== fingerprint)) throw new AfterSaleClientError("AFTER_SALE_PENDING_INTENT", "上一笔售后申请尚未确认，请先使用原内容重试。");
        if (flight) return flight.promise;
        const promise = execute(normalized, fingerprint, submitOptions?.idempotencyKey, Boolean(submitOptions?.replayPending)).finally(() => { if (flight?.promise === promise) flight = null; });
        flight = { fingerprint, promise }; return promise;
      } catch (error) { return Promise.reject(error); }
    },
  };
}
