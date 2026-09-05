import { useCallback,useEffect,useLayoutEffect,useRef,useState } from "react";
import { readStored } from "../../utils/localStorage";
import type { CreatedProductPayload } from "../creation/types";
import { isValidCreationPayload } from "../creation/validation";
import { publicReadFailure,type PublicReadEvidence,type PublicReadFailure } from "../public-read/presentation";
import { useAccountState } from "../shared/useAccountState";
import type { CreationMutationAuthority,CreationSummary } from "./api";

const CREATION_PAGE_LIMIT=20;
const CREATION_RETAIN_LIMIT=100;

const EMPTY_CREATIONS: CreatedProductPayload[] = [];

type CreationsOptions = {
  accountId: string | null;
  cloudModeEnabled: boolean;
  enabled: boolean;
  hasCloudIdentity: boolean;
  onNotice: (message: string) => void;
  presentationDemo: boolean;
};

export type CreationMutationStatus={
  readonly status:"busy"|"failed"|"succeeded";
  readonly key:string;
  readonly failure:PublicReadFailure|null;
  readonly receipt:CreationMutationAuthority<CreatedProductPayload>["receipt"]|null;
  readonly authorityRequestId:string|null;
};
type MutationState={readonly scope:string;readonly latest:CreationMutationStatus|null};
type PendingSave={readonly fingerprint:string;readonly key:string;readonly payload:CreatedProductPayload};
function baseMutationState(scope:string):MutationState{return{scope,latest:null};}

