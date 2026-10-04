import { apiRequestWithMetadata, type ApiRequestScope } from "../../services/httpClient";
import { assertMerchantReceipt, decodeMerchantDetail, decodeMerchantQueue, decodeMerchantReceipt, merchantRecord, merchantUuid, normalizeMerchantCommand, type MerchantCommand, type MerchantDetail, type MerchantReceipt } from "./merchantOrderContract";
import type { MerchantFulfillmentQueueItem, MerchantOrderStatus, OrderQueuePage } from "./types";
export interface MerchantOrderClient {
  list(status: MerchantOrderStatus, options: { cursor?: string | null; limit?: number }): Promise<OrderQueuePage<MerchantFulfillmentQueueItem>>;
  read(id: string): Promise<MerchantDetail>;
  write(original: MerchantReceipt, command: MerchantCommand, key: string): Promise<MerchantReceipt>;
}
export function createMerchantOrderClient(scope: ApiRequestScope, storeId: string): MerchantOrderClient {
  async function request(path: string, init: RequestInit = {}) {
    const controller = new AbortController(); let timer: ReturnType<typeof setTimeout> | undefined;
    try { return await Promise.race([apiRequestWithMetadata<unknown>(path, { ...init, cache: "no-store", signal: controller.signal }, scope), new Promise<never>((_, reject) => { timer = setTimeout(() => { controller.abort(); reject(new Error("店铺订单请求超时，请保留当前操作后重试。")); }, 10000); })]); }
    finally { clearTimeout(timer); }
  }
  const validId = (id: string) => { if (!merchantUuid.test(id) || !merchantUuid.test(storeId)) throw new Error("店铺或履约编号无效。"); };
  return {
    async list(status, options) {
      validId(storeId); const limit = options.limit ?? 20;
      if (!Number.isInteger(limit) || limit < 1 || limit > 50 || options.cursor && !/^[\w-]{1,2000}$/u.test(options.cursor)) throw new Error("店铺订单分页参数无效。");
      const binding = await request("/api/merchant/store"), store = merchantRecord(merchantRecord(binding.data).store);
      if (binding.status !== 200 || store.id !== storeId || store.status !== "active") throw new Error("当前账号的店铺归属已变化，请重新进入店铺。");
      const params = new URLSearchParams({ status, limit: String(limit) }); if (options.cursor) params.set("cursor", options.cursor);
      const result = await request(`/api/merchant/orders?${params}`); if (result.status !== 200) throw new Error("店铺队列读取失败。"); return decodeMerchantQueue(result.data, status, limit, options.cursor);
    },
    async read(id) { validId(id); const result = await request(`/api/merchant/orders/${id}`); if (result.status !== 200) throw new Error("店铺订单详情读取失败。"); return decodeMerchantDetail(result.data, storeId, id); },
    async write(original, input, key) {
      validId(original.id); validId(key); if (original.store_id !== storeId) throw new Error("履约单不属于当前店铺。");
      const command = normalizeMerchantCommand(original, input), result = await request(`/api/merchant/orders/${original.id}`, { method: "PATCH", headers: { "Idempotency-Key": key }, body: JSON.stringify({ ...command, idempotency_key: key }) });
      if (result.status !== 200 || result.idempotencyKey !== key || result.idempotencyReplayed === null) throw new Error("店铺履约操作回执无效，请保留原操作重试。");
      const receipt = decodeMerchantReceipt(result.data, storeId, original.id); assertMerchantReceipt(original, command, receipt); return receipt;
    },
  };
}
