import { designerError } from "./designer-session.ts";
import { canonicalCraftKey } from "./manufacturing-process-canonical.ts";

const MAX_FEE_MINOR = 100_000_000;
const MAX_CRAFT_FEE_ENTRIES = 20;
const MAX_INCLUDED_CHARS = 100;
const MAX_LABEL_LENGTH = 80;

export type DesignerCommerceRuleMode = "included" | "fixed" | "disabled" | "realtime";

export interface RealtimeAreaTiersMinor {
  readonly small: number;
  readonly medium: number;
  readonly large: number;
}

export interface RealtimeLetteringPricing {
  readonly included_chars: number;
  readonly extra_char_minor: number;
}

export interface RealtimePricingConfig {
  readonly enabled: true;
  readonly customer_visible: boolean;
  readonly fallback_mode: "included" | "fixed";
  readonly fallback_fee_minor: number;
  readonly craft_fees_minor: Readonly<Record<string, number>>;
  readonly area_tiers_minor?: RealtimeAreaTiersMinor;
  readonly lettering?: RealtimeLetteringPricing;
}

export interface DesignerCommerceRules {
  readonly version: 1;
  readonly mode: DesignerCommerceRuleMode;
  readonly fee_minor: number;
  readonly scope: string;
  readonly realtime_pricing?: RealtimePricingConfig;
}

export interface CustomizationMeasurement {
  readonly process?: string | null;
  readonly widthCm?: number | null;
  readonly heightCm?: number | null;
  readonly charCount?: number | null;
}

export interface RealtimeFeeBreakdownItem {
  readonly label: string;
  readonly amountMinor: number;
}

export interface RealtimeCustomizationFeeEstimate {
  readonly totalFeeMinor: number;
  readonly craftFeeMinor: number;
  readonly sizeOrLetterFeeMinor: number;
  readonly tier: "small" | "medium" | "large" | "lettering" | "base";
  readonly breakdown: readonly RealtimeFeeBreakdownItem[];
}

/** Explicit write-time default. Missing legacy read-time rules still fail closed. */
export const DEFAULT_DESIGNER_COMMERCE_RULES = Object.freeze({
  version: 1 as const,
  mode: "included" as const,
  fee_minor: 0,
  scope: "商品支持范围内的基础定制，附加费为 0 元",
});

const isPlainObject = (value: unknown): value is Record<string, unknown> =>
  Boolean(value) && typeof value === "object" && !Array.isArray(value);

const isValidFeeMinor = (value: unknown): value is number =>
  typeof value === "number" && Number.isSafeInteger(value) && value >= 0 && value <= MAX_FEE_MINOR;

const isValidCraftLabel = (value: string): boolean => {
  const trimmed = value.trim();
  if (!trimmed || trimmed.length > MAX_LABEL_LENGTH) return false;
  return ![...trimmed].some(ch => ch.charCodeAt(0) < 32 || ch.charCodeAt(0) === 127);
};

const REALTIME_ALLOWED_KEYS = new Set([
  "enabled",
  "customer_visible",
  "fallback_mode",
  "fallback_fee_minor",
  "craft_fees_minor",
  "area_tiers_minor",
  "lettering",
]);

