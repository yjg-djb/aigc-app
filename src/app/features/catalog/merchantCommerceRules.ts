import { CUSTOM_FEE_MAX_YUAN, CUSTOM_FEE_MIN_YUAN } from "../merchant/appInputLimits";

export type CommerceMode = "included" | "fixed" | "realtime" | "disabled";
export type RealtimeFallbackMode = "included" | "fixed";

export type RealtimeCraftFeeRow = {
  craft: string;
  fee: string;
};

export type RealtimePricingForm = {
  customerVisible: boolean;
  fallbackMode: RealtimeFallbackMode;
  fallbackFee: string;
  craftFees: RealtimeCraftFeeRow[];
  areaSmallFee: string;
  areaMediumFee: string;
  areaLargeFee: string;
  letteringIncludedChars: string;
  letteringExtraCharFee: string;
};

export const DEFAULT_REALTIME_PRICING_FORM: RealtimePricingForm = {
  customerVisible: false,
  fallbackMode: "included",
  fallbackFee: "",
  craftFees: [],
  areaSmallFee: "0",
  areaMediumFee: "15",
  areaLargeFee: "30",
  letteringIncludedChars: "8",
  letteringExtraCharFee: "2",
};

export type CommerceRuleForm = {
  mode: CommerceMode | "unconfigured";
  fee: string;
  scope: string;
  realtime?: RealtimePricingForm;
  dirty: boolean;
  unsupported: boolean;
};

export const EMPTY_COMMERCE_RULE_FORM: CommerceRuleForm = {
  mode: "unconfigured",
  fee: "",
  scope: "",
  realtime: { ...DEFAULT_REALTIME_PRICING_FORM, craftFees: [] },
  dirty: false,
  unsupported: false,
};

// Explicit new-product proposal; legacy edits keep their saved rules unchanged.
export const NEW_COMMERCE_RULE_FORM: CommerceRuleForm = {
  mode: "included",
  fee: "0",
  scope: "商品支持范围内的基础定制，附加费为 0 元",
  realtime: { ...DEFAULT_REALTIME_PRICING_FORM, craftFees: [] },
  dirty: true,
  unsupported: false,
};

const YUAN_AMOUNT_RE = /^(?:0|[1-9]\d{0,6})(?:\.\d{1,2})?$/u;
const INTEGER_YUAN_RE = /^(?:0|[1-9]\d{0,3})$/u;
const POSITIVE_INT_YUAN_RE = /^[1-9]\d{0,3}$/u;
const CHAR_COUNT_RE = /^(?:0|[1-9]\d{0,2})$/u;
const MAX_CRAFT_FEE_ENTRIES = 20;

function formatMinorToYuan(minor: number): string {
  return minor % 100 === 0 ? String(minor / 100) : (minor / 100).toFixed(2);
}

function parseYuanToMinor(raw: string): number | null {
  if (!YUAN_AMOUNT_RE.test(raw) || Number(raw) > 1_000_000) return null;
  const [whole, fraction = ""] = raw.split(".");
  return Number(whole) * 100 + Number(fraction.padEnd(2, "0"));
}

function isValidMinor(value: unknown): value is number {
  return typeof value === "number" && Number.isSafeInteger(value) && value >= 0 && value <= 100_000_000;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}

function parseRealtimePricingRecord(raw: unknown): RealtimePricingForm | null {
  if (!isRecord(raw) || raw.enabled !== true || typeof raw.customer_visible !== "boolean") return null;
  const fallbackMode = raw.fallback_mode;
  if (fallbackMode !== "included" && fallbackMode !== "fixed") return null;
  if (!isValidMinor(raw.fallback_fee_minor)) return null;
  if (fallbackMode === "included" && raw.fallback_fee_minor !== 0) return null;

  const craftFees: RealtimeCraftFeeRow[] = [];
  if (!isRecord(raw.craft_fees_minor)) return null;
  const craftEntries = Object.entries(raw.craft_fees_minor);
  if (craftEntries.length > MAX_CRAFT_FEE_ENTRIES) return null;
  for (const [craft, minor] of craftEntries) {
    if (!craft.trim() || craft.trim().length > 80 || !isValidMinor(minor)) return null;
    craftFees.push({ craft: craft.trim(), fee: formatMinorToYuan(minor) });
  }

  let areaSmallFee = "0";
  let areaMediumFee = "0";
  let areaLargeFee = "0";
  if (raw.area_tiers_minor !== undefined) {
    if (!isRecord(raw.area_tiers_minor)) return null;
    const { small, medium, large } = raw.area_tiers_minor;
    if (!isValidMinor(small) || !isValidMinor(medium) || !isValidMinor(large)) return null;
    areaSmallFee = formatMinorToYuan(small);
    areaMediumFee = formatMinorToYuan(medium);
    areaLargeFee = formatMinorToYuan(large);
  }

  let letteringIncludedChars = "0";
  let letteringExtraCharFee = "0";
  if (raw.lettering !== undefined) {
    if (!isRecord(raw.lettering)) return null;
    const { included_chars, extra_char_minor } = raw.lettering;
    if (
      !isValidMinor(extra_char_minor) ||
      typeof included_chars !== "number" ||
      !Number.isSafeInteger(included_chars) ||
      included_chars < 0 ||
      included_chars > 100
    ) {
      return null;
    }
    letteringIncludedChars = String(included_chars);
    letteringExtraCharFee = formatMinorToYuan(extra_char_minor);
  }

  return {
    customerVisible: raw.customer_visible,
    fallbackMode,
    fallbackFee: fallbackMode === "fixed" ? formatMinorToYuan(raw.fallback_fee_minor) : "",
    craftFees,
    areaSmallFee,
    areaMediumFee,
    areaLargeFee,
    letteringIncludedChars,
    letteringExtraCharFee,
  };
}

