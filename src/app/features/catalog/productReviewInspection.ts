import {
  canonicalCraftKey,
  PRODUCT_DISPLAY_OPTIONS,
  PRODUCT_NAME_MAX_WIDTH,
  readProductDisplayMode,
  visualCharCount,
  type ProductDisplayMode,
} from "../merchant/appInputLimits";
import type { ProductReviewQueueItem } from "./types";

export const REVIEW_REASON_MAX_LENGTH = 50;

export const REJECTION_QUICK_TAGS: readonly string[] = [
  "主图不清晰或含水印",
  "定制工艺存在重复或冲突",
  "规格与可定制范围重叠",
  "商品名称过长影响展示",
  "品牌或授权信息不完整",
  "商品描述与价格不符",
];

export interface AppDisplayModeInfo {
  readonly configured: boolean;
  readonly label: string;
  readonly detail: string;
  readonly mode?: ProductDisplayMode | "unknown";
}

export interface ProductReviewWarning {
  readonly code: string;
  readonly severity?: "warning" | "info";
  readonly title: string;
  readonly detail: string;
  readonly suggestedReason: string;
}

const DISPLAY_OPTION_MAP = new Map(
  PRODUCT_DISPLAY_OPTIONS.map(option => [option.value, option] as const),
);

const SLOT_LABELS: Readonly<Record<string, string>> = {
  top: "上装",
  bottom: "下装",
  outerwear: "外套",
  one_piece: "连衣裙试穿",
  outerwear_bottom: "套装试穿",
};

const ATTRIBUTE_ALIAS_GROUPS: readonly (readonly string[])[] = [
  ["颜色", "色彩", "配色", "color", "colour"],
  ["尺码", "尺寸", "号型", "size"],
  ["材质", "面料", "材料", "material"],
  ["戒圈", "圈口", "指圈", "ring_size", "ringsize"],
  ["款式", "版型", "style", "fit"],
  ["容量", "capacity"],
  ["重量", "克重", "weight"],
];

function normalizeToken(value: string): string {
  return value.trim().toLowerCase().replace(/[\s_-]+/gu, "");
}

function canonicalAttributeKey(label: string): string {
  const norm = normalizeToken(label);
  for (const group of ATTRIBUTE_ALIAS_GROUPS) {
    if (group.some(item => normalizeToken(item) === norm)) return group[0]!;
  }
  return norm;
}

function readString(value: unknown): string {
  return typeof value === "string" ? value.trim() : "";
}

function stringList(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  return value.map(entry => (typeof entry === "string" ? entry.trim() : "")).filter(Boolean);
}

function optionInfo(mode: ProductDisplayMode): AppDisplayModeInfo {
  const found = DISPLAY_OPTION_MAP.get(mode)!;
  return {
    configured: true,
    mode,
    label: found.label,
    detail: found.hint,
  };
}

export function extractReviewProcesses(item: ProductReviewQueueItem): string[] {
  const fromTemplate = stringList(item.product_template?.manufacturing_rules?.allowed_processes);
  const schema = item.customization_schema && typeof item.customization_schema === "object" ? item.customization_schema : {};
  const fromSchema = [
    ...stringList((schema as Record<string, unknown>).allowed_processes),
    ...stringList((schema as Record<string, unknown>).supported_processes),
    ...stringList((schema as Record<string, unknown>).processes),
    ...stringList((schema as Record<string, unknown>).crafts),
  ];
  const merged = fromTemplate.length > 0 ? fromTemplate : fromSchema;
  return merged;
}

