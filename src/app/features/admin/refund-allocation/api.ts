import { apiRequestWithMetadata, ApiRequestError, type ApiRequestScope } from "../../../services/httpClient";
import { allocationUuid, assertCommandResult, decodeAllocationProposal, decodeAllocationSnapshot, decodeFinanceAccess, type AllocationCommand, type AllocationProposal, type AllocationSnapshot, type FinanceAccess } from "./contract";

export interface AllocationApi {
  readonly actorId: string;
  access(): Promise<FinanceAccess>;
  refund(id: string): Promise<AllocationSnapshot>;
  proposal(id: string): Promise<AllocationProposal>;
  write(command: AllocationCommand): Promise<AllocationProposal>;
}
const base = "/api/admin/refund-item-allocations";
export function createAllocationApi(scope: ApiRequestScope, actorId: string): AllocationApi {
  const checkId = (id: string) => { if (!allocationUuid.test(id)) throw new Error("请输入有效的退款或方案编号。"); };
  async function request(path: string, init: RequestInit = {}) {
    const controller = new AbortController(); let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      return await Promise.race([apiRequestWithMetadata<unknown>(path, { ...init, cache: "no-store", signal: controller.signal }, scope),
        new Promise<never>((_, reject) => { timer = setTimeout(() => { controller.abort(); reject(new Error("请求超时，请使用原操作重试。")); }, 10000); })]);
    } finally { clearTimeout(timer); }
  }
  return {
    actorId,
    async access() { const result = await request("/api/admin/access"); if (result.status !== 200) throw new Error("财务权限读取失败。"); return decodeFinanceAccess(result.data, actorId); },
    async refund(id) { checkId(id); const result = await request(`${base}/refunds/${id}`); if (result.status !== 200) throw new Error("退款范围读取失败。"); return decodeAllocationSnapshot(result.data, id); },
    async proposal(id) { checkId(id); const result = await request(`${base}/proposals/${id}`), row = decodeAllocationProposal(result.data); if (result.status !== 200 || row.id !== id) throw new Error("方案编号与回读记录不一致。"); return row; },
    async write(command) {
      checkId(command.key);
      const path = command.kind === "propose" ? `${base}/refunds/${command.snapshot.source.refundId}/proposals` : `${base}/proposals/${command.proposal.id}/review`;
      const body = command.kind === "propose" ? { sourceFingerprint: command.snapshot.sourceFingerprint, items: command.items, reason: command.reason, evidenceRef: command.evidenceRef, idempotency_key: command.key }
        : { decision: command.decision, note: command.note, idempotency_key: command.key };
      const result = await request(path, { method: "POST", headers: { "Idempotency-Key": command.key }, body: JSON.stringify(body) });
      if (result.idempotencyKey !== command.key || result.idempotencyReplayed === null || result.status !== (command.kind === "propose" && !result.idempotencyReplayed ? 201 : 200)) throw new Error("幂等回执校验失败，请保留原操作重试。");
      const row = decodeAllocationProposal(result.data); assertCommandResult(command, row, actorId); return row;
    },
  };
}
export function allocationErrorMessage(error: unknown): string {
  if (error instanceof ApiRequestError) {
    if (error.code === "REFUND_ALLOCATION_SCHEMA_REQUIRED") return "金额分配服务尚未启用，请联系管理员完成服务配置后重新查询。";
    if (error.status === 401 || error.status === 403) return "当前身份或财务权限已失效，请重新登录并完成双重验证后查询。";
    if (error.status === 404 || error.status === 503) return "未找到可访问的退款或方案，或当前受限运营控制台未挂载独立财务金额分配服务。";
    if (error.status >= 500) return "服务暂不可用，请稍后重试；尚未确认操作结果。";
  }
  return error instanceof Error ? error.message : "金额分配操作失败，请重新查询。";
}
