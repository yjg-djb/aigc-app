import type { ApiAddress } from "../addresses/types";
import type { CartSnapshot } from "../cart/api";
import type { ProductItem } from "../catalog/viewModel";
import type { ApiOrder, CheckoutPreflight, CreateOrderCommand } from "./types";

const UUID=/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/iu;
const STORAGE_PREFIX="atelier.checkout.recovery.v1";

export type CheckoutAuthoritySnapshot={
  readonly address:ApiAddress;
  readonly cart:CartSnapshot;
  readonly command:CreateOrderCommand;
};

function sameAddress(address:ApiAddress,order:ApiOrder):boolean{return Boolean(order.addresses)&&order.addresses!.recipient===address.recipient&&order.addresses!.phone===address.phone&&(order.addresses!.province??"")===(address.province??"")&&(order.addresses!.city??"")===(address.city??"")&&(order.addresses!.district??"")===(address.district??"")&&order.addresses!.detail===address.detail;}
function lineKey(productId:string,variantId:string|null|undefined):string{return`${productId}:${variantId??"base"}`;}
function orderLines(order:ApiOrder):string[]{return order.order_items.map(line=>JSON.stringify([line.product_id,line.variant_id??null,line.quantity,line.price_version??null,line.unit_price,line.line_total])).sort();}

export function checkoutSessionBindingId(accountId:string):string{
  if(!UUID.test(accountId))throw new Error("账号会话标识无效，无法建立结算恢复边界");
  const storageKey=`${STORAGE_PREFIX}:${accountId.toLowerCase()}`;
  const existing=window.sessionStorage.getItem(storageKey);
  if(existing&&UUID.test(existing))return existing.toLowerCase();
  const created=crypto.randomUUID();
  window.sessionStorage.setItem(storageKey,created);
  return created;
}

export function createCheckoutAuthoritySnapshot(cart:CartSnapshot,address:ApiAddress,selected:readonly ProductItem[]):CheckoutAuthoritySnapshot{
  if(!cart.items.length)throw new Error("权威购物车为空，请返回购物车重新确认");
  const selectedIds=selected.map(item=>item.remoteCartId).filter((id):id is string=>Boolean(id));
  if(selectedIds.length!==selected.length||new Set(selectedIds).size!==selectedIds.length||selectedIds.length!==cart.items.length)throw new Error("结算必须使用当前完整的账号购物车，请返回购物车重新确认");
  const selectedById=new Map(selected.map(item=>[item.remoteCartId,item]));
  for(const line of cart.items){
    const item=selectedById.get(line.id);
    if(!item||item.remoteId!==line.product_id||(item.selectedVariant?.id??null)!==(line.variant_id??null)||(item.quantity??1)!==line.quantity)throw new Error("页面商品与权威购物车已经不同，请返回购物车刷新后重试");
    if(!line.products?.price_version||!UUID.test(line.products.price_version))throw new Error("商品价格版本暂不可用，请返回购物车刷新后重试");
  }
  return{address,cart,command:{addressId:address.id,expected_cart_version:cart.version,note:"",items:cart.items.map(line=>({product_id:line.product_id,variant_id:line.variant_id,quantity:line.quantity,expected_price_version:line.products!.price_version,customization:{...(line.customization??{})}}))}};
}

export function assertCheckoutPreflight(snapshot:CheckoutAuthoritySnapshot,preflight:CheckoutPreflight):void{
  if(!preflight.ready)throw new Error(preflight.lines.find(line=>line.status!=="ready")?.message||"结算预检未通过，请刷新购物车后重试");
  if(preflight.cart_version!==snapshot.cart.version||preflight.lines.length!==snapshot.command.items.length)throw new Error("结算预检回执与权威购物车版本不一致，已停止创建订单");
  for(const input of snapshot.command.items){const line=preflight.lines.find(candidate=>lineKey(candidate.product_id,candidate.variant_id)===lineKey(input.product_id,input.variant_id));if(!line||line.status!=="ready"||line.quantity!==input.quantity||line.price_version!==input.expected_price_version)throw new Error("结算预检行与权威购物车不一致，已停止创建订单");}
}

export function assertAuthoritativeCreatedOrder(snapshot:CheckoutAuthoritySnapshot,preflight:CheckoutPreflight,receipt:ApiOrder,authority:ApiOrder):void{
  const receiptMatches=receipt.id===authority.id&&receipt.updated_at===authority.updated_at&&receipt.status===authority.status&&receipt.payment_status===authority.payment_status;
  const amountsMatch=authority.currency===preflight.currency&&authority.subtotal===preflight.subtotal&&authority.shipping_fee===preflight.shipping_fee&&authority.total===preflight.total;
  const linesMatch=authority.order_items.length===snapshot.command.items.length&&snapshot.command.items.every(input=>authority.order_items.some(line=>line.product_id===input.product_id&&(line.variant_id??null)===(input.variant_id??null)&&line.quantity===input.quantity&&line.price_version===input.expected_price_version));
  if(!receiptMatches||authority.status!=="pending_payment"||authority.payment_status!=="unpaid"||!amountsMatch||!linesMatch||!sameAddress(snapshot.address,authority))throw new Error("订单回执与服务端权威重读不一致，当前结果尚未确认，请使用同一提交标识重试");
}

export function assertRecoveredCreatedOrder(receipt:ApiOrder,authority:ApiOrder):void{
  if(receipt.id!==authority.id||receipt.updated_at!==authority.updated_at||authority.status!=="pending_payment"||authority.payment_status!=="unpaid"||receipt.subtotal!==authority.subtotal||receipt.shipping_fee!==authority.shipping_fee||receipt.discount!==authority.discount||receipt.total!==authority.total||receipt.currency!==authority.currency||JSON.stringify(orderLines(receipt))!==JSON.stringify(orderLines(authority))||JSON.stringify(receipt.addresses??null)!==JSON.stringify(authority.addresses??null))throw new Error("恢复回执与服务端权威订单不一致，已保留同一提交标识");
}
