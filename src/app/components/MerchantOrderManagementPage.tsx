import { useCallback, useEffect, useMemo, useState } from "react";
import {
  CheckCircle2,
  ChevronLeft,
  ClipboardList,
  Clock3,
  Loader2,
  PackageCheck,
  Search,
  Truck,
} from "lucide-react";
import {
  listMerchantOrders,
  updateMerchantOrder,
} from "../features/orders/api";
import type {
  ApiOrderFulfillment,
  MerchantOrderAction,
  MerchantOrderStatus,
  OrderFulfillmentStatus,
} from "../features/orders/types";
import type { MerchantStore } from "../features/merchant/types";
import { AfterSalesOperationsPage } from "../features/after-sales/AfterSalesOperationsPage";

const STATUS_LABELS: Record<OrderFulfillmentStatus, string> = {
  pending_payment: "待付款",
  paid: "待生产",
  processing: "生产中",
  shipped: "已发货",
  completed: "已完成",
  cancelled: "已取消",
  refunded: "已退款",
};

function formatDate(value?: string | null) {
  if (!value) return "--";
  return new Intl.DateTimeFormat("zh-CN", {
    month: "short",
    day: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  }).format(new Date(value));
}

function statusClass(status: OrderFulfillmentStatus) {
  if (["paid", "processing"].includes(status)) return "bg-indigo-50 text-indigo-700";
  if (status === "shipped") return "bg-cyan-50 text-cyan-700";
  if (status === "completed") return "bg-emerald-50 text-emerald-700";
  if (["cancelled", "refunded"].includes(status)) return "bg-slate-100 text-slate-500";
  return "bg-amber-50 text-amber-700";
}

function primaryAction(status: OrderFulfillmentStatus): { action: MerchantOrderAction; label: string; icon: typeof CheckCircle2 } | null {
  if (status === "paid") return { action:"start_processing", label:"开始生产", icon:PackageCheck };
  if (status === "processing") return { action:"ship", label:"确认发货", icon:Truck };
  if (status === "shipped") return { action:"complete", label:"确认完成", icon:CheckCircle2 };
  return null;
}

