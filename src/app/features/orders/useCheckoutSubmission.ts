import { useCallback, useEffect, useMemo, useRef, type Dispatch, type SetStateAction } from "react";

import { listCartSnapshot } from "../cart/api";
import { productRequiresVariantSelection, type ProductItem } from "../catalog/viewModel";
import { apiOrderToDisplayOrder, type DisplayOrder } from "../../utils/commerce";
import {
  assertAuthoritativeCreatedOrder,
  assertCheckoutPreflight,
  assertRecoveredCreatedOrder,
  checkoutSessionBindingId,
  createCheckoutAuthoritySnapshot,
} from "./checkoutAuthority";
import {
  commitOrderSubmissionIntent,
  consumeOrderSubmissionIntent,
  getCurrentOrderSubmissionIntent,
  getOrder,
  preflightOrder,
  prepareOrderSubmissionIntent,
} from "./api";

export type CheckoutSubmissionInput={
  readonly addressId:string;
  readonly fallbackOrder:DisplayOrder;
  readonly idempotencyKey:string;
  readonly items:readonly ProductItem[];
};

type Options={
  readonly accountId:string|null;
  readonly catalogLoading:boolean;
  readonly cloudModeEnabled:boolean;
  readonly hasCloudIdentity:boolean;
  readonly onAuthorityRefresh:()=>Promise<void>|void;
  readonly onNotice:(message:string)=>void;
  readonly presentationDemo:boolean;
  readonly products:readonly ProductItem[];
  readonly setItems:Dispatch<SetStateAction<DisplayOrder[]>>;
};

