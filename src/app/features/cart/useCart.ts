import { useCallback, useEffect, useMemo, useRef } from "react";
import { readStored } from "../../utils/localStorage";
import { productRequiresVariantSelection, type ProductItem } from "../catalog/viewModel";
import { useAccountState } from "../shared/useAccountState";
import { addCartItem, listCart, removeCartItem, updateCartItem } from "./api";
import { apiCartItemsToCartLines, cartLineKey } from "./mapper";
import type { CartLineState } from "./types";
import { withSelectedVariant } from "./viewModel";
import { recordConversionEvent } from "../../services/conversionFunnel";
import { clientRouteGroup } from "../../services/telemetry";

const EMPTY_CART_LINES: CartLineState[] = [];

function initialCartLines(): CartLineState[] {
  const stored = readStored<CartLineState[]>("atelier.demo.cartLines", []);
  const validStored = stored.filter(line => line && typeof line.productId === "number" && Number.isInteger(line.quantity) && line.quantity > 0);
  if (validStored.length) {
    return validStored.map(line => ({
      ...line,
      key: cartLineKey(line.productId, line.variantId),
      quantity: Math.min(line.quantity, 99),
    }));
  }
  const legacyIds = readStored<number[]>("atelier.demo.cart", [1, 8, 30, 20]);
  const legacyVariants = readStored<Record<number, string>>("atelier.demo.cartVariants", {});
  return legacyIds.map(productId => ({
    key: cartLineKey(productId, legacyVariants[productId]),
    productId,
    variantId: legacyVariants[productId],
    quantity: 1,
  }));
}

type CartOptions = {
  accountId: string | null;
  catalogLoading: boolean;
  cloudModeEnabled: boolean;
  hasCloudIdentity: boolean;
  onNotice: (message: string) => void;
  onRequireVariant: (item: ProductItem) => void;
  presentationDemo: boolean;
  products: ProductItem[];
};

