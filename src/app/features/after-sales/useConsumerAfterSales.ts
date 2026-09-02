import { useCallback,useEffect,useRef,useState } from "react";

import { actAfterSale,createAfterSale,listAfterSalesPage } from "./api";
import type { AfterSaleRequest,AfterSaleType } from "./types";

type Intent={readonly fingerprint:string;readonly key:string};
type CreateInput={readonly fulfillmentId:string;readonly requestType:AfterSaleType;readonly reason:string};

function message(cause:unknown,fallback:string):string{return cause instanceof Error?cause.message:fallback;}
function unique(items:readonly AfterSaleRequest[]):AfterSaleRequest[]{const ids=new Set<string>();return items.filter(item=>{if(ids.has(item.id))return false;ids.add(item.id);return true;});}

export function useConsumerAfterSales({accountId,orderId}:{readonly accountId:string;readonly orderId:string}){
  const scope=`${accountId}:${orderId}`,activeScope=useRef(scope),request=useRef(0),mounted=useRef(true),createIntent=useRef<Intent|null>(null),actionIntent=useRef<Intent|null>(null);
  const [items,setItems]=useState<AfterSaleRequest[]>([]),[nextCursor,setNextCursor]=useState<string|null>(null),[loading,setLoading]=useState(true),[error,setError]=useState(""),[pageBusy,setPageBusy]=useState(false),[pageError,setPageError]=useState(""),[mutationBusy,setMutationBusy]=useState(""),[mutationError,setMutationError]=useState(""),[notice,setNotice]=useState("");

  const readFirst=useCallback(async(showLoading=true)=>{const expected=scope,version=++request.current;if(showLoading)setLoading(true);setError("");setPageError("");try{const page=await listAfterSalesPage("consumer",{orderId,limit:20});if(!mounted.current||activeScope.current!==expected||request.current!==version)return;setItems(unique(page.items));setNextCursor(page.next_cursor);}catch(cause){if(mounted.current&&activeScope.current===expected&&request.current===version)setError(message(cause,"售后记录读取失败"));}finally{if(mounted.current&&activeScope.current===expected&&request.current===version)setLoading(false);}},[orderId,scope]);

  useEffect(()=>{activeScope.current=scope;mounted.current=true;const timer=window.setTimeout(()=>void readFirst(false),0);return()=>{window.clearTimeout(timer);mounted.current=false;request.current+=1;};},[readFirst,scope]);

  const loadMore=useCallback(async()=>{if(!nextCursor||pageBusy)return;const expected=scope,version=++request.current,cursor=nextCursor;setPageBusy(true);setPageError("");try{const page=await listAfterSalesPage("consumer",{orderId,cursor,limit:20});if(!mounted.current||activeScope.current!==expected||request.current!==version)return;setItems(current=>unique([...current,...page.items]));setNextCursor(page.next_cursor);}catch(cause){if(mounted.current&&activeScope.current===expected&&request.current===version)setPageError(message(cause,"更多售后记录读取失败"));}finally{if(mounted.current&&activeScope.current===expected&&request.current===version)setPageBusy(false);}},[nextCursor,orderId,pageBusy,scope]);

  const submit=useCallback(async(input:CreateInput):Promise<boolean>=>{if(mutationBusy)return false;const normalized={fulfillmentId:input.fulfillmentId,requestType:input.requestType,reasonCode:"other",reason:input.reason.trim(),evidence:{}},fingerprint=JSON.stringify({scope,...normalized}),intent=createIntent.current?.fingerprint===fingerprint?createIntent.current:{fingerprint,key:crypto.randomUUID()},expected=scope;createIntent.current=intent;setMutationBusy("create");setMutationError("");setNotice("");try{const authority=await createAfterSale(normalized,intent.key);if(!mounted.current||activeScope.current!==expected)return false;setItems(current=>unique([authority,...current]));createIntent.current=null;setNotice("售后申请已由服务端确认");return true;}catch(cause){if(mounted.current&&activeScope.current===expected)setMutationError(message(cause,"售后申请失败，请使用同一意图重试"));return false;}finally{if(mounted.current&&activeScope.current===expected)setMutationBusy("");}},[mutationBusy,scope]);

  const act=useCallback(async(item:AfterSaleRequest,action:"escalate"|"withdraw")=>{if(mutationBusy)return;const note=action==="escalate"?"申请平台复核":"用户撤回售后申请",fingerprint=JSON.stringify({scope,id:item.id,action,note}),intent=actionIntent.current?.fingerprint===fingerprint?actionIntent.current:{fingerprint,key:crypto.randomUUID()},expected=scope;actionIntent.current=intent;setMutationBusy(item.id);setMutationError("");setNotice("");try{const authority=await actAfterSale("consumer",item.id,{action,note},intent.key);if(!mounted.current||activeScope.current!==expected)return;setItems(current=>current.map(entry=>entry.id===authority.id?authority:entry));actionIntent.current=null;setNotice(action==="escalate"?"平台复核申请已由服务端确认":"撤回状态已由服务端确认");}catch(cause){if(mounted.current&&activeScope.current===expected)setMutationError(message(cause,"售后状态更新失败，请使用同一意图重试"));}finally{if(mounted.current&&activeScope.current===expected)setMutationBusy("");}},[mutationBusy,scope]);

  return{items,nextCursor,loading,error,pageBusy,pageError,mutationBusy,mutationError,notice,refresh:readFirst,loadMore,submit,act};
}
