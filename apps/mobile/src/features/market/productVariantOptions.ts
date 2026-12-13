import type { PublicProductVariant } from "../../shared/catalog/publicCatalogTypes";
import { productVariantCopy as copy } from "../../shared/messages/productVariants.zh-CN";

export type VariantChoices = Readonly<Record<string, string>>;
export type VariantAxis = { key: string; label: string; values: readonly string[] };
export type VariantOptions = { axes: readonly VariantAxis[]; primaryKey: string | null; variants: readonly PublicProductVariant[] };
const labels: Record<string, string> = { color: copy.color, colour: copy.color, size: copy.size, model: copy.model, material: copy.material, length: copy.length, style: copy.style };
const visual = ["color", "colour", "颜色", "配色", "model", "型号", "适配型号", "style", "款式"];
const secondaryVisual = ["material", "材质", "面料", "材质成分", "成色", "finish", "表面工艺"];
const rank = (key: string) => { const index = visual.indexOf(key.toLowerCase()); return index < 0 ? 100 : index; };
const secondaryRank = (key: string) => { const index = secondaryVisual.indexOf(key.toLowerCase()); return index < 0 ? 100 : index; };

export const LOW_STOCK_URGENT_THRESHOLD = 10;
export const PUBLIC_STOCK_VISIBLE_MAX = 99;

export type VariantStockHint =
  | { readonly tone: "urgent"; readonly count: number }
  | { readonly tone: "normal"; readonly count: number }
  | null;

export function isVariantBuyable(variant: PublicProductVariant): boolean {
  return variant.salePaused !== true && variant.stock > 0;
}

/** E-commerce stock display: 1..10 urgent red ("仅剩 X 件"), 11..99 muted ("库存 X 件"), >=100 hidden. */
export function variantStockHint(variant: PublicProductVariant | null): VariantStockHint {
  if (!variant || !isVariantBuyable(variant)) return null;
  if (variant.stock <= LOW_STOCK_URGENT_THRESHOLD) return { tone: "urgent", count: variant.stock };
  if (variant.stock <= PUBLIC_STOCK_VISIBLE_MAX) return { tone: "normal", count: variant.stock };
  return null;
}

/** Hide paused SKUs from consumers completely; active out-of-stock SKUs stay visible as sold-out. */
export function visibleBuyerVariants(variants: readonly PublicProductVariant[]): readonly PublicProductVariant[] {
  return variants.filter(variant => variant.salePaused !== true);
}

/** Group only explicit, consistent attributes. Ambiguous or heterogeneous SKUs stay individually selectable. */
export function buildVariantOptions(variants: readonly PublicProductVariant[]): VariantOptions {
  const visible = visibleBuyerVariants(variants);
  const rawKeys = Object.keys(visible[0]?.attributes ?? {});
  const hasPrimaryVisual = rawKeys.some(key => rank(key) < 100);
  const keys = [...rawKeys].sort((a, b) => hasPrimaryVisual ? rank(a) - rank(b) : secondaryRank(a) - secondaryRank(b));
  const combinations = visible.map(v => JSON.stringify(keys.map(key => v.attributes[key])));
  const uniform = keys.length > 0 && visible.every(v => Object.keys(v.attributes).length === keys.length && keys.every(key => typeof v.attributes[key] === "string" && v.attributes[key].trim()))
    && new Set(combinations).size === visible.length;
  const axes = uniform ? keys.map(key => ({ key, label: Object.hasOwn(labels, key.toLowerCase()) ? labels[key.toLowerCase()]! : key, values: orderedValues([...new Set(visible.map(v => v.attributes[key]!))]) })) : [];
  return { axes, primaryKey: axes.find(axis => rank(axis.key) < 100)?.key ?? axes.find(axis => secondaryRank(axis.key) < 100)?.key ?? null, variants: visible };
}
const SIZE_ORDER = ["XXXS", "XXS", "XS", "S", "M", "L", "XL", "XXL", "2XL", "XXXL", "3XL", "4XL", "5XL"];
/** Sizes read small to large (S, M, L, XL) and plain numbers ascending; any other set keeps the seller's order. */
export function orderedValues(values: readonly string[]): string[] {
  const size = (value: string) => SIZE_ORDER.indexOf(value.trim().toUpperCase());
  if (values.length > 1 && values.every(value => size(value) >= 0)) return [...values].sort((a, b) => size(a) - size(b));
  if (values.length > 1 && values.every(value => /^\d+(\.\d+)?$/u.test(value.trim()))) return [...values].sort((a, b) => Number(a) - Number(b));
  return [...values];
}
/** An attribute with exactly one value that can still be bought is chosen up front; nothing with a real choice is. */
export function singleValueChoices(model: VariantOptions): VariantChoices {
  const choices: Record<string, string> = {};
  for (const axis of model.axes) if (axis.values.length === 1 && attributeAvailable(model, choices, axis.key, axis.values[0]!)) choices[axis.key] = axis.values[0]!;
  return choices;
}
export function matchingVariants(model: VariantOptions, choices: VariantChoices) {
  return model.variants.filter(v => Object.entries(choices).every(([key, value]) => v.attributes[key] === value));
}
export function exactVariant(model: VariantOptions, choices: VariantChoices) {
  if (!model.axes.length || model.axes.some(axis => !Object.hasOwn(choices, axis.key))) return null;
  const matches = matchingVariants(model, choices);
  return matches.length === 1 && isVariantBuyable(matches[0]!) ? matches[0]! : null;
}
export function chooseAttribute(model: VariantOptions, current: VariantChoices, key: string, value: string): VariantChoices {
  if (!model.axes.some(axis => axis.key === key && axis.values.includes(value))) return current;
  const next: Record<string, string> = { [key]: value };
  // Preserve explicit compatible choices; never choose a size on the user's behalf.
  for (const axis of model.axes) if (axis.key !== key && current[axis.key] !== undefined) {
    const candidate = { ...next, [axis.key]: current[axis.key]! };
    if (matchingVariants(model, candidate).some(isVariantBuyable)) next[axis.key] = current[axis.key]!;
  }
  return next;
}
export function attributeAvailable(model: VariantOptions, choices: VariantChoices, key: string, value: string) {
  // Earlier groups constrain later ones. Later choices must not trap the user in
  // a combination that can only be changed by changing two attributes at once.
  const position = model.axes.findIndex(axis => axis.key === key);
  if (position < 0) return false;
  const earlier = new Set(model.axes.slice(0, position).map(axis => axis.key));
  const rest = Object.fromEntries(Object.entries(choices).filter(([name]) => earlier.has(name)));
  return matchingVariants(model, { ...rest, [key]: value }).some(isVariantBuyable);
}
export type VariantPreview = { id: string; label: string; imageUrl: string | null; available: boolean; variant?: PublicProductVariant };
export function variantPreviews(model: VariantOptions): readonly VariantPreview[] {
  const axis = model.axes.find(a => a.key === model.primaryKey);
  if (!axis) return model.variants.map(variant => ({ id: variant.id, label: variant.name, imageUrl: variant.imageUrl, available: isVariantBuyable(variant), variant }));
  return axis.values.map(value => {
    const rows = matchingVariants(model, { [axis.key]: value });
    return { id: value, label: value, imageUrl: rows.find(v => v.imageUrl)?.imageUrl ?? null, available: rows.some(isVariantBuyable) };
  });
}
