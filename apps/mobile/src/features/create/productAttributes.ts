import type { PublicProductCustomization, PublicProductVariant } from "../../shared/catalog/publicCatalogTypes.ts";
import { productAttributeCopy } from "../../shared/messages/productAttributes.ts";

export type BasicAttributes = Readonly<Record<string, string>>;
export type AttributeGroup = { readonly key: string; readonly label: string; readonly options: readonly string[] };
export type ProductAttributes = {
  readonly groups: readonly AttributeGroup[]; readonly variants: readonly BasicAttributes[];
  /** Store-declared customization choices. Independent of variants: they only tell the designer what to make. */
  readonly customGroups?: readonly AttributeGroup[];
};
/** Readable to the designer model as-is; within the server's 64-character attribute key bound. */
export const CUSTOM_ATTRIBUTE_PREFIX = "定制·";
// Only physical product specifications belong here. Artwork, lettering and
// placement belong to the conversation, even if an older draft contains them.
const fields = [
  ["material", "材质", ["material", "材质", "面料", "材质成分"]],
  ["tone", "颜色", ["color", "colour", "tone", "颜色", "主色", "色系"]],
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
  return { groups, variants: normalized.filter(row => Object.keys(row).length > 0) };
}
export function customizationGroups(customization: PublicProductCustomization | null | undefined): AttributeGroup[] {
  if (!customization) return [];
  const groups = customization.options.filter(item => item.options.length).map(item => ({ key: CUSTOM_ATTRIBUTE_PREFIX + item.label, label: item.label, options: item.options }));
  // A single process is a fact, not a choice; only offer it when the buyer can choose.
  if (customization.processes.length > 1) groups.push({ key: CUSTOM_ATTRIBUTE_PREFIX + productAttributeCopy.process, label: productAttributeCopy.process, options: customization.processes });
  return groups;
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
  const candidates = model.variants.filter(row => row[key] === option);
  // Pick a real merchant variant; never invent a combination from independent lists.
  const selected = candidates.reduce<BasicAttributes | undefined>((best, row) => {
    const score = (item: BasicAttributes) => Object.keys(current).filter(name => current[name] === item[name]).length;
    return !best || score(row) > score(best) ? row : best;
  }, undefined);
  return selected ? { ...selected, ...custom } : current;
}
