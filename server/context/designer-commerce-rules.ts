import { designerError } from "./designer-session.ts";

/** Explicit write-time default. Missing legacy read-time rules still fail closed. */
export const DEFAULT_DESIGNER_COMMERCE_RULES = Object.freeze({ version: 1 as const, mode: "included" as const,
  fee_minor: 0, scope: "商品支持范围内的基础定制，附加费为 0 元" });

/** Shared validation for merchant writes and authoritative purchase pricing. */
export function parseDesignerCommerceRules(value: unknown) {
  if (value == null) throw designerError("PURCHASE_RULES_REQUIRED", 409);
  if (typeof value !== "object" || Array.isArray(value)) throw designerError("PURCHASE_RULES_INVALID", 409);
  const rules = value as Record<string, unknown>;
  if (rules.version !== 1 || typeof rules.mode !== "string" || !["included", "fixed", "disabled"].includes(rules.mode) ||
    !Number.isSafeInteger(rules.fee_minor) || Number(rules.fee_minor) < 0 || Number(rules.fee_minor) > 100_000_000 ||
    (rules.mode !== "fixed" && rules.fee_minor !== 0) || typeof rules.scope !== "string" || rules.scope.length > 500 ||
    (rules.mode !== "disabled" && !rules.scope.trim())) throw designerError("PURCHASE_RULES_INVALID", 409);
  return Object.freeze({ version: 1 as const, mode: rules.mode as "included" | "fixed" | "disabled", fee_minor: Number(rules.fee_minor), scope: rules.scope.trim() });
}
