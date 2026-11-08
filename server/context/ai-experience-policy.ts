import type { ExperienceCommand, ExperiencePolicy, ExperienceSnapshot } from "../../shared/ai-experience-policy.ts";
import { validateExperiencePolicy } from "../../shared/ai-experience-policy.ts";
import { governanceError, requireGovernanceUuid } from "./platform-governance.ts";

export interface ExperiencePolicyRepository {
  read(): Promise<ExperienceSnapshot>;
  execute(actor: string, command: ExperienceCommand): Promise<{ replayed: boolean; snapshot: ExperienceSnapshot }>;
}
export function captureExperienceCommand(body: unknown, header: unknown): ExperienceCommand {
  if (!body || typeof body !== "object" || Array.isArray(body)) throw governanceError("规则变更请求无效");
  const b = body as Record<string, unknown>;
  const action = b.action;
  const extra = action === "save_draft" ? ["policy"] : action === "publish" ? ["effectiveAt"] : action === "restore" ? ["sourceVersion"] : [];
  if (!["save_draft", "publish", "restore", "cancel_scheduled"].includes(String(action)) || Object.keys(b).some(key => !["action", "expectedRevision", "reason", "idempotencyKey", ...extra].includes(key))) throw governanceError("规则操作或字段无效");
  const idempotencyKey = requireGovernanceUuid(b.idempotencyKey, "幂等键");
  const reason = typeof b.reason === "string" ? b.reason.trim() : "";
  if (header !== idempotencyKey || reason.length < 4 || reason.length > 500 || typeof b.expectedRevision !== "number" || !Number.isSafeInteger(b.expectedRevision) || b.expectedRevision < 0 || b.expectedRevision > 2_147_483_647) throw governanceError("版本、变更原因或幂等键无效");
  const common = { expectedRevision: b.expectedRevision, reason, idempotencyKey };
  if (action === "save_draft") {
    const issues = validateExperiencePolicy(b.policy);
    if (issues.length) throw governanceError(issues[0]!.message);
    return { ...common, action, policy: b.policy as ExperiencePolicy };
  }
  if (action === "publish") {
    if (b.effectiveAt !== null && (typeof b.effectiveAt !== "string" || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/.test(b.effectiveAt) || !Number.isFinite(Date.parse(b.effectiveAt)))) throw governanceError("发布时间无效，请重新选择");
    return { ...common, action, effectiveAt: b.effectiveAt as string | null };
  }
  if (action === "restore") {
    if (typeof b.sourceVersion !== "number" || !Number.isSafeInteger(b.sourceVersion) || b.sourceVersion < 1 || b.sourceVersion > 2_147_483_647) throw governanceError("恢复版本无效");
    return { ...common, action, sourceVersion: b.sourceVersion };
  }
  return { ...common, action: "cancel_scheduled" };
}
