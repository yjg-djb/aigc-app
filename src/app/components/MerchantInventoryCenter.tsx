import { useCallback, useState } from "react";
import { AlertTriangle, ArrowDownRight, ArrowUpRight, Boxes, History, Loader2, RefreshCw, ShieldCheck } from "lucide-react";

import { useAsyncLoad } from "../hooks/useAsyncLoad";
import {
  getMerchantInventoryAlerts,
  listMerchantInventoryMovements,
  type MerchantInventoryAlertResult,
  type MerchantInventoryMovement,
} from "../services/api";
import { describeApiError, formatApiErrorMessage } from "../services/api/errors";

const EMPTY_ALERTS: MerchantInventoryAlertResult = {
  summary:{ total:0, out_of_stock:0, critical:0, low:0 },
  items:[],
};

const SOURCE_LABELS: Record<string, string> = {
  manual:"手工调整",
  catalog_batch:"批量库存任务",
  catalog_batch_rollback:"批量任务回滚",
  order_checkout:"订单扣减",
  order_restore:"取消/退款恢复",
  database_update:"系统库存更新",
};

function formatTime(value: string) {
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? value : new Intl.DateTimeFormat("zh-CN", {
    month:"2-digit",
    day:"2-digit",
    hour:"2-digit",
    minute:"2-digit",
  }).format(date);
}

