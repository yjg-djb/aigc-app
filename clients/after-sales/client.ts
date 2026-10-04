import { afterSaleId, decodeAfterSaleRefundEligibility, decodeAfterSaleRequest, normalizeAfterSaleInput, AfterSaleClientError, type AfterSaleCreateInput } from "./contract.ts";

export interface AfterSaleTransport {
  read(path: string): Promise<unknown>;
  write(path: string, body: Readonly<Record<string, unknown>>, key: string): Promise<{
    readonly data: unknown; readonly status: number; readonly idempotencyKey: string | null; readonly idempotencyReplayed: boolean | null;
  }>;
}
export function createAfterSaleClient(transport: AfterSaleTransport, orderId: string, isCurrent: () => boolean) {
  const order = afterSaleId(orderId);
  const check = () => { if (!isCurrent()) throw new AfterSaleClientError("AFTER_SALE_SESSION_CHANGED", "账号或订单已变化，请重新打开售后。"); };
  return {
    async eligibility(fulfillmentId: string) {
      check(); const id = afterSaleId(fulfillmentId);
      const value = await transport.read(`/api/after-sales/fulfillments/${id}/refund-eligibility`); check();
      return decodeAfterSaleRefundEligibility(value, order, id);
    },
    async get(id: string) { check(); const key = afterSaleId(id), value = await transport.read(`/api/after-sales/${key}`); check();
      const result = decodeAfterSaleRequest(value, order); if (result.id !== key) throw new AfterSaleClientError("AFTER_SALE_RESPONSE_INVALID", "售后详情标识不匹配。"); return result;
    },
    async create(input: AfterSaleCreateInput, idempotencyKey: string) {
      check(); const normalized = normalizeAfterSaleInput(input), key = afterSaleId(idempotencyKey);
      // Only these whitelisted fields are sent; neither cached nor caller-supplied money authorizes a refund.
      const receipt = await transport.write("/api/after-sales", { ...normalized, idempotency_key: key }, key);
      try {
        check();
        if (![200, 201].includes(receipt.status) || receipt.idempotencyKey !== key || typeof receipt.idempotencyReplayed !== "boolean") throw new Error("售后申请缺少可验证的幂等回执。");
        const accepted = decodeAfterSaleRequest(receipt.data, order);
        if (accepted.fulfillment_id !== normalized.fulfillmentId || accepted.request_type !== normalized.requestType || accepted.reason !== normalized.reason) throw new Error("售后回执与本次申请不一致。");
        const raw = await transport.read(`/api/after-sales/${accepted.id}`); check();
        const authority = decodeAfterSaleRequest(raw, order);
        if (authority.id !== accepted.id || authority.fulfillment_id !== accepted.fulfillment_id || authority.request_type !== accepted.request_type
          || authority.reason !== accepted.reason || authority.requested_amount !== accepted.requested_amount || authority.version < accepted.version) throw new Error("售后申请的权威状态尚未确认。");
        return authority;
      } catch (cause) {
        throw new AfterSaleClientError("AFTER_SALE_CONFIRMATION_PENDING", "售后申请结果尚未确认，请使用同一请求重试。", true, { cause });
      }
    },
  };
}
export type AfterSaleClient = ReturnType<typeof createAfterSaleClient>;
