import { useCallback,useEffect,useRef,useState } from "react";

import {
  PublicReadProtocolError,
  publicReadFailure,
  type PublicReadEvidence,
  type PublicReadFailure,
} from "../public-read/presentation";
import { searchDiscovery } from "./api";
import type { DiscoverySearchPage,DiscoverySearchResult,DiscoverySearchType } from "./types";

export const PUBLIC_SEARCH_PAGE_LIMIT=12;
export const PUBLIC_SEARCH_RETAIN_LIMIT=100;

type AcceptedSearch={
  readonly items:readonly DiscoverySearchResult[];
  readonly nextCursor:string|null;
  readonly suggestions:readonly string[];
  readonly meta:DiscoverySearchPage["meta"];
};

function resultKey(item:DiscoverySearchResult):string{return `${item.type}:${item.id}`;}

function assertSearchPage(
  page:unknown,
  query:string,
  type:DiscoverySearchType,
  requestId:string,
):asserts page is DiscoverySearchPage{
  const value=page&&typeof page==="object"&&!Array.isArray(page)?page as Partial<DiscoverySearchPage>:null;
  const items=value?.items;
  const ids=Array.isArray(items)?items.map(item=>item&&typeof item==="object"
    ?`${String(item.type||"")}:${String(item.id||"")}`:""):[];
  const cursor=value?.next_cursor??null;
  const invalidItem=Array.isArray(items)&&items.some(item=>!item||typeof item!=="object"
    ||typeof item.id!=="string"||!item.id.trim()||!["content","product","store","creator"].includes(item.type));
  if(!Array.isArray(items)||items.length>PUBLIC_SEARCH_PAGE_LIMIT||invalidItem||new Set(ids).size!==ids.length
    ||!Array.isArray(value?.suggestions)||value.suggestions.length>5
    ||value?.meta?.query!==query||value?.meta?.type!==type||value?.meta?.result_count!==items.length
    ||typeof value?.meta?.authenticated!=="boolean"
    ||(cursor!==null&&(typeof cursor!=="string"||!cursor.trim()))
    ||(typeof cursor==="string"&&items.length!==PUBLIC_SEARCH_PAGE_LIMIT)){
    throw new PublicReadProtocolError(
      "PUBLIC_SEARCH_PAGE_PROTOCOL_INVALID",
      "公开搜索分页协议无效，请重新搜索",
      requestId,
    );
  }
}

export function mergeSearchPage(
  current:AcceptedSearch,
  page:DiscoverySearchPage,
  requestedCursor:string,
  requestId:string,
):{readonly accepted:AcceptedSearch;readonly capped:boolean}{
  assertSearchPage(page,current.meta.query,current.meta.type,requestId);
  const existing=new Set(current.items.map(resultKey));
  if(page.meta.authenticated!==current.meta.authenticated){
    throw new PublicReadProtocolError(
      "PUBLIC_SEARCH_CONTINUATION_SCOPE_MISMATCH",
      "搜索登录范围已变化，请重新搜索",
      requestId,
    );
  }
  if((page.next_cursor??null)===requestedCursor||page.items.some(item=>existing.has(resultKey(item)))){
    throw new PublicReadProtocolError(
      "PUBLIC_SEARCH_CONTINUATION_INVALID",
      "公开搜索续页未连续推进，请重新搜索",
      requestId,
    );
  }
  const items=[...current.items,...page.items].slice(0,PUBLIC_SEARCH_RETAIN_LIMIT);
  const capped=items.length>=PUBLIC_SEARCH_RETAIN_LIMIT&&Boolean(page.next_cursor);
  return{accepted:{
    items,nextCursor:capped?null:page.next_cursor??null,
    suggestions:[...new Set([...current.suggestions,...page.suggestions])].slice(0,20),
    meta:{...page.meta,result_count:items.length},
  },capped};
}

