import { useCallback,useEffect,useRef,useState } from "react";

import { createAfterSaleMessage,listAfterSaleMessagesPage,markAfterSaleMessagesRead } from "./api";
import type { AfterSaleMessage,AfterSaleMessageReadState } from "./types";

type Intent={readonly fingerprint:string;readonly key:string};
type ScopedReadState={readonly scope:string;readonly value:AfterSaleMessageReadState};

function errorMessage(cause:unknown,fallback:string):string{return cause instanceof Error?cause.message:fallback;}
function unique(items:readonly AfterSaleMessage[]):AfterSaleMessage[]{const ids=new Set<string>();return items.filter(item=>{if(ids.has(item.id))return false;ids.add(item.id);return true;});}

export function useConsumerAfterSaleMessages({accountId,requestId}:{readonly accountId:string;readonly requestId:string}){
  const scope=`${accountId}:${requestId}`,activeScope=useRef(scope),request=useRef(0),mounted=useRef(true),sendIntent=useRef<Intent|null>(null),readIntent=useRef<Intent|null>(null);
  const [items,setItems]=useState<AfterSaleMessage[]>([]),[nextCursor,setNextCursor]=useState<string|null>(null),[loading,setLoading]=useState(true),[error,setError]=useState(""),[pageBusy,setPageBusy]=useState(false),[pageError,setPageError]=useState(""),[sendBusy,setSendBusy]=useState(false),[sendError,setSendError]=useState(""),[readBusy,setReadBusy]=useState(false),[readError,setReadError]=useState(""),[scopedReadState,setReadState]=useState<ScopedReadState|null>(null),[notice,setNotice]=useState("");

  const readFirst=useCallback(async()=>{const expected=scope,version=++request.current;setLoading(true);setError("");setPageError("");try{const page=await listAfterSaleMessagesPage("consumer",requestId,{limit:20});if(!mounted.current||activeScope.current!==expected||request.current!==version)return;setItems(unique(page.items));setNextCursor(page.next_cursor);}catch(cause){if(mounted.current&&activeScope.current===expected&&request.current===version)setError(errorMessage(cause,"售后消息读取失败"));}finally{if(mounted.current&&activeScope.current===expected&&request.current===version)setLoading(false);}},[requestId,scope]);

  useEffect(()=>{activeScope.current=scope;mounted.current=true;sendIntent.current=null;readIntent.current=null;const timer=window.setTimeout(()=>void readFirst(),0);return()=>{window.clearTimeout(timer);mounted.current=false;request.current+=1;};},[readFirst,scope]);

  const loadMore=useCallback(async()=>{if(!nextCursor||pageBusy)return;const expected=scope,version=++request.current,cursor=nextCursor;setPageBusy(true);setPageError("");try{const page=await listAfterSaleMessagesPage("consumer",requestId,{cursor,limit:20});if(!mounted.current||activeScope.current!==expected||request.current!==version)return;setItems(current=>unique([...current,...page.items]));setNextCursor(page.next_cursor);}catch(cause){if(mounted.current&&activeScope.current===expected&&request.current===version)setPageError(errorMessage(cause,"更多售后消息读取失败"));}finally{if(mounted.current&&activeScope.current===expected&&request.current===version)setPageBusy(false);}},[nextCursor,pageBusy,requestId,scope]);

  const send=useCallback(async(body:string):Promise<boolean>=>{if(sendBusy)return false;const normalized=body.trim(),fingerprint=JSON.stringify({scope,body:normalized}),intent=sendIntent.current?.fingerprint===fingerprint?sendIntent.current:{fingerprint,key:crypto.randomUUID()},expected=scope;sendIntent.current=intent;setSendBusy(true);setSendError("");setNotice("");try{const authority=await createAfterSaleMessage(requestId,normalized,intent.key);if(!mounted.current||activeScope.current!==expected)return false;setItems(current=>unique([authority,...current]));sendIntent.current=null;setNotice("消息已由服务端确认");return true;}catch(cause){if(mounted.current&&activeScope.current===expected)setSendError(errorMessage(cause,"消息发送失败，请使用同一内容重试"));return false;}finally{if(mounted.current&&activeScope.current===expected)setSendBusy(false);}},[requestId,scope,sendBusy]);

  const markLatestRead=useCallback(async():Promise<boolean>=>{const target=items[0];if(!target||readBusy)return false;const fingerprint=JSON.stringify({scope,messageId:target.id}),intent=readIntent.current?.fingerprint===fingerprint?readIntent.current:{fingerprint,key:crypto.randomUUID()},expected=scope;readIntent.current=intent;setReadBusy(true);setReadError("");setNotice("");try{const authority=await markAfterSaleMessagesRead(requestId,target.id,intent.key);if(!mounted.current||activeScope.current!==expected)return false;setReadState({scope:expected,value:authority});readIntent.current=null;setNotice("已读位置已由服务端确认");return true;}catch(cause){if(mounted.current&&activeScope.current===expected)setReadError(errorMessage(cause,"已读位置确认失败，请重试"));return false;}finally{if(mounted.current&&activeScope.current===expected)setReadBusy(false);}},[items,readBusy,requestId,scope]);

  return{items,nextCursor,loading,error,pageBusy,pageError,sendBusy,sendError,readBusy,readError,readState:scopedReadState?.scope===scope?scopedReadState.value:null,notice,refresh:readFirst,loadMore,send,markLatestRead};
}
