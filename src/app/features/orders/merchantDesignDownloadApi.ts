import type { ApiRequestScope } from "../../services/httpClient";
import { requestPrivateImage } from "../../services/privateImageRequest";

export async function readMerchantDesign(itemId: string, scope: ApiRequestScope, signal: AbortSignal) {
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/u.test(itemId)) throw Error("订单商品编号无效，请重新读取订单。");
  const result = await requestPrivateImage(`/api/merchant/order-items/${itemId}/design-content`, scope, signal);
  return { ...result, filename: `order-design-${itemId}.${result.extension}` };
}

export function saveMerchantDesign(result: Awaited<ReturnType<typeof readMerchantDesign>>) {
  const url = URL.createObjectURL(result.blob), anchor = document.createElement("a");
  try {
    anchor.href = url; anchor.download = result.filename;
    document.body.append(anchor); anchor.click();
  } finally {
    anchor.remove();
    // Let the browser consume the click before releasing the in-memory URL.
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }
}
