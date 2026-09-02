import { useCallback,useEffect,useRef,useState } from "react";

import { createAfterSaleMessage,listAfterSaleMessagesPage } from "./api";
import type { AfterSaleMessage } from "./types";

type Intent={readonly fingerprint:string;readonly key:string};

function errorMessage(cause:unknown,fallback:string):string{return cause instanceof Error?cause.message:fallback;}
function unique(items:readonly AfterSaleMessage[]):AfterSaleMessage[]{const ids=new Set<string>();return items.filter(item=>{if(ids.has(item.id))return false;ids.add(item.id);return true;});}

export function useConsumerAfterSaleMessages({accountId,requestId}:{readonly accountId:string;readonly requestId:string}){
  const scope=`${accountId}:${requestId}`,activeScope=useRef(scope),request=useRef(0),mounted=useRef(true),sendIntent=useRef<Intent|null>(null);
  const [items,setItems]=useState<AfterSaleMessage[]>([]),[nextCursor,setNextCursor]=useState<string|null>(null),[loading,setLoading]=useState(true),[error,setError]=useState(""),[pageBusy,setPageBusy]=useState(false),[pageError,setPageError]=useState(""),[sendBusy,setSendBusy]=useState(false),[sendError,setSendError]=useState(""),[notice,setNotice]=useState("");

  const readFirst=useCallback(async()=>{const expected=scope,version=++request.current;setLoading(true);setError("");setPageError("");try{const page=await listAfterSaleMessagesPage("consumer",requestId,{limit:20});if(!mounted.current||activeScope.current!==expected||request.current!==version)return;setItems(unique(page.items));setNextCursor(page.next_cursor);}catch(cause){if(mounted.current&&activeScope.current===expected&&request.current===version)setError(errorMessage(cause,"售后消息读取失败"));}finally{if(mounted.current&&activeScope.current===expected&&request.current===version)setLoading(false);}},[requestId,scope]);

  useEffect(()=>{activeScope.current=scope;mounted.current=true;sendIntent.current=null;const timer=window.setTimeout(()=>void readFirst(),0);return()=>{window.clearTimeout(timer);mounted.current=false;request.current+=1;};},[readFirst,scope]);

  const loadMore=useCallback(async()=>{if(!nextCursor||pageBusy)return;const expected=scope,version=++request.current,cursor=nextCursor;setPageBusy(true);setPageError("");try{const page=await listAfterSaleMessagesPage("consumer",requestId,{cursor,limit:20});if(!mounted.current||activeScope.current!==expected||request.current!==version)return;setItems(current=>unique([...current,...page.items]));setNextCursor(page.next_cursor);}catch(cause){if(mounted.current&&activeScope.current===expected&&request.current===version)setPageError(errorMessage(cause,"更多售后消息读取失败"));}finally{if(mounted.current&&activeScope.current===expected&&request.current===version)setPageBusy(false);}},[nextCursor,pageBusy,requestId,scope]);

  const send=useCallback(async(body:string):Promise<boolean>=>{if(sendBusy)return false;const normalized=body.trim(),fingerprint=JSON.stringify({scope,body:normalized}),intent=sendIntent.current?.fingerprint===fingerprint?sendIntent.current:{fingerprint,key:crypto.randomUUID()},expected=scope;sendIntent.current=intent;setSendBusy(true);setSendError("");setNotice("");try{const authority=await createAfterSaleMessage(requestId,normalized,intent.key);if(!mounted.current||activeScope.current!==expected)return false;setItems(current=>unique([authority,...current]));sendIntent.current=null;setNotice("消息已由服务端确认");return true;}catch(cause){if(mounted.current&&activeScope.current===expected)setSendError(errorMessage(cause,"消息发送失败，请使用同一内容重试"));return false;}finally{if(mounted.current&&activeScope.current===expected)setSendBusy(false);}},[requestId,scope,sendBusy]);

  return{items,nextCursor,loading,error,pageBusy,pageError,sendBusy,sendError,notice,refresh:readFirst,loadMore,send};
}
