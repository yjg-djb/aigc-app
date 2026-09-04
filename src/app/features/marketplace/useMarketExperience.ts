import { useCallback,useEffect,useRef,useState } from "react";

import { getPublicMarketExperience } from "./api";
import {
  PublicReadProtocolError,
  publicReadFailure,
  type PublicReadEvidence,
  type PublicReadFailure,
} from "../public-read/presentation";
import type { PublicMarketExperience } from "./types";

export const PUBLIC_MARKET_EXPERIENCE_PAGE_LIMIT=50;
export const PUBLIC_MARKET_EXPERIENCE_RETAIN_LIMIT=100;

function versionScope(value:PublicMarketExperience):string{
  return JSON.stringify({
    id:value.version.id,version_no:value.version.version_no,cache_version:value.version.cache_version,
    status:value.version.status,source:value.version.source,
  });
}

function assertExperiencePage(page:unknown,traceId:string):asserts page is PublicMarketExperience{
  const value=page&&typeof page==="object"&&!Array.isArray(page)?page as Partial<PublicMarketExperience>:null;
  const items=value?.items;
  const ids=Array.isArray(items)?items.map(item=>item?.id):[];
  const cursor=value?.next_cursor;
  const version=value?.version;
  if(!version||typeof version.id!=="string"||typeof version.cache_version!=="string"
    ||!Array.isArray(items)||items.length>PUBLIC_MARKET_EXPERIENCE_PAGE_LIMIT
    ||ids.some(id=>typeof id!=="string"||!id.trim())||new Set(ids).size!==ids.length
    ||(cursor!==null&&(typeof cursor!=="string"||!cursor.trim()))
    ||(typeof cursor==="string"&&items.length!==PUBLIC_MARKET_EXPERIENCE_PAGE_LIMIT)){
    throw new PublicReadProtocolError(
      "PUBLIC_MARKET_EXPERIENCE_PAGE_PROTOCOL_INVALID",
      "公开市场栏目分页协议无效，请重新加载",
      traceId,
    );
  }
}

export function mergeExperiencePage(
  current:PublicMarketExperience,
  next:PublicMarketExperience,
  requestedCursor:string,
  traceId:string,
):{readonly experience:PublicMarketExperience;readonly capped:boolean}{
  assertExperiencePage(next,traceId);
  const existing=new Set(current.items.map(item=>item.id));
  if(versionScope(current)!==versionScope(next)||next.fallback!==current.fallback){
    throw new PublicReadProtocolError(
      "PUBLIC_MARKET_EXPERIENCE_CONTINUATION_SCOPE_MISMATCH",
      "市场发布版本已变化，请重新加载",
      traceId,
    );
  }
  if(next.next_cursor===requestedCursor||next.items.some(item=>existing.has(item.id))){
    throw new PublicReadProtocolError(
      "PUBLIC_MARKET_EXPERIENCE_CONTINUATION_INVALID",
      "公开市场栏目续页未连续推进，请重新加载",
      traceId,
    );
  }
  const items=[...current.items,...next.items].slice(0,PUBLIC_MARKET_EXPERIENCE_RETAIN_LIMIT);
  const capped=items.length>=PUBLIC_MARKET_EXPERIENCE_RETAIN_LIMIT&&next.next_cursor!==null;
  return{experience:{...current,items,next_cursor:capped?null:next.next_cursor},capped};
}

export function useMarketExperience(enabled = true) {
  const [experience,setExperience] = useState<PublicMarketExperience | null>(null);
  const [loading,setLoading] = useState(enabled);
  const [failure,setFailure] = useState<PublicReadFailure|null>(null);
  const [pageBusy,setPageBusy]=useState(false);
  const [pageFailure,setPageFailure]=useState<PublicReadFailure|null>(null);
  const [evidence,setEvidence]=useState<readonly PublicReadEvidence<"none","public-market-experience">[]>([]);
  const [capped,setCapped]=useState(false);
  const [revision,setRevision] = useState(0);
  const request=useRef(0);
  const experienceRef=useRef<PublicMarketExperience|null>(null);
  const pageBusyRef=useRef(false);
  const mounted=useRef(true);
  useEffect(()=>()=>{mounted.current=false;},[]);

  const load = useCallback(async () => {
    if (!enabled) return;
    void revision;
    const version=++request.current;
    setLoading(true);
    setFailure(null);setPageFailure(null);setPageBusy(false);pageBusyRef.current=false;
    setEvidence([]);setCapped(false);
    try {
      const result=await getPublicMarketExperience(null,PUBLIC_MARKET_EXPERIENCE_PAGE_LIMIT);
      assertExperiencePage(result.value,result.evidence.requestId);
      if(!mounted.current||request.current!==version)return;
      experienceRef.current=result.value;
      setExperience(result.value);setEvidence([result.evidence]);
    } catch (cause) {
      if(mounted.current&&request.current===version){
        experienceRef.current=null;setExperience(null);
        setFailure(publicReadFailure(cause,"PUBLIC_MARKET_EXPERIENCE_READ_FAILED","市场运营数据暂时无法载入"));
      }
    } finally {
      if(mounted.current&&request.current===version)setLoading(false);
    }
  },[enabled,revision]);

  const loadMore=useCallback(async()=>{
    const current=experienceRef.current,cursor=current?.next_cursor;
    if(!current||!cursor||pageBusyRef.current)return false;
    const version=request.current;
    pageBusyRef.current=true;setPageBusy(true);setPageFailure(null);
    try{
      const result=await getPublicMarketExperience(cursor,PUBLIC_MARKET_EXPERIENCE_PAGE_LIMIT);
      if(!mounted.current||request.current!==version||experienceRef.current!==current)return false;
      const accepted=mergeExperiencePage(current,result.value,cursor,result.evidence.requestId);
      experienceRef.current=accepted.experience;
      setExperience(accepted.experience);setCapped(accepted.capped);
      setEvidence(previous=>[...previous,result.evidence]);
      return true;
    }catch(cause){
      if(mounted.current&&request.current===version){
        setPageFailure(publicReadFailure(cause,"PUBLIC_MARKET_EXPERIENCE_CONTINUATION_READ_FAILED","更多市场栏目暂时无法加载"));
      }
      return false;
    }finally{
      if(mounted.current&&request.current===version){pageBusyRef.current=false;setPageBusy(false);}
    }
  },[]);

  useEffect(() => {
    queueMicrotask(() => { void load(); });
  },[load]);
  return {
    experience,loading,error:failure?.message||"",failure,reload:() => setRevision(value=>value+1),
    loadMore,pageBusy,pageFailure,evidence,capped,
  } as const;
}
