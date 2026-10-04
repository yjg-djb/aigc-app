import { AfterSaleClientError, assertRefundEligibility, normalizeAfterSaleInput, type AfterSaleCreateInput, type AfterSaleRequest } from "./contract.ts";
import type { AfterSaleClient } from "./client.ts";

/** One controller per account/session and order; no persistence and no automatic write recovery. */
export function createAfterSaleApplicationController(client: AfterSaleClient, options: { isCurrent(): boolean; createKey(): string }) {
  let pending: { fingerprint: string; key: string; input: ReturnType<typeof normalizeAfterSaleInput>; attempted: boolean } | null = null;
  let flight: { fingerprint: string; promise: Promise<AfterSaleRequest> } | null = null;
  const check = () => { if (!options.isCurrent()) throw new AfterSaleClientError("AFTER_SALE_SESSION_CHANGED", "账号或订单已变化，请重新打开售后。"); };
  async function execute(input: ReturnType<typeof normalizeAfterSaleInput>, fingerprint: string) {
    check();
    const intent = pending ?? { fingerprint, key: options.createKey(), input, attempted: false }; pending = intent;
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
    async readEligibility(fulfillmentId: string) { check(); const value = await client.eligibility(fulfillmentId); check(); return value; },
    submit(input: AfterSaleCreateInput): Promise<AfterSaleRequest> {
      try {
        check(); const normalized = normalizeAfterSaleInput(input), fingerprint = JSON.stringify(normalized);
        if ((pending && pending.fingerprint !== fingerprint) || (flight && flight.fingerprint !== fingerprint)) throw new AfterSaleClientError("AFTER_SALE_PENDING_INTENT", "上一笔售后申请尚未确认，请先使用原内容重试。");
        if (flight) return flight.promise;
        const promise = execute(normalized, fingerprint).finally(() => { if (flight?.promise === promise) flight = null; });
        flight = { fingerprint, promise }; return promise;
      } catch (error) { return Promise.reject(error); }
    },
  };
}
