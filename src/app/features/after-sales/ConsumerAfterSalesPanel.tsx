import { useMemo,useState } from "react";
import { RefreshCw } from "lucide-react";

import type { DisplayOrder } from "../../utils/commerce";
import { ConsumerAfterSaleMessages } from "./ConsumerAfterSaleMessages";
import { ConsumerAfterSalesForm,ConsumerAfterSalesList } from "./ConsumerAfterSalesSections";
import type { AfterSaleType } from "./types";
import { useConsumerAfterSales } from "./useConsumerAfterSales";

export function ConsumerAfterSalesPanel({accountId,order}:{readonly accountId:string|null;readonly order:DisplayOrder}){
  if(!accountId||!order.remoteId)return null;
  return <ConsumerAfterSalesPanelBody accountId={accountId} order={order}/>;
}

function ConsumerAfterSalesPanelBody({accountId,order}:{readonly accountId:string;readonly order:DisplayOrder}){
  const state=useConsumerAfterSales({accountId,orderId:order.remoteId!}),[open,setOpen]=useState(false),[reason,setReason]=useState(""),[type,setType]=useState<AfterSaleType>("refund_only"),[messageRequest,setMessageRequest]=useState<(typeof state.items)[number]|null>(null);
  const fulfillment=useMemo(()=>order.fulfillments?.find(item=>["paid","processing","shipped","completed"].includes(item.statusCode)),[order.fulfillments]),createBusy=state.mutationBusy==="create";
  const submit=async()=>{if(!fulfillment||reason.trim().length<4)return;if(await state.submit({fulfillmentId:fulfillment.id,requestType:type,reason})){setOpen(false);setReason("");}};
  return <section className="mb-4 rounded-2xl border border-border bg-card p-4" data-testid="consumer-after-sales-panel" aria-labelledby="consumer-after-sales-heading">
    <div className="flex items-start justify-between gap-3"><div><h2 id="consumer-after-sales-heading" className="text-[14px] font-bold">售后与退款</h2><p className="mt-1 text-[10px] leading-4 text-slate-500">按店铺履约申请；退款结果只认支付渠道权威。</p></div>{fulfillment&&<button type="button" disabled={Boolean(state.mutationBusy)} aria-expanded={open} onClick={()=>setOpen(value=>!value)} className="min-h-11 shrink-0 rounded-full bg-slate-950 px-4 text-[11px] font-bold text-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-600 focus-visible:ring-offset-2 disabled:opacity-50">{open?"收起":"申请售后"}</button>}</div>
    {open&&<ConsumerAfterSalesForm busy={createBusy} onCancel={()=>setOpen(false)} onSubmit={()=>void submit()} reason={reason} setReason={setReason} setType={setType} type={type}/>}
    <ConsumerAfterSalesList items={state.items} loading={state.loading} error={state.error} onRetry={()=>void state.refresh()} mutationBusy={state.mutationBusy} onAction={(item,action)=>void state.act(item,action)} onMessages={setMessageRequest}/>
    {messageRequest&&<ConsumerAfterSaleMessages key={`${accountId}:${messageRequest.id}`} accountId={accountId} request={messageRequest} onClose={()=>setMessageRequest(null)}/>}
    {state.error&&state.items.length>0&&<p role="alert" className="mt-3 rounded-xl bg-rose-50 p-3 text-[11px] leading-5 text-rose-700">{state.error}</p>}
    {state.mutationError&&<p role="alert" className="mt-3 rounded-xl bg-rose-50 p-3 text-[11px] leading-5 text-rose-700">{state.mutationError}</p>}
    {state.notice&&<p role="status" aria-live="polite" className="mt-3 rounded-xl bg-emerald-50 p-3 text-[11px] leading-5 text-emerald-800">{state.notice}</p>}
    {state.pageError&&<p role="alert" className="mt-3 rounded-xl bg-rose-50 p-3 text-[11px] leading-5 text-rose-700">{state.pageError}</p>}
    {state.nextCursor&&<button type="button" disabled={state.pageBusy} aria-busy={state.pageBusy} onClick={()=>void state.loadMore()} className="mt-3 flex min-h-11 w-full items-center justify-center gap-2 rounded-xl bg-white text-[11px] font-bold text-slate-700 ring-1 ring-slate-200 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-600 disabled:opacity-50"><RefreshCw size={14} aria-hidden="true"/>{state.pageBusy?"正在读取":"加载更多售后记录"}</button>}
  </section>;
}
