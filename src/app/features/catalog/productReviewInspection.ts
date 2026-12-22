import type { ProductReviewQueueItem } from "./types";

export const REVIEW_REASON_MAX_LENGTH = 50;

export const REJECTION_QUICK_TAGS: readonly string[] = [
  "主图不清晰或含水印",
  "定制工艺存在重复或冲突",
  "规格与可定制范围重叠",
  "请补充 APP 展示方式",
  "品牌或授权信息不完整",
  "商品描述与价格不符",
];

export interface AppDisplayModeInfo {
  readonly configured: boolean;
  readonly label: string;
  readonly detail: string;
}

export interface ProductReviewWarning {
  readonly code: string;
  readonly title: string;
  readonly detail: string;
  readonly suggestedReason: string;
}

const SLOT_LABELS: Readonly<Record<string, string>> = {
  top: "上衣试穿",
  bottom: "下装试穿",
  outerwear: "外套试穿",
  one_piece: "连衣裙试穿",
  outerwear_bottom: "套装试穿",
};

const CRAFT_SYNONYM_GROUPS: readonly (readonly string[])[] = [
  ["激光刻字", "激光雕刻", "镭射刻字", "镭射雕刻", "激光打标"],
  ["丝网印刷", "丝印", "网版印刷"],
  ["热转印", "热升华", "热升华转印", "烫画"],
  ["刺绣", "电脑刺绣", "机绣", "平绣"],
  ["uv打印", "uv彩印", "uv印刷", "uv直喷"],
  ["压印", "烫印", "热压印", "压纹"],
  ["浮雕", "3d浮雕", "立体浮雕"],
  ["电镀", "真空电镀"],
];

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

  const displayMode = readString(attrs.display_mode ?? attrs.displayMode ?? attrs.app_display_mode).toLowerCase();
  const subject = readString(attrs.display_subject ?? attrs.subject).toLowerCase();
  const placement = readString(attrs.display_placement ?? attrs.placement ?? attrs.wearable_slot ?? attrs.wearableSlot).toLowerCase();
  const tryOnSlot = readString(attrs.try_on_slot ?? attrs.tryOnSlot).toLowerCase();
  const productType = readString(attrs.product_type ?? attrs.productType).toLowerCase();
  const clues = [displayMode, subject, placement, tryOnSlot, productType].filter(Boolean);

  if (clues.length === 0) {
    return {
      configured: false,
      label: "未选择",
      detail: "尚未选择 APP 展示方式，买家在「展示」页可能无法匹配试穿、试戴或车身预览。",
    };
  }

  if (
    placement === "hand" ||
    placement === "hand_wearable" ||
    displayMode === "hand" ||
    displayMode === "wearable_hand" ||
    displayMode === "person_hand" ||
    ["戒指", "婚戒", "ring", "wedding_ring", "手链", "手镯", "bracelet", "手表", "watch"].includes(productType)
  ) {
    return { configured: true, label: "人物穿戴 · 手部试戴", detail: "买家可在「展示」页进行手部试戴预览。" };
  }

  if (
    placement === "neck" ||
    placement === "neck_wearable" ||
    displayMode === "neck" ||
    displayMode === "wearable_neck" ||
    displayMode === "person_neck" ||
    ["项链", "吊坠", "颈链", "锁骨链", "necklace", "pendant"].includes(productType)
  ) {
    return { configured: true, label: "人物穿戴 · 颈部试戴", detail: "买家可在「展示」页进行颈部试戴预览。" };
  }

  if (
    placement === "ear" ||
    placement === "ear_wearable" ||
    displayMode === "ear" ||
    displayMode === "wearable_ear" ||
    displayMode === "person_ear" ||
    ["耳环", "耳钉", "耳饰", "earring", "earwear"].includes(productType)
  ) {
    return { configured: true, label: "人物穿戴 · 耳部试戴", detail: "买家可在「展示」页进行耳部试戴预览。" };
  }

  if (
    placement === "footwear" ||
    displayMode === "footwear" ||
    displayMode === "wearable_footwear" ||
    ["鞋履", "鞋子", "运动鞋", "靴子", "shoes", "footwear"].includes(productType)
  ) {
    return { configured: true, label: "人物穿戴 · 鞋履", detail: "鞋靴类商品标记，适配人物鞋履展示。" };
  }

  if (
    placement === "vehicle_window" ||
    displayMode === "vehicle_window" ||
    ["汽车玻璃膜", "汽车车窗膜", "window_film"].includes(productType)
  ) {
    return { configured: true, label: "车身展示 · 车窗膜", detail: "买家可在「展示」页上传车辆照片查看车窗膜效果。" };
  }

  if (
    subject === "vehicle" ||
    placement === "vehicle_body" ||
    displayMode === "vehicle" ||
    displayMode === "vehicle_body" ||
    displayMode === "vehicle_wrap" ||
    ["车身展示", "车身改色膜", "汽车改色膜", "body_wrap", "vehicle_wrap"].includes(productType)
  ) {
    return { configured: true, label: "车身展示", detail: "买家可在「展示」页上传车辆照片查看车身贴膜效果。" };
  }

  if (
    subject === "object" ||
    placement === "object" ||
    displayMode === "object" ||
    displayMode === "single_object" ||
    displayMode === "single_work" ||
    displayMode === "单物展示" ||
    ["单物展示", "静物展示", "object", "single_object"].includes(productType)
  ) {
    return { configured: true, label: "单物展示", detail: "以商品单品高清场景图方式在「展示」页呈现。" };
  }

  if (
    tryOnSlot in SLOT_LABELS ||
    subject === "person" ||
    placement === "apparel" ||
    displayMode === "try_on" ||
    displayMode === "apparel" ||
    displayMode === "person_apparel" ||
    ["上衣", "t恤", "衬衫", "卫衣", "毛衣", "外套", "夹克", "大衣", "风衣", "裤子", "长裤", "牛仔裤", "短裤", "半身裙", "连衣裙", "连体衣", "top", "bottom", "outerwear", "one_piece", "dress", "hoodie", "shirt", "jacket", "pants"].includes(productType)
  ) {
    const slotText = SLOT_LABELS[tryOnSlot];
    return {
      configured: true,
      label: slotText ? `人物穿戴 · ${slotText}` : "人物穿戴 · 服装试穿",
      detail: "买家可在「展示」页选择模特或本人照片试穿预览。",
    };
  }

  return {
    configured: false,
    label: "未选择",
    detail: "当前展示配置未能识别为穿戴试戴、单物展示或车身展示，建议商家重新选择。",
  };
}

