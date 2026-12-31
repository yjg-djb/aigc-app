/**
 * Shared APP-aligned input guardrails, deduplication rules, and display-mode
 * mappings for the Store Console. Keeps merchant input concise and directly
 * compatible with the mobile APP (首页 / 创作 / 展示 / 市场).
 */

export const PRODUCT_NAME_MIN_WIDTH = 2;
export const PRODUCT_NAME_MAX_WIDTH = 10;
export const SPEC_OPTION_MIN_WIDTH = 1;
export const SPEC_OPTION_MAX_WIDTH = 6;
export const SPEC_DIMENSION_MAX_OPTIONS = 6;
export const CRAFT_MIN_WIDTH = 2;
export const CRAFT_MAX_WIDTH = 6;
export const PRODUCT_CRAFT_MAX_ITEMS = 3;
export const CUSTOM_SCOPE_MIN_WIDTH = 2;
export const CUSTOM_SCOPE_MAX_WIDTH = 4;
export const PRODUCT_CUSTOM_SCOPE_MAX_ITEMS = 3;
export const CUSTOM_FEE_MIN_YUAN = 1;
export const CUSTOM_FEE_MAX_YUAN = 9999;

/** Half-width ASCII characters count as 1 unit; full-width / CJK count as 2 units. */
export function visualUnits(value: string): number {
  let units = 0;
  for (const ch of Array.from(value.trim())) {
    const cp = ch.codePointAt(0) ?? 0;
    units += cp <= 0x7f ? 1 : 2;
  }
  return units;
}

/** Visual width in full-width characters (2 ASCII = 1 full-width char). */
export function visualCharCount(value: string): number {
  const units = visualUnits(value);
  return units === 0 ? 0 : Math.ceil(units / 2);
}

export function validateProductNameVisualWidth(value: string): string | null {
  const trimmed = value.trim();
  if (!trimmed) return "请填写商品名称";
  const width = visualCharCount(trimmed);
  if (width < PRODUCT_NAME_MIN_WIDTH || width > PRODUCT_NAME_MAX_WIDTH) {
    return `商品名称需为 ${PRODUCT_NAME_MIN_WIDTH}–${PRODUCT_NAME_MAX_WIDTH} 个字（2 个英文或数字计 1 字，当前 ${width} 字）`;
  }
  return null;
}

export function validateSpecOptionVisualWidth(value: string): string | null {
  const trimmed = value.trim();
  if (!trimmed) return "请填写规格选项";
  const width = visualCharCount(trimmed);
  if (width < SPEC_OPTION_MIN_WIDTH || width > SPEC_OPTION_MAX_WIDTH) {
    return `规格选项「${trimmed}」需为 ${SPEC_OPTION_MIN_WIDTH}–${SPEC_OPTION_MAX_WIDTH} 个字（2 个英文或数字计 1 字）`;
  }
  return null;
}

const CRAFT_SYNONYM_GROUPS: readonly (readonly string[])[] = [
  ["激光刻字", "镭射刻字"],
  ["激光雕刻图案", "激光雕刻", "镭射雕刻"],
  ["电脑刺绣", "刺绣", "机绣"],
  ["贴片刺绣", "贴布绣"],
  ["UV 打印", "UV 彩印", "UV 印刷", "uv打印", "uv彩印", "uv印刷"],
  ["3D 打印", "3D 立体打印", "3d打印", "3d立体打印"],
];

const CRAFT_CANONICAL_MAP = new Map<string, string>(
  CRAFT_SYNONYM_GROUPS.flatMap(group => {
    const canonical = group[0]!;
    return group.map(term => [term.replace(/\s+/gu, "").toLowerCase(), canonical] as const);
  }),
);

export function canonicalCraftKey(value: string): string {
  const compact = value.trim().replace(/\s+/gu, "").toLowerCase();
  if (!compact) return "";
  return CRAFT_CANONICAL_MAP.get(compact) ?? compact;
}

export function findDuplicateCraft(list: readonly string[], candidate: string): string | null {
  const key = canonicalCraftKey(candidate);
  if (!key) return null;
  return list.find(item => canonicalCraftKey(item) === key) ?? null;
}

export function validateCraftEntry(candidate: string, existing: readonly string[], maxItems?: number): string | null {
  const trimmed = candidate.trim();
  if (!trimmed) return "请输入工艺名称";
  const width = visualCharCount(trimmed);
  if (width < CRAFT_MIN_WIDTH || width > CRAFT_MAX_WIDTH) {
    return `工艺名称需为 ${CRAFT_MIN_WIDTH}–${CRAFT_MAX_WIDTH} 个字（2 个英文或数字计 1 字）`;
  }
  const duplicate = findDuplicateCraft(existing, trimmed);
  if (duplicate) {
    return duplicate === trimmed ? `已添加「${trimmed}」` : `与已有工艺「${duplicate}」同义，无需重复添加`;
  }
  if (maxItems !== undefined && existing.length >= maxItems) {
    return `每件商品最多选择 ${maxItems} 项工艺`;
  }
  return null;
}

