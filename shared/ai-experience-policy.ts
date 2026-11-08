/** The configuration contract is shared by the admin form and server validation. */
export interface ExperiencePolicy {
  /** User decision 2026-11-08: one daily allowance per user, shared by creation and display (incl. wearable, vehicle). */
  daily: { total: number };
  reset: { hour: number; timezone: "Asia/Shanghai" | "UTC" };
  protection: { concurrent: number; requestsPerMinute: number; cooldownSeconds: number };
  purchase: { enabled: boolean; minimumPaidFen: number; creation: number; display: number; monthlyOrderCap: number; expiresDays: number };
}
export interface PolicyRevision {
  version: number;
  policy: ExperiencePolicy;
  effectiveAt: string;
  createdAt: string;
  actor: string;
  reason: string;
  restoredFrom: number | null;
}
export interface ExperienceSnapshot {
  revision: number;
  draft: ExperiencePolicy | null;
  current: PolicyRevision | null;
  scheduled: PolicyRevision | null;
  history: PolicyRevision[];
  checkedAt: string;
  application: "configuration_only" | "generation_runtime";
}
export type ExperienceCommand = {
  expectedRevision: number;
  idempotencyKey: string;
  reason: string;
} & (
  | { action: "save_draft"; policy: ExperiencePolicy }
  | { action: "publish"; effectiveAt: string | null }
  | { action: "restore"; sourceVersion: number }
  | { action: "cancel_scheduled" }
);
export interface PolicyIssue { field: string; message: string }
const object = (value: unknown): Record<string, unknown> | null => value && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : null;
/** Reads a stored draft or release written before the shared allowance (separate creation.daily / display.daily) as
 * one shared total, so the back office and runtime never fail on older data. Writes always use the current shape. */
export function normalizeExperiencePolicy(value: unknown): unknown {
  const root = object(value);
  if (!root || "daily" in root || !object(root.creation) || !object(root.display)) return value;
  const { creation, display, ...rest } = root;
  const c = object(creation)!.daily, d = object(display)!.daily;
  return { daily: { total: typeof c === "number" && typeof d === "number" ? c + d : Number.NaN }, ...rest };
}
export function validateExperiencePolicy(value: unknown): PolicyIssue[] {
  const errors: PolicyIssue[] = [], root = object(value);
  const issue = (field: string, message: string) => { errors.push({ field, message }); };
  if (!root) return [{ field: "policy", message: "规则配置必须是对象" }];
  const keys: Record<string, readonly string[]> = {
    daily: ["total"], reset: ["hour", "timezone"],
    protection: ["concurrent", "requestsPerMinute", "cooldownSeconds"],
    purchase: ["enabled", "minimumPaidFen", "creation", "display", "monthlyOrderCap", "expiresDays"],
  };
  if (Object.keys(root).some(key => !Object.hasOwn(keys, key))) issue("policy", "含不支持的配置项");
  for (const [group, allowed] of Object.entries(keys)) {
    const section = object(root[group]);
    if (!section || Object.keys(section).some(key => !allowed.includes(key))) issue(group, "配置分组缺失或包含未知字段");
  }
  const read = (group: string, key: string) => object(root[group])?.[key];
  const integer = (group: string, key: string, min: number, max: number, label: string) => {
    const n = read(group, key);
    if (typeof n !== "number" || !Number.isSafeInteger(n) || n < min || n > max) issue(`${group}.${key}`, `${label}须为 ${min}–${max} 的整数`);
  };
  integer("daily", "total", 0, 1000, "每日 AI 次数（创作和展示共用）");
  integer("reset", "hour", 0, 23, "恢复时间");
  if (!["Asia/Shanghai", "UTC"].includes(String(read("reset", "timezone")))) issue("reset.timezone", "请选择支持的恢复时区");
  integer("protection", "concurrent", 1, 10, "同时进行任务数");
  integer("protection", "requestsPerMinute", 1, 60, "每分钟提交次数");
  integer("protection", "cooldownSeconds", 0, 3600, "生成间隔");
  integer("purchase", "minimumPaidFen", 1, 100_000_000, "购买金额门槛（分）");
  integer("purchase", "creation", 0, 1000, "每单赠送创作次数");
  integer("purchase", "display", 0, 1000, "每单赠送展示次数");
  integer("purchase", "monthlyOrderCap", 1, 100, "每月奖励订单上限");
  integer("purchase", "expiresDays", 1, 365, "赠送有效天数");
  if (typeof read("purchase", "enabled") !== "boolean") issue("purchase.enabled", "购买赠送开关无效");
  if (read("purchase", "enabled") === true && read("purchase", "creation") === 0 && read("purchase", "display") === 0) issue("purchase.creation", "开启购买赠送时，至少一项赠送次数须大于 0");
  return errors;
}

export interface ExperienceAvailability {
 version: number; feature: "creation" | "display"; dailyLimit: number; dailyRemaining: number; bonusRemaining: number;
 resetsAt: string; activeCount: number; activeLimit: number;
 blockedReason: "AI_ACTIVE_LIMIT_EXCEEDED" | "AI_EXPERIENCE_RATE_LIMIT" | null; retryAt: string | null;
}
