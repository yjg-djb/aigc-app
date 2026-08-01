import { useEffect } from "react";

import type { ProductItem } from "../domain/catalog";
import { useCreationDetailReadModel } from "../hooks/useCreationDetailReadModel";
import { useOrderDetailReadModel } from "../hooks/useOrderDetailReadModel";
import { usePublicContentDetailReadModel } from "../hooks/usePublicContentDetailReadModel";
import { findProductByResourceId } from "../navigation/productRoute";
import type { AppRoute } from "../navigation/routes";
import { CreationRouteGate } from "./CreationRouteGate";
import { OrderRouteGate } from "./OrderRouteGate";
import { ProductRouteGate } from "./ProductRouteGate";
import { PublicContentRouteGate } from "./PublicContentRouteGate";

type ResourceRouteBoundaryProps = {
  catalogLoading: boolean;
  catalogProducts: readonly ProductItem[];
  catalogUnavailable: boolean;
  identityScope: string | null;
  onBackCreation: () => void;
  onBackOrder: () => void;
  onBackProduct: () => void;
  onRefreshCatalog: () => Promise<void>;
  privateReadsEnabled: boolean;
  replaceRoute: (route: AppRoute) => void;
  route: AppRoute | null;
};

function privateGateStatus(status: "idle" | "loading" | "ready" | "not_found" | "unavailable") {
  if (status === "not_found" || status === "unavailable") return status;
  return "loading" as const;
}

export function ResourceRouteBoundary({
  catalogLoading,
  catalogProducts,
  catalogUnavailable,
  identityScope,
  onBackCreation,
  onBackOrder,
  onBackProduct,
  onRefreshCatalog,
  privateReadsEnabled,
  replaceRoute,
  route,
}: ResourceRouteBoundaryProps) {
  const orderResourceId = route?.view === "orderDetailLookup"
    ? route.data.resourceId
    : null;
  const orderDetail = useOrderDetailReadModel({
    catalogProducts,
    enabled: privateReadsEnabled && !catalogLoading,
    identityScope,
    resourceId: orderResourceId,
  });
  const creationResourceId = route?.view === "creationDetailLookup"
    ? route.data.resourceId
    : null;
  const creationDetail = useCreationDetailReadModel({
    enabled: privateReadsEnabled,
    identityScope,
    resourceId: creationResourceId,
  });
  const publicContentResourceId=route?.view === "contentDetailLookup" ? route.data.resourceId : null;
  const publicContentDetail=usePublicContentDetailReadModel({
    commentId:route?.view === "contentDetailLookup" ? route.data.commentId : null,
    enabled:!catalogLoading,
    products:[...catalogProducts],
    resourceId:publicContentResourceId,
  });

  useEffect(() => {
    if (route?.view !== "productDetailLookup" || catalogLoading) return;
    const product = findProductByResourceId(catalogProducts, route.data.resourceId);
    if (product) replaceRoute({ view: "productDetail", data: product });
  }, [catalogLoading, catalogProducts, replaceRoute, route]);

  useEffect(() => {
    if (route?.view !== "orderDetailLookup" || !orderDetail.order) return;
    replaceRoute({ view: "orderDetail", data: orderDetail.order });
  }, [orderDetail.order, replaceRoute, route]);

  useEffect(() => {
    if (route?.view !== "creationDetailLookup" || !creationDetail.creation) return;
    replaceRoute({ view: "createdProduct", data: creationDetail.creation });
  }, [creationDetail.creation, replaceRoute, route]);

  useEffect(()=>{
    if (route?.view !== "contentDetailLookup" || !publicContentDetail.item) return;
    replaceRoute({ view:"contentDetail",data:publicContentDetail.item });
  },[publicContentDetail.item,replaceRoute,route]);

  if (route?.view === "productDetailLookup") {
    return (
      <ProductRouteGate
        loading={catalogLoading}
        unavailable={catalogUnavailable}
        onBack={onBackProduct}
        onRetry={onRefreshCatalog}
      />
    );
  }
  if (route?.view === "orderDetailLookup") {
    return (
      <OrderRouteGate
        status={privateGateStatus(orderDetail.status)}
        onBack={onBackOrder}
        onRetry={orderDetail.refresh}
      />
    );
  }
  if (route?.view === "creationDetailLookup") {
    return (
      <CreationRouteGate
        status={privateGateStatus(creationDetail.status)}
        onBack={onBackCreation}
        onRetry={creationDetail.refresh}
      />
    );
  }
  if (route?.view === "contentDetailLookup") {
    return <PublicContentRouteGate status={privateGateStatus(publicContentDetail.status)} onBack={onBackProduct} onRetry={publicContentDetail.refresh}/>;
  }
  return null;
}