export function readCommerceRuleForm(schema?: Record<string, unknown>): CommerceRuleForm {
  const value = schema?.commerce_rules;
  if (value === undefined) return { ...EMPTY_COMMERCE_RULE_FORM, realtime: { ...DEFAULT_REALTIME_PRICING_FORM, craftFees: [] } };
  const unsupported = { ...EMPTY_COMMERCE_RULE_FORM, realtime: { ...DEFAULT_REALTIME_PRICING_FORM, craftFees: [] }, unsupported: true };
  if (!isRecord(value)) return unsupported;
  const rule = value;
  const hasRealtime = rule.mode === "realtime" || (isRecord(rule.realtime_pricing) && rule.realtime_pricing.enabled === true);

  if (
    rule.version !== 1 ||
    typeof rule.mode !== "string" ||
    !["included", "fixed", "realtime", "disabled"].includes(rule.mode) ||
    !isValidMinor(rule.fee_minor) ||
    typeof rule.scope !== "string" ||
    rule.scope.length > 500 ||
    (rule.mode !== "disabled" && !rule.scope.trim())
  ) {
    return unsupported;
  }

  if (hasRealtime) {
    const realtime = parseRealtimePricingRecord(rule.realtime_pricing);
    if (!realtime) return unsupported;
    return {
      mode: "realtime",
      fee: formatMinorToYuan(rule.fee_minor),
      scope: rule.scope,
      realtime,
      dirty: false,
      unsupported: false,
    };
  }

  if (rule.mode !== "fixed" && rule.fee_minor !== 0) {
    return unsupported;
  }

  return {
    mode: rule.mode as CommerceMode,
    fee: formatMinorToYuan(rule.fee_minor),
    scope: rule.scope,
    realtime: { ...DEFAULT_REALTIME_PRICING_FORM, craftFees: [] },
    dirty: false,
    unsupported: false,
  };
}

export function commerceRuleFormIssue(form: CommerceRuleForm): string | null {
  if (!form.dirty) return null; // Unchanged legacy/unknown rules must not be rewritten.
  if (form.mode === "unconfigured") return "请选择定制购买方式。";
  if (form.mode === "fixed" && parseYuanToMinor(form.fee) === null) {
    return "定制费须为 0 至 1000000 元，最多两位小数。";
  }
  if (form.mode === "realtime") {
    const rt = form.realtime ?? DEFAULT_REALTIME_PRICING_FORM;
    if (rt.fallbackMode === "fixed" && parseYuanToMinor(rt.fallbackFee) === null) {
      return "兜底定制费须为 0 至 1000000 元，最多两位小数。";
    }
    if (
      parseYuanToMinor(rt.areaSmallFee) === null ||
      parseYuanToMinor(rt.areaMediumFee) === null ||
      parseYuanToMinor(rt.areaLargeFee) === null
    ) {
      return "平面面积加价须为 0 至 1000000 元，最多两位小数。";
    }
    if (parseYuanToMinor(rt.letteringExtraCharFee) === null) {
      return "刻字超字加价须为 0 至 1000000 元，最多两位小数。";
    }
    if (!CHAR_COUNT_RE.test(rt.letteringIncludedChars.trim()) || Number(rt.letteringIncludedChars) > 100) {
      return "刻字起步含字数须为 0 至 100 的整数。";
    }
    const seenCrafts = new Set<string>();
    for (const row of rt.craftFees) {
      const name = row.craft.trim();
      const feeText = row.fee.trim();
      if (!name && !feeText) continue;
      if (!name || name.length > 80) return "工艺起步加价请填写 1–80 字的工艺名称。";
      if (seenCrafts.has(name)) return `工艺「${name}」存在重复加价配置。`;
      seenCrafts.add(name);
      if (seenCrafts.size > MAX_CRAFT_FEE_ENTRIES) return `最多配置 ${MAX_CRAFT_FEE_ENTRIES} 项工艺起步加价。`;
      if (parseYuanToMinor(feeText) === null) return `工艺「${name}」起步加价金额格式无效。`;
    }
  }
  if (form.scope.length > 500) return "定制范围或说明不能超过 500 个字。";
  if (form.mode !== "disabled" && !form.scope.trim()) return "请填写定制范围，说明这笔费用包含什么。";
  return null;
}

