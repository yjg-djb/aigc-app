import { useProductAttributes } from "./useProductAttributes.ts";
import { AttributePanel, type AttributePanelPreview } from "./CreatePanels.tsx";
import {
  formatEffectiveUnitPrice,
  matchedProductVariant,
  optionHasInStockVariant,
  selectProductAttribute,
  visibleBasicAttributes,
  type BasicAttributes,
  type ProductAttributes,
} from "./productAttributes.ts";
import { productAttributeCopy as copy } from "../../shared/messages/productAttributes.ts";
import { LOW_STOCK_URGENT_THRESHOLD, PUBLIC_STOCK_VISIBLE_MAX } from "../market/productVariantOptions.ts";

export type PreloadedProductAttributes = {
  readonly model: ProductAttributes | null;
  readonly error: string | null;
  readonly retry: () => void;
};

export function ProductAttributePanel({ productId, title, value, fallbackCoverUrl, preloaded, onChange, onClose }: {
  productId: string; title: string; value: BasicAttributes; fallbackCoverUrl?: string | null;
  preloaded?: PreloadedProductAttributes;
  onChange: (value: BasicAttributes) => void; onClose: () => void;
}) {
  const fetched = useProductAttributes(productId, !preloaded);
  const { model, error, retry } = preloaded ?? fetched;
  const visible = model ? visibleBasicAttributes(model, value) : {};
  const matched = matchedProductVariant(model, visible);

  let preview: AttributePanelPreview | undefined;
  if (model && (model.groups.length > 0 || (model.customGroups?.length ?? 0) > 0)) {
    const currency = model.currency ?? "CNY";
    const prices = (model.variantRecords ?? []).map(item => item.price).filter(price => Number.isFinite(price));
    const minPrice = prices.length ? Math.min(...prices) : undefined;
    const priceText = matched
      ? formatEffectiveUnitPrice(matched.price, currency, model.customizationRules)
      : minPrice !== undefined
        ? formatEffectiveUnitPrice(minPrice, currency, model.customizationRules, !prices.every(price => price === minPrice))
        : model.basePrice && Number.isFinite(model.basePrice) && model.basePrice > 0
          ? formatEffectiveUnitPrice(model.basePrice, currency, model.customizationRules)
          : undefined;
    const stockText = matched
      ? matched.salePaused
        ? "已暂停售卖"
        : matched.stock <= 0
          ? "暂时缺货"
          : matched.stock <= LOW_STOCK_URGENT_THRESHOLD
            ? `仅剩 ${matched.stock} 件`
            : matched.stock <= PUBLIC_STOCK_VISIBLE_MAX
              ? `库存 ${matched.stock} 件`
              : undefined
      : undefined;
    preview = {
      imageUrl: matched?.imageUrl ?? model.coverUrl ?? fallbackCoverUrl ?? null,
      name: matched?.name ?? title,
      priceText,
      stockText,
      outOfStock: matched ? (matched.salePaused === true || matched.stock <= 0) : false,
      verifiedByStore: model.verifiedByStore,
    };
  }

  return <AttributePanel
    title={title}
    value={visible}
    groups={model ? model.groups : []}
    customGroups={model ? (model.customGroups ?? []) : []}
    preview={preview}
    hint={model?.groups.length ? copy.hint : undefined}
    status={error ?? (!model ? copy.loading : undefined)}
    onRetry={error ? retry : undefined}
    isOptionOutOfStock={model ? (key, option) => !optionHasInStockVariant(model, key, option) : undefined}
    onChange={(key, option) => { if (model) onChange(selectProductAttribute(model, value, key, option)); }}
    onClose={onClose}
  />;
}