export function detectProductReviewWarnings(item: ProductReviewQueueItem): readonly ProductReviewWarning[] {
  const warnings: ProductReviewWarning[] = [];

  // 1. Duplicate or synonym crafts (e.g. 激光刻字 / 激光雕刻)
  const processes = extractReviewProcesses(item);
  if (processes.length > 1) {
    const exactSeen = new Map<string, string>();
    const dupPairs: string[] = [];
    for (const proc of processes) {
      const key = normalizeToken(proc);
      if (exactSeen.has(key)) {
        dupPairs.push(`「${proc}」重复`);
      } else {
        exactSeen.set(key, proc);
      }
    }
    for (const group of CRAFT_SYNONYM_GROUPS) {
      const normalizedGroup = group.map(normalizeToken);
      const matched = processes.filter(proc => normalizedGroup.includes(normalizeToken(proc)));
      const uniqueMatched = [...new Set(matched)];
      if (uniqueMatched.length >= 2) {
        dupPairs.push(`「${uniqueMatched.join("」与「")}」`);
      }
    }
    if (dupPairs.length > 0) {
      const summary = dupPairs.slice(0, 2).join("、");
      warnings.push({
        code: "DUPLICATE_OR_SYNONYM_CRAFTS",
        title: "定制工艺存在重复或近义项",
        detail: `工艺列表中同时包含 ${summary}，容易让买家误解为两种不同工艺，建议合并精简。`,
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
        title: "规格属性与可定制范围重叠",
        detail: `商品规格与可定制范围同时包含「${joined}」，买家下单选完规格后又在创作中修改，容易导致履约歧义。`,
        suggestedReason: `规格属性与可定制范围重叠（${joined}），请调整`.slice(0, REVIEW_REASON_MAX_LENGTH),
      });
    }

    if (fixedOverlaps.length > 0) {
      const joined = fixedOverlaps.join("、");
      warnings.push({
        code: "FIXED_EDITABLE_CONFLICT",
        title: "不可更改属性与可定制范围冲突",
        detail: `不可更改项与可定制范围同时包含「${joined}」，请确认该属性是否允许修改。`,
        suggestedReason: `不可改属性与可定制范围冲突（${joined}），请修正`.slice(0, REVIEW_REASON_MAX_LENGTH),
      });
    }
  }

  // 3. APP display mode missing (only check when catalog_attributes is supplied on the DTO)
  if (item.catalog_attributes !== undefined) {
    const display = describeAppDisplayMode(item);
    if (!display.configured) {
      warnings.push({
        code: "APP_DISPLAY_MODE_MISSING",
        title: "未选择 APP 展示方式",
        detail: display.detail,
        suggestedReason: "请补充商品在 APP 中的展示方式",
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
