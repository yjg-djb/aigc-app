import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { DEMO_ORDERS, readDemoOrders } from "../../demo/fixtures/orders";
import { apiOrderSummaryToDisplayOrder, apiOrderToDisplayOrder, type DisplayOrder } from "../../utils/commerce";
import type { ProductItem } from "../catalog/viewModel";
import { useAccountState } from "../shared/useAccountState";
import { createOrder, getOrder, listOrders, preflightOrder } from "./api";

const EMPTY_ORDERS: DisplayOrder[] = [];

type OrdersOptions = {
  accountId: string | null;
  catalogLoading: boolean;
  cloudModeEnabled: boolean;
  hasCloudIdentity: boolean;
  onNotice: (message: string) => void;
  presentationDemo: boolean;
  products: ProductItem[];
};

type CheckoutInput = {
  addressId: string;
  fallbackOrder: DisplayOrder;
  idempotencyKey: string;
  items: ProductItem[];
  paymentMethod: "wechat" | "alipay";
};

export function useOrders({
  accountId,
  catalogLoading,
  cloudModeEnabled,
  hasCloudIdentity,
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

  const submitCheckout = async ({
    addressId,
    fallbackOrder,
    idempotencyKey,
    items: checkoutItems,
    paymentMethod,
  }: CheckoutInput): Promise<DisplayOrder | null> => {
    if (checkoutItems.some(item => item.cartIssue)) {
      onNotice("购物车中有失效规格或库存不足，请先处理");
      return null;
    }
    if (checkoutItems.some(item => item.variants?.length && !item.selectedVariant)) {
      onNotice("订单中有商品尚未选择规格，请返回商品详情选择");
      return null;
    }
    const remoteItems = checkoutItems.filter(item => item.remoteId);
    if (cloudModeEnabled) {
      if (!hasCloudIdentity) {
        onNotice("登录状态已失效，请重新登录后提交订单");
        return null;
      }
      if (remoteItems.length !== checkoutItems.length || remoteItems.length === 0) {
        onNotice("订单中包含尚未上架的演示商品，暂时无法提交");
        return null;
      }
      try {
        const checkoutLines = remoteItems.map(item => ({
          product_id: item.remoteId!,
          variant_id: item.selectedVariant?.id,
          quantity: item.quantity ?? 1,
          customization: {
            material:item.material,
            size:item.size,
            variant_name:item.selectedVariant?.name,
            ...(item.selectedVariant?.attributes || {}),
          },
        }));
        const preflight = await preflightOrder({ items:checkoutLines,addressId,note:"" });
        if (!preflight.ready) {
          const issue = preflight.lines.find(line => line.status !== "ready");
          throw new Error(issue?.message || "结算信息已经变化，请重新确认商品");
        }
        const created = await createOrder(
          {
            items: checkoutLines.map(line => ({
              ...line,
              expected_price_version:preflight.lines.find(checked => checked.product_id === line.product_id && (checked.variant_id || null) === (line.variant_id || null))?.price_version || undefined,
            })),
            addressId,
            note: `支付偏好：${paymentMethod === "wechat" ? "微信支付" : "支付宝"}`,
          },
          idempotencyKey,
        );
        const syncedOrder = apiOrderToDisplayOrder(created, products);
        setItems(current => [syncedOrder, ...current.filter(item => item.id !== syncedOrder.id)]);
        onNotice("订单已提交并同步，当前状态为待支付");
        return syncedOrder;
      } catch (caught) {
        onNotice(caught instanceof Error ? caught.message : "订单提交失败，请稍后重试");
        return null;
      }
    }

    if (!presentationDemo) {
      onNotice("当前环境未连接真实订单服务，无法提交订单");
      return null;
    }

    setItems(current => [fallbackOrder, ...current.filter(item => item.id !== fallbackOrder.id)]);
    onNotice("已创建本机演示订单");
    return fallbackOrder;
  };

  return { items, loadMoreOrders, openOrder, orderHasMore:Boolean(currentPage.nextCursor), orderPageBusy:currentPage.busy, orderPageError:currentPage.error, submitCheckout };
}
