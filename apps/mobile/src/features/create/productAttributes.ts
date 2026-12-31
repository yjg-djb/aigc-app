import type {
  PublicProductCustomization,
  PublicProductCustomizationRules,
  PublicProductVariant,
} from "../../shared/catalog/publicCatalogTypes.ts";
import { formatMoney } from "../../shared/commerce/money.ts";
import { productAttributeCopy } from "../../shared/messages/productAttributes.ts";

export type BasicAttributes = Readonly<Record<string, string>>;
export type AttributeGroup = { readonly key: string; readonly label: string; readonly options: readonly string[] };
export type ProductVariantRecord = {
  readonly id: string;
  readonly name: string;
  readonly imageUrl: string | null;
  readonly price: number;
  readonly stock: number;
  readonly salePaused?: boolean;
  readonly attributes: BasicAttributes;
};
export type ProductAttributes = {
  readonly groups: readonly AttributeGroup[];
  readonly variants: readonly BasicAttributes[];
  /** Full merchant SKU rows aligned with `variants`, preserving id, imageUrl, price, and stock. */
  readonly variantRecords?: readonly ProductVariantRecord[];
  readonly basePrice?: number;
  readonly currency?: string;
  readonly coverUrl?: string | null;
  readonly verifiedByStore?: boolean;
  readonly customizationRules?: PublicProductCustomizationRules | null;
  /** Store-declared customization choices. Independent of variants: they only tell the designer what to make. */
  readonly customGroups?: readonly AttributeGroup[];
};

export function effectiveUnitPrice(basePriceYuan: number, rules?: PublicProductCustomizationRules | null): number {
  if (!Number.isFinite(basePriceYuan)) return basePriceYuan;
  if (rules && (rules.mode === "fixed" || rules.mode === "realtime") && Number.isSafeInteger(rules.feeMinor) && rules.feeMinor > 0) {
    return (Math.round(basePriceYuan * 100) + rules.feeMinor) / 100;
  }
  return basePriceYuan;
}

export function formatEffectiveUnitPrice(
  basePriceYuan: number,
  currency = "CNY",
  rules?: PublicProductCustomizationRules | null,
  fromRange = false,
): string {
  const formatted = formatMoney(effectiveUnitPrice(basePriceYuan, rules), currency);
  return fromRange || rules?.mode === "realtime" ? productAttributeCopy.priceFrom(formatted) : formatted;
}
/** Readable to the designer model as-is; within the server's 64-character attribute key bound. */
export const CUSTOM_ATTRIBUTE_PREFIX = "定制·";
// Only physical product specifications belong here. Artwork, lettering and
// placement belong to the conversation, even if an older draft contains them.
const fields = [
  ["material", "材质", ["material", "材质", "面料", "材质成分"]],
  ["tone", "颜色", ["color", "colour", "tone", "颜色", "主色", "色系"]],
  ["model", "型号", ["model", "型号", "适配型号"]],
  ["size", "尺寸", ["size", "尺寸", "尺码", "规格", "戒围", "圈号"]],
  ["length", "长度", ["length", "长度", "链长"]],
  ["width", "宽度", ["width", "宽度"]],
  ["diameter", "直径", ["diameter", "直径"]],
  ["thickness", "厚度", ["thickness", "厚度"]],
  ["weight", "重量", ["weight", "重量", "克重"]],
  ["capacity", "容量", ["capacity", "volume", "容量"]],
  ["purity", "成色", ["purity", "成色", "纯度"]],
  ["finish", "表面工艺", ["finish", "表面工艺", "表面处理"]],
] as const;

const STANDARD_ALIAS_SET = new Set<string>(fields.flatMap(([, , aliases]) => aliases));
const EXCLUDED_ARTWORK_KEYS = new Set<string>([
  "刻字", "刻字内容", "图案位置", "文案", "刻字位置", "印花位置", "刺绣位置", "定制内容", "图案",
  "engraving", "position", "lettering", "text", "artwork", "pattern_position", "print_position", "design", "logo_position",
]);

