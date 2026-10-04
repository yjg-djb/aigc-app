import { useCallback, useLayoutEffect, useMemo, useRef, useState } from "react";

import { useMobileSession } from "../../platform/auth/MobileSessionProvider.tsx";
import { classifyMobileAccountReadFailure } from "../../platform/auth/accountReadState.ts";
import { createSessionBoundFingerprintIdempotencyKey } from "../../platform/network/idempotencyKey.ts";
import { isMobileApiError, MobileApiError } from "../../platform/network/apiError.ts";
import {
  compareNotificationPreferenceAuthority,
  readNotificationMutationAuthority,
  verifyNotificationPreferenceReceipt,
  verifyNotificationReadReceipt,
} from "../../shared/notifications/notificationMutationAuthority.ts";
import { mergeNotificationAuthorityPage } from "../../shared/notifications/notificationPageContinuity.ts";
import { createMobileNotificationRepository } from "../../shared/notifications/notificationRepository.ts";
import { useScreenRequestGate } from "../../platform/navigation/ScreenFocus.tsx";
import { zhCN } from "../../shared/messages/zh-CN.ts";
import type { MobileNotification, MobileNotificationPreferences } from "../../shared/notifications/notificationTypes.ts";

const PAGE_SIZE=20;
const MAX_LOADED=100;

export type NotificationFailure={readonly status:"authentication-required"|"offline"|"error";readonly message:string;readonly code:string;readonly traceId:string|null;readonly retryable:boolean};
export type NotificationReceiptEvidence={readonly requestId:string;readonly traceId:string|null};
export type NotificationCenterState=
  | {readonly status:"loading"}
  | {readonly status:"authentication-required";readonly failure:NotificationFailure}
  | {readonly status:"offline";readonly failure:NotificationFailure}
  | {readonly status:"error";readonly failure:NotificationFailure}
  | {readonly status:"empty";readonly items:readonly MobileNotification[];readonly unreadCount:number;readonly nextCursor:null;readonly capped:false;readonly authority:NotificationReceiptEvidence}
  | {readonly status:"content";readonly items:readonly MobileNotification[];readonly unreadCount:number;readonly nextCursor:string|null;readonly capped:boolean;readonly authority:NotificationReceiptEvidence};
export type NotificationMutationState=
  | {readonly status:"idle"}
  | {readonly status:"submitting";readonly message:string}
  | {readonly status:"success";readonly message:string;readonly receipt?:NotificationReceiptEvidence}
  | {readonly status:"error";readonly failure:NotificationFailure;readonly receipt?:NotificationReceiptEvidence;readonly authorityFailure?:NotificationFailure};
export type NotificationPreferenceReadState=
  | {readonly status:"loading"}
  | {readonly status:"ready";readonly authority:NotificationReceiptEvidence}
  | {readonly status:"authentication-required"|"offline"|"error";readonly failure:NotificationFailure};

type PendingRead={readonly ids:readonly string[];readonly key:string};
type PendingPreferences={readonly value:Omit<MobileNotificationPreferences,"version"|"updatedAt">;readonly expectedVersion:number;readonly key:string};

function failure(error:unknown,message:string):NotificationFailure{
  const state=classifyMobileAccountReadFailure(error,message);
  if(state.status==="loading"||state.status==="ready")return{status:"error",message,code:"NOTIFICATION_OPERATION_FAILED",traceId:null,retryable:true};
  return{status:state.status,message:state.message,code:state.code,traceId:state.traceId,retryable:state.retryable};
}

function sort(items:readonly MobileNotification[]):readonly MobileNotification[]{return[...items].sort((left,right)=>right.createdAt.localeCompare(left.createdAt)||right.id.localeCompare(left.id));}
function preferenceFingerprint(value:Omit<MobileNotificationPreferences,"version"|"updatedAt">,version:number):string{return JSON.stringify({follow:value.followEnabled,interaction:value.interactionEnabled,preview:value.includeMessagePreview,version});}

