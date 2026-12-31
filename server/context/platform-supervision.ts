import { governanceError, requireGovernanceUuid } from "./platform-governance.ts";
export const PUBLICATION_WITHDRAWN_STATUSES = ["withdrawn", "deleted"] as const;
export interface SupervisionQuery { query: string; cursor: string | null; limit: number; status: string }
export interface SupervisionMutation { key: string; reason: string; version: number; action: "suspend" | "restore" | "quota"; dailyLimit: number; activeLimit: number; creditDelta: number; expiresAt: string | null }
export interface PlatformSupervisionRepository {
  contentSettings(): Promise<unknown>;
  updateContentSettings(actor: string, requireReview: boolean, version: number, reason: string, key: string): Promise<unknown>;
  users(query: SupervisionQuery): Promise<unknown>;
  user(id: string): Promise<unknown>;
  publications(query: SupervisionQuery): Promise<unknown>;
  mutate(actorId: string, userId: string, input: SupervisionMutation): Promise<unknown>;
  assertAccess(userId: string): Promise<void>;
}
export function supervisionQuery(search: URLSearchParams): SupervisionQuery {
  const query = String(search.get("query") || "").trim();
  const limit = Number(search.get("limit") || 30), cursor = search.get("cursor"), status = search.get("status") || "pending_review";
  if (query.length > 120 || !Number.isInteger(limit) || limit < 1 || limit > 50 || (cursor && !/^[0-9a-f-]{36}$/i.test(cursor))) throw governanceError("查询条件无效");
  if (cursor) requireGovernanceUuid(cursor, "分页游标");
  if (!["all", "pending_review", "published", "rejected", "withdrawn", "appeals"].includes(status)) throw governanceError("发布状态无效");
  return { query, cursor, limit, status };
}
export function supervisionMutation(value: unknown, limitsOnly = false): SupervisionMutation {
  const body = value && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : {};
  const action = String(body.action), reason = String(body.reason || "").trim(), version = Number(body.expected_version);
  if (!["suspend", "restore", "quota"].includes(action) || reason.length < 4 || reason.length > 500 || !Number.isSafeInteger(version) || version < 1) throw governanceError("操作、版本或原因无效");
  const integer = (name: string, min: number, max: number) => { const result = Number(body[name]); if (typeof body[name] !== "number" || !Number.isSafeInteger(result) || result < min || result > max) throw governanceError(`${name} 超出允许范围`); return result; };
  if (limitsOnly && action === "quota" && Object.hasOwn(body,"credit_delta") && body.credit_delta !== 0) {
    throw governanceError("付费积分余额仅供查询。本次操作只可调整任务限额。",403,"PAID_CREDITS_READ_ONLY");
  }
  const includesExpiry = !limitsOnly || Object.hasOwn(body,"expires_at");
  const expiresAt = action === "quota" && includesExpiry ? new Date(String(body.expires_at || "")) : null;
  if (expiresAt && (!Number.isFinite(expiresAt.getTime()) || (!limitsOnly && (expiresAt.getTime() <= Date.now() || expiresAt.getTime() > Date.now() + 366 * 86400_000)))) throw governanceError("额度有效期必须在未来一年内");
  return { action: action as SupervisionMutation["action"], reason, version, key: requireGovernanceUuid(body.idempotency_key, "幂等键"), dailyLimit: action === "quota" ? integer("daily_limit", 0, 10000) : 0, activeLimit: action === "quota" ? integer("active_limit", 0, 10) : 0, creditDelta: action === "quota" && !limitsOnly ? integer("credit_delta", -100000, 100000) : 0, expiresAt: expiresAt?.toISOString() || null };
}
