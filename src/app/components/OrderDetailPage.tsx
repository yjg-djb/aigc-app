import { useEffect,useRef } from "react";
import { Check, ChevronLeft, MessageSquare, Package, RefreshCw, Sparkles, Truck } from "lucide-react";
import { ORDER_STEPS } from "../order";
import type { DisplayOrder } from "../utils/commerce";
import { ConsumerAfterSalesPanel } from "../features/after-sales/ConsumerAfterSalesPanel";

const ACTION_GRADIENT = "linear-gradient(135deg,#090909 0%,#242424 100%)";

export function OrderDetailPage({ accountId,order, onBack, onSupport, onBuyAgain }: {
  accountId:string|null;
  order: DisplayOrder;
  onBack: () => void;
  onSupport: () => void;
  onBuyAgain: () => void;
}) {
  const headingRef=useRef<HTMLHeadingElement>(null);
  useEffect(()=>{headingRef.current?.focus();},[order.remoteId,order.id]);
  return (
    <div className="flex h-full flex-col overflow-hidden bg-background">
      <div className="flex-shrink-0 border-b border-border bg-[#F6F7FB]/92 px-5 pb-3 pt-12 backdrop-blur-2xl">
        <button onClick={onBack} className="mb-1 flex min-h-11 items-center gap-1 rounded-lg pr-3 text-[13px] font-medium text-muted-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
          <ChevronLeft size={15} aria-hidden="true" /> 我的订单
        </button>
        <h1 ref={headingRef} tabIndex={-1} className="text-[20px] font-extrabold outline-none" style={{fontFamily:"'Plus Jakarta Sans',sans-serif"}}>订单详情</h1>
        <p className="break-words text-[12px] text-muted-foreground">{order.id}</p>
      </div>

      <div className="flex-1 overflow-y-auto px-5 pb-24 pt-4 scrollbar-hide">
        <div className="mb-4 flex items-center gap-3 rounded-2xl p-4 text-white" style={{background:ACTION_GRADIENT}}>
          <div className="flex h-10 w-10 flex-shrink-0 items-center justify-center rounded-full bg-white/20">
            {order.step <= 2 ? <Package size={18} className="text-white" aria-hidden="true" /> : order.step <= 4 ? <Sparkles size={18} className="text-white" aria-hidden="true" /> : <Truck size={18} className="text-white" aria-hidden="true" />}
          </div>
          <div>
            <p className="text-[16px] font-bold">{order.status}</p>
            <p className="text-[12px] opacity-80">{order.delivery}</p>
          </div>
        </div>

        <div className="mb-4 rounded-2xl border border-border bg-card p-4">
          <h3 className="mb-4 text-[14px] font-bold">制作进度</h3>
          <div className="space-y-0">
            {ORDER_STEPS.map((step, index) => {
              const done = index < order.step;
              const current = index === order.step;
              return (
                <div key={step} className="flex gap-3">
                  <div className="flex flex-col items-center">
                    <div className={`flex h-6 w-6 flex-shrink-0 items-center justify-center rounded-full ${done || current ? "" : "bg-muted"}`} style={done ? {background:ACTION_GRADIENT} : current ? {background:ACTION_GRADIENT,boxShadow:"0 0 0 4px rgba(0,0,0,0.1)"} : {background:"#EAECF4"}}>
                      {done ? <Check aria-hidden="true" size={11} className="text-white" /> : <span className="text-[10px] font-bold" style={{color:current ? "#fff" : "#9CA3AF"}}>{index + 1}</span>}
                    </div>
                    {index < ORDER_STEPS.length - 1 && <div className={`my-0.5 min-h-[20px] w-0.5 flex-1 rounded-full ${done ? "" : "bg-muted"}`} style={done ? {background:ACTION_GRADIENT} : {}} />}
                  </div>
                  <div className={`flex-1 pb-3 ${index === ORDER_STEPS.length - 1 ? "pb-0" : ""}`}>
                    <p className={`text-[13px] font-bold ${done || current ? "text-foreground" : "text-muted-foreground"}`}>{step}</p>
                    {current && <p className="mt-0.5 text-[11px] font-medium text-blue-600">进行中</p>}
                    {done && index === order.step - 1 && <p className="mt-0.5 text-[11px] text-muted-foreground">已完成</p>}
                  </div>
                </div>
              );
            })}
          </div>
        </div>

        <div className="mb-4 rounded-2xl border border-border bg-card p-4">
          <h3 className="mb-3 text-[14px] font-bold">商品明细</h3>
          {order.lines?.length ? (
            <div className="mb-3 space-y-3">
              {order.lines.map(line => (
                <div key={line.id} className="flex gap-3 rounded-[14px] bg-slate-50 p-2.5">
                  <img src={line.image} alt={line.name} className="h-14 w-14 flex-shrink-0 rounded-xl object-cover" />
                  <div className="min-w-0 flex-1">
                    <div className="flex items-start justify-between gap-2">
                      <p className="truncate text-[13px] font-extrabold text-slate-900">{line.name}</p>
                      <span className="flex-shrink-0 text-[13px] font-extrabold text-slate-900">{line.lineTotal}</span>
                    </div>
                    <p className="mt-0.5 truncate text-[10px] font-bold text-slate-500">规格：{line.variant}{line.sku ? ` · SKU ${line.sku}` : ""}</p>
                    <p className="mt-1 text-[10px] text-slate-400">{line.unitPrice} × {line.quantity}</p>
                  </div>
                </div>
              ))}
            </div>
          ) : (
            <div className="mb-3 flex gap-3">
              <img src={order.img} alt={order.title} className="h-16 w-16 flex-shrink-0 rounded-xl object-cover" />
              <div>
                <p className="text-[15px] font-bold">{order.title}</p>
                <p className="mt-0.5 text-[12px] text-muted-foreground">材质：{order.material} · 尺寸：{order.size}</p>
                <p className="mt-1 text-[14px] font-bold">{order.price}</p>
              </div>
            </div>
          )}
          <div className="mb-3 flex items-center justify-between border-t border-border pt-3">
            <span className="text-[12px] font-bold text-slate-500">订单合计</span>
            <span className="text-[16px] font-extrabold text-slate-950">{order.price}</span>
          </div>
          <div className="space-y-1.5 border-t border-border pt-3">
            {[["下单时间", order.date], ["快递单号", order.tracking], ["预计到达", order.delivery]].map(([label, value]) => (
              <div key={label} className="flex justify-between text-[12px]"><span className="text-muted-foreground">{label}</span><span className="font-semibold">{value}</span></div>
            ))}
          </div>
        </div>

        {Boolean(order.fulfillments?.length) && (
          <div className="mb-4 rounded-2xl border border-border bg-card p-4">
            <h3 className="mb-3 text-[14px] font-bold">店铺配送</h3>
            <div className="space-y-2">
              {order.fulfillments?.map(fulfillment => (
                <div key={fulfillment.id} className="rounded-xl bg-slate-50 px-3 py-2.5">
                  <div className="flex items-center justify-between gap-3">
                    <span className="truncate text-[12px] font-bold text-slate-800">{fulfillment.storeName}</span>
                    <span className="flex-shrink-0 text-[11px] font-bold text-slate-500">{fulfillment.status}</span>
                  </div>
                  <p className="mt-1 text-[11px] text-slate-500">
                    {fulfillment.trackingNo
                      ? [fulfillment.trackingCarrier, fulfillment.trackingNo].filter(Boolean).join(" · ")
                      : "物流信息待店铺更新"}
                  </p>
                </div>
              ))}
            </div>
          </div>
        )}

        <ConsumerAfterSalesPanel key={`${accountId??"anonymous"}:${order.remoteId??order.id}`} accountId={accountId} order={order} />

        <div className="mb-4 grid grid-cols-2 gap-2">
          {[
            {icon:MessageSquare,label:"联系客服",action:onSupport},
            {icon:RefreshCw,label:"再次购买",action:onBuyAgain},
          ].map(({icon:Icon,label,action}) => (
            <button key={label} onClick={action} className="flex min-h-11 flex-col items-center justify-center gap-1.5 rounded-xl border border-border bg-card py-3.5 transition-colors active:bg-slate-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
              <Icon size={16} className="text-blue-500" aria-hidden="true" />
              <span className="text-[11px] font-semibold">{label}</span>
            </button>
          ))}
        </div>
      </div>
    </div>
  );
}
