import { afterSaleId } from "../../../../clients/after-sales/contract";
import { apiRequestWithMetadata, type ApiRequestScope } from "../../services/httpClient";
import { assertInventoryCreateReceipt, assertInventoryReviewReceipt, decodeInventoryAccess, decodeInventoryCompensation, decodeInventoryDetail, decodeInventoryPage, decodeInventoryProof, decodeInventorySummary, inventoryCursor, normalizeInventoryCreate, normalizeInventoryFilter, normalizeInventoryReview, type InventoryAccess, type InventoryCreate, type InventoryFilter, type InventoryProof, type InventoryReview } from "./inventoryContract";
import type { RefundInventoryCompensation, RefundInventoryEffectDetail, RefundInventoryEffectsPage, RefundInventorySummary } from "./types";

export interface InventoryClient {
  readonly actorId: string;
  access(): Promise<InventoryAccess>;
  summary(sla: number): Promise<RefundInventorySummary>;
  list(filter: InventoryFilter, cursor?: string | null): Promise<RefundInventoryEffectsPage>;
  read(refundId: string): Promise<RefundInventoryEffectDetail>;
  create(original: RefundInventoryEffectDetail, command: InventoryCreate, key: string): Promise<RefundInventoryCompensation>;
  review(original: RefundInventoryEffectDetail, command: InventoryReview, key: string): Promise<RefundInventoryCompensation>;
  proof(refundId: string, key: string): Promise<InventoryProof>;
}
export function createInventoryClient(scope: ApiRequestScope, inputActorId: string): InventoryClient {
  const actorId = afterSaleId(inputActorId), prefix = "/api/admin/refund-inventory";
  async function request(path: string, init: RequestInit = {}) {
    const controller = new AbortController(); let timer: ReturnType<typeof setTimeout> | undefined;
    try { return await Promise.race([apiRequestWithMetadata<unknown>(path, { ...init, cache: "no-store", signal: controller.signal }, scope), new Promise<never>((_, reject) => { timer = setTimeout(() => { controller.abort(); reject(new Error("库存对账请求超时，请保留原操作后重试。")); }, 10000); })]); }
    finally { clearTimeout(timer); }
  }
  return {
    actorId,
    async access() { const response = await request("/api/admin/access"); if (response.status !== 200) throw new Error("库存对账权限读取失败。"); return decodeInventoryAccess(response.data, actorId); },
    async summary(sla) { normalizeInventoryFilter({ outcome: "all", remediation: "all", pendingSlaMinutes: sla }); const response = await request(`${prefix}/summary?window_days=30&pending_sla_minutes=${sla}`); if (response.status !== 200) throw new Error("库存对账汇总读取失败。"); return decodeInventorySummary(response.data, sla); },
    async list(input, value = null) {
      const filter = normalizeInventoryFilter(input), cursor = inventoryCursor(value), query = new URLSearchParams({ outcome: filter.outcome, remediation: filter.remediation, pending_sla_minutes: String(filter.pendingSlaMinutes), limit: "20" }); if (cursor) query.set("cursor", cursor);
      const response = await request(`${prefix}/effects?${query}`); if (response.status !== 200) throw new Error("库存对账列表读取失败。"); return decodeInventoryPage(response.data, filter, cursor);
    },
    async read(refundId) { const id = afterSaleId(refundId), response = await request(`${prefix}/effects/${id}`); if (response.status !== 200) throw new Error("库存对账详情读取失败。"); return decodeInventoryDetail(response.data, id); },
    async create(original, input, value) {
      const id = afterSaleId(original.refundId), key = afterSaleId(value), command = normalizeInventoryCreate(original, input.orderItemIds, input.reason);
      if (JSON.stringify(command) !== JSON.stringify(input)) throw new Error("库存补偿内容未经完整校验，请重新填写。");
      const response = await request(`${prefix}/effects/${id}/compensations`, { method: "POST", headers: { "Idempotency-Key": key }, body: JSON.stringify({ order_item_ids: command.orderItemIds, reason: command.reason, idempotency_key: key }) });
      if (response.status !== 201) throw new Error("库存补偿申请回执无效，请保留原操作后重读。");
      const receipt = await decodeInventoryCompensation(response.data); assertInventoryCreateReceipt(original, command, actorId, receipt); return receipt;
    },
    async review(original, input, value) {
      const key = afterSaleId(value), command = normalizeInventoryReview(original, actorId, input.id, input.action, input.note);
      if (JSON.stringify(command) !== JSON.stringify(input)) throw new Error("库存补偿复核内容未经完整校验，请重新填写。");
      const response = await request(`${prefix}/compensations/${command.id}/actions`, { method: "POST", headers: { "Idempotency-Key": key }, body: JSON.stringify({ action: command.action, note: command.note, idempotency_key: key }) });
      if (response.status !== 200) throw new Error("库存补偿复核回执无效，请保留原操作后重读。");
      const receipt = await decodeInventoryCompensation(response.data); assertInventoryReviewReceipt(original, command, actorId, receipt); return receipt;
    },
    async proof(refundId, value) {
      const id = afterSaleId(refundId), key = afterSaleId(value), response = await request(`${prefix}/effects/${id}/compensation-receipts/${key}`);
      if (response.status !== 200) throw new Error("库存补偿操作证明读取失败。"); const proof = decodeInventoryProof(response.data);
      if (proof.refundId !== id || proof.idempotencyKey !== key) throw new Error("库存补偿操作证明不属于原操作。"); return proof;
    },
  };
}