function parseRealtimePricingConfig(value: unknown): RealtimePricingConfig {
  if (!isPlainObject(value)) throw designerError("PURCHASE_RULES_INVALID", 409);
  for (const key of Object.keys(value)) {
    if (!REALTIME_ALLOWED_KEYS.has(key)) throw designerError("PURCHASE_RULES_INVALID", 409);
  }
  if (value.enabled !== true || typeof value.customer_visible !== "boolean") {
    throw designerError("PURCHASE_RULES_INVALID", 409);
  }
  if (value.fallback_mode !== "included" && value.fallback_mode !== "fixed") {
    throw designerError("PURCHASE_RULES_INVALID", 409);
  }
  if (!isValidFeeMinor(value.fallback_fee_minor)) {
    throw designerError("PURCHASE_RULES_INVALID", 409);
  }
  if (value.fallback_mode === "included" && value.fallback_fee_minor !== 0) {
    throw designerError("PURCHASE_RULES_INVALID", 409);
  }

  if (!isPlainObject(value.craft_fees_minor)) {
    throw designerError("PURCHASE_RULES_INVALID", 409);
  }
  const craftEntries = Object.entries(value.craft_fees_minor);
  if (craftEntries.length > MAX_CRAFT_FEE_ENTRIES) {
    throw designerError("PURCHASE_RULES_INVALID", 409);
  }
  const craftFees: Record<string, number> = {};
  for (const [rawKey, rawFee] of craftEntries) {
    if (!isValidCraftLabel(rawKey) || !isValidFeeMinor(rawFee)) {
      throw designerError("PURCHASE_RULES_INVALID", 409);
    }
    const key = rawKey.trim();
    if (Object.hasOwn(craftFees, key)) {
      throw designerError("PURCHASE_RULES_INVALID", 409);
    }
    craftFees[key] = rawFee;
  }

  let areaTiers: RealtimeAreaTiersMinor | undefined;
  if (value.area_tiers_minor !== undefined) {
    if (!isPlainObject(value.area_tiers_minor)) {
      throw designerError("PURCHASE_RULES_INVALID", 409);
    }
    const areaKeys = Object.keys(value.area_tiers_minor);
    if (areaKeys.some(key => key !== "small" && key !== "medium" && key !== "large")) {
      throw designerError("PURCHASE_RULES_INVALID", 409);
    }
    const { small, medium, large } = value.area_tiers_minor;
    if (!isValidFeeMinor(small) || !isValidFeeMinor(medium) || !isValidFeeMinor(large)) {
      throw designerError("PURCHASE_RULES_INVALID", 409);
    }
    areaTiers = Object.freeze({ small, medium, large });
  }

  let lettering: RealtimeLetteringPricing | undefined;
  if (value.lettering !== undefined) {
    if (!isPlainObject(value.lettering)) {
      throw designerError("PURCHASE_RULES_INVALID", 409);
    }
    const letterKeys = Object.keys(value.lettering);
    if (letterKeys.some(key => key !== "included_chars" && key !== "extra_char_minor")) {
      throw designerError("PURCHASE_RULES_INVALID", 409);
    }
    const { included_chars, extra_char_minor } = value.lettering;
    if (
      typeof included_chars !== "number"
      || !Number.isSafeInteger(included_chars)
      || included_chars < 0
      || included_chars > MAX_INCLUDED_CHARS
      || !isValidFeeMinor(extra_char_minor)
    ) {
      throw designerError("PURCHASE_RULES_INVALID", 409);
    }
    lettering = Object.freeze({ included_chars, extra_char_minor });
  }

  return Object.freeze({
    enabled: true as const,
    customer_visible: value.customer_visible,
    fallback_mode: value.fallback_mode,
    fallback_fee_minor: value.fallback_fee_minor,
    craft_fees_minor: Object.freeze(craftFees),
    ...(areaTiers ? { area_tiers_minor: areaTiers } : {}),
    ...(lettering ? { lettering } : {}),
  });
}

/** Shared validation for merchant writes and authoritative purchase pricing. */
export function parseDesignerCommerceRules(value: unknown): DesignerCommerceRules {
  if (value == null) throw designerError("PURCHASE_RULES_REQUIRED", 409);
  if (!isPlainObject(value)) throw designerError("PURCHASE_RULES_INVALID", 409);
  const rules = value;
  const mode = rules.mode;
  if (
    rules.version !== 1
    || typeof mode !== "string"
    || !["included", "fixed", "disabled", "realtime"].includes(mode)
    || !isValidFeeMinor(rules.fee_minor)
    || typeof rules.scope !== "string"
    || rules.scope.length > 500
    || (mode !== "disabled" && !rules.scope.trim())
  ) {
    throw designerError("PURCHASE_RULES_INVALID", 409);
  }

  const typedMode = mode as DesignerCommerceRuleMode;
  const feeMinor = Number(rules.fee_minor);

  if ((typedMode === "included" || typedMode === "disabled") && feeMinor !== 0) {
    throw designerError("PURCHASE_RULES_INVALID", 409);
  }

  let realtimePricing: RealtimePricingConfig | undefined;
  if (rules.realtime_pricing !== undefined) {
    if (typedMode === "disabled") {
      throw designerError("PURCHASE_RULES_INVALID", 409);
    }
    realtimePricing = parseRealtimePricingConfig(rules.realtime_pricing);
  }

  if (typedMode === "realtime") {
    if (!realtimePricing || realtimePricing.customer_visible !== true || feeMinor !== realtimePricing.fallback_fee_minor) {
      throw designerError("PURCHASE_RULES_INVALID", 409);
    }
  } else if (realtimePricing) {
    // Shadow calibration mode on "included" | "fixed": customer sees legacy fee while realtime runs in shadow.
    if (
      realtimePricing.customer_visible !== false
      || realtimePricing.fallback_mode !== typedMode
      || realtimePricing.fallback_fee_minor !== feeMinor
    ) {
      throw designerError("PURCHASE_RULES_INVALID", 409);
    }
  }

  return Object.freeze({
    version: 1 as const,
    mode: typedMode,
    fee_minor: feeMinor,
    scope: rules.scope.trim(),
    ...(realtimePricing ? { realtime_pricing: realtimePricing } : {}),
  });
}