export function useCreations({accountId,cloudModeEnabled,enabled,hasCloudIdentity,onNotice,presentationDemo}:CreationsOptions) {
  const accountKey = presentationDemo ? "demo" : accountId ?? "anonymous";
  const scope=`${accountKey}:${cloudModeEnabled}:${enabled}:${hasCloudIdentity}:${presentationDemo}`;
  const [items,setItems]=useAccountState(accountKey,()=>presentationDemo?readStored<CreatedProductPayload[]>("atelier.demo.creations",[]).filter(isValidCreationPayload):EMPTY_CREATIONS,EMPTY_CREATIONS);
  const [nextCursor,setNextCursor]=useState<string|null>(null);
  const [loading,setLoading]=useState(false);
  const [failure,setFailure]=useState<PublicReadFailure|null>(null);
  const [pageBusy,setPageBusy]=useState(false);
  const [pageFailure,setPageFailure]=useState<PublicReadFailure|null>(null);
  const [evidence,setEvidence]=useState<readonly PublicReadEvidence<"required","owned-creation-page">[]>([]);
  const [capped,setCapped]=useState(false);
  const pageRevision=useRef(0);
  const sessionRevision=useRef(0);
  const accepted=useRef<readonly CreationSummary<CreatedProductPayload>[]>([]);
  const pageBusyRef=useRef(false);
  const pendingSave=useRef<PendingSave|null>(null);
  const activeSave=useRef<{readonly revision:number;readonly key:string}|null>(null);
  const [mutationState,setMutationState]=useState<MutationState>(()=>baseMutationState(scope));

  useEffect(()=>{if(presentationDemo)window.localStorage.setItem("atelier.demo.creations",JSON.stringify(items));},[items,presentationDemo]);

  useLayoutEffect(()=>{
    sessionRevision.current+=1;
    pendingSave.current=null;
    activeSave.current=null;
  },[accountId,cloudModeEnabled,enabled,hasCloudIdentity,presentationDemo]);

  const load=useCallback(async()=>{
    const version=++pageRevision.current;
    accepted.current=[];pageBusyRef.current=false;
    setNextCursor(null);setFailure(null);setPageFailure(null);setEvidence([]);setCapped(false);setPageBusy(false);
    if(presentationDemo||!enabled||!cloudModeEnabled||!hasCloudIdentity){setLoading(false);return false;}
    setLoading(true);
    try{
      const [{listCreationPage},{assertCreationPayloads}]=await Promise.all([import("./api"),import("./presentation")]);
      const page=await listCreationPage<CreatedProductPayload>(null,CREATION_PAGE_LIMIT);
      assertCreationPayloads(page,page.evidence.requestId);
      if(pageRevision.current!==version)return false;
      accepted.current=page.items;setItems(page.items.map(item=>item.payload));setNextCursor(page.nextCursor);setEvidence([page.evidence]);
      return true;
    }catch(cause){
      if(pageRevision.current===version){const next=publicReadFailure(cause,"CREATION_PAGE_READ_FAILED","账号作品加载失败，请重新读取");setFailure(next);onNotice(next.message);}
      return false;
    }finally{if(pageRevision.current===version)setLoading(false);}
  },[cloudModeEnabled,enabled,hasCloudIdentity,onNotice,presentationDemo,setItems]);

  useEffect(()=>{
    let active=true;
    void Promise.resolve().then(()=>{if(active)return load();});
    return()=>{active=false;pageRevision.current+=1;};
  },[load,scope]);

  const loadMore=useCallback(async()=>{
    const cursor=nextCursor;
    if(!cursor||pageBusyRef.current)return false;
    const version=pageRevision.current;
    pageBusyRef.current=true;setPageBusy(true);setPageFailure(null);
    try{
      const [{listCreationPage},{mergeCreationPages}]=await Promise.all([import("./api"),import("./presentation")]);
      const page=await listCreationPage<CreatedProductPayload>(cursor,CREATION_PAGE_LIMIT);
      if(pageRevision.current!==version)return false;
      const merged=mergeCreationPages(accepted.current,cursor,page);
      accepted.current=merged.items;setItems(merged.items.map(item=>item.payload));setNextCursor(merged.nextCursor);setCapped(merged.capped);setEvidence(current=>[...current,page.evidence]);
      return true;
    }catch(cause){
      if(pageRevision.current===version)setPageFailure(publicReadFailure(cause,"CREATION_CONTINUATION_READ_FAILED","更多作品暂时无法加载，请使用同一游标重试"));
      return false;
    }finally{if(pageRevision.current===version){pageBusyRef.current=false;setPageBusy(false);}}
  },[nextCursor,setItems]);

  const executeSave=useCallback(async(payload:CreatedProductPayload):Promise<boolean>=>{
    if(activeSave.current)return false;
    const fingerprint=JSON.stringify(payload),previous=pendingSave.current,intent=previous?.fingerprint===fingerprint?previous:{fingerprint,key:crypto.randomUUID(),payload};
    pendingSave.current=intent;
    const revision=sessionRevision.current;
    activeSave.current={revision,key:intent.key};
    pageRevision.current+=1;pageBusyRef.current=false;setLoading(false);setPageBusy(false);setPageFailure(null);
    setMutationState({scope,latest:{status:"busy",key:intent.key,failure:null,receipt:null,authorityRequestId:null}});
    try{
      const {saveCreation}=await import("./api");
      const result=await saveCreation(payload,intent.key);
      if(sessionRevision.current!==revision)return false;
      if(!isValidCreationPayload(result.creation.payload))throw new Error("作品保存后的权威内容无法安全展示，请使用同一草稿重试");
      accepted.current=[result.creation,...accepted.current.filter(item=>item.id!==result.creation.id&&item.payload.item.id!==result.creation.payload.item.id)].slice(0,CREATION_RETAIN_LIMIT);
      if(accepted.current.length>=CREATION_RETAIN_LIMIT&&nextCursor!==null){setNextCursor(null);setCapped(true);}
      setItems(accepted.current.map(item=>item.payload));pendingSave.current=null;
      setMutationState({scope,latest:{status:"succeeded",key:intent.key,failure:null,receipt:result.receipt,authorityRequestId:result.authorityRequestId}});
      onNotice("作品已保存到我的创作");
      return true;
    }catch(cause){
      if(sessionRevision.current===revision){const next=publicReadFailure(cause,"CREATION_MUTATION_WRITE_FAILED","作品保存未获服务端权威确认，请使用同一草稿重试");setMutationState({scope,latest:{status:"failed",key:intent.key,failure:next,receipt:null,authorityRequestId:null}});onNotice(next.message);}
      return false;
    }finally{if(activeSave.current?.revision===revision&&activeSave.current.key===intent.key)activeSave.current=null;}
  },[nextCursor,onNotice,scope,setItems]);

  const save=useCallback(async(payload:CreatedProductPayload)=>{
    if(presentationDemo){setItems(current=>[payload,...current.filter(item=>item.item.id!==payload.item.id)]);onNotice("演示作品已保存到本机（未连接网络）");return true;}
    if(!cloudModeEnabled||!hasCloudIdentity){onNotice("未连接真实作品服务，草稿已保留");return false;}
    return executeSave(payload);
  },[cloudModeEnabled,executeSave,hasCloudIdentity,onNotice,presentationDemo,setItems]);

  const scopedMutation=mutationState.scope===scope?mutationState:baseMutationState(scope);
  const retryLatest=useCallback(()=>pendingSave.current?executeSave(pendingSave.current.payload):Promise.resolve(false),[executeSave]);

  return{items,save,hasMore:nextCursor!==null,loadMore,loading,failure,pageBusy,pageFailure,evidence,capped,reload:load,latestMutation:scopedMutation.latest,retryLatest};
}
