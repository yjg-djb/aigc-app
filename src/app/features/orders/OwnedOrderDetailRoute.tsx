import { OrderDetailPage } from "../../components/OrderDetailPage";
import type { DisplayOrder } from "../../utils/commerce";
import type { ProductItem } from "../catalog/viewModel";
import { OrderDetailRouteState } from "./OrderDetailRouteState";
import { useOwnedOrderDetail } from "./useOwnedOrderDetail";

type Props={
  readonly accountId:string|null;
  readonly active:boolean;
  readonly cachedOrder:DisplayOrder|null;
  readonly cloudModeEnabled:boolean;
  readonly hasCloudIdentity:boolean;
  readonly onBack:()=>void;
  readonly onBuyAgain:(order:DisplayOrder)=>void;
  readonly onSupport:()=>void;
  readonly orders:readonly DisplayOrder[];
  readonly presentationDemo:boolean;
  readonly products:readonly ProductItem[];
  readonly routeId:string|null;
};

export function OwnedOrderDetailRoute({accountId,active,cachedOrder,cloudModeEnabled,hasCloudIdentity,onBack,onBuyAgain,onSupport,orders,presentationDemo,products,routeId}:Props){
  const controller=useOwnedOrderDetail({accountId,active,cachedOrder,cloudModeEnabled,hasCloudIdentity,orders,presentationDemo,products,routeId});
  if(!active)return null;
  if(controller.status==="ready"&&controller.order)return <OrderDetailPage accountId={accountId} order={controller.order} onBack={onBack} onBuyAgain={()=>onBuyAgain(controller.order!)} onSupport={onSupport}/>;
  if(controller.status==="idle"||controller.status==="ready")return null;
  return <OrderDetailRouteState status={controller.status} error={controller.error} onRetry={controller.retry} onBack={onBack}/>;
}
