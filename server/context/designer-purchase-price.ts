import { designerError } from "./designer-session.ts";

/** Existing commerce_rules v1 semantics from ef2adace11d66c73fed461c524aafdec6326e512.
 * No area/process inference. All inputs must come from locked merchant records.
 */
export function priceDesignerSelection(input: {
  readonly rules: unknown; readonly basePrice: string; readonly shippingFee: string;
  readonly currency: string; readonly quantity: number;
}) {
  const invalid = () => designerError("PURCHASE_AMOUNT_INVALID", 409);
  const checked = (amount: number) => { if (!Number.isSafeInteger(amount) || amount < 0 || amount > 999_999_999_999) throw invalid(); return amount; };
  const minor = (amount: string) => {
    if (typeof amount !== "string" || !/^(?:0|[1-9]\d{0,9})(?:\.\d{1,2})?$/u.test(amount)) throw invalid();
    const [whole, fraction = ""] = amount.split("."); return checked(Number(whole) * 100 + Number(fraction.padEnd(2, "0")));
  };
  if (input.currency !== "CNY") throw designerError("PURCHASE_CURRENCY_UNSUPPORTED", 409);
  if (!Number.isSafeInteger(input.quantity) || input.quantity < 1 || input.quantity > 99) throw invalid();
  if (input.rules == null) throw designerError("PURCHASE_RULES_REQUIRED", 409);
  if (typeof input.rules !== "object" || Array.isArray(input.rules)) throw designerError("PURCHASE_RULES_INVALID", 409);
  const rules = input.rules as Record<string, unknown>;
  if (rules.version !== 1 || typeof rules.mode !== "string" || !["included", "fixed", "disabled"].includes(rules.mode) ||
    !Number.isSafeInteger(rules.fee_minor) || Number(rules.fee_minor) < 0 || Number(rules.fee_minor) > 100_000_000 ||
    (rules.mode !== "fixed" && rules.fee_minor !== 0) || typeof rules.scope !== "string" || rules.scope.length > 500 ||
    (rules.mode !== "disabled" && !rules.scope.trim())) throw designerError("PURCHASE_RULES_INVALID", 409);
  if (rules.mode === "disabled") throw designerError("PURCHASE_RULES_REQUIRED", 409);
  const rule = Object.freeze({ version: 1 as const, mode: rules.mode as "included" | "fixed", fee_minor: Number(rules.fee_minor), scope: rules.scope.trim() });
  const basePriceMinor = minor(input.basePrice), customizationFeeMinor = rule.fee_minor;
  const unitPriceMinor = checked(basePriceMinor + customizationFeeMinor), subtotalMinor = checked(unitPriceMinor * input.quantity);
  // Existing single-line rule: shipping once per selected line, not per unit.
  const shippingFeeMinor = minor(input.shippingFee), totalMinor = checked(subtotalMinor + shippingFeeMinor);
  return Object.freeze({ currency: "CNY" as const, rules: rule, basePriceMinor, customizationFeeMinor, unitPriceMinor, subtotalMinor, shippingFeeMinor, totalMinor });
}
