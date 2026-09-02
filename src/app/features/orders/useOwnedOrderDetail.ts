import { useCallback,useEffect,useMemo,useState } from "react";

import { ApiRequestError } from "../../services/httpClient";
import { apiOrderToDisplayOrder,type DisplayOrder } from "../../utils/commerce";
import type { ProductItem } from "../catalog/viewModel";
import { getOrder } from "./api";
import type { ApiOrder } from "./types";

const UUID=/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/iu;

export type OwnedOrderDetailStatus="idle"|"loading"|"ready"|"auth-required"|"invalid"|"not-found"|"forbidden"|"unavailable"|"error";

type Snapshot={
  readonly authority:ApiOrder|null;
  readonly error:string|null;
  readonly scope:string;
  readonly status:"ready"|"not-found"|"forbidden"|"error";
};

type Options={
  readonly accountId:string|null;
  readonly active:boolean;
  readonly cachedOrder:DisplayOrder|null;
  readonly cloudModeEnabled:boolean;
  readonly hasCloudIdentity:boolean;
  readonly orders:readonly DisplayOrder[];
  readonly presentationDemo:boolean;
  readonly products:readonly ProductItem[];
  readonly routeId:string|null;
};

function matchesRoute(order:DisplayOrder,routeId:string):boolean{return order.remoteId===routeId||order.id===routeId;}

function failedSnapshot(scope:string,caught:unknown):Snapshot{
  if(caught instanceof ApiRequestError&&caught.status===404)return{scope,authority:null,status:"not-found",error:`订单不存在，或当前账号无权读取该订单。${caught.traceId?` Trace ID：${caught.traceId}`:""}`.trim()};
  if(caught instanceof ApiRequestError&&(caught.status===401||caught.status===403))return{scope,authority:null,status:"forbidden",error:caught.message};
  return{scope,authority:null,status:"error",error:caught instanceof Error?caught.message:"订单详情读取失败，请稍后重试"};
}

export function useOwnedOrderDetail({accountId,active,cachedOrder,cloudModeEnabled,hasCloudIdentity,orders,presentationDemo,products,routeId}:Options){
  const accountKey=presentationDemo?"demo":accountId??"anonymous";
  const [retryVersion,setRetryVersion]=useState(0);
  const scope=`${accountKey}:${routeId??"none"}:${retryVersion}`;
  const [snapshot,setSnapshot]=useState<Snapshot>({scope:"",authority:null,status:"error",error:null});

  useEffect(()=>{
    if(!active||presentationDemo||!cloudModeEnabled||!hasCloudIdentity||!routeId||!UUID.test(routeId))return;
    let current=true;
    void getOrder(routeId)
      .then(authority=>{if(current)setSnapshot({scope,authority,status:"ready",error:null});})
      .catch((caught:unknown)=>{if(current)setSnapshot(failedSnapshot(scope,caught));});
    return()=>{current=false;};
  },[active,cloudModeEnabled,hasCloudIdentity,presentationDemo,routeId,scope]);

  const retry=useCallback(()=>setRetryVersion(version=>version+1),[]);
  return useMemo(()=>{
    if(!active||!routeId)return{status:"idle" as const,order:null,error:null,retry};
    if(presentationDemo){
      const order=(cachedOrder&&matchesRoute(cachedOrder,routeId)?cachedOrder:null)??orders.find(item=>matchesRoute(item,routeId))??null;
      return order?{status:"ready" as const,order,error:null,retry}:{status:"not-found" as const,order:null,error:"未找到这条演示订单，请返回订单中心重新选择。",retry};
    }
    if(!cloudModeEnabled)return{status:"unavailable" as const,order:null,error:"当前环境未连接订单服务，无法读取订单详情。",retry};
    if(!hasCloudIdentity||!accountId)return{status:"auth-required" as const,order:null,error:"请先完成登录，再读取当前账号的订单详情。",retry};
    if(!UUID.test(routeId))return{status:"invalid" as const,order:null,error:"订单链接无效，请返回订单中心重新选择。",retry};
    if(snapshot.scope!==scope)return{status:"loading" as const,order:null,error:null,retry};
    if(snapshot.status==="ready"&&snapshot.authority)return{status:"ready" as const,order:apiOrderToDisplayOrder(snapshot.authority,products),error:null,retry};
    return{status:snapshot.status,order:null,error:snapshot.error,retry};
  },[accountId,active,cachedOrder,cloudModeEnabled,hasCloudIdentity,orders,presentationDemo,products,retry,routeId,scope,snapshot]);
}