export function useUnifiedSearch({
  normalizedQuery,type,presentationDemo,localResults,
}:{
  readonly normalizedQuery:string;
  readonly type:DiscoverySearchType;
  readonly presentationDemo:boolean;
  readonly localResults:readonly DiscoverySearchResult[];
}){
  const [items,setItems]=useState<readonly DiscoverySearchResult[]>([]);
  const [suggestions,setSuggestions]=useState<readonly string[]>([]);
  const [nextCursor,setNextCursor]=useState<string|null>(null);
  const [loading,setLoading]=useState(false);
  const [pageBusy,setPageBusy]=useState(false);
  const [failure,setFailure]=useState<PublicReadFailure|null>(null);
  const [pageFailure,setPageFailure]=useState<PublicReadFailure|null>(null);
  const [evidence,setEvidence]=useState<readonly PublicReadEvidence<"optional","public-search">[]>([]);
  const [capped,setCapped]=useState(false);
  const request=useRef(0);
  const acceptedRef=useRef<AcceptedSearch|null>(null);
  const pageBusyRef=useRef(false);
  const mounted=useRef(true);
  useEffect(()=>()=>{mounted.current=false;},[]);

  useEffect(()=>{
    const version=++request.current;
    acceptedRef.current=null;pageBusyRef.current=false;
    queueMicrotask(()=>{
      if(!mounted.current||request.current!==version)return;
      setPageBusy(false);setFailure(null);setPageFailure(null);setEvidence([]);setCapped(false);
      setItems([]);setNextCursor(null);setSuggestions([]);
      setLoading(Boolean(normalizedQuery&&!presentationDemo));
    });
    if(!normalizedQuery){
      queueMicrotask(()=>{
        if(!mounted.current||request.current!==version)return;
        setItems([]);setNextCursor(null);setSuggestions([]);setLoading(false);
      });
      return;
    }
    if(presentationDemo){
      queueMicrotask(()=>{
        if(!mounted.current||request.current!==version)return;
        setItems(localResults);setNextCursor(null);setSuggestions([]);setLoading(false);
      });
      return;
    }
    const timer=window.setTimeout(()=>{
      setFailure(null);
      void searchDiscovery({query:normalizedQuery,type,limit:PUBLIC_SEARCH_PAGE_LIMIT}).then(result=>{
        assertSearchPage(result.value,normalizedQuery,type,result.evidence.requestId);
        if(!mounted.current||request.current!==version)return;
        const accepted:AcceptedSearch={
          items:result.value.items,nextCursor:result.value.next_cursor??null,
          suggestions:result.value.suggestions,meta:result.value.meta,
        };
        acceptedRef.current=accepted;
        setItems(accepted.items);setNextCursor(accepted.nextCursor);setSuggestions(accepted.suggestions);
        setEvidence([result.evidence]);
      }).catch(cause=>{
        if(!mounted.current||request.current!==version)return;
        acceptedRef.current=null;setItems([]);setNextCursor(null);setSuggestions([]);
        setFailure(publicReadFailure(cause,"PUBLIC_SEARCH_READ_FAILED","搜索服务暂时不可用"));
      }).finally(()=>{
        if(mounted.current&&request.current===version)setLoading(false);
      });
    },280);
    return()=>window.clearTimeout(timer);
  },[localResults,normalizedQuery,presentationDemo,type]);

  const loadMore=useCallback(async()=>{
    const current=acceptedRef.current,cursor=current?.nextCursor;
    if(!current||!cursor||pageBusyRef.current)return false;
    const version=request.current;
    pageBusyRef.current=true;setPageBusy(true);setPageFailure(null);
    try{
      const result=await searchDiscovery({query:normalizedQuery,type,cursor,limit:PUBLIC_SEARCH_PAGE_LIMIT});
      if(!mounted.current||request.current!==version||acceptedRef.current!==current)return false;
      const merged=mergeSearchPage(current,result.value,cursor,result.evidence.requestId);
      acceptedRef.current=merged.accepted;
      setItems(merged.accepted.items);setNextCursor(merged.accepted.nextCursor);
      setSuggestions(merged.accepted.suggestions);setCapped(merged.capped);
      setEvidence(previous=>[...previous,result.evidence]);
      return true;
    }catch(cause){
      if(mounted.current&&request.current===version){
        setPageFailure(publicReadFailure(cause,"PUBLIC_SEARCH_CONTINUATION_READ_FAILED","更多结果暂时无法读取"));
      }
      return false;
    }finally{
      if(mounted.current&&request.current===version){pageBusyRef.current=false;setPageBusy(false);}
    }
  },[normalizedQuery,type]);

  return{items,suggestions,nextCursor,loading,pageBusy,failure,pageFailure,evidence,capped,loadMore} as const;
}
