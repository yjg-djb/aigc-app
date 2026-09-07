import { apiRequestWithMetadata, ApiRequestError, type ApiRequestScope } from "../../services/httpClient";

export type RefundProvider = "wechatpay" | "alipay";
const refundPaths = { wechatpay: "/api/admin/wechatpay-refunds", alipay: "/api/admin/alipay-refunds" } as const;
export const refundProviderLabels = { wechatpay: "微信", alipay: "支付宝" } as const;

export const refundWorkLabels = { scheduled: "等待核对", leased: "核对中", retry_wait: "稍后再查", needs_review: "待人工复核", completed: "已完成" } as const;
export interface RefundOperation {
  readonly refundId: string; readonly afterSaleId: string; readonly orderId: string;
  readonly amountMinor: number; readonly currency: "CNY"; readonly refundStatus: "pending" | "processing" | "succeeded" | "failed";
  readonly workStatus: keyof typeof refundWorkLabels; readonly attempt: number;
  readonly nextAttemptAt: string | null; readonly errorCode: string | null; readonly dispatched: boolean;
}
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/u;
const invalid = () => new Error("退款数据校验失败，请刷新后重试。");
function object(value: unknown): Record<string, unknown> { if (!value || typeof value !== "object" || Array.isArray(value)) throw invalid(); return value as Record<string, unknown>; }
export function decodeRefundOperation(value: unknown): RefundOperation {
  const row = object(value);
  if (![row.refundId, row.afterSaleId, row.orderId].every(id => typeof id === "string" && uuid.test(id)) ||
      !Number.isSafeInteger(row.amountMinor) || Number(row.amountMinor) <= 0 || row.currency !== "CNY" ||
      !["pending", "processing", "succeeded", "failed"].includes(String(row.refundStatus)) ||
      typeof row.workStatus !== "string" || !Object.hasOwn(refundWorkLabels, row.workStatus) ||
      !Number.isSafeInteger(row.attempt) || Number(row.attempt) < 0 || typeof row.dispatched !== "boolean" ||
      !(row.nextAttemptAt === null || typeof row.nextAttemptAt === "string" && /^\d{4}-\d{2}-\d{2}T/u.test(row.nextAttemptAt) && Number.isFinite(Date.parse(row.nextAttemptAt))) ||
      !(row.errorCode === null || typeof row.errorCode === "string" && /^[A-Z][A-Z0-9_]{1,79}$/u.test(row.errorCode)) ||
      (row.workStatus === "completed") !== (row.refundStatus === "succeeded")) throw invalid();
  return { refundId: String(row.refundId), afterSaleId: String(row.afterSaleId), orderId: String(row.orderId), amountMinor: Number(row.amountMinor), currency: "CNY", refundStatus: row.refundStatus as RefundOperation["refundStatus"], workStatus: row.workStatus as RefundOperation["workStatus"], attempt: Number(row.attempt), nextAttemptAt: row.nextAttemptAt as string | null, errorCode: row.errorCode as string | null, dispatched: row.dispatched };
}
export interface RefundReviewCommand { readonly refundId: string; readonly key: string; readonly note: string; }
export interface RefundReviewApi {
  list(signal: AbortSignal): Promise<readonly RefundOperation[]>;
  read(id: string, signal: AbortSignal): Promise<RefundOperation>;
  recheck(command: RefundReviewCommand, signal: AbortSignal): Promise<void>;
}
export function createRefundReviewApi(scope: ApiRequestScope, provider: RefundProvider = "wechatpay"): RefundReviewApi {
  if (!Object.hasOwn(refundPaths, provider)) throw invalid();
  const basePath = refundPaths[provider];
  async function request(path: string, signal: AbortSignal, init: RequestInit = {}) {
    const controller = new AbortController(), stop = () => controller.abort();
    signal.addEventListener("abort", stop, { once: true }); if (signal.aborted) stop();
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      return await Promise.race([apiRequestWithMetadata<unknown>(path, { ...init, signal: controller.signal, cache: "no-store" }, scope),
        new Promise<never>((_, reject) => { timer = setTimeout(() => { controller.abort(); reject(new Error("请求超时，请保留当前操作并重试。")); }, 10000); })]);
    } finally { clearTimeout(timer); signal.removeEventListener("abort", stop); }
  }
  return {
    async list(signal) { const result = await request(`${basePath}?limit=50`, signal); if (result.status !== 200 || !Array.isArray(result.data) || result.data.length > 50) throw invalid(); const rows = result.data.map(decodeRefundOperation); if (new Set(rows.map(row => row.refundId)).size !== rows.length) throw invalid(); return rows; },
    async read(id, signal) { if (!uuid.test(id)) throw invalid(); const result = await request(`${basePath}/${id}`, signal), row = decodeRefundOperation(result.data); if (result.status !== 200 || row.refundId !== id) throw invalid(); return row; },
    async recheck(command, signal) { const { refundId, key, note } = command; if (!uuid.test(refundId) || !uuid.test(key) || note.trim().length < 8 || note.length > 500 || [...note].some(char => char.charCodeAt(0) < 32 || char.charCodeAt(0) === 127)) throw invalid();
      const result = await request(`${basePath}/${refundId}/recheck`, signal, { method: "POST", headers: { "Idempotency-Key": key }, body: JSON.stringify({ note }) });
      if (result.status !== 202 || typeof object(result.data).replayed !== "boolean") throw invalid();
    },
  };
}
export function refundReadError(error: unknown): string {
  if (error instanceof ApiRequestError) {
    if (error.status === 404) return "退款核对暂未开放或此退款不可访问，请联系管理员确认。";
    if ([401, 403].includes(error.status)) return "当前身份无权读取退款，请重新登录并完成双重验证。";
  }
  return "退款读取失败，请刷新重试。当前没有显示未经确认的数据。";
}
