import type {
  ProductVariantGenerationAxis,
} from "../services/api";

export type ProductVariantAxisDraft = {
  key: string;
  label: string;
  valuesText: string;
};

export function splitVariantAxisValues(value: string) {
  return Array.from(new Set(
    value
      .split(/[\n,，、]/)
      .map(item => item.trim())
      .filter(Boolean),
  ));
}

export function normalizeVariantAxes(
  drafts: ProductVariantAxisDraft[],
): ProductVariantGenerationAxis[] {
  return drafts
    .map(axis => ({
      key:axis.key.trim(),
      label:axis.label.trim(),
      values:splitVariantAxisValues(axis.valuesText),
    }))
    .filter(axis => axis.key && axis.label && axis.values.length);
}

export function countVariantCombinations(drafts: ProductVariantAxisDraft[]) {
  const axes = normalizeVariantAxes(drafts);
  if (!axes.length) return 0;
  return axes.reduce((count, axis) => count * axis.values.length, 1);
}

export function previewVariantCombinationNames(
  drafts: ProductVariantAxisDraft[],
  limit = 6,
) {
  const axes = normalizeVariantAxes(drafts);
  if (!axes.length) return [];
  let names = [""];
  for (const axis of axes) {
    names = names.flatMap(prefix => axis.values.map(value => prefix ? `${prefix} / ${value}` : value));
    if (names.length > 100) break;
  }
  return names.slice(0, limit);
}
