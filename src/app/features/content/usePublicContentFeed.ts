import { useCallback,useEffect,useRef,useState } from "react";

import { listPublicContentFeed } from "./api";
import { assertPublicContentFeedPage,mergePublicContentFeedPage } from "./publicContentPresentation";
import { publicReadFailure,type PublicReadEvidence,type PublicReadFailure } from "../public-read/presentation";
import type { ContentFeedItem } from "./types";

export const PUBLIC_CONTENT_FEED_PAGE_LIMIT=20;
export const PUBLIC_CONTENT_FEED_RETAIN_LIMIT=100;

export function usePublicContentFeed({enabled,feed,readScope}:{readonly enabled:boolean;readonly feed:"recommend"|"following";readonly readScope:string}){
  const scope=`${enabled}:${feed}:${readScope}`;
  const [items,setItems]=useState<readonly ContentFeedItem[]>([]);
  const [nextCursor,setNextCursor]=useState<string|null>(null);
  const [loading,setLoading]=useState(enabled);
  const [pageBusy,setPageBusy]=useState(false);
  const [failure,setFailure]=useState<PublicReadFailure|null>(null);
  const [pageFailure,setPageFailure]=useState<PublicReadFailure|null>(null);
  const [evidence,setEvidence]=useState<readonly PublicReadEvidence<"optional","public-content-feed">[]>([]);
  const [capped,setCapped]=useState(false);
  const [revision,setRevision]=useState(0);
  const request=useRef(0),mounted=useRef(true),pageBusyRef=useRef(false);
  const accepted=useRef<{readonly scope:string;readonly items:readonly ContentFeedItem[];readonly nextCursor:string|null}|null>(null);
  useEffect(()=>()=>{mounted.current=false;},[]);

  const load=useCallback(async()=>{
    void revision;
    const version=++request.current;
    accepted.current=null;pageBusyRef.current=false;
    setItems([]);setNextCursor(null);setEvidence([]);setCapped(false);setPageFailure(null);setPageBusy(false);setFailure(null);
    if(!enabled){setLoading(false);return;}
    setLoading(true);
    try{
      const result=await listPublicContentFeed(null,PUBLIC_CONTENT_FEED_PAGE_LIMIT,feed);
      assertPublicContentFeedPage(result.value,PUBLIC_CONTENT_FEED_PAGE_LIMIT,result.evidence.requestId);
      if(!mounted.current||request.current!==version)return;
      const value={scope,items:result.value.items,nextCursor:result.value.next_cursor??null};
      accepted.current=value;setItems(value.items);setNextCursor(value.nextCursor);setEvidence([result.evidence]);
    }catch(cause){
      if(mounted.current&&request.current===version)setFailure(publicReadFailure(cause,"PUBLIC_CONTENT_FEED_READ_FAILED","公开内容流暂时无法读取"));
    }finally{if(mounted.current&&request.current===version)setLoading(false);}
  },[enabled,feed,revision,scope]);

  useEffect(()=>{queueMicrotask(()=>{void load();});},[load]);

  const loadMore=useCallback(async()=>{
    const current=accepted.current,cursor=current?.nextCursor;
    if(!current||current.scope!==scope||!cursor||pageBusyRef.current)return false;
    const version=request.current;
    pageBusyRef.current=true;setPageBusy(true);setPageFailure(null);
    try{
      const result=await listPublicContentFeed(cursor,PUBLIC_CONTENT_FEED_PAGE_LIMIT,feed);
      if(!mounted.current||request.current!==version||accepted.current!==current)return false;
      const merged=mergePublicContentFeedPage(current.items,cursor,result.value,PUBLIC_CONTENT_FEED_PAGE_LIMIT,result.evidence.requestId,PUBLIC_CONTENT_FEED_RETAIN_LIMIT);
      accepted.current={scope,items:merged.items,nextCursor:merged.nextCursor};
      setItems(merged.items);setNextCursor(merged.nextCursor);setCapped(merged.capped);setEvidence(previous=>[...previous,result.evidence]);
      return true;
    }catch(cause){
      if(mounted.current&&request.current===version)setPageFailure(publicReadFailure(cause,"PUBLIC_CONTENT_FEED_CONTINUATION_READ_FAILED","更多公开内容暂时无法读取"));
      return false;
    }finally{if(mounted.current&&request.current===version){pageBusyRef.current=false;setPageBusy(false);}}
  },[feed,scope]);

  return{items,nextCursor,loading,pageBusy,failure,pageFailure,evidence,capped,reload:()=>setRevision(value=>value+1),loadMore} as const;
}