export function useCart({
  accountId,
  catalogLoading,
  cloudModeEnabled,
  hasCloudIdentity,
  onNotice,
  onRequireVariant,
  presentationDemo,
  products,
}: CartOptions) {
  const accountKey = presentationDemo ? "demo" : accountId ?? "anonymous";
  const [lines, setLines] = useAccountState(
    accountKey,
    () => presentationDemo ? initialCartLines() : EMPTY_CART_LINES,
    EMPTY_CART_LINES,
  );
  const sessionRevision = useRef(0);
  const pendingIntents = useRef(new Map<string,string>());
  const busyLines = useRef(new Set<string>());

  useEffect(() => {
    sessionRevision.current += 1;
    pendingIntents.current.clear();
    busyLines.current.clear();
  }, [accountKey, cloudModeEnabled, hasCloudIdentity]);

  useEffect(() => {
    if (!presentationDemo) return;
    window.localStorage.setItem("atelier.demo.cartLines", JSON.stringify(lines));
    window.localStorage.setItem("atelier.demo.cart", JSON.stringify([...new Set(lines.map(line => line.productId))]));
  }, [lines, presentationDemo]);

  const refresh=useCallback(async()=>{
    if(!cloudModeEnabled||!hasCloudIdentity||catalogLoading)return;
    const revision=sessionRevision.current;
    try{
      const cart=await listCart();
      if(sessionRevision.current!==revision)return;
      const cloudLines=apiCartItemsToCartLines(cart,products);
      setLines(current=>presentationDemo?[...cloudLines,...current.filter(line=>!cloudLines.some(cloudLine=>cloudLine.key===line.key))]:cloudLines);
    }catch(caught){if(sessionRevision.current===revision){onNotice(caught instanceof Error?caught.message:"账号购物车加载失败，请稍后重试");throw caught;}}
  },[catalogLoading,cloudModeEnabled,hasCloudIdentity,onNotice,presentationDemo,products,setLines]);

  useEffect(()=>{void refresh().catch(()=>undefined);},[accountId,refresh]);

  const items = useMemo(() => lines
    .map<ProductItem | undefined>(line => {
      const product = products.find(item => item.id === line.productId);
      const variant = product?.variants?.find(item => item.id === line.variantId);
      const selected = product && variant ? withSelectedVariant(product, variant) : product;
      const cartIssue = line.variantId && !variant
        ? "variant_unavailable"
        : variant && line.quantity > variant.stock ? "stock_shortage" : undefined;
      return selected ? {
        ...selected,
        cartLineId: line.key,
        remoteCartId: line.remoteCartId,
        quantity: line.quantity,
        cartIssue,
      } : undefined;
    })
    .filter((item): item is ProductItem => Boolean(item)), [lines, products]);

  const productIds = useMemo(() => [...new Set(lines.map(line => line.productId))], [lines]);

  const add = async (item: ProductItem) => {
    const variant = item.selectedVariant;
    if (productRequiresVariantSelection(item) && !variant) {
      onNotice("请先选择颜色、尺码等商品规格");
      onRequireVariant(item);
      return;
    }
    if (variant && variant.stock <= 0) {
      onNotice("当前规格暂时缺货");
      return;
    }
    const key = cartLineKey(item.id, variant?.id);
    if (lines.some(line => line.key === key)) {
      onNotice("该规格已在购物车中，可在购物车调整数量");
      return;
    }
    const line: CartLineState = { key, productId:item.id, variantId:variant?.id, quantity:1 };
    setLines(current => [line, ...current]);
    recordConversionEvent({name:"cart_item_added",route_group:clientRouteGroup(),source_group:"product_detail"});
    if (!item.remoteId || !cloudModeEnabled || !hasCloudIdentity) {
      onNotice("已加入购物车（仅保存在本机）");
      return;
    }
    if(busyLines.current.has(key)){onNotice("购物车状态正在确认，请稍候");return;}
    const intent=`add:${item.remoteId}:${variant?.id??"base"}:${JSON.stringify(variant?.attributes??{})}`,idempotencyKey=pendingIntents.current.get(intent)??crypto.randomUUID(),revision=sessionRevision.current;
    pendingIntents.current.set(intent,idempotencyKey);
    busyLines.current.add(key);
    try {
      const created = await addCartItem({
        productId: item.remoteId,
        variantId: variant?.id,
        quantity: 1,
        customization: variant?.attributes,
      },idempotencyKey);
      if(sessionRevision.current!==revision)return;
      pendingIntents.current.delete(intent);
      setLines(current => current.map(candidate => candidate.key === key ? { ...candidate, remoteCartId:created.id, remoteUpdatedAt:created.updated_at } : candidate));
      onNotice("已加入购物车并同步");
    } catch(caught) {
      if(sessionRevision.current!==revision)return;
      setLines(current => current.filter(candidate => candidate.key !== key));
      onNotice(caught instanceof Error?`${caught.message}，操作已撤销，可稍后重试`:"购物车同步失败，操作已撤销，请稍后重试");
    } finally {
      busyLines.current.delete(key);
    }
  };

  const remove = async (item: ProductItem) => {
    const key = item.cartLineId ?? cartLineKey(item.id, item.selectedVariant?.id);
    const previous = lines.find(line => line.key === key);
    if (!previous) return;
    if(previous.remoteCartId&&cloudModeEnabled&&hasCloudIdentity&&busyLines.current.has(key)){onNotice("购物车状态正在确认，请稍候");return;}
    setLines(current => current.filter(line => line.key !== key));
    if (!previous.remoteCartId || !cloudModeEnabled || !hasCloudIdentity) {
      onNotice("已移出购物车（仅保存在本机）");
      return;
    }
    const intent=`remove:${previous.remoteCartId}:${previous.remoteUpdatedAt??"missing"}`,idempotencyKey=pendingIntents.current.get(intent)??crypto.randomUUID(),revision=sessionRevision.current;
    pendingIntents.current.set(intent,idempotencyKey);
    busyLines.current.add(key);
    try {
      if (!previous.remoteUpdatedAt) throw new Error("购物车条目缺少服务端版本，请重新读取后再删除");
      await removeCartItem(previous.remoteCartId,previous.remoteUpdatedAt,idempotencyKey);
      if(sessionRevision.current!==revision)return;
      pendingIntents.current.delete(intent);
      onNotice("已移出购物车并同步");
    } catch(caught) {
      if(sessionRevision.current!==revision)return;
      setLines(current => current.some(line => line.key === key) ? current : [previous, ...current]);
      onNotice(caught instanceof Error?`${caught.message}，操作已撤销，可稍后重试`:"购物车同步失败，操作已撤销，请稍后重试");
    } finally {
      busyLines.current.delete(key);
    }
  };

  const updateQuantity = async (item: ProductItem, requestedQuantity: number) => {
    const key = item.cartLineId ?? cartLineKey(item.id, item.selectedVariant?.id);
    const previous = lines.find(line => line.key === key);
    if (!previous) return;
    const maxQuantity = Math.min(item.selectedVariant?.stock ?? 99, 99);
    const quantity = Math.max(1, Math.min(requestedQuantity, maxQuantity));
    if (quantity === previous.quantity) return;
    if(item.remoteId&&cloudModeEnabled&&hasCloudIdentity&&busyLines.current.has(key)){onNotice("购物车状态正在确认，请稍候");return;}
    setLines(current => current.map(line => line.key === key ? { ...line, quantity } : line));
    if (!item.remoteId || !cloudModeEnabled || !hasCloudIdentity) return;
    const intent=`quantity:${previous.remoteCartId??item.remoteId}:${previous.remoteUpdatedAt??"new"}:${quantity}:${JSON.stringify(item.selectedVariant?.attributes??{})}`,idempotencyKey=pendingIntents.current.get(intent)??crypto.randomUUID(),revision=sessionRevision.current;
    pendingIntents.current.set(intent,idempotencyKey);
    busyLines.current.add(key);
    try {
      let updated;
      if (previous.remoteCartId) {
        if (!previous.remoteUpdatedAt) throw new Error("购物车条目缺少服务端版本，请重新读取后再修改");
        updated = await updateCartItem(previous.remoteCartId,{quantity,customization:item.selectedVariant?.attributes},previous.remoteUpdatedAt,idempotencyKey);
      } else {
        updated = await addCartItem({
            productId:item.remoteId,
            variantId:item.selectedVariant?.id,
            quantity,
            customization:item.selectedVariant?.attributes,
          },idempotencyKey);
      }
      if(sessionRevision.current!==revision)return;
      pendingIntents.current.delete(intent);
      setLines(current => current.map(line => line.key === key ? { ...line, remoteCartId:updated.id, remoteUpdatedAt:updated.updated_at } : line));
    } catch (caught) {
      if(sessionRevision.current!==revision)return;
      setLines(current => current.map(line => line.key === key ? previous : line));
      onNotice(caught instanceof Error ? caught.message : "数量更新失败，已恢复原数量");
    } finally {
      busyLines.current.delete(key);
    }
  };

  const removePurchased = (purchasedItems: ProductItem[]) => {
    const purchasedKeys = new Set(purchasedItems.map(item => item.cartLineId ?? cartLineKey(item.id, item.selectedVariant?.id)));
    setLines(current => current.filter(line => !purchasedKeys.has(line.key)));
  };

  return { lines, items, productIds, add, remove, updateQuantity, removePurchased, refresh };
}
