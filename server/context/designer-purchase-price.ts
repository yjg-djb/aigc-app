import {
  canMeasureCustomization,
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
    // Private shadow rates must not invalidate an unchanged customer quote.
    ...(rules.realtime_pricing?.customer_visible ? { realtime_pricing: rules.realtime_pricing } : {}),
  });
  const basePriceMinor = minor(input.basePrice);
  const useLiveRealtime = rules.mode === "realtime"
    && rules.realtime_pricing?.customer_visible === true
    && input.measuredCustomization !== undefined
    && canMeasureCustomization(rules.realtime_pricing, input.measuredCustomization);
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

/** The purchase-quote wire format is shared by the installed iOS app and current clients.
 * A measured fee is fixed for this exact selection. Checkout still revalidates the original quote. */
export function buyerQuoteRules(quote: ReturnType<typeof priceDesignerSelection>) {
  const { version, mode, scope } = quote.rules;
  return { version, mode: mode === "realtime" ? "fixed" as const : mode, fee_minor: quote.customizationFeeMinor, scope };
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

function asObject(value: unknown): Record<string, unknown> | null {
  return value && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : null;
}

function extractTaggedEntry(items: unknown, tag: string): string | null {
  if (!Array.isArray(items)) return null;
  const pattern = new RegExp(`^\\s*${tag}\\s*[:：]\\s*(.+)$`, "u");
  for (const item of items) {
    const match = typeof item === "string" ? item.match(pattern) : null;
    if (match?.[1]?.trim()) return match[1].trim();
  }
  return null;
}

function parsePositiveNumber(value: unknown): number | undefined {
  return typeof value === "number" && Number.isFinite(value) && value > 0 ? value : undefined;
}

function parseTextLength(value: unknown): number | undefined {
  if (typeof value !== "string") return undefined;
  const trimmed = value.trim();
  return trimmed ? Array.from(trimmed).length : undefined;
}

/**
 * Extracts deterministic customization measurements (locked real craft name, area cm, lettering char count)
 * from a persisted designer generation snapshot and/or reviewed brief JSON for realtime/shadow pricing.
 */
export function extractCustomizationMeasurement(input: {
  readonly snapshot?: unknown;
  readonly briefJson?: string | null;
}): CustomizationMeasurement | undefined {
  const snapshot = asObject(input.snapshot);
  const command = asObject(snapshot?.command);
  const commandInput = asObject(command?.input);
  const designerOrigin = asObject(commandInput?.designer_origin);
  const brief = asObject(designerOrigin?.brief);
  const creativeAgent = asObject(commandInput?.creative_agent);
  const image = asObject(creativeAgent?.image);
  const composition = asObject(image?.composition);
  const zone = asObject(composition?.zone);
  const artwork = asObject(composition?.artwork);
  const lettering = asObject(composition?.lettering);
  const text = asObject(composition?.text);

  let reviewedBrief: Record<string, unknown> | null = null;
  if (typeof input.briefJson === "string" && input.briefJson.trim()) {
    try {
      reviewedBrief = asObject(JSON.parse(input.briefJson));
    } catch {
      reviewedBrief = null;
    }
  }

  const process =
    (typeof designerOrigin?.resolved_process === "string" && designerOrigin.resolved_process.trim()
      ? designerOrigin.resolved_process.trim()
      : null)
    ?? extractTaggedEntry(brief?.designElements, "工艺")
    ?? (typeof composition?.process === "string" && composition.process.trim() ? composition.process.trim() : null)
    ?? extractTaggedEntry(reviewedBrief?.designElements, "工艺")
    ?? extractTaggedEntry(reviewedBrief?.design_elements, "工艺")
    ?? extractTaggedEntry(asObject(reviewedBrief?.preferences)?.elements, "工艺")
    ?? (typeof reviewedBrief?.customization_process === "string" && reviewedBrief.customization_process.trim()
      ? reviewedBrief.customization_process.trim()
      : null)
    ?? (typeof reviewedBrief?.process === "string" && reviewedBrief.process.trim() ? reviewedBrief.process.trim() : null)
    ?? undefined;

  let widthCm = parsePositiveNumber(artwork?.width_cm) ?? parsePositiveNumber(text?.width_cm);
  let heightCm: number | undefined;
  const maxWidth = parsePositiveNumber(zone?.max_width_cm);
  const maxHeight = parsePositiveNumber(zone?.max_height_cm);
  if (zone?.kind === "area") {
    if (widthCm !== undefined) {
      if (maxWidth !== undefined) widthCm = Math.min(maxWidth, widthCm);
      heightCm = maxHeight !== undefined ? Math.min(maxHeight, widthCm) : widthCm;
    } else if (maxWidth !== undefined && maxHeight !== undefined) {
      widthCm = maxWidth;
      heightCm = maxHeight;
    }
  }
  if (widthCm === undefined) {
    const motif = extractTaggedEntry(brief?.designElements, "图案");
    if (motif) {
      const pair = motif.match(/(\d+(?:\.\d+)?)\s*[×xX*]\s*(\d+(?:\.\d+)?)\s*(?:厘米|cm)/iu);
      if (pair) {
        const w = Number(pair[1]), h = Number(pair[2]);
        if (Number.isFinite(w) && w > 0 && Number.isFinite(h) && h > 0) {
          widthCm = Math.min(60, w);
          heightCm = Math.min(60, h);
        }
      } else {
        const single = motif.match(/(\d+(?:\.\d+)?)\s*(?:厘米|cm)/iu);
        if (single) {
          const w = Number(single[1]);
          if (Number.isFinite(w) && w > 0) {
            widthCm = Math.min(60, w);
            heightCm = widthCm;
          }
        }
      }
    }
  }

  const charCount =
    parseTextLength(lettering?.text)
    ?? parseTextLength(text?.text)
    ?? parseTextLength(extractTaggedEntry(brief?.personalization, "刻字"))
    ?? parseTextLength(extractTaggedEntry(brief?.designElements, "文字"))
    ?? parseTextLength(extractTaggedEntry(reviewedBrief?.personalization, "刻字"))
    ?? parseTextLength(extractTaggedEntry(reviewedBrief?.design_elements, "文字"));

  if (!process && widthCm === undefined && heightCm === undefined && charCount === undefined) {
    return undefined;
  }
  return Object.freeze({
    ...(process ? { process } : {}),
    ...(widthCm !== undefined ? { widthCm } : {}),
    ...(heightCm !== undefined ? { heightCm } : {}),
    ...(charCount !== undefined ? { charCount } : {}),
  });
}
