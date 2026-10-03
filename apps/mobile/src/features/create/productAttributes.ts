import type { PublicProductVariant } from "../../shared/catalog/publicCatalogTypes.ts";

export type BasicAttributes = Readonly<Record<string, string>>;
export type AttributeGroup = { readonly key: string; readonly label: string; readonly options: readonly string[] };
export type ProductAttributes = { readonly groups: readonly AttributeGroup[]; readonly variants: readonly BasicAttributes[] };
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
export function visibleBasicAttributes(model: ProductAttributes, value: BasicAttributes): BasicAttributes {
  return Object.fromEntries(model.groups.flatMap(group => group.options.includes(value[group.key] ?? "")
    ? [[group.key, value[group.key]!]] : []));
}
export function selectProductAttribute(model: ProductAttributes, value: BasicAttributes, key: string, option: string): BasicAttributes {
  const current = visibleBasicAttributes(model, value);
  const candidates = model.variants.filter(row => row[key] === option);
  // Pick a real merchant variant; never invent a combination from independent lists.
  const selected = candidates.reduce<BasicAttributes | undefined>((best, row) => {
    const score = (item: BasicAttributes) => Object.keys(current).filter(name => current[name] === item[name]).length;
    return !best || score(row) > score(best) ? row : best;
  }, undefined);
  return selected ? { ...selected } : current;
}
