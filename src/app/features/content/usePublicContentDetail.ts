import { useCallback,useEffect,useRef,useState } from "react";

import { getPublicContent } from "./api";
import { assertPublicContentDetail } from "./publicContentPresentation";
import { publicReadFailure,type PublicReadEvidence,type PublicReadFailure } from "../public-read/presentation";
import type { ContentFeedItem } from "./types";

export function usePublicContentDetail({contentId,enabled,readScope}:{readonly contentId:string;readonly enabled:boolean;readonly readScope:string}){
  const scope=`${enabled}:${contentId}:${readScope}`;
  const [item,setItem]=useState<ContentFeedItem|null>(null),[loading,setLoading]=useState(enabled),[failure,setFailure]=useState<PublicReadFailure|null>(null);
  const [evidence,setEvidence]=useState<PublicReadEvidence<"optional","public-content-detail">|null>(null),[revision,setRevision]=useState(0);
  const request=useRef(0),mounted=useRef(true);
  useEffect(()=>()=>{mounted.current=false;},[]);
  useEffect(()=>{
    void revision;
    const version=++request.current;
    queueMicrotask(()=>{if(mounted.current&&request.current===version){setItem(null);setFailure(null);setEvidence(null);setLoading(enabled);}});
    if(!enabled)return;
    void getPublicContent(contentId).then(result=>{
      assertPublicContentDetail(result.value,contentId,result.evidence.requestId);
      if(!mounted.current||request.current!==version)return;
      setItem(result.value);setEvidence(result.evidence);
    }).catch(cause=>{
      if(mounted.current&&request.current===version)setFailure(publicReadFailure(cause,"PUBLIC_CONTENT_DETAIL_READ_FAILED","公开作品详情暂时无法读取"));
    }).finally(()=>{if(mounted.current&&request.current===version)setLoading(false);});
  },[contentId,enabled,revision,scope]);
  return{item,loading,failure,evidence,reload:useCallback(()=>setRevision(value=>value+1),[])} as const;
}
