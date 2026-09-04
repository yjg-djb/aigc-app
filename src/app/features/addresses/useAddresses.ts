import { useCallback,useEffect,useLayoutEffect,useRef,useState } from "react";
import { publicReadFailure,type PublicReadFailure } from "../public-read/presentation";
import { useAccountState } from "../shared/useAccountState";
import type { AddressMutationAuthority } from "./api";
import type { ApiAddress } from "./types";

const EMPTY_ADDRESSES:ApiAddress[]=[];
export type AddressReadStatus={readonly busy:boolean;readonly failure:PublicReadFailure|null;readonly confirmed:boolean};
export type AddressMutationStatus={readonly status:"busy"|"failed"|"succeeded";readonly key:string;readonly failure:PublicReadFailure|null;readonly receipt:AddressMutationAuthority["receipt"]|null;readonly authorityRequestId:string|null};
type ScopedState={readonly scope:string;readonly read:AddressReadStatus;readonly mutation:AddressMutationStatus|null};
function baseState(scope:string,confirmed=false):ScopedState{return{scope,read:{busy:false,failure:null,confirmed},mutation:null};}
function inputFingerprint(input:Omit<ApiAddress,"id">):string{return JSON.stringify({recipient:input.recipient,phone:input.phone,province:input.province??"",city:input.city??"",district:input.district??"",detail:input.detail,is_default:Boolean(input.is_default)});}

type AddressesOptions={accountId:string|null;catalogLoading:boolean;cloudModeEnabled:boolean;hasCloudIdentity:boolean;onNotice:(message:string)=>void;presentationDemo:boolean};

export function useAddresses({accountId,catalogLoading,cloudModeEnabled,hasCloudIdentity,onNotice,presentationDemo}:AddressesOptions){
  const accountKey=presentationDemo?"demo":accountId??"anonymous",scope=`${accountKey}:${cloudModeEnabled}:${hasCloudIdentity}:${presentationDemo}`;
  const [items,setItems]=useAccountState(accountKey,()=>EMPTY_ADDRESSES,EMPTY_ADDRESSES);
  const sessionRevision=useRef(0),pendingCreate=useRef<{readonly fingerprint:string;readonly key:string}|null>(null),createBusy=useRef(false);
  const [state,setState]=useState<ScopedState>(()=>baseState(scope,presentationDemo));
  const [renderedScope,setRenderedScope]=useState(scope);
  if(renderedScope!==scope){setRenderedScope(scope);setState(baseState(scope,presentationDemo));}

  useLayoutEffect(()=>{sessionRevision.current+=1;pendingCreate.current=null;createBusy.current=false;},[accountKey,cloudModeEnabled,hasCloudIdentity,presentationDemo]);

  const refresh=useCallback(async():Promise<void>=>{
    if(presentationDemo||!cloudModeEnabled||!hasCloudIdentity||catalogLoading)return;
    const revision=sessionRevision.current;
    setState(current=>current.scope===scope?{...current,read:{busy:true,failure:null,confirmed:current.read.confirmed}}:baseState(scope));
    try{
      const snapshot=await import("./api").then(module=>module.listAddressSnapshot());
      if(sessionRevision.current!==revision)return;
      setItems([...snapshot.items]);setState(current=>current.scope===scope?{...current,read:{busy:false,failure:null,confirmed:true}}:current);
    }catch(caught){
      if(sessionRevision.current!==revision)return;
      const failure=publicReadFailure(caught,"ADDRESS_AUTHORITY_READ_FAILED","账号收货地址未获得服务端权威读取，请重试");
      setState(current=>current.scope===scope?{...current,read:{busy:false,failure,confirmed:current.read.confirmed}}:current);onNotice(failure.message);
    }
  },[catalogLoading,cloudModeEnabled,hasCloudIdentity,onNotice,presentationDemo,scope,setItems]);
  useEffect(()=>{const revision=sessionRevision.current;queueMicrotask(()=>{if(sessionRevision.current===revision)void refresh();});},[accountId,refresh]);

  const create=async(input:Omit<ApiAddress,"id">):Promise<ApiAddress>=>{
    if(presentationDemo){const timestamp=new Date().toISOString(),created:ApiAddress={...input,id:crypto.randomUUID(),is_default:items.length===0||Boolean(input.is_default),created_at:timestamp,updated_at:timestamp};setItems(current=>[created,...current.map(item=>created.is_default?{...item,is_default:false}:item)]);onNotice("已添加收货地址（仅演示本机状态）");return created;}
    if(!cloudModeEnabled||!hasCloudIdentity)throw new Error("请先登录后再保存真实收货地址");
    const currentState=state.scope===scope?state:baseState(scope);
    if(!currentState.read.confirmed||currentState.read.busy||currentState.read.failure)throw new Error("请先完成账号收货地址权威读取后再新增");
    if(createBusy.current)throw new Error("收货地址正在确认，请稍候");
    const fingerprint=inputFingerprint(input),previous=pendingCreate.current,key=previous?.fingerprint===fingerprint?previous.key:crypto.randomUUID(),revision=sessionRevision.current;
    pendingCreate.current={fingerprint,key};createBusy.current=true;
    setState(current=>current.scope===scope?{...current,mutation:{status:"busy",key,failure:null,receipt:null,authorityRequestId:null}}:baseState(scope));
    try{
      const result=await import("./api").then(module=>module.createAddress(input,key));
      if(sessionRevision.current!==revision)throw new Error("账号会话已经变化，旧地址写入结果已丢弃");
      pendingCreate.current=null;
      setItems(current=>[result.address,...current.filter(address=>address.id!==result.address.id).map(address=>result.address.is_default?{...address,is_default:false}:address)]);
      setState(current=>current.scope===scope?{...current,mutation:{status:"succeeded",key,failure:null,receipt:result.receipt,authorityRequestId:result.authorityRequestId}}:current);
      onNotice("收货地址已由服务端权威确认");return result.address;
    }catch(caught){
      if(sessionRevision.current!==revision)throw caught;
      const failure=publicReadFailure(caught,"ADDRESS_MUTATION_WRITE_FAILED","地址写入未获服务端权威确认，请使用同一意图重试");
      setState(current=>current.scope===scope?{...current,mutation:{status:"failed",key,failure,receipt:null,authorityRequestId:null}}:current);onNotice(failure.message);throw caught instanceof Error?caught:new Error(failure.message);
    }finally{if(sessionRevision.current===revision)createBusy.current=false;}
  };

  const scoped=state.scope===scope?state:baseState(scope,presentationDemo);
  return{items,create,refresh,readStatus:scoped.read,latestMutation:scoped.mutation};
}
