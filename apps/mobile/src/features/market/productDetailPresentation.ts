import type { PublicProductDetailPageView } from "./publicProductReviewPagination";
import { productDetailCopy as copy } from "../../shared/messages/productDetail.zh-CN";
import { formatMoney } from "../../shared/commerce/money.ts";

// Old catalog seed annotations are operational copy, not product attributes.
// Keep the server's prices, stock and fulfillment metadata unchanged.
const operationalCopy = /体验商品|测试(?:商品|流程|数据|价格)|流程测试|不(?:实际配送|提供真实发货)|无真实商品/u;
function customerCopy(value: string | null | undefined): string {
  return (value ?? "").split(/【体验商品】|\[体验商品\]/u)[0]!.split(/\n|(?<=[。！？])/u)
    .filter(sentence => !operationalCopy.test(sentence)).join("").trim();
}

type ProductSummary = { product: Pick<PublicProductDetailPageView["product"], "description">;
  commerce: Pick<PublicProductDetailPageView["commerce"], "deliveryDays" | "shipping" | "afterSalesSummary"> };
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
  return {
    description: customerCopy(detail.product.description),
    services,
    delivery: services.find(row => row.label === copy.delivery)?.value ?? null,
    shipping: services.find(row => row.label === copy.shipping)?.value ?? null,
    service: afterSales || null,
  };
}
