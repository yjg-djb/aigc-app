import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { recordConversionEvent } from "../../services/conversionFunnel";
import { clientRouteGroup } from "../../services/telemetry";
import { readStored } from "../../utils/localStorage";
import { productRequiresVariantSelection, type ProductItem } from "../catalog/viewModel";
import { publicReadFailure, type PublicReadFailure } from "../public-read/presentation";
import { useAccountState } from "../shared/useAccountState";
import { addCartItem, listCartSnapshot, removeCartItem, updateCartItem, type CartMutationAuthority, type CartRemovalAuthority } from "./api";
import { apiCartItemsToCartLines, cartLineKey } from "./mapper";
import type { CartLineState } from "./types";
import { withSelectedVariant } from "./viewModel";

const EMPTY_CART_LINES: CartLineState[] = [];
const EMPTY_BUSY_LINES = new Set<string>();

function initialCartLines(): CartLineState[] {
  const stored = readStored<CartLineState[]>("atelier.demo.cartLines", []);
  const validStored = stored.filter(line => line && typeof line.productId === "number" && Number.isInteger(line.quantity) && line.quantity > 0);
  if (validStored.length) return validStored.map(line => ({ ...line, key:cartLineKey(line.productId,line.variantId), quantity:Math.min(line.quantity,99) }));
  const legacyIds = readStored<number[]>("atelier.demo.cart", [1, 8, 30, 20]);
  const legacyVariants = readStored<Record<number, string>>("atelier.demo.cartVariants", {});
  return legacyIds.map(productId => ({ key:cartLineKey(productId,legacyVariants[productId]), productId, variantId:legacyVariants[productId], quantity:1 }));
}

export type CartMutationStatus = {
  readonly operation:"add"|"remove"|"quantity";
  readonly key:string;
  readonly status:"busy"|"failed"|"succeeded";
  readonly failure:PublicReadFailure|null;
  readonly receipt:CartMutationAuthority["receipt"]|CartRemovalAuthority["receipt"]|null;
  readonly authorityRequestId:string|null;
};

export type CartReadStatus = {readonly busy:boolean;readonly failure:PublicReadFailure|null};

type CartRemoteOperation =
  | {readonly operation:"add";readonly line:CartLineState;readonly remoteProductId:string;readonly variantId:string|undefined;readonly customization:Record<string,unknown>|undefined;readonly intent:string;readonly key:string}
  | {readonly operation:"remove";readonly line:CartLineState;readonly intent:string;readonly key:string}
  | {readonly operation:"quantity";readonly line:CartLineState;readonly quantity:number;readonly customization:Record<string,unknown>|undefined;readonly intent:string;readonly key:string};

type CartMutationState={readonly scope:string;readonly busyLines:ReadonlySet<string>;readonly latest:CartMutationStatus|null};
type CartReadState={readonly scope:string;readonly status:CartReadStatus};
function baseMutationState(scope:string):CartMutationState{return{scope,busyLines:EMPTY_BUSY_LINES,latest:null};}
function baseReadState(scope:string):CartReadState{return{scope,status:{busy:false,failure:null}};}

type CartOptions = {
  accountId:string|null;catalogLoading:boolean;cloudModeEnabled:boolean;hasCloudIdentity:boolean;
  onNotice:(message:string)=>void;onRequireVariant:(item:ProductItem)=>void;presentationDemo:boolean;products:ProductItem[];
};

