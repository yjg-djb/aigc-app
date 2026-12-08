import { AlertTriangle,Boxes,Loader2,RefreshCw } from "lucide-react";

import type { InventoryAlertResult,InventoryMovement } from "../catalog/types";
import { useMerchantInventoryCenter } from "./useMerchantInventoryCenter";

function Busy({label}:{label:string}){return <p role="status" aria-live="polite" className="flex items-center justify-center gap-2 py-8 text-[11px] font-bold text-slate-500"><Loader2 size={15} className="animate-spin"/>{label}</p>;}
function ErrorState({message,label,onRetry}:{message:string;label:string;onRetry:()=>void}){return <div role="alert" aria-live="assertive" className="rounded-[14px] bg-rose-50 p-3 text-[11px] font-bold text-rose-700"><p>{message}</p><button type="button" onClick={onRetry} className="mt-2 min-h-11 rounded-[13px] bg-white px-4 ring-1 ring-rose-200 active:bg-rose-100">{label}</button></div>;}

function AlertSection({alerts,loading,loadingMore,error,continuationError,onRetry,onLoadMore}:{alerts:InventoryAlertResult|null;loading:boolean;loadingMore:boolean;error:string;continuationError:string;onRetry:()=>void;onLoadMore:()=>void}){
  return <section aria-labelledby="merchant-inventory-alerts-title" aria-busy={loading||loadingMore} className="rounded-[22px] bg-white p-4 ring-1 ring-slate-100">
    <h2 id="merchant-inventory-alerts-title" className="mb-3 text-[14px] font-extrabold">需处理规格</h2>
    {loading?<Busy label="正在读取库存预警"/>:error?<ErrorState message={error} label="重试读取库存预警" onRetry={onRetry}/>:alerts?.items.length?<div className="space-y-2">{alerts.items.map(item=><article key={item.variant_id} className="flex items-center justify-between gap-3 rounded-[14px] bg-slate-50 p-3"><div><p className="text-[11px] font-extrabold text-slate-800">{item.product_name} · {item.variant_name}</p><p className="mt-1 text-[9px] text-slate-500">阈值 {item.low_stock_threshold} · {item.variant_sku||"无 SKU"}</p></div><span aria-label={`${item.variant_name}库存 ${item.stock}`} className={`shrink-0 rounded-full px-2 py-1 text-[10px] font-extrabold ${item.stock===0?"bg-red-50 text-red-700":"bg-amber-50 text-amber-700"}`}>库存 {item.stock}</span></article>)}</div>:<p className="py-8 text-center text-[11px] text-slate-500">当前没有低库存预警</p>}
    {continuationError&&<div className="mt-3"><ErrorState message={continuationError} label="重试加载更多预警" onRetry={onLoadMore}/></div>}
    {alerts?.has_more&&!continuationError&&<button type="button" aria-busy={loadingMore} disabled={loadingMore} onClick={onLoadMore} className="mt-3 min-h-11 w-full rounded-[13px] bg-slate-100 px-4 text-[11px] font-extrabold text-slate-700 active:bg-slate-200 disabled:opacity-60">{loadingMore?"正在加载更多预警":"加载更多预警"}</button>}
  </section>;
}

const MOVEMENT_SOURCE_LABELS: Record<string, string> = {
  checkout: "买家下单扣减",
  manual: "商家手工调整",
  variant_generation: "批量生成规格",
  order_restore: "取消订单回补",
  order_expiry: "超时未付释放",
  refund_inventory_compensation: "售后退款回补",
};

