import { afterSaleId } from "../../../../clients/after-sales/contract";
import { apiRequestWithMetadata, type ApiRequestScope } from "../../services/httpClient";
import { assertOperationReceipt, decodeOperationPage, decodeOperationProof, decodeOperationRequest, normalizeOperationCommand, operationCursor, type OperationCommand, type OperationProof, type OperationRole } from "./operationsContract";
import type { AfterSalePage, AfterSaleRequest } from "./types";

export interface OperationsClient {
  readonly role: OperationRole;
  list(cursor?: string | null, reasonCode?: string | null): Promise<AfterSalePage>;
  read(id: string): Promise<AfterSaleRequest>;
  write(original: AfterSaleRequest, command: OperationCommand, key: string): Promise<AfterSaleRequest>;
  proof(id: string, key: string): Promise<OperationProof>;
}
export function createOperationsClient(scope: ApiRequestScope, role: OperationRole): OperationsClient {
  const prefix = `/api/${role === "merchant" ? "merchant" : "admin"}/after-sales`;
  async function request(path: string, init: RequestInit = {}) {
    const controller = new AbortController(); let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      return await Promise.race([apiRequestWithMetadata<unknown>(path, { ...init, cache: "no-store", signal: controller.signal }, scope), new Promise<never>((_, reject) => {
        timer = setTimeout(() => { controller.abort(); reject(new Error("售后请求超时，请保留原操作后重试。")); }, 10000);
      })]);
    } finally { clearTimeout(timer); }
  }
  return {
    role,
    async list(input = null, reasonCode = null) {
      const cursor = operationCursor(input), query = new URLSearchParams({ limit: "20" }); if (cursor) query.set("cursor", cursor); if (reasonCode) query.set("reason_code", reasonCode);
      const response = await request(`${prefix}?${query}`); if (response.status !== 200) throw new Error("售后队列读取失败。"); return decodeOperationPage(response.data, cursor);
    },
    async read(id) {
      const expectedId = afterSaleId(id), response = await request(`${prefix}/${expectedId}`); if (response.status !== 200) throw new Error("售后详情读取失败。"); return decodeOperationRequest(response.data, expectedId);
    },
    async write(original, command, inputKey) {
      const id = afterSaleId(original.id), key = afterSaleId(inputKey), normalized = normalizeOperationCommand(role, original, {
        action: command.action,
        note: command.note,
        approvedAmount: command.approvedAmount === null ? "" : String(command.approvedAmount),
        carrier: command.logistics.carrier ?? "",
        trackingNo: command.logistics.trackingNo ?? "",
        ...("return_address" in command.evidence && command.evidence.return_address ? { returnAddress: command.evidence.return_address } : {}),
      });
      if (JSON.stringify(normalized.evidence) !== JSON.stringify(command.evidence) || normalized.note !== command.note || normalized.approvedAmount !== command.approvedAmount || JSON.stringify(normalized.logistics) !== JSON.stringify(command.logistics)) throw new Error("售后操作内容未经完整校验，请重新填写。");
      const response = await request(`${prefix}/${id}/actions`, { method: "POST", headers: { "Idempotency-Key": key }, body: JSON.stringify({ ...normalized, idempotency_key: key }) });
      const refundCommand = command.action === "prepare_refund" || command.action === "retry_refund";
      const hasReceiptHeader = response.idempotencyKey !== null || response.idempotencyReplayed !== null;
      if (response.status !== 200 || (!refundCommand || hasReceiptHeader) && (response.idempotencyKey !== key || response.idempotencyReplayed === null)) throw new Error("售后操作缺少有效幂等回执，请保留原操作后重试。");
      const receipt = decodeOperationRequest(response.data, id); assertOperationReceipt(original, receipt); return receipt;
    },
    async proof(id, key) {
      const expectedId = afterSaleId(id), expectedKey = afterSaleId(key), response = await request(`${prefix}/${expectedId}/action-receipts/${expectedKey}`);
      if (response.status !== 200) throw new Error("售后操作证明读取失败。");
      const proof = decodeOperationProof(response.data); if (proof.request_id !== expectedId || proof.idempotency_key !== expectedKey) throw new Error("售后操作证明不属于原操作。"); return proof;
    },
  };
}