export function useNotificationCenter(){
  const session=useMobileSession();
  const activity=useScreenRequestGate();
  const {isActive}=activity;
  const binding=session.sessionBinding??"";
  const notifications=useMemo(()=>createMobileNotificationRepository({
    request:(path,options)=>activity.client.request(path,{...options,expectedSessionBinding:binding}),
    requestWithMetadata:(path,options)=>activity.client.requestWithMetadata(path,{...options,expectedSessionBinding:binding}),
  }),[activity.client,binding]);
  const [listAttempt,setListAttempt]=useState(0);
  const [preferenceReadAttempt,setPreferenceReadAttempt]=useState(0);
  const accountScope=`${session.status}:${session.sessionBinding??"none"}`;
  const scope=`${accountScope}:${activity.revision}`;
  const scopeRef=useRef(scope);
  const pageInFlight=useRef(false);
  const pageOwner=useRef<string|null>(null);
  const readInFlight=useRef(false);
  const readOwner=useRef<string|null>(null);
  const preferenceInFlight=useRef(false);
  const preferenceOwner=useRef<string|null>(null);
  const pendingRead=useRef<PendingRead|null>(null);
  const pendingPreferences=useRef<PendingPreferences|null>(null);
  const [snapshot,setSnapshot]=useState<{readonly scope:string;readonly state:NotificationCenterState;readonly preferences:MobileNotificationPreferences|null}>({scope,state:{status:"loading"},preferences:null});
  const [loadingMoreState,setLoadingMoreState]=useState<{readonly scope:string;readonly value:boolean}>({scope,value:false});
  const [pageFailureState,setPageFailureState]=useState<{readonly scope:string;readonly value:NotificationFailure|null}>({scope,value:null});
  const [preferenceReadStateState,setPreferenceReadState]=useState<{readonly scope:string;readonly value:NotificationPreferenceReadState}>({scope,value:{status:"loading"}});
  const [readMutationState,setReadMutationState]=useState<{readonly scope:string;readonly value:NotificationMutationState}>({scope,value:{status:"idle"}});
  const [preferenceMutationState,setPreferenceMutationState]=useState<{readonly scope:string;readonly value:NotificationMutationState}>({scope,value:{status:"idle"}});

  useLayoutEffect(()=>{ pendingRead.current=null;pendingPreferences.current=null; },[accountScope]);
  useLayoutEffect(()=>{
    scopeRef.current=scope;
    pageInFlight.current=false;pageOwner.current=null;readInFlight.current=false;readOwner.current=null;preferenceInFlight.current=false;preferenceOwner.current=null;
    setSnapshot({scope,state:{status:"loading"},preferences:null});
    const paused=failure(new MobileApiError({kind:"cancelled",code:"SCREEN_NOT_ACTIVE",message:zhCN.screenFocus.unconfirmed}),zhCN.screenFocus.unconfirmed);
    if(pendingRead.current)setReadMutationState({scope,value:{status:"error",failure:paused}});
    if(pendingPreferences.current)setPreferenceMutationState({scope,value:{status:"error",failure:paused}});
    return()=>{scopeRef.current="closed";};
  },[scope]);

  useLayoutEffect(()=>{
    let active=true;
    if(!activity.active||session.status!=="authenticated"||!session.sessionBinding)return()=>{active=false;};
    void notifications.listPage({limit:PAGE_SIZE}).then(read=>{
      if(!active||scopeRef.current!==scope)return;
      const page=read.value,authority={requestId:read.requestId,traceId:read.traceId};
      const items=sort(page.items);
      setSnapshot(current=>({scope,preferences:current.scope===scope?current.preferences:null,state:items.length?{status:"content",items,unreadCount:page.unreadCount,nextCursor:page.nextCursor,capped:false,authority}:{status:"empty",items:[],unreadCount:page.unreadCount,nextCursor:null,capped:false,authority}}));
    }).catch((error:unknown)=>{
      if(!active||scopeRef.current!==scope)return;
      const result=failure(error,"通知中心读取失败，请稍后重试。");
      const classified=classifyMobileAccountReadFailure(error);
      setSnapshot(current=>({scope,preferences:current.scope===scope?current.preferences:null,state:classified.status==="authentication-required"?{status:"authentication-required",failure:result}:{status:classified.status==="offline"?"offline":"error",failure:result}}));
    });
    return()=>{active=false;};
  },[activity.active,notifications,listAttempt,scope,session.sessionBinding,session.status]);

  useLayoutEffect(()=>{
    let active=true;
    if(!activity.active||session.status!=="authenticated"||!session.sessionBinding)return()=>{active=false;};
    void notifications.getPreferences().then(read=>{
      if(!active||scopeRef.current!==scope)return;
      const preferences=read.value;
      setSnapshot(current=>current.scope===scope?{...current,preferences}:{scope,state:{status:"loading"},preferences});
      setPreferenceReadState({scope,value:{status:"ready",authority:{requestId:read.requestId,traceId:read.traceId}}});
    }).catch((error:unknown)=>{
      if(!active||scopeRef.current!==scope)return;
      const result=failure(error,"通知偏好读取失败，请稍后重试。");
      setPreferenceReadState({scope,value:{status:result.status,failure:result}});
    });
    return()=>{active=false;};
  },[activity.active,notifications,preferenceReadAttempt,scope,session.sessionBinding,session.status]);

  const retry=useCallback(()=>{setSnapshot(current=>current.scope===scope?{...current,state:{status:"loading"}}:current);setListAttempt(current=>current+1);},[scope]);
  const retryPreferenceRead=useCallback(()=>{setPreferenceReadState({scope,value:{status:"loading"}});setPreferenceReadAttempt(current=>current+1);},[scope]);
  const loadMore=useCallback(()=>{
    if(!isActive()||scopeRef.current!==scope)return;
    if(pageInFlight.current||readInFlight.current||snapshot.scope!==scope||snapshot.state.status!=="content"||!snapshot.state.nextCursor||snapshot.state.capped)return;
    const requestedScope=scope,cursor=snapshot.state.nextCursor;
    pageInFlight.current=true;pageOwner.current=requestedScope;setLoadingMoreState({scope:requestedScope,value:true});setPageFailureState({scope:requestedScope,value:null});
    void notifications.listPage({cursor,limit:PAGE_SIZE}).then(read=>{
      if(scopeRef.current!==requestedScope)return;
      const merged=mergeNotificationAuthorityPage(snapshot.state.status==="content"?snapshot.state.items:[],cursor,read.value,MAX_LOADED),authority={requestId:read.requestId,traceId:read.traceId};
      setSnapshot(current=>current.scope===requestedScope&&current.state.status==="content"?{...current,state:{status:"content",...merged,authority}}:current);
    }).catch((error:unknown)=>{if(scopeRef.current===requestedScope)setPageFailureState({scope:requestedScope,value:failure(error,"更多通知读取失败，请稍后重试。")} );}).finally(()=>{if(scopeRef.current===requestedScope)setLoadingMoreState({scope:requestedScope,value:false});if(pageOwner.current===requestedScope){pageInFlight.current=false;pageOwner.current=null;}});
  },[isActive,notifications,scope,snapshot]);

  const executeRead=useCallback(async(command:PendingRead)=>{
    if(!isActive()||scopeRef.current!==scope)return;
    if(readInFlight.current)return;
    const requestedScope=scope;readInFlight.current=true;readOwner.current=requestedScope;setReadMutationState({scope:requestedScope,value:{status:"submitting",message:"正在提交已读状态并重读权威通知…"}});
    let receiptEvidence:NotificationReceiptEvidence|undefined;
    try{
      const receipt=await notifications.markRead(command.ids,command.key);
      verifyNotificationReadReceipt(command.ids,receipt);
      receiptEvidence={requestId:receipt.requestId,traceId:receipt.traceId};
      const authority=await readNotificationMutationAuthority((input)=>notifications.listPage(input),command.ids,PAGE_SIZE,MAX_LOADED);
      if(scopeRef.current!==requestedScope)return;
      setSnapshot(current=>{
        if(current.scope!==requestedScope||(current.state.status!=="content"&&current.state.status!=="empty"))return current;
        const items=sort(authority.items).slice(0,MAX_LOADED);
        const readEvidence={requestId:authority.requestId,traceId:authority.traceId};
        return{...current,state:items.length?{status:"content",items,unreadCount:authority.unreadCount,nextCursor:authority.capped?null:authority.nextCursor,capped:authority.capped,authority:readEvidence}:{status:"empty",items:[],unreadCount:authority.unreadCount,nextCursor:null,capped:false,authority:readEvidence}};
      });
      pendingRead.current=null;setReadMutationState({scope:requestedScope,value:{status:"success",message:`已确认 ${command.ids.length} 条通知的权威已读状态。`,receipt:receiptEvidence}});
    }catch(error:unknown){if(scopeRef.current===requestedScope)setReadMutationState({scope:requestedScope,value:{status:"error",failure:failure(error,receiptEvidence?"服务端已接纳已读写入，但权威重读失败；请复用同一意图重新核对。":"通知已读状态提交失败，请保留原意图后重试。"),receipt:receiptEvidence} });}
    finally{if(readOwner.current===requestedScope){readInFlight.current=false;readOwner.current=null;}}
  },[isActive,notifications,scope]);

  const markLoadedUnread=useCallback(()=>{
    if(!isActive()||scopeRef.current!==scope)return;
    if(pageInFlight.current||!session.sessionBinding||snapshot.scope!==scope||(snapshot.state.status!=="content"&&snapshot.state.status!=="empty"))return;
    const ids=snapshot.state.items.filter(item=>!item.isRead).slice(0,50).map(item=>item.id);
    if(!ids.length){setReadMutationState({scope,value:{status:"success",message:"当前已加载通知均为已读。"}});return;}
    const existing=pendingRead.current,command=existing??{ids,key:createSessionBoundFingerprintIdempotencyKey(session.sessionBinding,"notification-read",ids.join("|"))};
    pendingRead.current=command;void executeRead(command);
  },[executeRead,isActive,scope,session.sessionBinding,snapshot]);
  const retryRead=useCallback(()=>{if(pendingRead.current)void executeRead(pendingRead.current);},[executeRead]);

  const executePreferences=useCallback(async(command:PendingPreferences)=>{
    if(!isActive()||scopeRef.current!==scope)return;
    if(preferenceInFlight.current)return;
    const requestedScope=scope;preferenceInFlight.current=true;preferenceOwner.current=requestedScope;setPreferenceMutationState({scope:requestedScope,value:{status:"submitting",message:"正在保存并重读通知偏好…"}});
    let receiptEvidence:NotificationReceiptEvidence|undefined;
    try{
      const receipt=await notifications.updatePreferences(command.value,command.expectedVersion,command.key);
      verifyNotificationPreferenceReceipt(command,receipt);
      receiptEvidence={requestId:receipt.requestId,traceId:receipt.traceId};
      const authorityRead=await notifications.getPreferences(),authority=authorityRead.value;
      if(scopeRef.current!==requestedScope)return;
      const authorityState=compareNotificationPreferenceAuthority(receipt,authority);
      setSnapshot(current=>current.scope===requestedScope?{...current,preferences:authority}:current);
      setPreferenceReadState({scope:requestedScope,value:{status:"ready",authority:{requestId:authorityRead.requestId,traceId:authorityRead.traceId}}});
      pendingPreferences.current=null;
      setPreferenceMutationState({scope:requestedScope,value:authorityState==="confirmed"
        ?{status:"success",message:"通知偏好已由服务端确认。",receipt:receiptEvidence}
        :{status:"error",failure:{status:"error",message:"通知偏好已在写入后继续更新，已采用最新服务端值；请确认后重新选择。",code:"NOTIFICATION_PREFERENCES_AUTHORITY_ADVANCED",traceId:receipt.traceId,retryable:false},receipt:receiptEvidence}});
    }catch(error:unknown){
      if(scopeRef.current===requestedScope&&isMobileApiError(error)&&error.code==="NOTIFICATION_PREFERENCES_VERSION_CONFLICT"){
        const conflict=failure(error,"通知偏好已在其他设备更新。");
        try{const authorityRead=await notifications.getPreferences(),authority=authorityRead.value;if(scopeRef.current===requestedScope){setSnapshot(current=>current.scope===requestedScope?{...current,preferences:authority}:current);setPreferenceReadState({scope:requestedScope,value:{status:"ready",authority:{requestId:authorityRead.requestId,traceId:authorityRead.traceId}}});pendingPreferences.current=null;setPreferenceMutationState({scope:requestedScope,value:{status:"error",failure:{...conflict,message:"通知偏好已在其他设备更新，已采用服务端值；请确认后重新选择。",retryable:false}}});}}catch(readError:unknown){if(scopeRef.current===requestedScope)setPreferenceMutationState({scope:requestedScope,value:{status:"error",failure:conflict,authorityFailure:failure(readError,"通知偏好版本冲突且权威重读失败，请重新进入后再试。")} });}
      }else if(scopeRef.current===requestedScope)setPreferenceMutationState({scope:requestedScope,value:{status:"error",failure:failure(error,receiptEvidence?"服务端已接纳偏好写入，但权威重读失败；请复用同一意图重新核对。":"通知偏好保存失败，请保留原意图后重试。"),receipt:receiptEvidence} });
    }
    finally{if(preferenceOwner.current===requestedScope){preferenceInFlight.current=false;preferenceOwner.current=null;}}
  },[isActive,notifications,scope]);

  const updatePreferences=useCallback((value:Omit<MobileNotificationPreferences,"version"|"updatedAt">)=>{
    if(!isActive()||scopeRef.current!==scope)return;
    if(!session.sessionBinding||snapshot.scope!==scope||!snapshot.preferences||pendingPreferences.current)return;
    const expectedVersion=snapshot.preferences.version,key=createSessionBoundFingerprintIdempotencyKey(session.sessionBinding,"notification-preferences",preferenceFingerprint(value,expectedVersion));
    const command={value,expectedVersion,key};pendingPreferences.current=command;void executePreferences(command);
  },[executePreferences,isActive,scope,session.sessionBinding,snapshot]);
  const retryPreferences=useCallback(()=>{if(pendingPreferences.current)void executePreferences(pendingPreferences.current);},[executePreferences]);

  const state:NotificationCenterState=session.status==="booting"?{status:"loading"}:session.status!=="authenticated"?{status:"authentication-required",failure:{status:"authentication-required",message:session.status==="unverified"?"请重新验证账号后读取真实通知。":"请先完成安全登录，再读取真实通知与偏好。",code:session.status==="unverified"?"ACCOUNT_SESSION_UNVERIFIED":"AUTHENTICATION_REQUIRED",traceId:session.traceId,retryable:false}}:snapshot.scope===scope?snapshot.state:{status:"loading"};
  const preferenceReadState:NotificationPreferenceReadState=session.status==="booting"?{status:"loading"}:session.status!=="authenticated"?{status:"authentication-required",failure:{status:"authentication-required",message:"请先完成安全登录，再读取真实通知偏好。",code:"AUTHENTICATION_REQUIRED",traceId:session.traceId,retryable:false}}:preferenceReadStateState.scope===scope?preferenceReadStateState.value:{status:"loading"};
  const loadingMore=loadingMoreState.scope===scope&&loadingMoreState.value,pageFailure=pageFailureState.scope===scope?pageFailureState.value:null,readMutation=readMutationState.scope===scope?readMutationState.value:{status:"idle"} as const,preferenceMutation=preferenceMutationState.scope===scope?preferenceMutationState.value:{status:"idle"} as const;
  return{session,state,preferences:snapshot.scope===scope?snapshot.preferences:null,preferenceReadState,retry,retryPreferenceRead,loadMore,loadingMore,pageFailure,markLoadedUnread,retryRead,readMutation,updatePreferences,retryPreferences,preferenceMutation,maxLoaded:MAX_LOADED};
}