export function MerchantOrderManagementPage({ store, onBack }: { store: MerchantStore; onBack: () => void }) {
  const [status, setStatus] = useState<MerchantOrderStatus>("all");
  const [orders, setOrders] = useState<ApiOrderFulfillment[]>([]);
  const [selected, setSelected] = useState<ApiOrderFulfillment | null>(null);
  const [query, setQuery] = useState("");
  const [note, setNote] = useState("");
  const [carrier, setCarrier] = useState("");
  const [trackingNo, setTrackingNo] = useState("");
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState("");
  const [afterSalesOpen,setAfterSalesOpen]=useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const rows = await listMerchantOrders(status);
      setOrders(rows);
      setSelected(current => current ? rows.find(order => order.id === current.id) || null : null);
    } catch (error) {
      setNotice(error instanceof Error ? error.message : "无法读取店铺订单");
    } finally {
      setLoading(false);
    }
  }, [status]);

  useEffect(() => { void load(); }, [load]);

  const shownOrders = useMemo(() => {
    const normalized = query.trim().toLowerCase();
    if (!normalized) return orders;
    return orders.filter(order => [
      order.orders?.order_no,
      order.orders?.addresses?.recipient,
      order.orders?.addresses?.phone,
      ...(order.order_items || []).map(item => item.product_name),
    ].some(value => String(value || "").toLowerCase().includes(normalized)));
  }, [orders, query]);

  const openOrder = (order: ApiOrderFulfillment) => {
    setSelected(order);
    setNote(order.merchant_note || "");
    setCarrier(order.tracking_carrier || "");
    setTrackingNo(order.tracking_no || "");
    setNotice("");
  };

  const runAction = async (action: MerchantOrderAction) => {
    if (!selected || busy) return;
    if (action === "complete" && !window.confirm("确认该店铺履约单已经完成吗？")) return;
    setBusy(true);
    setNotice("");
    try {
      const updated = await updateMerchantOrder(selected.id, {
        action,
        note: note.trim(),
        tracking_carrier: carrier.trim(),
        tracking_no: trackingNo.trim(),
      });
      setSelected({ ...selected, ...updated });
      setNotice(action === "ship" ? "物流信息已提交并通知买家" : "店铺订单状态已更新");
      await load();
    } catch (error) {
      setNotice(error instanceof Error ? error.message : "店铺订单处理失败");
    } finally {
      setBusy(false);
    }
  };

  const mainAction = selected ? primaryAction(selected.status) : null;
  const MainActionIcon = mainAction?.icon || CheckCircle2;

  if(afterSalesOpen)return <AfterSalesOperationsPage role="merchant" onBack={()=>setAfterSalesOpen(false)}/>;

  return (
    <div className="flex h-full flex-col overflow-hidden bg-[#F7F8FB]">
      <header className="flex flex-shrink-0 items-center justify-between px-5 pb-3 pt-11">
        <button onClick={selected ? () => setSelected(null) : onBack} className="flex h-10 w-10 items-center justify-center rounded-full bg-white ring-1 ring-slate-200" aria-label={selected ? "返回订单列表" : "返回市场"}><ChevronLeft size={18} /></button>
        <div className="min-w-0 px-2 text-center"><h1 className="truncate text-[18px] font-extrabold text-slate-950">店铺订单</h1><p className="max-w-[210px] truncate text-[10px] text-slate-400">{store.name} · 仅显示本店商品</p></div>
        <button onClick={()=>setAfterSalesOpen(true)} aria-label="店铺售后" className="flex h-10 w-10 items-center justify-center rounded-full bg-indigo-50 text-indigo-700"><ClipboardList size={17} /></button>
      </header>

      <main className="min-h-0 flex-1 space-y-4 overflow-y-auto px-5 pb-8 scrollbar-hide">
        {!selected && (
          <>
            <div className="flex gap-2 overflow-x-auto pb-1 scrollbar-hide">
              {([['all','全部'],['paid','待生产'],['processing','生产中'],['shipped','已发货'],['completed','已完成'],['refunded','已退款']] as const).map(([value, label]) => <button key={value} onClick={() => setStatus(value)} className={`h-8 flex-shrink-0 rounded-full px-3 text-[10px] font-extrabold ${status === value ? "bg-slate-950 text-white" : "bg-white text-slate-500 ring-1 ring-slate-200"}`}>{label}</button>)}
            </div>
            <div className="flex h-10 items-center gap-2 rounded-[14px] bg-white px-3 ring-1 ring-slate-200"><Search size={14} className="text-slate-400" /><input value={query} onChange={event => setQuery(event.target.value)} placeholder="搜索订单号、收货人或商品" className="min-w-0 flex-1 bg-transparent text-[12px] outline-none" /></div>

            {loading ? <div className="flex items-center justify-center gap-2 py-20 text-[12px] font-bold text-slate-400"><Loader2 size={17} className="animate-spin" />正在读取店铺订单</div> : shownOrders.length === 0 ? (
              <div className="rounded-[22px] bg-white py-16 text-center ring-1 ring-slate-100"><ClipboardList size={28} className="mx-auto mb-3 text-slate-300" /><p className="text-[13px] font-extrabold text-slate-700">当前没有匹配订单</p><p className="mt-1 text-[10px] text-slate-400">买家付款后，订单会出现在这里</p></div>
            ) : (
              <div className="space-y-3">
                {shownOrders.map(order => (
                  <button key={order.id} onClick={() => openOrder(order)} className="w-full rounded-[20px] bg-white p-4 text-left shadow-sm ring-1 ring-slate-100">
                    <div className="flex items-start justify-between gap-3"><div><h2 className="text-[13px] font-extrabold text-slate-950">{order.orders?.order_no || "店铺履约单"}</h2><p className="mt-1 text-[10px] text-slate-400">{formatDate(order.orders?.created_at || order.created_at)} · {order.order_items?.length || 0} 个本店商品</p></div><span className={`rounded-full px-2 py-1 text-[9px] font-extrabold ${statusClass(order.status)}`}>{STATUS_LABELS[order.status]}</span></div>
                    <p className="mt-3 truncate text-[11px] font-bold text-slate-600">{order.order_items?.map(item => item.product_name).join("、") || "暂无商品明细"}</p>
                    <div className="mt-3 flex items-center justify-between"><span className="text-[10px] text-slate-400">{order.orders?.addresses?.recipient || "未填写收货人"}</span><strong className="text-[15px] text-slate-950">¥{Number(order.subtotal).toLocaleString("zh-CN")}</strong></div>
                  </button>
                ))}
              </div>
            )}
          </>
        )}

        {selected && (
          <>
            <section className="rounded-[22px] bg-slate-950 p-4 text-white shadow-sm">
              <div className="flex items-start justify-between gap-3"><div><p className="text-[10px] font-bold text-white/50">{selected.orders?.order_no || selected.id}</p><h2 className="mt-1 text-[18px] font-extrabold">¥{Number(selected.subtotal).toLocaleString("zh-CN")}</h2></div><span className="rounded-full bg-white/10 px-2.5 py-1 text-[10px] font-extrabold">{STATUS_LABELS[selected.status]}</span></div>
              <p className="mt-3 text-[10px] text-white/60">下单于 {formatDate(selected.orders?.created_at || selected.created_at)} · 本页只包含 {store.name} 的商品</p>
            </section>

            <section className="rounded-[22px] bg-white p-4 shadow-sm ring-1 ring-slate-100">
              <h3 className="mb-3 text-[14px] font-extrabold text-slate-900">本店商品</h3>
              <div className="space-y-3">{selected.order_items?.map(item => <div key={item.id} className="flex gap-3"><div className="h-14 w-14 flex-shrink-0 overflow-hidden rounded-[13px] bg-slate-100">{item.product_image && <img src={item.product_image} alt={item.product_name} className="h-full w-full object-cover" />}</div><div className="min-w-0 flex-1"><p className="truncate text-[12px] font-extrabold text-slate-900">{item.product_name}</p><p className="mt-1 text-[10px] text-slate-400">{item.sku || "无 SKU"} · ×{item.quantity}</p></div><strong className="text-[12px] text-slate-900">¥{Number(item.line_total).toLocaleString("zh-CN")}</strong></div>)}</div>
            </section>

            <section className="rounded-[22px] bg-white p-4 text-[11px] leading-6 text-slate-600 shadow-sm ring-1 ring-slate-100">
              <h3 className="mb-2 text-[14px] font-extrabold text-slate-900">收货与定制信息</h3>
              <p><strong>收货人：</strong>{selected.orders?.addresses?.recipient || "--"} {selected.orders?.addresses?.phone || ""}</p>
              <p><strong>地址：</strong>{[selected.orders?.addresses?.province, selected.orders?.addresses?.city, selected.orders?.addresses?.district, selected.orders?.addresses?.detail].filter(Boolean).join("") || "--"}</p>
              <p><strong>买家备注：</strong>{selected.orders?.note || "无"}</p>
              {selected.tracking_no && <p><strong>物流：</strong>{selected.tracking_carrier} · {selected.tracking_no}</p>}
            </section>

            {mainAction && (
              <section className="rounded-[22px] bg-white p-4 shadow-sm ring-1 ring-slate-100">
                <h3 className="mb-3 text-[14px] font-extrabold text-slate-900">处理本店订单</h3>
                {selected.status === "processing" && <div className="mb-2 grid grid-cols-2 gap-2"><input value={carrier} onChange={event => setCarrier(event.target.value)} placeholder="物流公司 *" className="h-10 rounded-[13px] bg-slate-50 px-3 text-[11px] outline-none ring-1 ring-slate-200" /><input value={trackingNo} onChange={event => setTrackingNo(event.target.value)} placeholder="运单号 *" className="h-10 rounded-[13px] bg-slate-50 px-3 text-[11px] outline-none ring-1 ring-slate-200" /></div>}
                <textarea value={note} onChange={event => setNote(event.target.value)} placeholder="给平台和买家的履约备注（选填）" className="h-20 w-full resize-none rounded-[14px] bg-slate-50 p-3 text-[11px] leading-5 outline-none ring-1 ring-slate-200" />
                <button disabled={busy || (mainAction.action === "ship" && (carrier.trim().length < 2 || trackingNo.trim().length < 5))} onClick={() => void runAction(mainAction.action)} className="mt-3 flex h-11 w-full items-center justify-center gap-2 rounded-[14px] bg-slate-950 text-[12px] font-extrabold text-white disabled:opacity-35"><MainActionIcon size={15} />{busy ? "正在处理..." : mainAction.label}</button>
              </section>
            )}

            {!mainAction && <section className="flex items-start gap-3 rounded-[18px] bg-white p-4 text-[11px] leading-5 text-slate-600 ring-1 ring-slate-100"><Clock3 size={17} className="mt-0.5 text-slate-400" /><div><strong>当前无需继续操作</strong><p className="mt-1">{selected.merchant_note || "该店铺履约单已进入终态"}</p></div></section>}
          </>
        )}

        {notice && <p className="rounded-[14px] bg-slate-900 px-3 py-2.5 text-center text-[11px] font-bold text-white">{notice}</p>}
      </main>
    </div>
  );
}
