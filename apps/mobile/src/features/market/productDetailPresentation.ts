import type { PublicProductDetailPageView } from "./publicProductReviewPagination";
import { productDetailCopy as copy } from "../../shared/messages/productDetail.zh-CN";
import { formatMoney, formatMoneyMinor } from "../../shared/commerce/money.ts";

// Old catalog seed annotations are operational copy, not product attributes.
// Keep the server's prices, stock and fulfillment metadata unchanged.
const operationalCopy = /体验商品|测试(?:商品|流程|数据|价格)|流程测试|不(?:实际配送|提供真实发货)|无真实商品/u;
const placeholderParam = /^(?:可选材质|多规格|待补充|待确认|暂无)$/u;
function customerCopy(value: string | null | undefined): string {
  return (value ?? "").split(/【体验商品】|\[体验商品\]/u)[0]!.split(/\n|(?<=[。！？])/u)
    .filter(sentence => !operationalCopy.test(sentence)).join("").trim();
}
function metadataParam(metadata: Readonly<Record<string, unknown>> | undefined, key: "material" | "size"): string | null {
  const raw = metadata?.[key];
  if (typeof raw !== "string") return null;
  const cleaned = customerCopy(raw);
  return cleaned && !placeholderParam.test(cleaned) ? cleaned : null;
}

type ProductSummary = {
  product: Pick<PublicProductDetailPageView["product"], "description"> &
    Partial<Pick<PublicProductDetailPageView["product"], "metadata" | "customizable" | "customizationRules" | "currency">>;
  commerce: Pick<PublicProductDetailPageView["commerce"], "deliveryDays" | "shipping" | "afterSalesSummary">;
};
export function productDetailPresentation(detail: ProductSummary) {
  const { deliveryDays, shipping, afterSalesSummary } = detail.commerce;
  const services: { label: string; value: string }[] = [];
  if (deliveryDays.maximum > 0) services.push({ label: copy.delivery, value: copy.deliveryDays(deliveryDays.minimum, deliveryDays.maximum) });
  if (shipping.method.trim() && !operationalCopy.test(shipping.method)) {
    const fee = shipping.fee > 0 ? copy.shippingFee(formatMoney(shipping.fee)) : copy.freeShipping;
    services.push({ label: copy.shipping, value: [shipping.method, fee].filter(Boolean).join(" · ") });
  }
  const afterSales = customerCopy(afterSalesSummary);
  if (afterSales) services.push({ label: copy.service, value: afterSales });
  const material = metadataParam(detail.product.metadata, "material");
  const sizeReference = metadataParam(detail.product.metadata, "size");
  const rules = detail.product.customizable !== false ? detail.product.customizationRules : null;
  const customizationAllowed = Boolean(rules && rules.mode !== "disabled");
  const customizationFee = customizationAllowed && rules
    ? rules.mode === "fixed" && rules.feeMinor > 0
      ? copy.customizationFeeFixed(formatMoneyMinor(rules.feeMinor, detail.product.currency ?? "CNY"))
      : rules.mode === "realtime"
        ? copy.customizationFeeRealtime
        : null
    : null;
  const customizationScope = customizationAllowed && rules ? (customerCopy(rules.scope) || null) : null;
  return {
    description: customerCopy(detail.product.description),
    services,
    delivery: services.find(row => row.label === copy.delivery)?.value ?? null,
    shipping: services.find(row => row.label === copy.shipping)?.value ?? null,
    service: afterSales || null,
    material,
    sizeReference,
    customizationFee,
    customizationScope,
  };
}
