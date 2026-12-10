import { apiRequestWithMetadata, ApiRequestError, type ApiRequestScope } from "../../services/httpClient";

export const recoveryReasons = { account_inactive: "账号当前不可用", attempt_changed: "原任务轮次已变化", revoked: "访问已撤销", expired: "结果已到期", completed: "生成已完成", generation_not_processing: "任务当前不在处理中", original_task_missing: "缺少原任务号", review_receipt_missing: "缺少原审核回执", upstream_failed: "上游任务失败", manual_review_required: "需要人工核对", lease_active: "正在处理，请稍后查看", retry_wait: "等待下次核对", original_object_recovery_due: "等待恢复原对象", original_task_observation_due: "等待查询原任务" } as const;
export interface RecoverySnapshot {
  readonly generationId: string; readonly userId: string; readonly generationStatus: string; readonly generationAttempt: number;
  readonly generationUpdatedAt: string; readonly submissionState: string; readonly observationStatus: string | null; readonly observationVersion: number | null;
  readonly recoveryAttempt: number | null; readonly recoveryState: string | null; readonly reason: keyof typeof recoveryReasons;
  readonly hasTask: boolean; readonly hasPublication: boolean; readonly hasReviewReceipt: boolean;
  readonly nextAttemptAt: string | null; readonly leaseUntil: string | null; readonly expiresAt: string | null;
  readonly cleanupState: string | null; readonly absenceObservedAt: string | null; readonly reviewCount: number; readonly objectPresence: "not_checked";
}
export interface RecoveryOperation { readonly snapshot: RecoverySnapshot; readonly revision: string; }
export interface RecoveryReview { readonly reviewId: string; readonly generationId: string; readonly actorId: string; readonly note: string; readonly revision: string; readonly createdAt: string; }
export interface RecoveryDetail extends RecoveryOperation { readonly reviews: readonly RecoveryReview[]; }
export interface RecoveryCommand { readonly generationId: string; readonly key: string; readonly revision: string; readonly note: string; }
export const ownershipReasons = { original_identity_missing: "缺少原存储归属", cleanup_identity_mismatch: "清理记录归属不一致" } as const;
export interface OwnershipBlock { readonly generationId: string; readonly state: "needs_review"; readonly reason: keyof typeof ownershipReasons; readonly agentScope: "recorded" | "missing"; }
export interface RecoveryApi {
  ownershipBlocks(after: string | null, signal: AbortSignal): Promise<{ readonly items: readonly OwnershipBlock[]; readonly nextCursor: string | null }>;
  list(after: string | null, signal: AbortSignal): Promise<{ readonly items: readonly RecoveryOperation[]; readonly nextCursor: string | null }>;
  read(id: string, signal: AbortSignal): Promise<RecoveryDetail>;
  review(command: RecoveryCommand, signal: AbortSignal): Promise<RecoveryReview>;
}
const invalid = () => new Error("任务数据校验失败，请重新读取。");
const uuidPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/u;
function object(value: unknown): Record<string, unknown> { if (!value || typeof value !== "object" || Array.isArray(value)) throw invalid(); return value as Record<string, unknown>; }
function id(value: unknown): string { if (typeof value !== "string" || !uuidPattern.test(value)) throw invalid(); return value; }
function revision(value: unknown): string { if (typeof value !== "string" || !/^[a-f0-9]{64}$/u.test(value)) throw invalid(); return value; }
function count(value: unknown, minimum = 0): number { if (!Number.isSafeInteger(value) || Number(value) < minimum) throw invalid(); return Number(value); }
function timestamp(value: unknown): string { if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}T/u.test(value) || !Number.isFinite(Date.parse(value))) throw invalid(); return value; }
function choice(value: unknown, values: readonly string[]): string { if (typeof value !== "string" || !values.includes(value)) throw invalid(); return value; }
const nullable = <T>(value: unknown, decode: (value: unknown) => T): T | null => value === null ? null : decode(value);
function bool(value: unknown): boolean { if (typeof value !== "boolean") throw invalid(); return value; }
export function validRecoveryNote(value: string): boolean { return value.trim().length >= 8 && value.length <= 500 && ![...value].some(char => char.charCodeAt(0) < 32 || char.charCodeAt(0) === 127); }
export function decodeRecoveryOperation(value: unknown): RecoveryOperation {
  const item = object(value), s = object(item.snapshot);
  return { revision: revision(item.revision), snapshot: {
    generationId: id(s.generationId), userId: id(s.userId), generationStatus: choice(s.generationStatus, ["queued", "processing", "completed", "failed", "cancel_requested", "cancelled"]), generationAttempt: count(s.generationAttempt),
    generationUpdatedAt: timestamp(s.generationUpdatedAt), submissionState: choice(s.submissionState, ["prepared", "dispatching", "outcome_unknown", "bound"]),
    observationStatus: nullable(s.observationStatus, v => choice(v, ["queued", "processing", "completed", "failed"])), observationVersion: nullable(s.observationVersion, v => count(v, 1)),
    recoveryAttempt: nullable(s.recoveryAttempt, v => count(v, 1)), recoveryState: nullable(s.recoveryState, v => choice(v, ["leased", "retry_wait", "needs_review", "completed"])),
    reason: choice(s.reason, Object.keys(recoveryReasons)) as RecoverySnapshot["reason"], hasTask: bool(s.hasTask), hasPublication: bool(s.hasPublication), hasReviewReceipt: bool(s.hasReviewReceipt),
    nextAttemptAt: nullable(s.nextAttemptAt, timestamp), leaseUntil: nullable(s.leaseUntil, timestamp), expiresAt: nullable(s.expiresAt, timestamp), cleanupState: nullable(s.cleanupState, v => choice(v, ["leased", "retry", "absence_observed"])),
    absenceObservedAt: nullable(s.absenceObservedAt, timestamp), reviewCount: count(s.reviewCount), objectPresence: choice(s.objectPresence, ["not_checked"]) as "not_checked",
  } };
}
function decodeReview(value: unknown): RecoveryReview {
  const r = object(value); if (typeof r.note !== "string" || !validRecoveryNote(r.note)) throw invalid();
  return { reviewId: id(r.reviewId), generationId: id(r.generationId), actorId: id(r.actorId), note: r.note, revision: revision(r.revision), createdAt: timestamp(r.createdAt) };
}
export function createPrivateRecoveryApi(scope: ApiRequestScope, actor: string): RecoveryApi {
  const actorId = id(actor), base = "/api/admin/ai-private-recovery";
  async function request(path: string, signal: AbortSignal, init: RequestInit = {}) {
    signal.throwIfAborted(); const controller = new AbortController(); let rejectStop!: (reason: Error) => void;
    const stopped = new Promise<never>((_, reject) => { rejectStop = reject; });
    const stop = () => { controller.abort(); rejectStop(new Error("请求已停止或超时，请保留当前操作重试。")); };
    signal.addEventListener("abort", stop, { once: true }); const timer = setTimeout(stop, 10000);
    try { return await Promise.race([stopped, apiRequestWithMetadata<unknown>(path, { ...init, cache: "no-store", signal: controller.signal }, scope)]); }
    finally { clearTimeout(timer); signal.removeEventListener("abort", stop); }
  }
  return {
    async ownershipBlocks(after, signal) {
      const cursor = after === null ? null : id(after), result = await request(`${base}/ownership-blocks?limit=20${cursor ? `&after=${cursor}` : ""}`, signal), page = object(result.data);
      if (result.status !== 200 || !Array.isArray(page.items) || page.items.length > 20) throw invalid();
      const items: OwnershipBlock[] = page.items.map(value => {
        const row = object(value);
        if (Object.keys(row).some(key => !["generationId", "state", "reason", "agentScope"].includes(key))) throw invalid();
        return { generationId: id(row.generationId), state: choice(row.state, ["needs_review"]) as "needs_review", reason: choice(row.reason, Object.keys(ownershipReasons)) as OwnershipBlock["reason"], agentScope: choice(row.agentScope, ["recorded", "missing"]) as OwnershipBlock["agentScope"] };
      });
      const nextCursor = nullable(page.nextCursor, id);
      if (items.some((item, index) => item.generationId <= (index ? items[index - 1]!.generationId : cursor ?? "")) || (nextCursor !== null && (items.length !== 20 || nextCursor !== items.at(-1)?.generationId))) throw invalid();
      return { items, nextCursor };
    },
    async list(after, signal) {
      const cursor = after === null ? null : id(after), result = await request(`${base}?limit=20${cursor ? `&after=${cursor}` : ""}`, signal), page = object(result.data);
      if (result.status !== 200 || !Array.isArray(page.items) || page.items.length > 20) throw invalid();
      const items = page.items.map(decodeRecoveryOperation), nextCursor = nullable(page.nextCursor, id);
      if (items.some((item, index) => item.snapshot.generationId <= (index ? items[index - 1]!.snapshot.generationId : cursor ?? "")) || (nextCursor !== null && (items.length !== 20 || nextCursor !== items.at(-1)?.snapshot.generationId))) throw invalid();
      return { items, nextCursor };
    },
    async read(value, signal) {
      const generationId = id(value), result = await request(`${base}/${generationId}`, signal), detail = object(result.data), item = decodeRecoveryOperation(detail);
      if (result.status !== 200 || item.snapshot.generationId !== generationId || !Array.isArray(detail.reviews) || detail.reviews.length > 20) throw invalid();
      const reviews = detail.reviews.map(decodeReview);
      if (reviews.some(r => r.generationId !== generationId) || new Set(reviews.map(r => r.reviewId)).size !== reviews.length) throw invalid();
      return { ...item, reviews };
    },
    async review(input, signal) {
      const command = Object.freeze({ generationId: id(input.generationId), key: id(input.key), revision: revision(input.revision), note: input.note });
      if (!validRecoveryNote(command.note)) throw invalid();
      const result = await request(`${base}/${command.generationId}/reviews`, signal, { method: "POST", headers: { "Idempotency-Key": command.key }, body: JSON.stringify({ revision: command.revision, note: command.note }) }), data = object(result.data), receipt = decodeReview(data.review);
      if (result.status !== 200 || typeof data.replayed !== "boolean" || receipt.generationId !== command.generationId || receipt.actorId !== actorId || receipt.revision !== command.revision || receipt.note !== command.note.trim()) throw invalid();
      return receipt;
    },
  };
}
export function recoveryReadError(error: unknown): string {
  if (error instanceof ApiRequestError) {
    if ([401, 403].includes(error.status)) return "管理员身份或双重验证已失效，请重新登录。";
    if (error.status === 404 || error.status === 503) return "私有任务恢复功能仅在隔离恢复运行时开放，当前受限运营控制台未挂载该接口。";
  }
  return "任务读取失败，请重新读取。";
}