function MovementSection({items,loading,loadingMore,error,continuationError,hasMore,onRetry,onLoadMore}:{items:InventoryMovement[];loading:boolean;loadingMore:boolean;error:string;continuationError:string;hasMore:boolean;onRetry:()=>void;onLoadMore:()=>void}){
  return <section aria-labelledby="merchant-inventory-movements-title" aria-busy={loading||loadingMore} className="rounded-[22px] bg-white p-4 ring-1 ring-slate-100">
    <div className="mb-3 flex items-center gap-2"><Boxes size={16}/><h2 id="merchant-inventory-movements-title" className="text-[14px] font-extrabold">库存流水</h2></div>
    {loading?<Busy label="正在读取库存流水"/>:error?<ErrorState message={error} label="重试读取库存流水" onRetry={onRetry}/>:items.length?<div className="space-y-3">{items.map(item=><article key={item.id} className="border-b border-slate-100 pb-3 text-[10px] last:border-0"><div className="flex justify-between gap-3"><strong className="text-slate-700">{item.product_name} · {item.variant_name}</strong><span className={item.delta<0?"text-red-600":"text-emerald-700"}>{item.delta>0?"+":""}{item.delta}</span></div><p className="mt-1 leading-4 text-slate-500">{item.previous_stock??"--"} → {item.new_stock??"已删除"} · {item.reason||MOVEMENT_SOURCE_LABELS[item.source]||item.source} · {new Date(item.created_at).toLocaleString("zh-CN")}</p></article>)}</div>:<p className="py-8 text-center text-[11px] text-slate-500">暂无库存变更记录</p>}
    {continuationError&&<div className="mt-3"><ErrorState message={continuationError} label="重试加载更多流水" onRetry={onLoadMore}/></div>}
    {hasMore&&!continuationError&&<button type="button" aria-busy={loadingMore} disabled={loadingMore} onClick={onLoadMore} className="mt-3 min-h-11 w-full rounded-[13px] bg-slate-100 px-4 text-[11px] font-extrabold text-slate-700 active:bg-slate-200 disabled:opacity-60">{loadingMore?"正在加载更多流水":"加载更多流水"}</button>}
  </section>;
}

export function MerchantInventoryCenter(){
  const state=useMerchantInventoryCenter(),refreshing=state.alertsLoading||state.movementsLoading;
  return <div className="space-y-4">
    <section className="rounded-[22px] bg-slate-950 p-4 text-white"><div className="flex items-center justify-between gap-3"><div className="flex items-center gap-2"><AlertTriangle size={17}/><h2 className="text-[15px] font-extrabold">库存预警</h2></div><button type="button" onClick={()=>{void state.reloadAlerts();void state.reloadMovements();}} aria-label="刷新库存预警与流水" aria-busy={refreshing} disabled={refreshing} className="flex h-11 w-11 items-center justify-center rounded-full bg-white/10 active:bg-white/20 disabled:opacity-60"><RefreshCw size={15} className={refreshing?"animate-spin":""}/></button></div>
      <div className="mt-4 grid grid-cols-4 gap-2 text-center" aria-label="库存预警汇总">{[[state.alerts?.summary.total||0,"全部"],[state.alerts?.summary.out_of_stock||0,"缺货"],[state.alerts?.summary.critical||0,"紧急"],[state.alerts?.summary.low||0,"偏低"]].map(([value,label])=><div key={label} className="rounded-[13px] bg-white/10 px-2 py-2"><p className="text-[16px] font-extrabold">{value}</p><p className="text-[9px] text-white/70">{label}</p></div>)}</div>
      {state.alerts&&!state.alertsLoading&&<p role="status" aria-live="polite" className="mt-3 text-[10px] text-white/70">已加载 {state.alerts.items.length} / {state.alerts.summary.total} 条预警{state.alerts.has_more?"，可继续加载":""}</p>}
    </section>
    <AlertSection alerts={state.alerts} loading={state.alertsLoading} loadingMore={state.alertsLoadingMore} error={state.alertsError} continuationError={state.alertsContinuationError} onRetry={()=>void state.reloadAlerts()} onLoadMore={()=>void state.loadMoreAlerts()}/>
    <MovementSection items={state.movements} loading={state.movementsLoading} loadingMore={state.movementsLoadingMore} error={state.movementsError} continuationError={state.movementsContinuationError} hasMore={state.movementHasMore} onRetry={()=>void state.reloadMovements()} onLoadMore={()=>void state.loadMoreMovements()}/>
  </div>;
}