function resolveCraftFee(
  craftFees: Readonly<Record<string, number>>,
  process: string | null | undefined,
): { readonly label: string; readonly feeMinor: number } | null {
  const raw = typeof process === "string" ? process.trim() : "";
  if (!raw) return null;
  if (Object.hasOwn(craftFees, raw)) {
    return { label: raw, feeMinor: craftFees[raw]! };
  }
  const canonical = canonicalCraftKey(raw);
  if (!canonical) return null;
  for (const [key, feeMinor] of Object.entries(craftFees)) {
    if (canonicalCraftKey(key) === canonical) {
      return { label: key, feeMinor };
    }
  }
  return null;
}

/** Partial legacy measurements must not silently drop a required fee. */
export function canMeasureCustomization(config: RealtimePricingConfig, measurement: CustomizationMeasurement): boolean {
  if (Object.keys(config.craft_fees_minor).length > 0 && !resolveCraftFee(config.craft_fees_minor, measurement.process)) return false;
  if (config.lettering && (measurement.charCount ?? 0) > 0) return true;
  if (config.area_tiers_minor) return Math.max(measurement.widthCm ?? 0, measurement.heightCm ?? 0) > 0;
  return !config.lettering || Object.keys(config.craft_fees_minor).length > 0;
}

/**
 * Pure deterministic calculator for realtime & shadow customization fees.
 * Area tier rule: maxDim = Math.max(widthCm, heightCm): <= 10 -> small, <= 25 -> medium, > 25 -> large.
 * Lettering rule: extraChars = Math.max(0, charCount - included_chars), extraChars * extra_char_minor.
 */
export function estimateRealtimeCustomizationFee(
  config: RealtimePricingConfig,
  measurement: CustomizationMeasurement,
): RealtimeCustomizationFeeEstimate {
  const breakdown: RealtimeFeeBreakdownItem[] = [];
  let craftFeeMinor = 0;

  const matchedCraft = resolveCraftFee(config.craft_fees_minor, measurement.process);
  if (matchedCraft) {
    craftFeeMinor = matchedCraft.feeMinor;
    if (craftFeeMinor > 0) {
      breakdown.push(Object.freeze({ label: `工艺费（${matchedCraft.label}）`, amountMinor: craftFeeMinor }));
    }
  }

  let sizeOrLetterFeeMinor = 0;
  let tier: RealtimeCustomizationFeeEstimate["tier"] = "base";

  const rawChars = measurement.charCount;
  const hasChars = typeof rawChars === "number" && Number.isFinite(rawChars) && rawChars > 0;
  const widthCm = typeof measurement.widthCm === "number" && Number.isFinite(measurement.widthCm) && measurement.widthCm > 0
    ? measurement.widthCm : 0;
  const heightCm = typeof measurement.heightCm === "number" && Number.isFinite(measurement.heightCm) && measurement.heightCm > 0
    ? measurement.heightCm : 0;
  const maxDim = Math.max(widthCm, heightCm);

  if (hasChars && config.lettering) {
    const charCount = Math.trunc(rawChars);
    const extraChars = Math.max(0, charCount - config.lettering.included_chars);
    sizeOrLetterFeeMinor = extraChars * config.lettering.extra_char_minor;
    tier = "lettering";
    if (sizeOrLetterFeeMinor > 0) {
      breakdown.push(Object.freeze({ label: `超字数附加费（+${extraChars}字）`, amountMinor: sizeOrLetterFeeMinor }));
    }
  } else if (maxDim > 0 && config.area_tiers_minor) {
    if (maxDim <= 10) {
      tier = "small";
      sizeOrLetterFeeMinor = config.area_tiers_minor.small;
      if (sizeOrLetterFeeMinor > 0) {
        breakdown.push(Object.freeze({ label: "面积阶梯费（小尺寸 ≤10cm）", amountMinor: sizeOrLetterFeeMinor }));
      }
    } else if (maxDim <= 25) {
      tier = "medium";
      sizeOrLetterFeeMinor = config.area_tiers_minor.medium;
      if (sizeOrLetterFeeMinor > 0) {
        breakdown.push(Object.freeze({ label: "面积阶梯费（中尺寸 ≤25cm）", amountMinor: sizeOrLetterFeeMinor }));
      }
    } else {
      tier = "large";
      sizeOrLetterFeeMinor = config.area_tiers_minor.large;
      if (sizeOrLetterFeeMinor > 0) {
        breakdown.push(Object.freeze({ label: "面积阶梯费（大尺寸 >25cm）", amountMinor: sizeOrLetterFeeMinor }));
      }
    }
  }

  const totalFeeMinor = craftFeeMinor + sizeOrLetterFeeMinor;
  if (!Number.isSafeInteger(totalFeeMinor) || totalFeeMinor < 0 || totalFeeMinor > MAX_FEE_MINOR) {
    throw designerError("PURCHASE_AMOUNT_INVALID", 409);
  }

  return Object.freeze({
    totalFeeMinor,
    craftFeeMinor,
    sizeOrLetterFeeMinor,
    tier,
    breakdown: Object.freeze(breakdown),
  });
}