const PHYSICAL_SPEC_LABELS = new Set([
  "颜色", "主色", "色系", "color", "colour", "tone",
  "尺码", "尺寸", "size", "圈号", "戒围",
  "材质", "面料", "材质成分", "material",
  "型号", "适配型号", "model",
]);

export function isPhysicalSpecLabel(label: string): boolean {
  const compact = label.trim().replace(/\s+/gu, "").toLowerCase();
  return Boolean(compact) && PHYSICAL_SPEC_LABELS.has(compact);
}

export function validateCustomScopeLabel(label: string, existingLabels: readonly string[] = []): string | null {
  const trimmed = label.trim();
  if (!trimmed) return "请填写可定制内容名称";
  if (isPhysicalSpecLabel(trimmed)) {
    return `「${trimmed}」属于商品基础规格，请在「规格与库存」中维护，勿在定制内容重复添加`;
  }
  const width = visualCharCount(trimmed);
  if (width < CUSTOM_SCOPE_MIN_WIDTH || width > CUSTOM_SCOPE_MAX_WIDTH) {
    return `可定制内容名称需为 ${CUSTOM_SCOPE_MIN_WIDTH}–${CUSTOM_SCOPE_MAX_WIDTH} 个字（2 个英文或数字计 1 字）`;
  }
  const compact = trimmed.replace(/\s+/gu, "").toLowerCase();
  if (existingLabels.some(item => item.trim().replace(/\s+/gu, "").toLowerCase() === compact)) {
    return `已存在「${trimmed}」，请勿重复添加`;
  }
  return null;
}

/** Canonical English keys and clean Chinese display labels for product variants. */
const VARIANT_KEY_CANONICAL: Readonly<Record<string, string>> = {
  颜色: "color",
  主色: "color",
  色系: "color",
  color: "color",
  colour: "color",
  tone: "color",
  尺寸: "size",
  尺码: "size",
  size: "size",
  材质: "material",
  面料: "material",
  材质成分: "material",
  material: "material",
  型号: "model",
  适配型号: "model",
  model: "model",
};

const VARIANT_KEY_DISPLAY: Readonly<Record<string, string>> = {
  color: "颜色",
  colour: "颜色",
  tone: "颜色",
  size: "尺码",
  尺寸: "尺码",
  material: "材质",
  model: "型号",
  适配型号: "型号",
};

export function canonicalVariantKey(rawKey: string): string {
  const trimmed = rawKey.trim();
  if (!trimmed) return "";
  const lower = trimmed.toLowerCase();
  return Object.hasOwn(VARIANT_KEY_CANONICAL, lower) ? VARIANT_KEY_CANONICAL[lower]! : trimmed;
}

export function displayVariantKeyLabel(rawKey: string): string {
  const trimmed = rawKey.trim();
  if (!trimmed) return "";
  const lower = trimmed.toLowerCase();
  return Object.hasOwn(VARIANT_KEY_DISPLAY, lower) ? VARIANT_KEY_DISPLAY[lower]! : trimmed;
}

/**
 * APP「展示」方式 options mapped strictly to server `catalog_attributes` contracts
 * (`wearable-product-profile.ts`, `vehicle-display-source.ts`, `display-try-on.ts`, `display-product-profile.ts`).
 */
export type ProductDisplayMode =
  | "wearable_hand"
  | "wearable_neck"
  | "wearable_ear"
  | "wearable_top"
  | "wearable_bottom"
  | "wearable_outerwear"
  | "wearable_footwear"
  | "object"
  | "vehicle_body"
  | "none";

export interface ProductDisplayOption {
  readonly value: ProductDisplayMode;
  readonly group: "wearable" | "standalone";
  readonly label: string;
  readonly shortLabel: string;
  readonly hint: string;
}

export const PRODUCT_DISPLAY_OPTIONS: readonly ProductDisplayOption[] = [
  { value: "wearable_hand", group: "wearable", label: "人物穿戴 · 手部", shortLabel: "手部", hint: "戒指、手环等手部佩戴商品，在 APP「展示」页支持人物试戴与细节特写。" },
  { value: "wearable_neck", group: "wearable", label: "人物穿戴 · 颈部", shortLabel: "颈部", hint: "项链、吊坠等颈部佩戴商品，在 APP「展示」页支持人物试戴与细节特写。" },
  { value: "wearable_ear", group: "wearable", label: "人物穿戴 · 耳部", shortLabel: "耳部", hint: "耳环、耳饰等耳部佩戴商品，在 APP「展示」页支持人物试戴与细节特写。" },
  { value: "wearable_top", group: "wearable", label: "人物穿戴 · 上装", shortLabel: "上装", hint: "T恤、衬衫、卫衣等上装商品，在 APP「展示」页支持人物穿搭试穿。" },
  { value: "wearable_bottom", group: "wearable", label: "人物穿戴 · 下装", shortLabel: "下装", hint: "长裤、牛仔裤、短裤、半身裙等下装商品，在 APP「展示」页支持人物穿搭试穿。" },
  { value: "wearable_outerwear", group: "wearable", label: "人物穿戴 · 外套", shortLabel: "外套", hint: "夹克、冲锋衣、大衣、滑雪服等外套商品，在 APP「展示」页支持人物穿搭试穿。" },
  { value: "wearable_footwear", group: "wearable", label: "人物穿戴 · 鞋履", shortLabel: "鞋履", hint: "鞋靴类商品标记，APP 开放鞋履穿戴展示后将自动接入。" },
  { value: "object", group: "standalone", label: "单物展示", shortLabel: "单物展示", hint: "适合手机壳、器皿、摆件等独立物品，在 APP「展示」页以单物场景呈现。" },
  { value: "vehicle_body", group: "standalone", label: "车身展示", shortLabel: "车身展示", hint: "适合车身改色膜等车品，在 APP「展示」页支持实车涂装预览。" },
  { value: "none", group: "standalone", label: "不参与展示", shortLabel: "不参与展示", hint: "仅在 APP「市场」与「创作」页展示，不进入「展示」页试穿或陈列。" },
];