export function MerchantInventoryCenter({ onOpenProduct }: { onOpenProduct: (productId: string) => void }) {
  const [alerts, setAlerts] = useState<MerchantInventoryAlertResult>(EMPTY_ALERTS);
  const [movements, setMovements] = useState<MerchantInventoryMovement[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");

  const load = useCallback(async () => {
    setLoading(true);
    setError("");
    try {
      const [nextAlerts, nextMovements] = await Promise.all([
        getMerchantInventoryAlerts(),
        listMerchantInventoryMovements(100),
      ]);
      setAlerts(nextAlerts);
      setMovements(nextMovements);
    } catch (loadError) {
      setError(formatApiErrorMessage(describeApiError(loadError, "库存治理数据暂时无法读取")));
    } finally {
      setLoading(false);
    }
  }, []);

  useAsyncLoad(load);

  if (loading) {
    return <div className="flex items-center justify-center gap-2 py-16 text-[12px] font-bold text-slate-400"><Loader2 size={17} className="animate-spin" />正在汇总库存预警与流水</div>;
  }

  if (error) {
    return (
      <section role="alert" className="rounded-[22px] bg-rose-50 px-4 py-8 text-center ring-1 ring-rose-100">
        <p className="text-[12px] font-extrabold text-rose-700">{error}</p>
        <button onClick={() => void load()} className="mt-3 inline-flex h-9 items-center gap-2 rounded-full bg-white px-4 text-[11px] font-extrabold text-rose-700 ring-1 ring-rose-200"><RefreshCw size={13} />重新加载</button>
      </section>
    );
  }

  const stats = [
    ["缺货", alerts.summary.out_of_stock, "bg-rose-50 text-rose-700"],
    ["严重", alerts.summary.critical, "bg-amber-50 text-amber-700"],
    ["低库存", alerts.summary.low, "bg-cyan-50 text-cyan-700"],
  ] as const;

  return (
    <div className="space-y-4" data-testid="merchant-inventory-center">
      <section className="rounded-[22px] bg-slate-950 p-4 text-white shadow-sm">
        <div className="flex items-start justify-between gap-3">
          <div><p className="text-[10px] font-extrabold text-cyan-300">SKU 库存治理</p><h2 className="mt-1 text-[16px] font-extrabold">预警汇总与库存流水</h2><p className="mt-1 text-[10px] leading-4 text-white/55">达到各规格独立阈值时集中提醒；每次增减库存均保留不可篡改记录。</p></div>
          <button aria-label="刷新库存治理数据" onClick={() => void load()} className="flex h-9 w-9 flex-shrink-0 items-center justify-center rounded-full bg-white/10 ring-1 ring-white/15"><RefreshCw size={14} /></button>
        </div>
        <div className="mt-4 grid grid-cols-3 gap-2">
          {stats.map(([label, value, tone]) => <div key={label} className={`rounded-[14px] p-3 ${tone}`}><p className="text-[9px] font-extrabold">{label}</p><p className="mt-1 text-[18px] font-black">{value}</p></div>)}
        </div>
      </section>

      <section className="rounded-[22px] bg-white p-4 shadow-sm ring-1 ring-slate-100">
        <div className="flex items-center justify-between gap-3"><div className="flex items-center gap-2"><AlertTriangle size={17} className="text-amber-500" /><h2 className="text-[14px] font-extrabold text-slate-900">当前库存预警</h2></div><span className="rounded-full bg-slate-100 px-2.5 py-1 text-[9px] font-extrabold text-slate-600">{alerts.summary.total} 个 SKU</span></div>
        {alerts.items.length === 0 ? (
          <div className="py-10 text-center"><Boxes size={24} className="mx-auto text-emerald-400" /><p className="mt-2 text-[12px] font-extrabold text-slate-700">暂无低库存预警</p><p className="mt-1 text-[10px] text-slate-400">所有在售规格均高于自己的预警阈值</p></div>
        ) : (
          <div className="mt-3 space-y-2">
            {alerts.items.map(item => {
              const tone = item.severity === "out_of_stock" ? "bg-rose-50 text-rose-700" : item.severity === "critical" ? "bg-amber-50 text-amber-700" : "bg-cyan-50 text-cyan-700";
              const label = item.severity === "out_of_stock" ? "缺货" : item.severity === "critical" ? "严重" : "低库存";
              return (
                <article key={item.variant_id} className="rounded-[16px] bg-slate-50 p-3 ring-1 ring-slate-100">
                  <div className="flex items-start justify-between gap-3"><div className="min-w-0"><p className="truncate text-[12px] font-extrabold text-slate-900">{item.product_name}</p><p className="mt-1 truncate text-[10px] text-slate-500">{item.variant_name} · {item.variant_sku || "未设置 SKU"}</p></div><span className={`flex-shrink-0 rounded-full px-2 py-1 text-[9px] font-extrabold ${tone}`}>{label}</span></div>
                  <div className="mt-2 flex items-center justify-between gap-3"><p className="text-[10px] font-bold text-slate-500">库存 <strong className="text-slate-900">{item.stock}</strong> / 阈值 {item.low_stock_threshold}</p><button onClick={() => onOpenProduct(item.product_id)} className="rounded-full bg-white px-3 py-1.5 text-[9px] font-extrabold text-slate-700 ring-1 ring-slate-200">调整规格</button></div>
                </article>
              );
            })}
          </div>
        )}
      </section>

      <section className="rounded-[22px] bg-white p-4 shadow-sm ring-1 ring-slate-100">
        <div className="flex items-center justify-between gap-3"><div className="flex items-center gap-2"><History size={17} className="text-indigo-600" /><h2 className="text-[14px] font-extrabold text-slate-900">最近库存流水</h2></div><div className="flex items-center gap-1 text-[9px] font-extrabold text-emerald-700"><ShieldCheck size={12} />不可修改</div></div>
        {movements.length === 0 ? <p className="py-10 text-center text-[11px] font-bold text-slate-400">发生库存变更后，记录会显示在这里</p> : (
          <div className="mt-3 space-y-2">
            {movements.map(movement => {
              const increase = movement.delta >= 0;
              const Icon = increase ? ArrowUpRight : ArrowDownRight;
              return (
                <article key={movement.id} className="flex items-start gap-3 rounded-[15px] bg-slate-50 p-3">
                  <div className={`flex h-9 w-9 flex-shrink-0 items-center justify-center rounded-full ${increase ? "bg-slate-200 text-slate-900" : "bg-rose-100 text-rose-700"}`}><Icon size={15} /></div>
                  <div className="min-w-0 flex-1"><div className="flex items-start justify-between gap-2"><div className="min-w-0"><p className="truncate text-[11px] font-extrabold text-slate-900">{movement.product_name} · {movement.variant_name}</p><p className="mt-1 truncate text-[9px] text-slate-400">{SOURCE_LABELS[movement.source] || movement.source}{movement.reason ? ` · ${movement.reason}` : ""}</p></div><div className="flex-shrink-0 text-right"><p className={`text-[12px] font-black ${increase ? "text-slate-900" : "text-rose-700"}`}>{increase ? "+" : ""}{movement.delta}</p><p className="mt-0.5 text-[8px] text-slate-400">{formatTime(movement.created_at)}</p></div></div><p className="mt-1 text-[9px] font-bold text-slate-500">{movement.previous_stock ?? "—"} → {movement.new_stock ?? "—"}{movement.variant_sku ? ` · ${movement.variant_sku}` : ""}</p></div>
                </article>
              );
            })}
          </div>
        )}
      </section>
    </div>
  );
}
