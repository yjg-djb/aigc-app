import {
  estimateRealtimeCustomizationFee,
  parseDesignerCommerceRules,
  type CustomizationMeasurement,
  type RealtimeCustomizationFeeEstimate,
  type RealtimeFeeBreakdownItem,
} from "./designer-commerce-rules.ts";
import { designerError } from "./designer-session.ts";

export interface ShadowRealtimePricingComparison {
  readonly paidCustomFeeMinor: number;
  readonly estimatedFeeMinor: number;
  readonly deltaMinor: number;
  readonly craftFeeMinor: number;
  readonly sizeOrLetterFeeMinor: number;
  readonly tier: RealtimeCustomizationFeeEstimate["tier"];
  readonly breakdown: readonly RealtimeFeeBreakdownItem[];
  readonly customerVisible: boolean;
}

/**
 * Authoritative customization pricing over locked merchant commerce_rules.
 * - Mode 1 ("included"): 0 fen customization fee (optional shadow realtime_pricing).
 * - Mode 2 ("fixed"): merchant fixed fee_minor per unit (optional shadow realtime_pricing).
 * - Mode 3 ("realtime"): when customer_visible=true and measuredCustomization is supplied,
 *   uses estimateRealtimeCustomizationFee; otherwise falls back to fee_minor (fallback_fee_minor).
 */
export function priceDesignerSelection(input: {
  readonly rules: unknown;
  readonly basePrice: string;
  readonly shippingFee: string;
  readonly currency: string;
  readonly quantity: number;
  readonly measuredCustomization?: CustomizationMeasurement;
}) {
  const invalid = () => designerError("PURCHASE_AMOUNT_INVALID", 409);
  const checked = (amount: number) => {
    if (!Number.isSafeInteger(amount) || amount < 0 || amount > 999_999_999_999) throw invalid();
    return amount;
  };
  const minor = (amount: string) => {
    if (typeof amount !== "string" || !/^(?:0|[1-9]\d{0,9})(?:\.\d{1,2})?$/u.test(amount)) throw invalid();
    const [whole, fraction = ""] = amount.split(".");
    return checked(Number(whole) * 100 + Number(fraction.padEnd(2, "0")));
  };
  if (input.currency !== "CNY") throw designerError("PURCHASE_CURRENCY_UNSUPPORTED", 409);
  if (!Number.isSafeInteger(input.quantity) || input.quantity < 1 || input.quantity > 99) throw invalid();
  const rules = parseDesignerCommerceRules(input.rules);
  if (rules.mode === "disabled") throw designerError("PURCHASE_RULES_REQUIRED", 409);
  const rule = Object.freeze({
    version: 1 as const,
    mode: rules.mode,
    fee_minor: Number(rules.fee_minor),
    scope: rules.scope.trim(),
    ...(rules.realtime_pricing ? { realtime_pricing: rules.realtime_pricing } : {}),
  });
  const basePriceMinor = minor(input.basePrice);
  const useLiveRealtime = rules.mode === "realtime"
    && rules.realtime_pricing?.customer_visible === true
    && input.measuredCustomization !== undefined;
  const realtimeEstimate = useLiveRealtime
    ? estimateRealtimeCustomizationFee(rules.realtime_pricing!, input.measuredCustomization!)
    : null;
  const customizationFeeMinor = checked(realtimeEstimate ? realtimeEstimate.totalFeeMinor : rule.fee_minor);
  const unitPriceMinor = checked(basePriceMinor + customizationFeeMinor);
  const subtotalMinor = checked(unitPriceMinor * input.quantity);
  // Existing single-line rule: shipping once per selected line, not per unit.
  const shippingFeeMinor = minor(input.shippingFee);
  const totalMinor = checked(subtotalMinor + shippingFeeMinor);
  return Object.freeze({
    currency: "CNY" as const,
    rules: rule,
    basePriceMinor,
    customizationFeeMinor,
    unitPriceMinor,
    subtotalMinor,
    shippingFeeMinor,
    totalMinor,
    ...(realtimeEstimate ? { realtimeBreakdown: realtimeEstimate.breakdown } : {}),
  });
}

/**
 * Internal merchant/platform shadow calibration comparison.
 * Returns null when the product's commerce_rules has no realtime_pricing config.
 */
export function evaluateShadowRealtimePricing(
  rulesInput: unknown,
  measurement: CustomizationMeasurement,
): ShadowRealtimePricingComparison | null {
  if (rulesInput == null) return null;
  const rules = parseDesignerCommerceRules(rulesInput);
  if (!rules.realtime_pricing) return null;
  const estimate = estimateRealtimeCustomizationFee(rules.realtime_pricing, measurement);
  const paidCustomFeeMinor = rules.mode === "realtime" && rules.realtime_pricing.customer_visible
    ? estimate.totalFeeMinor
    : rules.fee_minor;
  const deltaMinor = estimate.totalFeeMinor - paidCustomFeeMinor;
  return Object.freeze({
    paidCustomFeeMinor,
    estimatedFeeMinor: estimate.totalFeeMinor,
    deltaMinor,
    craftFeeMinor: estimate.craftFeeMinor,
    sizeOrLetterFeeMinor: estimate.sizeOrLetterFeeMinor,
    tier: estimate.tier,
    breakdown: estimate.breakdown,
    customerVisible: rules.realtime_pricing.customer_visible,
  });
}
