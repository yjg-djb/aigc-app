import { createAfterSaleClient } from "../../../../clients/after-sales/client.ts";
import { afterSaleId, AfterSaleClientError } from "../../../../clients/after-sales/contract.ts";
import { apiRequestWithMetadata, captureApiRequestScope } from "../../services/httpClient";
import { actAfterSale, listAfterSalesPage } from "./api";

export function createConsumerAfterSaleClient(orderId: string, isCurrent: () => boolean) {
  const order = afterSaleId(orderId);
  const client = createAfterSaleClient({
    async read(path) { const scope = await captureApiRequestScope(isCurrent); return (await apiRequestWithMetadata<unknown>(path, { cache: "no-store" }, scope)).data; },
    async write(path, body, key) { const scope = await captureApiRequestScope(isCurrent); return apiRequestWithMetadata<unknown>(path, { method: "POST", headers: { "Idempotency-Key": key }, body: JSON.stringify(body) }, scope); },
  }, order, isCurrent);
  return { ...client, async listPage(cursor: string | null = null) {
    const scope = await captureApiRequestScope(isCurrent), result = await listAfterSalesPage("consumer", { orderId: order, cursor, limit: 20 }, scope);
    if (result.items.some(item => item.order_id !== order)) throw new AfterSaleClientError("AFTER_SALE_RESPONSE_INVALID", "售后记录与当前订单不一致。");
    return result;
  }, async act(id: string, action: "escalate" | "withdraw", key: string) {
    const scope = await captureApiRequestScope(isCurrent), expectedId = afterSaleId(id);
    const result = await actAfterSale("consumer", expectedId, { action, note: action === "escalate" ? "申请平台复核" : "用户撤回售后申请" }, key, scope);
    if (result.order_id !== order || result.id !== expectedId) throw new AfterSaleClientError("AFTER_SALE_RESPONSE_INVALID", "售后操作回执与当前订单不一致。");
    return result;
  } };
}
