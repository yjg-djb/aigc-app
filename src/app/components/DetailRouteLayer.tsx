import { lazy } from "react";

import { AsyncPageBoundary } from "./AsyncPageBoundary";
import { CREATOR_IMGS } from "../domain/content";
import { PRODUCTS, type ProductItem } from "../domain/catalog";
import { getMarketMeta } from "../domain/marketplaceMeta";
import type { MainTab, AppRoute } from "../navigation/routes";
import {
  ContentDetailView,
  CreatedProductView,
  CreatorDetailView,
} from "../pages/ContentDetailPages";
import { resolveReorderItems } from "../selectors/orderReorder";
import type { ApiAddress, CheckoutPreflight } from "../services/api";
import type { DisplayOrder } from "../utils/commerce";

const CheckoutPage = lazy(() => import("./CheckoutPage").then(module => ({ default: module.CheckoutPage })));
const OrderDetailPage = lazy(() => import("./OrderDetailPage").then(module => ({ default: module.OrderDetailPage })));
const ProductDetailPage = lazy(() => import("./ProductDetailPage").then(module => ({ default: module.ProductDetailPage })));

type DetailRouteLayerProps = {
  addresses: ApiAddress[];
  cartIds: number[];
  catalogProducts: readonly ProductItem[];
  onAddToCart: (item: ProductItem) => void;
  onBack: () => void;
  onCheckout: (items: ProductItem[], source?: string) => void;
  onCompleteCheckout: (
    order: DisplayOrder,
    items: ProductItem[],
    addressId: string,
    paymentMethod: "wechat" | "alipay",
    idempotencyKey: string,
    preflight: CheckoutPreflight | null,
  ) => Promise<boolean>;
  onCreateAddress: (input: Omit<ApiAddress, "id">) => Promise<ApiAddress>;
  onDeleteAddress: (addressId: string) => Promise<void>;
  onUpdateAddress: (addressId: string, input: Omit<ApiAddress, "id">) => Promise<ApiAddress>;
  onCustomize: (item: ProductItem) => void;
  onNavigateTab: (tab: MainTab) => void;
  onProfileOrders: () => void;
  onPushRoute: (route: AppRoute) => void;
  onShowNotice: (message: string) => void;
  onToggleSave: (id: number) => void;
  route: AppRoute | null;
  savedIds: Set<number>;
};

export function DetailRouteLayer({
  addresses,
  cartIds,
  catalogProducts,
  onAddToCart,
  onBack,
  onCheckout,
  onCompleteCheckout,
  onCreateAddress,
  onDeleteAddress,
  onCustomize,
  onNavigateTab,
  onProfileOrders,
  onPushRoute,
  onShowNotice,
  onToggleSave,
  onUpdateAddress,
  route,
  savedIds,
}: DetailRouteLayerProps) {
  if (route?.view === "productDetail") {
    const meta = getMarketMeta(route.data);
    return (
      <AsyncPageBoundary
        loadingLabel="正在载入商品详情"
        onRecover={onBack}
        resetKey={`product:${route.data.id}`}
      >
        <ProductDetailPage
          key={route.data.id}
          item={route.data}
          customizable={meta.resource === "支持定制"}
          creationCount={Math.max(meta.customCount, route.data.remixes)}
          source={meta.source}
          creatorImage={CREATOR_IMGS[route.data.creator] ?? CREATOR_IMGS["Zhang Wei"]}
          onBack={onBack}
          onCustomize={item => onCustomize(item as ProductItem)}
          onAddToCart={item => onAddToCart(item as ProductItem)}
          onCheckout={items => onCheckout(items as ProductItem[], "product")}
          savedIds={savedIds}
          onToggleSave={onToggleSave}
        />
      </AsyncPageBoundary>
    );
  }
  if (route?.view === "createdProduct") {
    return (
      <CreatedProductView
        payload={route.data}
        onBack={onBack}
        onBuy={item => onCheckout([item], "created")}
        onStudio={() => onNavigateTab("studio")}
        onAddToCart={onAddToCart}
        inCart={cartIds.includes(route.data.item.id)}
      />
    );
  }
  if (route?.view === "contentDetail") {
    return (
      <ContentDetailView
        item={route.data}
        onBack={onBack}
        onProduct={item => onPushRoute({ view: "productDetail", data: item })}
        onCustomize={onCustomize}
        onBuy={item => onCheckout([item], "content")}
      />
    );
  }
  if (route?.view === "creatorDetail") {
    return (
      <CreatorDetailView
        item={route.data}
        onBack={onBack}
        onProduct={item => onPushRoute({ view: "productDetail", data: item })}
        onContent={item => onPushRoute({ view: "contentDetail", data: item })}
        onCustomize={onCustomize}
      />
    );
  }
  if (route?.view === "orderDetail") {
    const buyAgain = () => {
      const resolution = resolveReorderItems(route.data, catalogProducts);
      if (resolution.status === "unavailable") {
        onShowNotice("原订单商品已下架，请重新选择");
        onNavigateTab("market");
        return;
      }
      if (resolution.status === "partial") {
        onShowNotice("部分商品或规格已失效，已保留仍可购买的商品");
      } else if (resolution.status === "legacy") {
        onShowNotice("历史订单没有完整规格信息，请重新确认商品");
      }
      onCheckout(resolution.items, "reorder");
    };

    return (
      <AsyncPageBoundary
        loadingLabel="正在载入订单详情"
        onRecover={onProfileOrders}
        resetKey={`order:${route.data.id}`}
      >
        <OrderDetailPage
          order={route.data}
          onBack={onProfileOrders}
          onSupport={() => onShowNotice("在线客服已接入，请描述你的问题")}
          onShare={() => onShowNotice("订单分享链接已准备")}
          onBuyAgain={buyAgain}
        />
      </AsyncPageBoundary>
    );
  }
  if (route?.view === "checkout") {
    return (
      <AsyncPageBoundary
        loadingLabel="正在载入结算页面"
        onRecover={onBack}
        resetKey={`checkout:${route.data.items.map(item => item.id).join(",")}`}
      >
        <CheckoutPage
          payload={route.data}
          fallbackItem={PRODUCTS[0]}
          addresses={addresses}
          onBack={onBack}
          onDone={(order, addressId, paymentMethod, idempotencyKey, preflight) => (
            onCompleteCheckout(
              order,
              route.data.items,
              addressId,
              paymentMethod,
              idempotencyKey,
              preflight,
            )
          )}
          onCustomize={item => onCustomize(item as ProductItem)}
          onCreateAddress={onCreateAddress}
          onDeleteAddress={onDeleteAddress}
          onUpdateAddress={onUpdateAddress}
        />
      </AsyncPageBoundary>
    );
  }
  return null;
}