const HAND_TYPES = new Set(["戒指", "婚戒", "ring"]);
const NECK_TYPES = new Set(["项链", "吊坠", "necklace", "pendant"]);
const EAR_TYPES = new Set(["耳环", "耳饰", "earring"]);
const FOOTWEAR_TYPES = new Set(["鞋履", "鞋子", "运动鞋", "靴子", "shoes", "footwear"]);
const VEHICLE_BODY_TYPES = new Set(["车身改色膜", "汽车改色膜", "body_wrap"]);
const TOP_TYPES = new Set(["上衣", "衬衫", "t恤", "卫衣", "毛衣", "内搭", "top", "tshirt", "shirt", "hoodie"]);
const BOTTOM_TYPES = new Set(["裤子", "长裤", "牛仔裤", "短裤", "半身裙", "bottom", "pants", "trousers", "jeans", "shorts", "skirt"]);
const OUTERWEAR_TYPES = new Set(["外套", "夹克", "大衣", "风衣", "硬壳外套", "滑雪服", "outerwear", "jacket", "coat", "blazer"]);

export function readProductDisplayMode(
  catalogAttributes?: Readonly<Record<string, string | number | boolean>> | null,
): ProductDisplayMode {
  if (!catalogAttributes) return "none";
  const slot = typeof catalogAttributes.try_on_slot === "string" ? catalogAttributes.try_on_slot.trim().toLowerCase() : "";
  if (slot === "top") return "wearable_top";
  if (slot === "bottom") return "wearable_bottom";
  if (slot === "outerwear") return "wearable_outerwear";

  const productType = typeof catalogAttributes.product_type === "string" ? catalogAttributes.product_type.trim().toLowerCase() : "";
  if (HAND_TYPES.has(productType)) return "wearable_hand";
  if (NECK_TYPES.has(productType)) return "wearable_neck";
  if (EAR_TYPES.has(productType)) return "wearable_ear";
  if (FOOTWEAR_TYPES.has(productType)) return "wearable_footwear";
  if (VEHICLE_BODY_TYPES.has(productType)) return "vehicle_body";
  if (TOP_TYPES.has(productType)) return "wearable_top";
  if (BOTTOM_TYPES.has(productType)) return "wearable_bottom";
  if (OUTERWEAR_TYPES.has(productType)) return "wearable_outerwear";

  const explicitMode = typeof catalogAttributes.display_mode === "string" ? catalogAttributes.display_mode.trim().toLowerCase() : "";
  if (explicitMode === "object" || productType === "单物展示") return "object";
  return "none";
}

/**
 * Merges the merchant's selected APP display mode into `catalog_attributes`
 * while preserving unrelated keys (such as `color`, `season`, etc.) and never
 * writing contradictory `try_on_slot` + jewelry/vehicle keys.
 */
export function applyProductDisplayMode(
  mode: ProductDisplayMode,
  existing?: Readonly<Record<string, string | number | boolean>> | null,
): Record<string, string | number | boolean> {
  const next: Record<string, string | number | boolean> = { ...(existing || {}) };
  delete next.try_on_slot;
  delete next.product_type;
  delete next.display_mode;

  switch (mode) {
    case "wearable_hand":
      next.product_type = "戒指";
      break;
    case "wearable_neck":
      next.product_type = "项链";
      break;
    case "wearable_ear":
      next.product_type = "耳环";
      break;
    case "wearable_top":
      next.try_on_slot = "top";
      next.product_type = "上衣";
      break;
    case "wearable_bottom":
      next.try_on_slot = "bottom";
      next.product_type = "裤子";
      break;
    case "wearable_outerwear":
      next.try_on_slot = "outerwear";
      next.product_type = "外套";
      break;
    case "wearable_footwear":
      next.product_type = "鞋履";
      break;
    case "object":
      next.product_type = "单物展示";
      next.display_mode = "object";
      break;
    case "vehicle_body":
      next.product_type = "车身改色膜";
      break;
    case "none":
      break;
  }
  return next;
}
