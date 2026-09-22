import { governanceError, requireGovernanceUuid } from "./platform-governance.ts";
export const aiCapabilities = ["dialogue", "image", "vision", "review"] as const;
export type AiCapability = typeof aiCapabilities[number];
export interface AiOperationsUpdate {
  enabled: boolean; dialogue_limit: number; image_limit: number; vision_limit: number; review_limit: number;
  alert_percent: number; expected_version: number; reason: string; idempotency_key: string;
}
export interface AiOperationsRepository {
  read(): Promise<unknown>;
  update(actor: string, input: AiOperationsUpdate): Promise<unknown>;
}
export function captureAiOperationsUpdate(body: unknown, header: unknown): AiOperationsUpdate {
  if (!body || typeof body !== "object" || Array.isArray(body)) throw governanceError("AI 运营设置无效");
  const value = body as Record<string, unknown>;
  const fields=["enabled","dialogue_limit","image_limit","vision_limit","review_limit","alert_percent","expected_version","reason","idempotency_key"];
  if(Object.keys(value).some(key=>!fields.includes(key)))throw governanceError("AI 运营设置含不支持的字段");
  const integer = (name: string, min: number, max: number) => {
    const result = value[name];
    if (typeof result !== "number" || !Number.isSafeInteger(result) || result < min || result > max) throw governanceError("AI 运营设置数值无效");
    return result;
  };
  const key = requireGovernanceUuid(value.idempotency_key, "幂等键");
  const reason = typeof value.reason === "string" ? value.reason.trim() : "";
  if (header !== key || typeof value.enabled !== "boolean" || reason.length < 4 || reason.length > 500) throw governanceError("开关、操作原因或幂等键无效");
  return { enabled: value.enabled, dialogue_limit: integer("dialogue_limit", 0, 1_000_000), image_limit: integer("image_limit", 0, 1_000_000),
    vision_limit: integer("vision_limit", 0, 1_000_000), review_limit: integer("review_limit", 0, 1_000_000), alert_percent: integer("alert_percent", 50, 95),
    expected_version: integer("expected_version", 1, 2_147_483_647), reason, idempotency_key: key };
}