export function describeAppDisplayMode(item: Pick<ProductReviewQueueItem, "catalog_attributes">): AppDisplayModeInfo {
  const attrs = item.catalog_attributes && typeof item.catalog_attributes === "object"
    ? item.catalog_attributes as Record<string, unknown>
    : {};

  // 1. Primary authoritative resolution aligned with Store Console's `readProductDisplayMode`.
  const resolved = readProductDisplayMode(attrs as Readonly<Record<string, string | number | boolean>>);
  if (resolved !== "none") {
    return optionInfo(resolved);
  }

  const displayMode = readString(attrs.display_mode ?? attrs.displayMode ?? attrs.app_display_mode).toLowerCase();
  const subject = readString(attrs.display_subject ?? attrs.subject).toLowerCase();
  const placement = readString(attrs.display_placement ?? attrs.placement ?? attrs.wearable_slot ?? attrs.wearableSlot).toLowerCase();
  const tryOnSlot = readString(attrs.try_on_slot ?? attrs.tryOnSlot).toLowerCase();
  const productType = readString(attrs.product_type ?? attrs.productType).toLowerCase();
  const clues = [displayMode, subject, placement, tryOnSlot, productType].filter(Boolean);

  // Empty display attributes (or explicit "none") represent the Store Console's intentional "不参与展示" mode.
  if (clues.length === 0 || (clues.length === 1 && displayMode === "none")) {
    return optionInfo("none");
  }

  if (
    placement === "hand" ||
    placement === "hand_wearable" ||
    displayMode === "hand" ||
    displayMode === "wearable_hand" ||
    displayMode === "person_hand" ||
    ["手环", "手链", "手镯", "手表", "bracelet", "watch"].includes(productType)
  ) {
    return optionInfo("wearable_hand");
  }

  if (
    placement === "neck" ||
    placement === "neck_wearable" ||
    displayMode === "neck" ||
    displayMode === "wearable_neck" ||
    displayMode === "person_neck" ||
    ["颈链", "锁骨链"].includes(productType)
  ) {
    return optionInfo("wearable_neck");
  }

  if (
    placement === "ear" ||
    placement === "ear_wearable" ||
    displayMode === "ear" ||
    displayMode === "wearable_ear" ||
    displayMode === "person_ear" ||
    ["耳钉", "earwear"].includes(productType)
  ) {
    return optionInfo("wearable_ear");
  }

  if (placement === "footwear" || displayMode === "footwear" || displayMode === "wearable_footwear") {
    return optionInfo("wearable_footwear");
  }

  if (
    placement === "vehicle_window" ||
    displayMode === "vehicle_window" ||
    ["汽车玻璃膜", "汽车车窗膜", "window_film"].includes(productType)
  ) {
    return {
      configured: true,
      mode: "vehicle_body",
      label: "车身展示 · 车窗膜",
      detail: "买家可在「展示」页上传车辆照片查看车窗膜效果。",
    };
  }

  if (
    subject === "vehicle" ||
    placement === "vehicle_body" ||
    displayMode === "vehicle" ||
    displayMode === "vehicle_body" ||
    displayMode === "vehicle_wrap" ||
    ["车身展示", "vehicle_wrap"].includes(productType)
  ) {
    return optionInfo("vehicle_body");
  }

  if (
    subject === "object" ||
    placement === "object" ||
    displayMode === "single_object" ||
    displayMode === "single_work" ||
    displayMode === "单物展示" ||
    ["静物展示", "object", "single_object"].includes(productType)
  ) {
    return optionInfo("object");
  }

  if (
    tryOnSlot in SLOT_LABELS ||
    subject === "person" ||
    placement === "apparel" ||
    displayMode === "try_on" ||
    displayMode === "apparel" ||
    displayMode === "person_apparel" ||
    displayMode === "wearable_top" ||
    displayMode === "wearable_bottom" ||
    displayMode === "wearable_outerwear" ||
    ["连衣裙", "连体衣", "dress", "one_piece"].includes(productType)
  ) {
    if (displayMode === "wearable_top") return optionInfo("wearable_top");
    if (displayMode === "wearable_bottom") return optionInfo("wearable_bottom");
    if (displayMode === "wearable_outerwear") return optionInfo("wearable_outerwear");
    const slotText = SLOT_LABELS[tryOnSlot];
    return {
      configured: true,
      mode: "wearable_top",
      label: slotText ? `人物穿戴 · ${slotText}` : "人物穿戴 · 服装试穿",
      detail: "买家可在「展示」页选择模特或本人照片试穿预览。",
    };
  }

  return {
    configured: false,
    mode: "unknown",
    label: "展示配置异常",
    detail: "当前展示配置未能识别为穿戴试戴、单物展示、车身展示或不参与展示，建议商家重新选择。",
  };
}