export function productAttributes(variants: readonly PublicProductVariant[], productId: string): ProductAttributes {
  const rows = variants.filter(variant => variant.productId === productId);
  const groups: AttributeGroup[] = [];
  const normalized: Record<string, string>[] = rows.map(() => ({}));
  for (const [key, label, aliases] of fields) {
    const options: string[] = [];
    rows.forEach((row, index) => {
      const pair = Object.entries(row.attributes).find(([name]) => aliases.some(alias => alias === name.trim().toLowerCase()));
      const value = pair?.[1].trim();
      if (!value || value.length > 300) return;
      normalized[index]![key] = value;
      if (!options.includes(value)) options.push(value);
    });
    if (options.length) groups.push({ key, label, options });
  }
  // Also preserve additional merchant-defined physical SKU axes (e.g. 版型, 款式, 领型, 内胆)
  // while continuing to exclude artwork/lettering/placement keys.
  const extraAxes = new Map<string, string[]>();
  rows.forEach((row, index) => {
    for (const [rawKey, rawValue] of Object.entries(row.attributes)) {
      const key = rawKey.trim();
      const lower = key.toLowerCase();
      const value = rawValue.trim();
      if (!key || key.length > 64 || !value || value.length > 300) continue;
      if (key.startsWith(CUSTOM_ATTRIBUTE_PREFIX) || STANDARD_ALIAS_SET.has(lower) || EXCLUDED_ARTWORK_KEYS.has(lower)) continue;
      normalized[index]![key] = value;
      const list = extraAxes.get(key) ?? [];
      if (!list.includes(value)) list.push(value);
      extraAxes.set(key, list);
    }
  });
  for (const [key, options] of extraAxes.entries()) {
    if (options.length) groups.push({ key, label: key, options });
  }

  const validVariants: BasicAttributes[] = [];
  const variantRecords: ProductVariantRecord[] = [];
  rows.forEach((row, index) => {
    const attrs = normalized[index]!;
    if (Object.keys(attrs).length === 0) return;
    validVariants.push(attrs);
    variantRecords.push({
      id: row.id,
      name: row.name,
      imageUrl: row.imageUrl,
      price: row.price,
      stock: row.stock,
      ...(row.salePaused ? { salePaused: true } : {}),
      attributes: attrs,
    });
  });
  return { groups, variants: validVariants, variantRecords };
}
export function customizationGroups(customization: PublicProductCustomization | null | undefined): AttributeGroup[] {
  if (!customization) return [];
  const byLabel = new Map<string, string[]>();
  const mergeGroup = (rawLabel: string, rawOptions: readonly string[]) => {
    const label = rawLabel.trim();
    if (!label) return;
    const unique = [...new Set(rawOptions.map(option => option.trim()).filter(Boolean))];
    if (!unique.length) return;
    const existing = byLabel.get(label);
    if (existing) {
      for (const option of unique) if (!existing.includes(option)) existing.push(option);
    } else {
      byLabel.set(label, unique);
    }
  };
  for (const item of customization.options) mergeGroup(item.label, item.options);
  // A single process is a fact, not a choice; only offer it when the buyer can choose,
  // and always merge into any existing "工艺" option group instead of duplicating it.
  const processOptions = [...new Set(customization.processes.map(option => option.trim()).filter(Boolean))];
  if (byLabel.has(productAttributeCopy.process)) mergeGroup(productAttributeCopy.process, processOptions);
  else if (processOptions.length > 1) mergeGroup(productAttributeCopy.process, processOptions);
  return [...byLabel.entries()].map(([label, options]) => ({ key: CUSTOM_ATTRIBUTE_PREFIX + label, label, options }));
}
export function allAttributeGroups(model: ProductAttributes): readonly AttributeGroup[] {
  return [...model.groups, ...(model.customGroups ?? [])];
}
export function visibleBasicAttributes(model: ProductAttributes, value: BasicAttributes): BasicAttributes {
  return Object.fromEntries(allAttributeGroups(model).flatMap(group => group.options.includes(value[group.key] ?? "")
    ? [[group.key, value[group.key]!]] : []));
}
export function selectProductAttribute(model: ProductAttributes, value: BasicAttributes, key: string, option: string): BasicAttributes {
  const current = visibleBasicAttributes(model, value);
  const custom = Object.fromEntries(Object.entries(current).filter(([name]) => name.startsWith(CUSTOM_ATTRIBUTE_PREFIX)));
  if (key.startsWith(CUSTOM_ATTRIBUTE_PREFIX)) {
    return (model.customGroups ?? []).some(group => group.key === key && group.options.includes(option)) ? { ...current, [key]: option } : current;
  }
  const records = model.variantRecords;
  const candidates = model.variants
    .map((row, index) => ({
      row,
      purchasable: records?.[index] ? records[index]!.salePaused !== true && records[index]!.stock > 0 : true,
    }))
    .filter(item => item.row[key] === option);
  // Pick a real merchant variant; never invent a combination from independent lists.
  // Prefer purchasable (not paused, stock > 0) SKUs so users default to sellable inventory.
  const selected = candidates.reduce<{ row: BasicAttributes; purchasable: boolean } | undefined>((best, candidate) => {
    const score = (item: BasicAttributes) => Object.keys(current).filter(name => !name.startsWith(CUSTOM_ATTRIBUTE_PREFIX) && current[name] === item[name]).length;
    if (!best) return candidate;
    const candidateScore = score(candidate.row), bestScore = score(best.row);
    if (candidate.purchasable !== best.purchasable) return candidate.purchasable ? candidate : best;
    return candidateScore > bestScore ? candidate : best;
  }, undefined);
  return selected ? { ...selected.row, ...custom } : current;
}
export function matchedProductVariant(model: ProductAttributes | null | undefined, value: BasicAttributes): ProductVariantRecord | null {
  if (!model?.variantRecords?.length) return null;
  const visible = visibleBasicAttributes(model, value);
  const physicalEntries = Object.entries(visible).filter(([key]) => !key.startsWith(CUSTOM_ATTRIBUTE_PREFIX));
  if (!physicalEntries.length) return null;
  const matches = model.variantRecords.filter(record =>
    physicalEntries.every(([key, selected]) => key in record.attributes && record.attributes[key] === selected));
  if (!matches.length) return null;
  return matches.find(item => item.salePaused !== true && item.stock > 0) ?? matches[0]!;
}
export function optionHasInStockVariant(model: ProductAttributes | null | undefined, key: string, option: string): boolean {
  if (!model?.variantRecords?.length || key.startsWith(CUSTOM_ATTRIBUTE_PREFIX)) return true;
  const matching = model.variantRecords.filter(record => record.attributes[key] === option);
  return !matching.length || matching.some(record => record.salePaused !== true && record.stock > 0);
}
export function physicalAttributeSummary(model: ProductAttributes | null | undefined, value: BasicAttributes): string {
  if (!model) return "";
  const visible = visibleBasicAttributes(model, value);
  return model.groups.map(group => visible[group.key]).filter(Boolean).join(" · ");
}
