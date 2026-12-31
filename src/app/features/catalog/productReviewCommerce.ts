export type ProductReviewRealtimePricingSummary = {
  enabled: true;
  customer_visible: boolean;
  fallback_mode: "included" | "fixed";
  fallback_fee_minor: number;
  craft_fees_minor: Record<string, number>;
  area_tiers_minor?: { small: number; medium: number; large: number };
  lettering?: { included_chars: number; extra_char_minor: number };
};

export type ProductReviewCommerce = {
  review_version_id: string | null;
  status: "configured" | "unconfigured" | "invalid" | "unavailable";
  mode: "included" | "fixed" | "realtime" | "disabled" | null;
  fee_minor: number | null;
  scope: string | null;
  realtime_pricing?: ProductReviewRealtimePricingSummary;
};

const MAX_FEE_MINOR = 100_000_000;
const MAX_CRAFT_ENTRIES = 20;
const MAX_INCLUDED_CHARS = 100;

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}

function isValidFeeMinor(value: unknown): value is number {
  return typeof value === "number" && Number.isSafeInteger(value) && value >= 0 && value <= MAX_FEE_MINOR;
}

function readRealtimePricing(value: unknown): ProductReviewRealtimePricingSummary | null {
  if (!isPlainObject(value)) return null;
  if (value.enabled !== true || typeof value.customer_visible !== "boolean") return null;
  if (value.fallback_mode !== "included" && value.fallback_mode !== "fixed") return null;
  if (!isValidFeeMinor(value.fallback_fee_minor)) return null;
  if (value.fallback_mode === "included" && value.fallback_fee_minor !== 0) return null;
  if (!isPlainObject(value.craft_fees_minor)) return null;
  const craftEntries = Object.entries(value.craft_fees_minor);
  if (craftEntries.length > MAX_CRAFT_ENTRIES) return null;
  const craftFees: Record<string, number> = {};
  for (const [key, fee] of craftEntries) {
    const trimmed = key.trim();
    if (!trimmed || trimmed.length > 80 || !isValidFeeMinor(fee)) return null;
    craftFees[trimmed] = fee;
  }
  let areaTiers: { small: number; medium: number; large: number } | undefined;
  if (value.area_tiers_minor !== undefined) {
    if (!isPlainObject(value.area_tiers_minor)) return null;
    const keys = Object.keys(value.area_tiers_minor);
    if (keys.some(k => k !== "small" && k !== "medium" && k !== "large")) return null;
    const { small, medium, large } = value.area_tiers_minor;
    if (!isValidFeeMinor(small) || !isValidFeeMinor(medium) || !isValidFeeMinor(large)) return null;
    areaTiers = { small, medium, large };
  }
  let lettering: { included_chars: number; extra_char_minor: number } | undefined;
  if (value.lettering !== undefined) {
    if (!isPlainObject(value.lettering)) return null;
    const keys = Object.keys(value.lettering);
    if (keys.some(k => k !== "included_chars" && k !== "extra_char_minor")) return null;
    const { included_chars, extra_char_minor } = value.lettering;
    if (
      typeof included_chars !== "number"
      || !Number.isSafeInteger(included_chars)
      || included_chars < 0
      || included_chars > MAX_INCLUDED_CHARS
      || !isValidFeeMinor(extra_char_minor)
    ) {
      return null;
    }
    lettering = { included_chars, extra_char_minor };
  }
  return {
    enabled: true,
    customer_visible: value.customer_visible,
    fallback_mode: value.fallback_mode,
    fallback_fee_minor: value.fallback_fee_minor,
    craft_fees_minor: craftFees,
    ...(areaTiers ? { area_tiers_minor: areaTiers } : {}),
    ...(lettering ? { lettering } : {}),
  };
}

/** Treat older servers and mismatched/malformed evidence as unavailable, never as zero fee. */
export function readProductReviewCommerce(value: unknown, versionId: string | null): ProductReviewCommerce | null {
  if (!versionId || !isPlainObject(value)) return null;
  const row = value;
  if (row.review_version_id !== versionId) return null;
  if (
    ["unconfigured", "invalid", "unavailable"].includes(String(row.status))
    && typeof row.status === "string"
    && row.mode === null
    && row.fee_minor === null
    && row.scope === null
  ) {
    return row as ProductReviewCommerce;
  }
  if (
    row.status !== "configured"
    || typeof row.mode !== "string"
    || !["included", "fixed", "realtime", "disabled"].includes(row.mode)
    || !isValidFeeMinor(row.fee_minor)
    || ((row.mode === "included" || row.mode === "disabled") && row.fee_minor !== 0)
    || typeof row.scope !== "string"
    || row.scope.length > 500
    || (row.mode !== "disabled" && !row.scope.trim())
  ) {
    return null;
  }
  let realtimePricing: ProductReviewRealtimePricingSummary | undefined;
  if (row.realtime_pricing !== undefined) {
    if (row.mode === "disabled") return null;
    const parsed = readRealtimePricing(row.realtime_pricing);
    if (!parsed) return null;
    realtimePricing = parsed;
  }
  if (row.mode === "realtime") {
    if (!realtimePricing || realtimePricing.customer_visible !== true || row.fee_minor !== realtimePricing.fallback_fee_minor) {
      return null;
    }
  } else if (realtimePricing) {
    if (
      realtimePricing.customer_visible !== false
      || realtimePricing.fallback_mode !== row.mode
      || realtimePricing.fallback_fee_minor !== row.fee_minor
    ) {
      return null;
    }
  }
  return {
    review_version_id: versionId,
    status: "configured",
    mode: row.mode as ProductReviewCommerce["mode"],
    fee_minor: row.fee_minor,
    scope: row.scope,
    ...(realtimePricing ? { realtime_pricing: realtimePricing } : {}),
  };
}