export function detectProductReviewWarnings(item: ProductReviewQueueItem): readonly ProductReviewWarning[] {
  const warnings: ProductReviewWarning[] = [];

  // 1. Exact & spelling-only duplicate crafts aligned with Store Console (`appInputLimits.ts`).
  // Distinct crafts (e.g. 激光刻字 vs 激光雕刻, 热转印 vs 热升华, 手工雕刻 vs 激光雕刻) are NEVER flagged.
  const processes = extractReviewProcesses(item);
  if (processes.length > 1) {
    const seenByCanonical = new Map<string, string>();
    const dupPairs: string[] = [];
    for (const proc of processes) {
      const key = canonicalCraftKey(proc);
      if (!key) continue;
      const prior = seenByCanonical.get(key);
      if (prior) {
        const entry = prior === proc ? `「${proc}」重复` : `「${prior}」与「${proc}」`;
        if (!dupPairs.includes(entry)) dupPairs.push(entry);
      } else {
        seenByCanonical.set(key, proc);
      }
    }
    if (dupPairs.length > 0) {
      const summary = dupPairs.slice(0, 2).join("、");
      warnings.push({
        code: "DUPLICATE_OR_SYNONYM_CRAFTS",
        severity: "warning",
        title: "定制工艺存在重复写法",
        detail: `工艺列表中同时包含 ${summary}，属于同一工艺的重复写法，建议合并精简。`,
        suggestedReason: `定制工艺含重复项（${summary.replaceAll("「", "").replaceAll("」", "")}），请合并`.slice(0, REVIEW_REASON_MAX_LENGTH),
      });
    }
  }

  // 2. Variant spec / fixed attribute vs editable scope overlaps
  const editableAttrs = item.product_template?.editable_attributes ?? [];
  const fixedAttrs = item.product_template?.fixed_attributes ?? [];
  if (editableAttrs.length > 0) {
    const variantKeys = new Map<string, string>();
    for (const variant of item.variants ?? []) {
      for (const key of Object.keys(variant.attributes ?? {})) {
        const clean = key.trim();
        if (clean) variantKeys.set(canonicalAttributeKey(clean), clean);
      }
    }
    const specOverlaps: string[] = [];
    const fixedOverlaps: string[] = [];
    const fixedKeys = new Map<string, string>();
    for (const attr of fixedAttrs) {
      const clean = attr.label.trim();
      if (clean) fixedKeys.set(canonicalAttributeKey(clean), clean);
    }

    for (const attr of editableAttrs) {
      const clean = attr.label.trim();
      if (!clean) continue;
      const canon = canonicalAttributeKey(clean);
      if (variantKeys.has(canon) && !specOverlaps.includes(clean)) {
        specOverlaps.push(clean);
      }
      if (fixedKeys.has(canon) && !fixedOverlaps.includes(clean)) {
        fixedOverlaps.push(clean);
      }
    }

    if (specOverlaps.length > 0) {
      const joined = specOverlaps.join("、");
      warnings.push({
        code: "SPEC_EDITABLE_OVERLAP",
        severity: "warning",
        title: "规格属性与可定制范围重叠",
        detail: `商品规格与可定制范围同时包含「${joined}」，买家下单选完规格后又在创作中修改，容易导致履约歧义。`,
        suggestedReason: `规格属性与可定制范围重叠（${joined}），请调整`.slice(0, REVIEW_REASON_MAX_LENGTH),
      });
    }

    if (fixedOverlaps.length > 0) {
      const joined = fixedOverlaps.join("、");
      warnings.push({
        code: "FIXED_EDITABLE_CONFLICT",
        severity: "warning",
        title: "不可更改属性与可定制范围冲突",
        detail: `不可更改项与可定制范围同时包含「${joined}」，请确认该属性是否允许修改。`,
        suggestedReason: `不可改属性与可定制范围冲突（${joined}），请修正`.slice(0, REVIEW_REASON_MAX_LENGTH),
      });
    }
  }

  // 3. APP 2-column card single-line visual width limit (10 full-width chars)
  const nameWidth = visualCharCount(item.name || "");
  if (nameWidth > PRODUCT_NAME_MAX_WIDTH) {
    warnings.push({
      code: "PRODUCT_NAME_TOO_LONG",
      severity: "warning",
      title: "商品名称超出 APP 单行展示上限",
      detail: `当前商品名称视觉长度为 ${nameWidth} 字（2 个英文或数字计 1 字），超出 APP 双列卡片单行上限（${PRODUCT_NAME_MAX_WIDTH} 字），列表页将被截断。`,
      suggestedReason: `商品名称超过 ${PRODUCT_NAME_MAX_WIDTH} 字单行展示上限，请精简`.slice(0, REVIEW_REASON_MAX_LENGTH),
    });
  }

  // 4. APP display mode malformed check (empty display attributes = valid "不参与展示", never flagged)
  if (item.catalog_attributes !== undefined) {
    const display = describeAppDisplayMode(item);
    if (!display.configured) {
      warnings.push({
        code: "APP_DISPLAY_MODE_MISSING",
        severity: "warning",
        title: "APP 展示方式配置异常",
        detail: display.detail,
        suggestedReason: "请重新选择商品在 APP 中的展示方式",
      });
    }
  }

  // 5. Informational notice when a customizable product has no safe design zones configured
  if (item.customizable) {
    const zones = item.product_template?.design_zones ?? item.product_template?.manufacturing_rules?.design_zones ?? [];
    if (zones.length === 0) {
      warnings.push({
        code: "DESIGN_ZONES_EMPTY",
        severity: "info",
        title: "未配置安全区",
        detail: "未配置安全区（AI 将按整图生成，建议对平面图文/刻字商品配置安全区）",
        suggestedReason: "建议为平面图文或刻字定制商品配置安全区",
      });
    }
  }

  return warnings;
}

export function applyQuickRejectionTag(current: string, tag: string): string {
  const normalizedCurrent = current.trim();
  const parts = normalizedCurrent ? normalizedCurrent.split(/[；;]/u).map(part => part.trim()).filter(Boolean) : [];
  if (parts.includes(tag)) {
    return parts.filter(part => part !== tag).join("；");
  }
  const combined = [...parts, tag].join("；");
  if (combined.length <= REVIEW_REASON_MAX_LENGTH) return combined;
  return tag.slice(0, REVIEW_REASON_MAX_LENGTH);
}
