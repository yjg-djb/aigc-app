import { useCallback,useEffect,useLayoutEffect,useRef,useState } from "react";
import { publicReadFailure,type PublicReadEvidence,type PublicReadFailure } from "../public-read/presentation";
import { setContentFollow,setContentReaction,type ContentInteractionMutationAuthority } from "./api";
import type { ContentFeedItem,ContentReactionKind } from "./types";

export type PublicContentInteractionKind="follow"|ContentReactionKind;
type InteractionInput=
  |{readonly kind:"follow";readonly targetId:string;readonly authorityCreationId:string;readonly active:boolean}
  |{readonly kind:ContentReactionKind;readonly targetId:string;readonly authorityCreationId:string;readonly active:boolean};
type InteractionRecord=InteractionInput&{readonly scope:string;readonly key:string;readonly revision:number;readonly status:"busy"|"failed"};
export type PublicContentInteractionStatus=InteractionInput&{
  readonly key:string;
  readonly status:"busy"|"failed"|"succeeded";
  readonly failure:PublicReadFailure|null;
  readonly receipt:ContentInteractionMutationAuthority["receipt"]|null;
  readonly authorityEvidence:readonly PublicReadEvidence<"optional","public-content-detail">[];
};
type ControllerState={
  readonly scope:string;
  readonly authority:Readonly<Record<string,ContentFeedItem>>;
  readonly following:Readonly<Record<string,boolean>>;
  readonly busy:Readonly<Record<string,boolean>>;
  readonly latest:PublicContentInteractionStatus|null;
};

function operationKey(input:InteractionInput):string{return`${input.kind}:${input.targetId}`;}
function sameIntent(left:InteractionRecord,input:InteractionInput,scope:string):boolean{return left.scope===scope&&left.kind===input.kind&&left.targetId===input.targetId&&left.authorityCreationId===input.authorityCreationId&&left.active===input.active;}
function baseState(scope:string):ControllerState{return{scope,authority:{},following:{},busy:{},latest:null};}

export function usePublicContentInteractions({readScope}:{readonly readScope:string}){
  const scopeRef=useRef(readScope),mountedRef=useRef(true),recordsRef=useRef(new Map<string,InteractionRecord>()),revisionRef=useRef(0);
  const [state,setState]=useState<ControllerState>(()=>baseState(readScope));
  useLayoutEffect(()=>{scopeRef.current=readScope;recordsRef.current.clear();revisionRef.current+=1;},[readScope]);
  useEffect(()=>()=>{mountedRef.current=false;},[]);

  const invoke=useCallback(async(input:InteractionInput):Promise<void>=>{
    const scope=scopeRef.current,operation=operationKey(input),existing=recordsRef.current.get(operation);
    if(existing?.status==="busy"&&existing.scope===scope)return;
    const key=existing&&sameIntent(existing,input,scope)?existing.key:crypto.randomUUID(),revision=++revisionRef.current;
    const record:InteractionRecord={...input,scope,key,revision,status:"busy"};recordsRef.current.set(operation,record);
    setState(current=>{const owned=current.scope===scope?current:baseState(scope);return{...owned,busy:{...owned.busy,[operation]:true},latest:{...input,key,status:"busy",failure:null,receipt:null,authorityEvidence:[]}};});
    try{
      const result=input.kind==="follow"
        ?await setContentFollow(input.targetId,input.authorityCreationId,input.active,key)
        :await setContentReaction(input.targetId,input.kind,input.active,key);
      const owned=recordsRef.current.get(operation);
      if(!mountedRef.current||scopeRef.current!==scope||owned?.revision!==revision)return;
      recordsRef.current.delete(operation);
      setState(current=>{
        const scoped=current.scope===scope?current:baseState(scope),busy={...scoped.busy};delete busy[operation];
        return{...scoped,authority:{...scoped.authority,[result.content.id]:result.content},following:input.kind==="follow"?{...scoped.following,[input.targetId]:result.content.viewer_following}:scoped.following,busy,latest:{...input,key,status:"succeeded",failure:null,receipt:result.receipt,authorityEvidence:result.authorityEvidence}};
      });
    }catch(cause){
      const owned=recordsRef.current.get(operation);
      if(!mountedRef.current||scopeRef.current!==scope||owned?.revision!==revision)return;
      recordsRef.current.set(operation,{...record,status:"failed"});
      const failure=publicReadFailure(cause,"CONTENT_INTERACTION_WRITE_FAILED","内容互动未获服务端权威确认，请保留当前意图并重试");
      setState(current=>{const scoped=current.scope===scope?current:baseState(scope),busy={...scoped.busy};delete busy[operation];return{...scoped,busy,latest:{...input,key,status:"failed",failure,receipt:null,authorityEvidence:[]}};});
    }
  },[]);

  const scoped=state.scope===readScope?state:baseState(readScope);
  const follow=useCallback((creatorId:string,authorityCreationId:string,active:boolean)=>invoke({kind:"follow",targetId:creatorId,authorityCreationId,active}),[invoke]);
  const react=useCallback((creationId:string,kind:ContentReactionKind,active:boolean)=>invoke({kind,targetId:creationId,authorityCreationId:creationId,active}),[invoke]);
  const retryLatest=useCallback(()=>scoped.latest?.status==="failed"?invoke({kind:scoped.latest.kind,targetId:scoped.latest.targetId,authorityCreationId:scoped.latest.authorityCreationId,active:scoped.latest.active}):Promise.resolve(),[invoke,scoped.latest]);
  return{
    authority:scoped.authority,
    authorityFor:(creationId:string)=>scoped.authority[creationId]??null,
    followingFor:(creatorId:string,fallback:boolean)=>scoped.following[creatorId]??fallback,
    isBusy:(kind:PublicContentInteractionKind,targetId:string)=>Boolean(scoped.busy[`${kind}:${targetId}`]),
    latest:scoped.latest,
    follow,
    react,
    retryLatest,
  };
}
