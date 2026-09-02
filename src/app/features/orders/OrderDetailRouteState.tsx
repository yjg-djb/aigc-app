import { useEffect,useRef } from "react";
import { AlertTriangle,ChevronLeft,Loader2,RefreshCw,ShieldAlert } from "lucide-react";

import type { OwnedOrderDetailStatus } from "./useOwnedOrderDetail";

type Props={
  readonly error:string|null;
  readonly onBack:()=>void;
  readonly onRetry:()=>void;
  readonly status:Exclude<OwnedOrderDetailStatus,"idle"|"ready">;
};

export function OrderDetailRouteState({error,onBack,onRetry,status}:Props){
  const headingRef=useRef<HTMLHeadingElement>(null);
  const loading=status==="loading";
  const canRetry=status==="error"||status==="not-found"||status==="forbidden";
  const title=loading?"正在读取订单详情":status==="auth-required"?"需要登录":status==="not-found"?"未找到订单":status==="forbidden"?"无法读取订单":status==="invalid"?"订单链接无效":"订单服务不可用";
  useEffect(()=>{if(!loading)headingRef.current?.focus();},[loading,status]);

  return <section className="absolute inset-0 z-40 flex h-full flex-col overflow-hidden bg-background" aria-busy={loading} aria-labelledby="owned-order-route-title">
    <header className="flex-shrink-0 border-b border-border bg-card px-5 pb-3 pt-12">
      <button type="button" onClick={onBack} className="mb-1 flex min-h-11 items-center gap-1 rounded-lg pr-3 text-[13px] font-semibold text-muted-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
        <ChevronLeft size={16} aria-hidden="true"/> 我的订单
      </button>
      <h1 ref={headingRef} id="owned-order-route-title" tabIndex={-1} className="text-[20px] font-extrabold outline-none">{title}</h1>
    </header>
    <div className="flex flex-1 items-center justify-center px-6 pb-24">
      <div className="w-full rounded-2xl border border-border bg-card p-6 text-center shadow-sm">
        {loading?<Loader2 className="mx-auto animate-spin text-foreground" size={28} aria-hidden="true"/>:status==="forbidden"||status==="auth-required"?<ShieldAlert className="mx-auto text-amber-600" size={28} aria-hidden="true"/>:<AlertTriangle className="mx-auto text-amber-600" size={28} aria-hidden="true"/>}
        {loading?<p role="status" aria-live="polite" className="mt-3 text-[13px] leading-6 text-muted-foreground">正在从服务端读取当前账号的精确订单，请稍候。</p>:<p role="alert" className="mt-3 break-words text-[13px] leading-6 text-muted-foreground">{error}</p>}
        {!loading&&<div className="mt-5 flex flex-col gap-2">
          {canRetry&&<button type="button" onClick={onRetry} className="inline-flex min-h-11 w-full items-center justify-center gap-2 rounded-xl bg-foreground px-4 text-[13px] font-bold text-background focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2">
            <RefreshCw size={16} aria-hidden="true"/>重新读取
          </button>}
          <button type="button" onClick={onBack} className="min-h-11 w-full rounded-xl border border-border bg-card px-4 text-[13px] font-bold text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2">返回订单中心</button>
        </div>}
      </div>
    </div>
  </section>;
}
