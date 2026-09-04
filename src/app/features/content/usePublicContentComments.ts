import { useCallback,useEffect,useRef,useState } from "react";

import { listPublicContentComments } from "./api";
import { assertPublicContentCommentPage,mergePublicContentCommentPage } from "./publicContentPresentation";
import { publicReadFailure,type PublicReadEvidence,type PublicReadFailure } from "../public-read/presentation";
import type { ContentComment } from "./types";

export const PUBLIC_CONTENT_COMMENT_PAGE_LIMIT=20;
export const PUBLIC_CONTENT_COMMENT_RETAIN_LIMIT=100;

export function usePublicContentComments({creationId,enabled,readScope}:{readonly creationId:string|null;readonly enabled:boolean;readonly readScope:string}){
  const scope=`${enabled}:${creationId??"none"}:${readScope}`;
  const [items,setItems]=useState<readonly ContentComment[]>([]),[nextCursor,setNextCursor]=useState<string|null>(null);
  const [loading,setLoading]=useState(enabled),[pageBusy,setPageBusy]=useState(false);
  const [failure,setFailure]=useState<PublicReadFailure|null>(null),[pageFailure,setPageFailure]=useState<PublicReadFailure|null>(null);
  const [evidence,setEvidence]=useState<readonly PublicReadEvidence<"optional","public-content-comments">[]>([]),[capped,setCapped]=useState(false),[revision,setRevision]=useState(0);
  const request=useRef(0),authorityRevision=useRef(0),mounted=useRef(true),pageBusyRef=useRef(false);
  const accepted=useRef<{readonly scope:string;readonly items:readonly ContentComment[];readonly nextCursor:string|null}|null>(null);
  useEffect(()=>()=>{mounted.current=false;},[]);

  const load=useCallback(async()=>{
    void revision;
    const version=++request.current;
    accepted.current=null;pageBusyRef.current=false;authorityRevision.current=0;
    setItems([]);setNextCursor(null);setEvidence([]);setCapped(false);setPageFailure(null);setPageBusy(false);setFailure(null);
    if(!enabled||!creationId){setLoading(false);return;}
    setLoading(true);
    try{
      const result=await listPublicContentComments(creationId,null,PUBLIC_CONTENT_COMMENT_PAGE_LIMIT);
      assertPublicContentCommentPage(result.value,creationId,PUBLIC_CONTENT_COMMENT_PAGE_LIMIT,result.evidence.requestId);
      if(!mounted.current||request.current!==version)return;
      const value={scope,items:result.value.items,nextCursor:result.value.next_cursor??null};
      accepted.current=value;setItems(value.items);setNextCursor(value.nextCursor);setEvidence([result.evidence]);
    }catch(cause){
      if(mounted.current&&request.current===version)setFailure(publicReadFailure(cause,"PUBLIC_CONTENT_COMMENT_READ_FAILED","公开评论暂时无法读取"));
    }finally{if(mounted.current&&request.current===version)setLoading(false);}
  },[creationId,enabled,revision,scope]);
  useEffect(()=>{queueMicrotask(()=>{void load();});},[load]);

  const loadMore=useCallback(async()=>{
    const current=accepted.current,cursor=current?.nextCursor;
    if(!creationId||!current||current.scope!==scope||!cursor||pageBusyRef.current)return false;
    const version=request.current,expectedAuthority=authorityRevision.current;
    pageBusyRef.current=true;setPageBusy(true);setPageFailure(null);
    try{
      const result=await listPublicContentComments(creationId,cursor,PUBLIC_CONTENT_COMMENT_PAGE_LIMIT);
      if(!mounted.current||request.current!==version||accepted.current!==current||authorityRevision.current!==expectedAuthority)return false;
      const merged=mergePublicContentCommentPage(current.items,creationId,cursor,result.value,PUBLIC_CONTENT_COMMENT_PAGE_LIMIT,result.evidence.requestId,PUBLIC_CONTENT_COMMENT_RETAIN_LIMIT);
      accepted.current={scope,items:merged.items,nextCursor:merged.nextCursor};
      setItems(merged.items);setNextCursor(merged.nextCursor);setCapped(merged.capped);setEvidence(previous=>[...previous,result.evidence]);
      return true;
    }catch(cause){
      if(mounted.current&&request.current===version&&authorityRevision.current===expectedAuthority)setPageFailure(publicReadFailure(cause,"PUBLIC_CONTENT_COMMENT_CONTINUATION_READ_FAILED","更多公开评论暂时无法读取"));
      return false;
    }finally{if(mounted.current&&request.current===version){pageBusyRef.current=false;setPageBusy(false);}}
  },[creationId,scope]);

  const acceptCreated=useCallback((comment:ContentComment)=>{
    if(!creationId||comment.creation_id!==creationId)return;
    authorityRevision.current+=1;
    setItems(current=>{
      const next=[comment,...current.filter(item=>item.id!==comment.id)].slice(0,PUBLIC_CONTENT_COMMENT_RETAIN_LIMIT);
      if(accepted.current?.scope===scope)accepted.current={...accepted.current,items:next};
      return next;
    });
    setFailure(null);setPageFailure(null);
  },[creationId,scope]);

  return{items,nextCursor,loading,pageBusy,failure,pageFailure,evidence,capped,reload:()=>setRevision(value=>value+1),loadMore,acceptCreated} as const;
}
