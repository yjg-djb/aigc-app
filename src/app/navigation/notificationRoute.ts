import type { ProductItem } from "../domain/catalog";
import type { NotificationTarget } from "../services/api/types";
import { findProductByResourceId } from "./productRoute";
import type { AppRoute } from "./routes";

export function notificationTargetRoute(
  target:NotificationTarget,
  demoProducts?:readonly ProductItem[],
):AppRoute {
  if (target.type === "order") {
    return { view:"orderDetailLookup",data:{ resourceId:target.resource_id } };
  }
  if (target.type === "creation") {
    return { view:"creationDetailLookup",data:{ resourceId:target.resource_id } };
  }
  if (target.type === "content") {
    return {
      view:"contentDetailLookup",
      data:{ resourceId:target.resource_id,commentId:target.comment_id || null },
    };
  }

  const demoProduct=demoProducts
    ? findProductByResourceId(demoProducts,target.resource_id)
    : null;
  return demoProduct
    ? { view:"productDetail",data:demoProduct }
    : { view:"productDetailLookup",data:{ resourceId:target.resource_id } };
}