/** UI-layer APP alignment check: paid customization fee must be an integer 1–9999 yuan on new UI edits. */
export function commerceRuleUiIssue(form: CommerceRuleForm): string | null {
  if (!form.dirty) return null;
  if (form.mode === "fixed") {
    const trimmed = form.fee.trim();
    const numeric = Number(trimmed);
    if (!POSITIVE_INT_YUAN_RE.test(trimmed) || !Number.isInteger(numeric) || numeric < CUSTOM_FEE_MIN_YUAN || numeric > CUSTOM_FEE_MAX_YUAN) {
      return `定制费须为 ${CUSTOM_FEE_MIN_YUAN} 至 ${CUSTOM_FEE_MAX_YUAN} 的整数元。`;
    }
  }
  if (form.mode === "realtime") {
    const rt = form.realtime ?? DEFAULT_REALTIME_PRICING_FORM;
    if (rt.fallbackMode === "fixed") {
      const trimmed = rt.fallbackFee.trim();
      const numeric = Number(trimmed);
      if (!POSITIVE_INT_YUAN_RE.test(trimmed) || !Number.isInteger(numeric) || numeric < CUSTOM_FEE_MIN_YUAN || numeric > CUSTOM_FEE_MAX_YUAN) {
        return `兜底定制费须为 ${CUSTOM_FEE_MIN_YUAN} 至 ${CUSTOM_FEE_MAX_YUAN} 的整数元。`;
      }
    }
    const zeroToMaxFields = [
      rt.areaSmallFee,
      rt.areaMediumFee,
      rt.areaLargeFee,
      rt.letteringExtraCharFee,
      ...rt.craftFees.filter(row => row.craft.trim() || row.fee.trim()).map(row => row.fee),
    ];
    for (const raw of zeroToMaxFields) {
      const trimmed = raw.trim();
      const numeric = Number(trimmed);
      if (!INTEGER_YUAN_RE.test(trimmed) || !Number.isInteger(numeric) || numeric < 0 || numeric > CUSTOM_FEE_MAX_YUAN) {
        return `实时计价金额须为 0 至 ${CUSTOM_FEE_MAX_YUAN} 的整数元。`;
      }
    }
  }
  return commerceRuleFormIssue(form);
}

export function commerceRulePatch(form: CommerceRuleForm, original?: Record<string, unknown>): { customization_schema?: Record<string, unknown> } {
  if (!form.dirty) return {};
  const issue = commerceRuleFormIssue(form);
  if (issue) throw new Error(issue);

  if (form.mode === "realtime") {
    const rt = form.realtime ?? DEFAULT_REALTIME_PRICING_FORM;
    const fallbackMode = rt.fallbackMode;
    const fallbackFeeMinor = fallbackMode === "fixed" ? parseYuanToMinor(rt.fallbackFee.trim())! : 0;
    const craftFeesMinor: Record<string, number> = {};
    for (const row of rt.craftFees) {
      const craft = row.craft.trim();
      if (!craft) continue;
      craftFeesMinor[craft] = parseYuanToMinor(row.fee.trim())!;
    }
    const topMode = rt.customerVisible ? "realtime" : fallbackMode;
    return {
      customization_schema: {
        ...original,
        commerce_rules: {
          version: 1,
          mode: topMode,
          fee_minor: fallbackFeeMinor,
          scope: form.scope.trim(),
          realtime_pricing: {
            enabled: true,
            customer_visible: rt.customerVisible,
            fallback_mode: fallbackMode,
            fallback_fee_minor: fallbackFeeMinor,
            craft_fees_minor: craftFeesMinor,
            area_tiers_minor: {
              small: parseYuanToMinor(rt.areaSmallFee.trim())!,
              medium: parseYuanToMinor(rt.areaMediumFee.trim())!,
              large: parseYuanToMinor(rt.areaLargeFee.trim())!,
            },
            lettering: {
              included_chars: Number(rt.letteringIncludedChars.trim()),
              extra_char_minor: parseYuanToMinor(rt.letteringExtraCharFee.trim())!,
            },
          },
        },
      },
    };
  }

  const fee = form.mode === "fixed" ? parseYuanToMinor(form.fee)! : 0;
  return {
    customization_schema: {
      ...original,
      commerce_rules: {
        version: 1,
        mode: form.mode,
        fee_minor: fee,
        scope: form.scope.trim(),
      },
    },
  };
}
