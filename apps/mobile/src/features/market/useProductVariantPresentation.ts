import { useLayoutEffect, useState } from "react";
import type { PublicProductVariant } from "../../shared/catalog/publicCatalogTypes";
import { buildVariantOptions, chooseAttribute, exactVariant, isVariantBuyable, matchingVariants, singleValueChoices, variantPreviews, type VariantChoices, type VariantPreview } from "./productVariantOptions";

export function useProductVariantPresentation(variants: readonly PublicProductVariant[], selected: PublicProductVariant | null,
  onSelect: (variant: PublicProductVariant | null) => void, locked: boolean) {
  const model = buildVariantOptions(variants);
  const [choices, setChoices] = useState<VariantChoices>(() => selected?.attributes ?? singleValueChoices(model));
  // When every attribute has a single buyable value, that one product is the selection.
  useLayoutEffect(() => {
    if (selected || locked) return;
    const only = exactVariant(model, choices);
    if (only) onSelect(only);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- once, for the initial single-value choices.
  }, []);
  const [previewId, setPreviewId] = useState<string | null>(null);
  const previews = variantPreviews(model);
  const current = Object.fromEntries(Object.entries(choices).filter(([key, value]) => model.axes.some(axis => axis.key === key && axis.values.includes(value))));
  const choose = (key: string, value: string) => {
    if (locked) return;
    const next = chooseAttribute(model, current, key, value);
    setChoices(next); setPreviewId(null); onSelect(exactVariant(model, next));
  };
  const chooseVariant = (variant: PublicProductVariant) => {
    if (locked) return;
    setChoices(variant.attributes); setPreviewId(variant.id); onSelect(isVariantBuyable(variant) ? variant : null);
  };
  const preview = (item: VariantPreview) => { if (item.variant) chooseVariant(item.variant); else if (model.primaryKey) choose(model.primaryKey, item.id); };
  const explicit = previews.find(item => item.id === previewId);
  const candidates = matchingVariants(model, current);
  const hasPreview = Boolean(explicit || selected || (model.primaryKey && Object.hasOwn(current, model.primaryKey)));
  const imageUrl = explicit ? explicit.imageUrl : selected?.imageUrl ?? candidates.find(v => v.imageUrl)?.imageUrl ?? null;
  const label = explicit?.label ?? Object.values(current).join(" · ");
  const remaining = model.axes.filter(axis => current[axis.key] === undefined).map(axis => axis.label);
  const candidatePrices = (() => {
    if (selected || explicit?.variant || Object.keys(current).length === 0 || candidates.length === 0) return [];
    const buyable = candidates.filter(isVariantBuyable);
    return (buyable.length > 0 ? buyable : candidates).map(variant => variant.price).filter(Number.isFinite);
  })();
  const previewPrice = selected?.price ?? explicit?.variant?.price ?? (candidatePrices.length > 0 ? Math.min(...candidatePrices) : undefined);
  const previewPriceIsRange = candidatePrices.length > 1 && Math.min(...candidatePrices) !== Math.max(...candidatePrices);
  return { model, choices: current, remaining, previews, choose, chooseVariant, preview, hasPreview, imageUrl, label,
    previewPrice, previewPriceIsRange,
    previewKey: model.primaryKey ? current[model.primaryKey] ?? null : previewId ?? selected?.id ?? null };
}
