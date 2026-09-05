import { MobileApiError } from "../../platform/network/apiError.ts";

export type MobileAccountExport = {
  readonly id: string;
  readonly status: "pending" | "processing" | "ready" | "failed" | "cancelled" | "expired";
  readonly format: "json";
  readonly requestedAt: string;
  readonly completedAt: string | null;
  readonly expiresAt: string | null;
  readonly sizeBytes: number | null;
};
export type MobileAccountDeletion = {
  readonly id: string;
  readonly status: "scheduled" | "executing" | "cancelled" | "completed" | "failed";
  readonly version: number;
  readonly requestedAt: string;
  readonly scheduledFor: string;
  readonly cancelledAt: string | null;
};

function invalid(): never {
  throw new MobileApiError({ kind: "protocol", code: "ACCOUNT_RESPONSE_INVALID", message: "账号数据副本或注销记录格式无效，请重新读取。" });
}
function record(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value)) return invalid();
  return value as Record<string, unknown>;
}
function identifier(value: unknown): string {
  if (typeof value !== "string" || !/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/iu.test(value)) return invalid();
  return value.toLowerCase();
}
function timestamp(value: unknown): string {
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,6})?Z$/u.test(value)) return invalid();
  const milliseconds = Date.parse(value);
  if (!Number.isFinite(milliseconds) || new Date(milliseconds).toISOString().slice(0, 19) !== value.slice(0, 19)) return invalid();
  return value;
}
function nullableTimestamp(value: unknown): string | null { return value === null ? null : timestamp(value); }
function notBefore(earlier: string, later: string | null): void { if (later !== null && Date.parse(later) < Date.parse(earlier)) invalid(); }

/** The account endpoint returns at most five recent exports and its latest deletion request. */
export function decodeAccountRights(exportsValue: unknown, deletionValue: unknown): {
  readonly exports: readonly MobileAccountExport[];
  readonly deletion: MobileAccountDeletion | null;
} {
  if (!Array.isArray(exportsValue) || exportsValue.length > 5) return invalid();
  const ids = new Set<string>();
  const exports = exportsValue.map(value => {
    const item = record(value), id = identifier(item.id), status = item.status;
    if (ids.has(id) || !(["pending", "processing", "ready", "failed", "cancelled", "expired"] as readonly unknown[]).includes(status) || item.format !== "json") return invalid();
    ids.add(id);
    const requestedAt = timestamp(item.requested_at), completedAt = nullableTimestamp(item.completed_at), expiresAt = nullableTimestamp(item.expires_at);
    notBefore(requestedAt, completedAt); notBefore(completedAt ?? requestedAt, expiresAt);
    if (item.size_bytes !== null && (!Number.isSafeInteger(item.size_bytes) || Number(item.size_bytes) < 0)) return invalid();
    if (item.error_code !== null && (typeof item.error_code !== "string" || item.error_code.length > 128)) return invalid();
    return Object.freeze({ id, status: status as MobileAccountExport["status"], format: "json" as const, requestedAt, completedAt, expiresAt, sizeBytes: item.size_bytes as number | null });
  });
  let deletion: MobileAccountDeletion | null = null;
  if (deletionValue !== null) {
    const item = record(deletionValue), status = item.status;
    if (!(["scheduled", "executing", "cancelled", "completed", "failed"] as readonly unknown[]).includes(status)
      || !Number.isSafeInteger(item.version) || Number(item.version) < 1) return invalid();
    const requestedAt = timestamp(item.requested_at), scheduledFor = timestamp(item.scheduled_for), cancelledAt = nullableTimestamp(item.cancelled_at);
    notBefore(requestedAt, scheduledFor); notBefore(requestedAt, cancelledAt);
    deletion = Object.freeze({ id: identifier(item.id), status: status as MobileAccountDeletion["status"], version: Number(item.version), requestedAt, scheduledFor, cancelledAt });
  }
  return Object.freeze({ exports: Object.freeze(exports), deletion });
}
