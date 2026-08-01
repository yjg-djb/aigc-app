import { useEffect,useState } from "react";
import { AlertTriangle,Boxes,Loader2,RefreshCw } from "lucide-react";
import { getMerchantInventoryAlerts,listMerchantInventoryMovements } from "../catalog/api";
import type { InventoryAlertResult,InventoryMovement } from "../catalog/types";

export function MerchantInventoryCenter(){
  const [alerts,setAlerts]=useState<InventoryAlertResult|null>(null);const [movements,setMovements]=useState<InventoryMovement[]>([]);const [loading,setLoading]=useState(true);const [error,setError]=useState("");
  const load=async()=>{setLoading(true);setError("");try{const [nextAlerts,nextMovements]=await Promise.all([getMerchantInventoryAlerts(),listMerchantInventoryMovements()]);setAlerts(nextAlerts);setMovements(nextMovements);}catch(cause){setError(cause instanceof Error?cause.message:"无法读取库存中心");}finally{setLoading(false);}};
  useEffect(()=>{void load();},[]);
  if(loading)return <div className="flex items-center justify-center gap-2 py-16 text-[12px] font-bold text-slate-400"><Loader2 size={16} className="animate-spin"/>正在读取库存状态</div>;
  return <div className="space-y-4">
    <section className="rounded-[22px] bg-slate-950 p-4 text-white"><div className="flex items-center justify-between"><div className="flex items-center gap-2"><AlertTriangle size={17}/><h2 className="text-[15px] font-extrabold">库存预警</h2></div><button onClick={()=>void load()} aria-label="刷新库存" className="rounded-full bg-white/10 p-2"><RefreshCw size={14}/></button></div>
      <div className="mt-4 grid grid-cols-4 gap-2 text-center">{[[alerts?.summary.total||0,"全部"],[alerts?.summary.out_of_stock||0,"缺货"],[alerts?.summary.critical||0,"紧急"],[alerts?.summary.low||0,"偏低"]].map(([value,label])=><div key={label} className="rounded-[13px] bg-white/10 px-2 py-2"><p className="text-[16px] font-extrabold">{value}</p><p className="text-[9px] text-white/60">{label}</p></div>)}</div>
    </section>
    <section className="rounded-[22px] bg-white p-4 ring-1 ring-slate-100"><h2 className="mb-3 text-[14px] font-extrabold">需处理规格</h2>{alerts?.items.length?<div className="space-y-2">{alerts.items.map(item=><div key={item.variant_id} className="flex items-center justify-between rounded-[14px] bg-slate-50 p-3"><div><p className="text-[11px] font-extrabold text-slate-800">{item.product_name} · {item.variant_name}</p><p className="mt-1 text-[9px] text-slate-400">阈值 {item.low_stock_threshold} · {item.variant_sku||"无 SKU"}</p></div><span className={`rounded-full px-2 py-1 text-[10px] font-extrabold ${item.stock===0?"bg-red-50 text-red-700":"bg-amber-50 text-amber-700"}`}>库存 {item.stock}</span></div>)}</div>:<p className="py-8 text-center text-[11px] text-slate-400">当前没有低库存预警</p>}</section>
    <section className="rounded-[22px] bg-white p-4 ring-1 ring-slate-100"><div className="mb-3 flex items-center gap-2"><Boxes size={16}/><h2 className="text-[14px] font-extrabold">库存流水</h2></div>{movements.length?<div className="space-y-3">{movements.map(item=><div key={item.id} className="border-b border-slate-100 pb-3 text-[10px] last:border-0"><div className="flex justify-between"><strong className="text-slate-700">{item.product_name} · {item.variant_name}</strong><span className={item.delta<0?"text-red-600":"text-emerald-600"}>{item.delta>0?"+":""}{item.delta}</span></div><p className="mt-1 text-slate-400">{item.previous_stock??"--"} → {item.new_stock??"已删除"} · {item.reason||item.source} · {new Date(item.created_at).toLocaleString("zh-CN")}</p></div>)}</div>:<p className="py-8 text-center text-[11px] text-slate-400">暂无库存变更记录</p>}</section>
    {error&&<p className="rounded-[14px] bg-red-600 px-3 py-2 text-center text-[11px] font-bold text-white">{error}</p>}
  </div>;
}
