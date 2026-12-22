import { CUSTOM_FEE_MAX_YUAN, CUSTOM_FEE_MIN_YUAN } from "../merchant/appInputLimits";

export type CommerceMode = "included" | "fixed" | "disabled";
export type CommerceRuleForm = { mode: CommerceMode | "unconfigured"; fee: string; scope: string; dirty: boolean; unsupported: boolean };
export const EMPTY_COMMERCE_RULE_FORM: CommerceRuleForm = { mode: "unconfigured", fee: "", scope: "", dirty: false, unsupported: false };

// Explicit new-product proposal; legacy edits keep their saved rules unchanged.
export const NEW_COMMERCE_RULE_FORM: CommerceRuleForm = {
  mode: "included",
  fee: "0",
  scope: "商品支持范围内的基础定制，附加费为 0 元",
  dirty: true,
  unsupported: false,
};

export function readCommerceRuleForm(schema?: Record<string, unknown>): CommerceRuleForm {
  const value = schema?.commerce_rules;
  if (value === undefined) return { ...EMPTY_COMMERCE_RULE_FORM };
  const unsupported = { ...EMPTY_COMMERCE_RULE_FORM, unsupported: true };
  if (!value || typeof value !== "object" || Array.isArray(value)) return unsupported;
  const rule = value as Record<string, unknown>;
  if (
    rule.version !== 1 ||
    !["included", "fixed", "disabled"].includes(String(rule.mode)) ||
    typeof rule.mode !== "string" ||
    !Number.isSafeInteger(rule.fee_minor) ||
    Number(rule.fee_minor) < 0 ||
    Number(rule.fee_minor) > 100_000_000 ||
    (rule.mode !== "fixed" && rule.fee_minor !== 0) ||
    typeof rule.scope !== "string" ||
    rule.scope.length > 500 ||
    (rule.mode !== "disabled" && !rule.scope.trim())
  ) {
    return unsupported;
  }
  const minor = Number(rule.fee_minor);
  const feeText = minor % 100 === 0 ? String(minor / 100) : (minor / 100).toFixed(2);
  return { mode: rule.mode as CommerceMode, fee: feeText, scope: rule.scope, dirty: false, unsupported: false };
}

export function commerceRuleFormIssue(form: CommerceRuleForm): string | null {
  if (!form.dirty) return null; // Unchanged legacy/unknown rules must not be rewritten.
  if (form.mode === "unconfigured") return "请选择定制购买方式。";
  if (form.mode === "fixed" && (!/^(?:0|[1-9]\d{0,6})(?:\.\d{1,2})?$/u.test(form.fee) || Number(form.fee) > 1_000_000)) {
    return "定制费须为 0 至 1000000 元，最多两位小数。";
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
    if (!/^[1-9]\d{0,3}$/u.test(trimmed) || !Number.isInteger(numeric) || numeric < CUSTOM_FEE_MIN_YUAN || numeric > CUSTOM_FEE_MAX_YUAN) {
      return `定制费须为 ${CUSTOM_FEE_MIN_YUAN} 至 ${CUSTOM_FEE_MAX_YUAN} 的整数元。`;
    }
  }
  return commerceRuleFormIssue(form);
}

export function commerceRulePatch(form: CommerceRuleForm, original?: Record<string, unknown>): { customization_schema?: Record<string, unknown> } {
  if (!form.dirty) return {};
  const issue = commerceRuleFormIssue(form);
  if (issue) throw new Error(issue);
  const [whole, fraction = ""] = form.fee.split(".");
  const fee = form.mode === "fixed" ? Number(whole) * 100 + Number(fraction.padEnd(2, "0")) : 0;
  return { customization_schema: { ...original, commerce_rules: { version: 1, mode: form.mode, fee_minor: fee, scope: form.scope.trim() } } };
}