export function useCart({accountId,catalogLoading,cloudModeEnabled,hasCloudIdentity,onNotice,onRequireVariant,presentationDemo,products}:CartOptions) {
  const accountKey=presentationDemo?"demo":accountId??"anonymous";
  const [lines,setLines]=useAccountState(accountKey,()=>presentationDemo?initialCartLines():EMPTY_CART_LINES,EMPTY_CART_LINES);
  const sessionRevision=useRef(0);
  const pendingIntents=useRef(new Map<string,string>());
  const busyLineRefs=useRef(new Set<string>());
  const retryOperations=useRef(new Map<string,CartRemoteOperation>());
  const stateScope=`${accountKey}:${cloudModeEnabled}:${hasCloudIdentity}:${presentationDemo}`;
  const [mutationState,setMutationState]=useState<CartMutationState>(()=>baseMutationState(stateScope));
  const [readState,setReadState]=useState<CartReadState>(()=>baseReadState(stateScope));
  const [renderedStateScope,setRenderedStateScope]=useState(stateScope);
  if(renderedStateScope!==stateScope){setRenderedStateScope(stateScope);setMutationState(baseMutationState(stateScope));setReadState(baseReadState(stateScope));}

  useLayoutEffect(()=>{sessionRevision.current+=1;pendingIntents.current.clear();busyLineRefs.current.clear();retryOperations.current.clear();},[accountId,cloudModeEnabled,hasCloudIdentity,presentationDemo]);
  useEffect(()=>{if(!presentationDemo)return;window.localStorage.setItem("atelier.demo.cartLines",JSON.stringify(lines));window.localStorage.setItem("atelier.demo.cart",JSON.stringify([...new Set(lines.map(line=>line.productId))]));},[lines,presentationDemo]);

  const refresh=useCallback(async():Promise<void>=>{
    if(!cloudModeEnabled||!hasCloudIdentity||catalogLoading)return;
    const revision=sessionRevision.current;
    setReadState(current=>current.scope===stateScope?{scope:stateScope,status:{busy:true,failure:null}}:baseReadState(stateScope));
    try{
      const snapshot=await listCartSnapshot();
      if(sessionRevision.current!==revision)return;
      const cloudLines=apiCartItemsToCartLines([...snapshot.items],products);
      setLines(current=>presentationDemo?[...cloudLines,...current.filter(line=>!cloudLines.some(cloudLine=>cloudLine.key===line.key))]:cloudLines);
      setReadState({scope:stateScope,status:{busy:false,failure:null}});
    }catch(caught){
      if(sessionRevision.current!==revision)return;
      const failure=publicReadFailure(caught,"CART_AUTHORITY_READ_FAILED","账号购物车未获得服务端权威读取，请重试");
      setReadState({scope:stateScope,status:{busy:false,failure}});onNotice(failure.message);
    }
  },[catalogLoading,cloudModeEnabled,hasCloudIdentity,onNotice,presentationDemo,products,setLines,stateScope]);
  useEffect(()=>{const revision=sessionRevision.current;queueMicrotask(()=>{if(sessionRevision.current===revision)void refresh();});},[accountId,refresh]);

  const items=useMemo(()=>lines.map<ProductItem|undefined>(line=>{
    const product=products.find(item=>item.id===line.productId),variant=product?.variants?.find(item=>item.id===line.variantId),selected=product&&variant?withSelectedVariant(product,variant):product;
    const cartIssue=line.variantId&&!variant?"variant_unavailable":variant&&line.quantity>variant.stock?"stock_shortage":undefined;
    return selected?{...selected,cartLineId:line.key,remoteCartId:line.remoteCartId,quantity:line.quantity,cartIssue}:undefined;
  }).filter((item):item is ProductItem=>Boolean(item)),[lines,products]);
  const productIds=useMemo(()=>[...new Set(lines.map(line=>line.productId))],[lines]);

  const setMutationBusy=useCallback((operation:CartRemoteOperation)=>setMutationState(current=>{
    const owned=current.scope===stateScope?current:baseMutationState(stateScope),busyLines=new Set(owned.busyLines);busyLines.add(operation.line.key);
    return{scope:stateScope,busyLines,latest:{operation:operation.operation,key:operation.key,status:"busy",failure:null,receipt:null,authorityRequestId:null}};
  }),[stateScope]);
  const setMutationSuccess=useCallback((operation:CartRemoteOperation,receipt:CartMutationStatus["receipt"],authorityRequestId:string)=>setMutationState(current=>{
    if(current.scope!==stateScope)return current;const busyLines=new Set(current.busyLines);busyLines.delete(operation.line.key);
    return{scope:stateScope,busyLines,latest:{operation:operation.operation,key:operation.key,status:"succeeded",failure:null,receipt,authorityRequestId}};
  }),[stateScope]);

  const executeRemote=useCallback(async(operation:CartRemoteOperation)=>{
    const lineKey=operation.line.key;
    if(busyLineRefs.current.has(lineKey))return;
    const revision=sessionRevision.current;
    busyLineRefs.current.add(lineKey);retryOperations.current.set(operation.key,operation);setMutationBusy(operation);
    try{
      if(operation.operation==="add"){
        const result=await addCartItem({productId:operation.remoteProductId,variantId:operation.variantId,quantity:operation.line.quantity,customization:operation.customization},operation.key);
        if(sessionRevision.current!==revision)return;
        setLines(current=>[{...operation.line,quantity:result.item.quantity,remoteCartId:result.item.id,remoteUpdatedAt:result.item.updated_at},...current.filter(line=>line.key!==lineKey)]);
        recordConversionEvent({name:"cart_item_added",route_group:clientRouteGroup(),source_group:"product_detail"});
        pendingIntents.current.delete(operation.intent);retryOperations.current.delete(operation.key);setMutationSuccess(operation,result.receipt,result.authorityRequestId);return;
      }
      if(operation.operation==="remove"){
        if(!operation.line.remoteCartId||!operation.line.remoteUpdatedAt)throw new Error("购物车条目缺少服务端版本，请重新读取后再删除");
        const result=await removeCartItem(operation.line.remoteCartId,operation.line.remoteUpdatedAt,operation.key);
        if(sessionRevision.current!==revision)return;
        setLines(current=>current.filter(line=>line.key!==lineKey));pendingIntents.current.delete(operation.intent);retryOperations.current.delete(operation.key);setMutationSuccess(operation,result.receipt,result.authorityRequestId);return;
      }
      if(!operation.line.remoteCartId||!operation.line.remoteUpdatedAt)throw new Error("购物车条目缺少服务端版本，请重新读取后再修改");
      const result=await updateCartItem(operation.line.remoteCartId,{quantity:operation.quantity,customization:operation.customization},operation.line.remoteUpdatedAt,operation.key);
      if(sessionRevision.current!==revision)return;
      setLines(current=>current.map(line=>line.key===lineKey?{...line,quantity:result.item.quantity,remoteCartId:result.item.id,remoteUpdatedAt:result.item.updated_at}:line));pendingIntents.current.delete(operation.intent);retryOperations.current.delete(operation.key);setMutationSuccess(operation,result.receipt,result.authorityRequestId);
    }catch(caught){
      if(sessionRevision.current!==revision)return;
      const failure=publicReadFailure(caught,"CART_MUTATION_WRITE_FAILED","购物车写入未获服务端权威确认，请使用同一意图重试");
      setMutationState(current=>{if(current.scope!==stateScope)return current;const busyLines=new Set(current.busyLines);busyLines.delete(lineKey);return{scope:stateScope,busyLines,latest:{operation:operation.operation,key:operation.key,status:"failed",failure,receipt:null,authorityRequestId:null}};});
    }finally{busyLineRefs.current.delete(lineKey);}
  },[setLines,setMutationBusy,setMutationSuccess,stateScope]);

  const add=async(item:ProductItem)=>{
    const variant=item.selectedVariant;
    if(productRequiresVariantSelection(item)&&!variant){onNotice("请先选择颜色、尺码等商品规格");onRequireVariant(item);return;}
    if(variant&&variant.stock<=0){onNotice("当前规格暂时缺货");return;}
    const key=cartLineKey(item.id,variant?.id);
    if(lines.some(line=>line.key===key)){onNotice("该规格已在购物车中，可在购物车调整数量");return;}
    const line:CartLineState={key,productId:item.id,variantId:variant?.id,quantity:1};
    if(presentationDemo){setLines(current=>[line,...current]);recordConversionEvent({name:"cart_item_added",route_group:clientRouteGroup(),source_group:"product_detail"});onNotice("已加入购物车（仅演示本机状态）");return;}
    if(!item.remoteId){onNotice("当前商品没有可验证的服务端标识，购物车暂未开放");return;}
    if(!cloudModeEnabled||!hasCloudIdentity){onNotice("请先登录后再加入真实购物车");return;}
    if(busyLineRefs.current.has(key)){onNotice("购物车状态正在确认，请稍候");return;}
    const intent=`add:${item.remoteId}:${variant?.id??"base"}:${JSON.stringify(variant?.attributes??{})}`,idempotencyKey=pendingIntents.current.get(intent)??crypto.randomUUID();pendingIntents.current.set(intent,idempotencyKey);
    await executeRemote({operation:"add",line,remoteProductId:item.remoteId,variantId:variant?.id,customization:variant?.attributes,intent,key:idempotencyKey});
  };

  const remove=async(item:ProductItem)=>{
    const key=item.cartLineId??cartLineKey(item.id,item.selectedVariant?.id),previous=lines.find(line=>line.key===key);if(!previous)return;
    if(presentationDemo){setLines(current=>current.filter(line=>line.key!==key));onNotice("已移出购物车（仅演示本机状态）");return;}
    if(!cloudModeEnabled||!hasCloudIdentity){onNotice("请先登录后再修改真实购物车");return;}
    if(!previous.remoteCartId||!previous.remoteUpdatedAt){onNotice("购物车条目缺少可验证的服务端版本，请先刷新");return;}
    if(busyLineRefs.current.has(key)){onNotice("购物车状态正在确认，请稍候");return;}
    const intent=`remove:${previous.remoteCartId}:${previous.remoteUpdatedAt}`,idempotencyKey=pendingIntents.current.get(intent)??crypto.randomUUID();pendingIntents.current.set(intent,idempotencyKey);await executeRemote({operation:"remove",line:previous,intent,key:idempotencyKey});
  };

  const updateQuantity=async(item:ProductItem,requestedQuantity:number)=>{
    const key=item.cartLineId??cartLineKey(item.id,item.selectedVariant?.id),previous=lines.find(line=>line.key===key);if(!previous)return;
    const maxQuantity=Math.min(item.selectedVariant?.stock??99,99),quantity=Math.max(1,Math.min(requestedQuantity,maxQuantity));if(quantity===previous.quantity)return;
    if(presentationDemo){setLines(current=>current.map(line=>line.key===key?{...line,quantity}:line));return;}
    if(!cloudModeEnabled||!hasCloudIdentity){onNotice("请先登录后再修改真实购物车");return;}
    if(!previous.remoteCartId||!previous.remoteUpdatedAt){onNotice("购物车条目缺少可验证的服务端版本，请先刷新");return;}
    if(busyLineRefs.current.has(key)){onNotice("购物车状态正在确认，请稍候");return;}
    const intent=`quantity:${previous.remoteCartId}:${previous.remoteUpdatedAt}:${quantity}:${JSON.stringify(item.selectedVariant?.attributes??{})}`,idempotencyKey=pendingIntents.current.get(intent)??crypto.randomUUID();pendingIntents.current.set(intent,idempotencyKey);await executeRemote({operation:"quantity",line:previous,quantity,customization:item.selectedVariant?.attributes,intent,key:idempotencyKey});
  };

  const removePurchased=(purchasedItems:ProductItem[])=>{if(!presentationDemo)return;const purchasedKeys=new Set(purchasedItems.map(item=>item.cartLineId??cartLineKey(item.id,item.selectedVariant?.id)));setLines(current=>current.filter(line=>!purchasedKeys.has(line.key)));};
  const scopedMutation=mutationState.scope===stateScope?mutationState:baseMutationState(stateScope),scopedRead=readState.scope===stateScope?readState:baseReadState(stateScope);
  const retryLatest=useCallback(()=>{const latest=scopedMutation.latest,operation=latest?.status==="failed"?retryOperations.current.get(latest.key):null;return operation?executeRemote(operation):Promise.resolve();},[executeRemote,scopedMutation.latest]);

  return{lines,items,productIds,add,remove,updateQuantity,removePurchased,refresh,busyLines:scopedMutation.busyLines,latestMutation:scopedMutation.latest,retryLatest,readStatus:scopedRead.status};
}
