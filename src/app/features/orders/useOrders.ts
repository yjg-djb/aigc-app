import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { DEMO_ORDERS, readDemoOrders } from "../../demo/fixtures/orders";
import { apiOrderSummaryToDisplayOrder, apiOrderToDisplayOrder, type DisplayOrder } from "../../utils/commerce";
import type { ProductItem } from "../catalog/viewModel";
import { useAccountState } from "../shared/useAccountState";
import { getOrder, listOrders } from "./api";
import { useCheckoutSubmission } from "./useCheckoutSubmission";

const EMPTY_ORDERS: DisplayOrder[] = [];

type OrdersOptions = {
  accountId: string | null;
  catalogLoading: boolean;
  cloudModeEnabled: boolean;
  hasCloudIdentity: boolean;
  onCheckoutCommitted: () => Promise<void> | void;
  onNotice: (message: string) => void;
  presentationDemo: boolean;
  products: ProductItem[];
};

export function useOrders({
  accountId,
  catalogLoading,
  cloudModeEnabled,
  hasCloudIdentity,
  onCheckoutCommitted,
  onNotice,
  presentationDemo,
  products,
}: OrdersOptions) {
  const accountKey = presentationDemo ? "demo" : accountId ?? "anonymous";
  const [items, setItems] = useAccountState(
    accountKey,
    () => presentationDemo ? readDemoOrders() : EMPTY_ORDERS,
    EMPTY_ORDERS,
  );
  const activeAccountKey = useRef(accountKey);
  const [orderPage,setOrderPage]=useState<{accountKey:string;nextCursor:string|null;busy:boolean;error:string|null}>({accountKey:"",nextCursor:null,busy:false,error:null});
  const currentPage=useMemo(()=>orderPage.accountKey===accountKey?orderPage:{accountKey,nextCursor:null,busy:false,error:null},[accountKey,orderPage]);
  const {submitCheckout}=useCheckoutSubmission({accountId,catalogLoading,cloudModeEnabled,hasCloudIdentity,onAuthorityRefresh:onCheckoutCommitted,onNotice,presentationDemo,products,setItems});

  useEffect(()=>{activeAccountKey.current=accountKey;},[accountKey]);

  useEffect(() => {
    if (presentationDemo) window.localStorage.setItem("atelier.demo.orders", JSON.stringify(items));
  }, [items, presentationDemo]);

  useEffect(() => {
    if (!cloudModeEnabled || !hasCloudIdentity || catalogLoading) return;
    let active = true;
    listOrders({limit:20})
      .then(page => {
        if (!active) return;
        const cloudOrders = page.items.map(apiOrderSummaryToDisplayOrder);
        setItems(presentationDemo
          ? [
              ...cloudOrders,
              ...DEMO_ORDERS.filter(demoOrder => !cloudOrders.some(order => order.id === demoOrder.id)),
            ]
          : cloudOrders);
        setOrderPage({accountKey,nextCursor:page.next_cursor,busy:false,error:null});
      })
      .catch((caught:unknown) => {
        if (active) {
          const message=caught instanceof Error?caught.message:"账号订单加载失败，请稍后重试";
          setOrderPage({accountKey,nextCursor:null,busy:false,error:message});
          onNotice(message);
        }
      });
    return () => { active = false; };
  }, [accountKey, catalogLoading, cloudModeEnabled, hasCloudIdentity, onNotice, presentationDemo, setItems]);

  const loadMoreOrders=useCallback(async()=>{
    if(!cloudModeEnabled||!hasCloudIdentity||!currentPage.nextCursor||currentPage.busy)return;
    const expectedAccountKey=accountKey,cursor=currentPage.nextCursor;
    setOrderPage({...currentPage,busy:true,error:null});
    try{
      const page=await listOrders({cursor,limit:20});
      if(activeAccountKey.current!==expectedAccountKey)return;
      const additions=page.items.map(apiOrderSummaryToDisplayOrder);
      setItems(current=>{const known=new Set(current.map(item=>item.remoteId??item.id));return[...current,...additions.filter(item=>!known.has(item.remoteId??item.id))];});
      setOrderPage({accountKey:expectedAccountKey,nextCursor:page.next_cursor,busy:false,error:null});
    }catch(caught){
      if(activeAccountKey.current===expectedAccountKey)setOrderPage({accountKey:expectedAccountKey,nextCursor:cursor,busy:false,error:caught instanceof Error?caught.message:"更多订单读取失败"});
    }
  },[accountKey,cloudModeEnabled,currentPage,hasCloudIdentity,setItems]);

  const openOrder = async (summary: DisplayOrder): Promise<DisplayOrder | null> => {
    if (!cloudModeEnabled) return presentationDemo ? summary : null;
    if (!hasCloudIdentity || !summary.remoteId) {
      onNotice("订单详情需要有效账号会话，请重新登录后读取");
      return null;
    }
    const expectedAccountKey = accountKey;
    try {
      const detail = apiOrderToDisplayOrder(await getOrder(summary.remoteId), products);
      if (activeAccountKey.current !== expectedAccountKey) return null;
      return detail;
    } catch (caught) {
      if (activeAccountKey.current === expectedAccountKey) onNotice(caught instanceof Error ? caught.message : "订单详情读取失败，请稍后重试");
      return null;
    }
  };

  return { items, loadMoreOrders, openOrder, orderHasMore:Boolean(currentPage.nextCursor), orderPageBusy:currentPage.busy, orderPageError:currentPage.error, submitCheckout };
}