export function useCheckoutSubmission({accountId,catalogLoading,cloudModeEnabled,hasCloudIdentity,onAuthorityRefresh,onNotice,presentationDemo,products,setItems}:Options){
  const accountKey=presentationDemo?"demo":accountId??"anonymous";
  const revision=useRef(0);
  const recoveredBinding=useRef<string|null>(null);
  const recoveryInFlight=useRef<{readonly binding:string;readonly task:Promise<DisplayOrder|null>}|null>(null);
  useEffect(()=>{revision.current+=1;recoveredBinding.current=null;},[accountKey,cloudModeEnabled,hasCloudIdentity]);
  const sessionBindingId=useMemo(()=>cloudModeEnabled&&hasCloudIdentity&&accountId?checkoutSessionBindingId(accountId):null,[accountId,cloudModeEnabled,hasCloudIdentity]);

  const refreshAuthority=useCallback(async()=>{try{await onAuthorityRefresh();}catch(caught){onNotice(caught instanceof Error?`订单已确认，但购物车刷新失败：${caught.message}`:"订单已确认，但购物车刷新失败，请稍后重试");}},[onAuthorityRefresh,onNotice]);
  const publishOrder=useCallback((order:ReturnType<typeof apiOrderToDisplayOrder>)=>{setItems(current=>[order,...current.filter(item=>item.id!==order.id)]);},[setItems]);

  const recover=useCallback(async(binding:string,expectedRevision:number):Promise<DisplayOrder|null>=>{
    const intent=await getCurrentOrderSubmissionIntent(binding);
    if(revision.current!==expectedRevision||!intent)return null;
    if(intent.status==="expired"||intent.status==="failed"){
      await consumeOrderSubmissionIntent(intent.idempotency_key,binding);
      if(revision.current!==expectedRevision)return null;
      await refreshAuthority();
      onNotice(intent.status==="expired"?"上次未确认的结算提交已过期，请按最新购物车重新提交":"上次结算提交未完成，请按最新购物车重新提交");
      return null;
    }
    if(intent.status==="consumed")return null;
    const receipt=await commitOrderSubmissionIntent(intent.idempotency_key,binding);
    if(revision.current!==expectedRevision)return null;
    const authority=await getOrder(receipt.id);
    if(revision.current!==expectedRevision)return null;
    assertRecoveredCreatedOrder(receipt,authority);
    await consumeOrderSubmissionIntent(intent.idempotency_key,binding);
    if(revision.current!==expectedRevision)return null;
    const display=apiOrderToDisplayOrder(authority,[...products]);
    publishOrder(display);
    await refreshAuthority();
    onNotice("已从服务端恢复上次提交，订单仍为待支付且未支付");
    return display;
  },[onNotice,products,publishOrder,refreshAuthority]);

  const recoverCurrent=useCallback((binding:string,expectedRevision:number):Promise<DisplayOrder|null>=>{
    if(recoveryInFlight.current?.binding===binding)return recoveryInFlight.current.task;
    const task=recover(binding,expectedRevision).finally(()=>{if(recoveryInFlight.current?.task===task)recoveryInFlight.current=null;});
    recoveryInFlight.current={binding,task};
    return task;
  },[recover]);

  useEffect(()=>{
    if(!sessionBindingId||catalogLoading||recoveredBinding.current===sessionBindingId)return;
    recoveredBinding.current=sessionBindingId;
    const expectedRevision=revision.current;
    void recoverCurrent(sessionBindingId,expectedRevision).catch(caught=>{if(revision.current===expectedRevision)onNotice(caught instanceof Error?caught.message:"上次结算提交恢复失败，请稍后重试");});
  },[catalogLoading,onNotice,recoverCurrent,sessionBindingId]);

  const submitCheckout=useCallback(async({addressId,fallbackOrder,idempotencyKey,items}:CheckoutSubmissionInput):Promise<DisplayOrder|null>=>{
    if(items.some(item=>item.cartIssue)){onNotice("购物车中有失效规格或库存不足，请先处理");return null;}
    if(items.some(item=>productRequiresVariantSelection(item)&&!item.selectedVariant)){onNotice("订单中有商品尚未选择规格，请返回商品详情选择");return null;}
    if(!cloudModeEnabled){if(!presentationDemo){onNotice("当前环境未连接真实订单服务，无法提交订单");return null;}publishOrder(fallbackOrder);onNotice("已创建本机演示订单");return fallbackOrder;}
    if(!hasCloudIdentity||!sessionBindingId){onNotice("登录状态已失效，请重新登录后提交订单");return null;}
    const expectedRevision=revision.current;
    try{
      const recovered=await recoverCurrent(sessionBindingId,expectedRevision);
      if(recovered||revision.current!==expectedRevision)return recovered;
      const [cart,address]=await Promise.all([listCartSnapshot(),import("../addresses/api").then(module=>module.getAddress(addressId))]);
      if(revision.current!==expectedRevision)return null;
      const snapshot=createCheckoutAuthoritySnapshot(cart,address,items);
      const preflight=await preflightOrder(snapshot.command);
      if(revision.current!==expectedRevision)return null;
      assertCheckoutPreflight(snapshot,preflight);
      const prepared=await prepareOrderSubmissionIntent(snapshot.command,sessionBindingId,idempotencyKey);
      if(revision.current!==expectedRevision)return null;
      if(prepared.idempotency_key!==idempotencyKey||prepared.session_binding_id!==sessionBindingId||!["prepared","submitted","resolved"].includes(prepared.status))throw new Error("服务端结算恢复记录与当前提交不一致，已停止创建订单");
      const receipt=await commitOrderSubmissionIntent(idempotencyKey,sessionBindingId);
      if(revision.current!==expectedRevision)return null;
      const authority=await getOrder(receipt.id);
      if(revision.current!==expectedRevision)return null;
      assertAuthoritativeCreatedOrder(snapshot,preflight,receipt,authority);
      await consumeOrderSubmissionIntent(idempotencyKey,sessionBindingId);
      if(revision.current!==expectedRevision)return null;
      const display=apiOrderToDisplayOrder(authority,[...products]);
      publishOrder(display);
      await refreshAuthority();
      onNotice("订单已由服务端确认创建，当前仅为待支付且未支付");
      return display;
    }catch(caught){if(revision.current===expectedRevision)onNotice(caught instanceof Error?caught.message:"订单提交失败，请使用同一提交标识重试");return null;}
  },[cloudModeEnabled,hasCloudIdentity,onNotice,presentationDemo,products,publishOrder,recoverCurrent,refreshAuthority,sessionBindingId]);

  return{submitCheckout};
}
