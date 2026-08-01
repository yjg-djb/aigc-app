import { useCallback, useMemo, useState } from "react";
import { Ban, CheckCircle2, ChevronLeft, CircleDollarSign, Clock3, Loader2, PackageCheck, RefreshCw, Search, ShieldCheck, Truck } from "lucide-react";
import {
  listAdminOrders,
  updateAdminOrder,
  type AdminOrderAction,
  type AdminOrderStatus,
  type ApiOrder,
} from "../services/api";
import { createActionIdempotencyStore } from "../domain/actionIdempotency";
import { useAsyncLoad } from "../hooks/useAsyncLoad";
import { describeApiError, formatApiErrorMessage } from "../services/api/errors";
import { PlatformAfterSalesPage } from "./PlatformAfterSalesPage";

const STATUS_LABELS: Record<ApiOrder["status"], string> = {
  pending_payment: "待付款",
  paid: "已付款",
  processing: "生产中",
  shipped: "已发货",
  completed: "已完成",
  cancelled: "已取消",
  refunded: "已退款",
};

function formatDate(value?: string | null) {
  if (!value) return "--";
  return new Intl.DateTimeFormat("zh-CN", { month:"short", day:"numeric", hour:"2-digit", minute:"2-digit" }).format(new Date(value));
}

function statusClass(status: ApiOrder["status"]) {
  if (["paid", "processing"].includes(status)) return "bg-indigo-50 text-indigo-700";
  if (status === "shipped") return "bg-cyan-50 text-cyan-700";
  if (status === "completed") return "bg-emerald-50 text-emerald-700";
  if (["cancelled", "refunded"].includes(status)) return "bg-slate-100 text-slate-500";
  return "bg-amber-50 text-amber-700";
}

function primaryAction(status: ApiOrder["status"]): { action: AdminOrderAction; label: string; icon: typeof CheckCircle2 } | null {
  if (status === "pending_payment") return { action:"confirm_payment", label:"确认线下收款", icon:CircleDollarSign };
  if (status === "paid") return { action:"start_processing", label:"开始生产", icon:PackageCheck };
  if (status === "processing") return { action:"ship", label:"确认发货", icon:Truck };
  if (status === "shipped") return { action:"complete", label:"确认完成", icon:CheckCircle2 };
  return null;
}

export function PlatformOrderManagementPage({ onBack }: { onBack: () => void }) {
  const [status, setStatus] = useState<AdminOrderStatus>("all");
  const [orders, setOrders] = useState<ApiOrder[]>([]);
  const [selected, setSelected] = useState<ApiOrder | null>(null);
  const [query, setQuery] = useState("");
  const [note, setNote] = useState("");
  const [carrier, setCarrier] = useState("");
  const [trackingNo, setTrackingNo] = useState("");
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState("");
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState("");
  const [afterSalesOpen, setAfterSalesOpen] = useState(false);
  const [actionAttempts] = useState(createActionIdempotencyStore);

  const load = useCallback(async () => {
    setLoading(true);
    setLoadError("");
    try {
      const rows = await listAdminOrders(status);
      setOrders(rows);
      setSelected(current => current ? rows.find(order => order.id === current.id) || null : null);
    } catch (error) {
      setLoadError(formatApiErrorMessage(describeApiError(error, "无法读取平台订单")));
    } finally {
      setLoading(false);
    }
  }, [status]);

  useAsyncLoad(load);

  const shownOrders = useMemo(() => {
    const normalized = query.trim().toLowerCase();
    if (!normalized) return orders;
    return orders.filter(order => [
      order.order_no,
      order.addresses?.recipient,
      order.addresses?.phone,
      ...order.order_items.map(item => item.product_name),
    ].some(value => String(value || "").toLowerCase().includes(normalized)));
  }, [orders, query]);

  const openOrder = (order: ApiOrder) => {
    setSelected(order);
    setNote(order.admin_note || "");
    setCarrier(order.tracking_carrier || "");
    setTrackingNo(order.tracking_no || "");
    setNotice("");
  };

  const runAction = async (action: AdminOrderAction) => {
    if (!selected || busy) return;
    if (action === "confirm_payment" && !window.confirm("仅在线下款项已到账后确认。确定将订单标记为已付款吗？")) return;
    if (action === "refund" && !window.confirm("此操作只记录退款结果，请先确认实际退款已经完成。确定继续吗？")) return;
    setBusy(true);
    setNotice("");
    const input = {
      action,
      note: note.trim(),
      tracking_carrier: carrier.trim(),
      tracking_no: trackingNo.trim(),
    };
    const attempt = actionAttempts.begin("platform_order", selected.id, input);
    try {
      const updated = await updateAdminOrder(selected.id, {
        ...input,
        idempotencyKey: attempt.idempotencyKey,
      });
      actionAttempts.complete(attempt);
      setSelected({ ...selected, ...updated });
      setNotice(action === "ship" ? "订单已发货并通知用户" : action === "refund" ? "退款结果已记录并通知用户" : "订单状态已更新");
      await load();
    } catch (error) {
      const failure = describeApiError(error, "订单处理失败");
      setNotice(formatApiErrorMessage(failure));
      if (failure.recoveryAction === "refresh") await load();
    } finally {
      setBusy(false);
    }
  };

  const mainAction = selected ? primaryAction(selected.status) : null;
  const MainActionIcon = mainAction?.icon || CheckCircle2;

  if (afterSalesOpen) return <PlatformAfterSalesPage onBack={() => setAfterSalesOpen(false)} />;

  return (
    <div className="flex h-full flex-col overflow-hidden bg-[#F7F8FB]">
      <header className="flex flex-shrink-0 items-center justify-between px-5 pb-3 pt-11">
        <button onClick={selected ? () => setSelected(null) : onBack} className="flex h-10 w-10 items-center justify-center rounded-full bg-white ring-1 ring-slate-200" aria-label={selected ? "返回订单列表" : "返回市场"}><ChevronLeft size={18} /></button>
        <div className="text-center"><h1 className="text-[18px] font-extrabold text-slate-950">平台订单管理</h1><p className="text-[10px] text-slate-400">收款确认 · 生产 · 发货 · 售后</p></div>
        <div className="flex h-10 w-10 items-center justify-center rounded-full bg-cyan-50 text-cyan-700"><ShieldCheck size={17} /></div>
      </header>

      <main className="min-h-0 flex-1 space-y-4 overflow-y-auto px-5 pb-8 scrollbar-hide">
        {!selected && (
          <>
            <button type="button" onClick={() => setAfterSalesOpen(true)} className="flex w-full items-center justify-between rounded-[18px] bg-slate-950 p-4 text-left text-white"><span><strong className="block text-[13px]">平台售后裁决</strong><span className="mt-1 block text-[9px] text-white/55">争议复核 · 金额审批 · 实际退款确认</span></span><CircleDollarSign size={18} className="text-amber-300" /></button>
            <div className="flex gap-2 overflow-x-auto pb-1 scrollbar-hide">
              {([['all','全部'],['pending_payment','待付款'],['paid','待生产'],['processing','生产中'],['shipped','已发货'],['completed','已完成'],['refunded','已退款']] as const).map(([value, label]) => <button key={value} onClick={() => setStatus(value)} className={`h-8 flex-shrink-0 rounded-full px-3 text-[10px] font-extrabold ${status === value ? "bg-slate-950 text-white" : "bg-white text-slate-500 ring-1 ring-slate-200"}`}>{label}</button>)}
            </div>
            <div className="flex h-10 items-center gap-2 rounded-[14px] bg-white px-3 ring-1 ring-slate-200"><Search size={14} className="text-slate-400" /><input value={query} onChange={event => setQuery(event.target.value)} placeholder="搜索订单号、收货人或商品" className="min-w-0 flex-1 bg-transparent text-[12px] outline-none" /></div>

            {loading ? <div className="flex items-center justify-center gap-2 py-20 text-[12px] font-bold text-slate-400"><Loader2 size={17} className="animate-spin" />正在读取订单</div> : loadError ? (
              <div role="alert" className="rounded-[22px] bg-white px-5 py-12 text-center ring-1 ring-rose-100"><p className="text-[12px] font-bold leading-5 text-rose-700">{loadError}</p><button onClick={() => void load()} className="mt-4 h-10 rounded-[12px] bg-slate-950 px-5 text-[11px] font-extrabold text-white">重新加载</button></div>
            ) : shownOrders.length === 0 ? (
              <div className="rounded-[22px] bg-white py-16 text-center ring-1 ring-slate-100"><PackageCheck size={28} className="mx-auto mb-3 text-slate-300" /><p className="text-[13px] font-extrabold text-slate-700">当前没有匹配订单</p></div>
            ) : (
              <div className="space-y-3">
                {shownOrders.map(order => (
                  <button key={order.id} onClick={() => openOrder(order)} className="w-full rounded-[20px] bg-white p-4 text-left shadow-sm ring-1 ring-slate-100">
                    <div className="flex items-start justify-between gap-3"><div><h2 className="text-[13px] font-extrabold text-slate-950">{order.order_no}</h2><p className="mt-1 text-[10px] text-slate-400">{formatDate(order.created_at)} · {order.order_items.length} 个商品</p></div><span className={`rounded-full px-2 py-1 text-[9px] font-extrabold ${statusClass(order.status)}`}>{STATUS_LABELS[order.status]}</span></div>
                    <p className="mt-3 truncate text-[11px] font-bold text-slate-600">{order.order_items.map(item => item.product_name).join("、") || "暂无商品明细"}</p>
                    <div className="mt-3 flex items-center justify-between"><span className="text-[10px] text-slate-400">{order.addresses?.recipient || "未填写收货人"}</span><strong className="text-[15px] text-slate-950">¥{Number(order.total).toLocaleString("zh-CN")}</strong></div>
                  </button>
                ))}
              </div>
            )}
          </>
        )}

        {selected && (
          <>
            <section className="rounded-[22px] bg-slate-950 p-4 text-white shadow-sm">
              <div className="flex items-start justify-between gap-3"><div><p className="text-[10px] font-bold text-white/50">{selected.order_no}</p><h2 className="mt-1 text-[18px] font-extrabold">¥{Number(selected.total).toLocaleString("zh-CN")}</h2></div><span className="rounded-full bg-white/10 px-2.5 py-1 text-[10px] font-extrabold">{STATUS_LABELS[selected.status]}</span></div>
              <p className="mt-3 text-[10px] text-white/60">下单于 {formatDate(selected.created_at)} · 支付状态 {selected.payment_status}</p>
            </section>

            <section className="rounded-[22px] bg-white p-4 shadow-sm ring-1 ring-slate-100">
              <h3 className="mb-3 text-[14px] font-extrabold text-slate-900">商品明细</h3>
              <div className="space-y-3">{selected.order_items.map(item => <div key={item.id} className="flex gap-3"><div className="h-14 w-14 flex-shrink-0 overflow-hidden rounded-[13px] bg-slate-100">{item.product_image && <img src={item.product_image} alt={item.product_name} className="h-full w-full object-cover" />}</div><div className="min-w-0 flex-1"><p className="truncate text-[12px] font-extrabold text-slate-900">{item.product_name}</p><p className="mt-1 text-[10px] text-slate-400">{item.sku || "无 SKU"} · ×{item.quantity}</p></div><strong className="text-[12px] text-slate-900">¥{Number(item.line_total).toLocaleString("zh-CN")}</strong></div>)}</div>
            </section>

            {Boolean(selected.order_fulfillments?.length) && (
              <section className="rounded-[22px] bg-white p-4 shadow-sm ring-1 ring-slate-100">
                <h3 className="mb-3 text-[14px] font-extrabold text-slate-900">分店铺履约</h3>
                <div className="space-y-2">{selected.order_fulfillments?.map(fulfillment => <div key={fulfillment.id} className="rounded-[14px] bg-slate-50 p-3"><div className="flex items-center justify-between gap-3"><strong className="truncate text-[11px] text-slate-800">{fulfillment.store_name}</strong><span className={`rounded-full px-2 py-1 text-[9px] font-extrabold ${statusClass(fulfillment.status)}`}>{STATUS_LABELS[fulfillment.status]}</span></div><div className="mt-2 flex items-center justify-between text-[10px] text-slate-400"><span>{fulfillment.tracking_no ? `${fulfillment.tracking_carrier} · ${fulfillment.tracking_no}` : "暂未填写物流"}</span><strong className="text-slate-700">¥{Number(fulfillment.subtotal).toLocaleString("zh-CN")}</strong></div></div>)}</div>
              </section>
            )}

            <section className="rounded-[22px] bg-white p-4 text-[11px] leading-6 text-slate-600 shadow-sm ring-1 ring-slate-100">
              <h3 className="mb-2 text-[14px] font-extrabold text-slate-900">收货与履约</h3>
              <p><strong>收货人：</strong>{selected.addresses?.recipient || "--"} {selected.addresses?.phone || ""}</p>
              <p><strong>地址：</strong>{[selected.addresses?.province, selected.addresses?.city, selected.addresses?.district, selected.addresses?.detail].filter(Boolean).join("") || "--"}</p>
              <p><strong>买家备注：</strong>{selected.note || "无"}</p>
              {selected.tracking_no && <p><strong>物流：</strong>{selected.tracking_carrier} · {selected.tracking_no}</p>}
            </section>

            {mainAction && (
              <section className="rounded-[22px] bg-white p-4 shadow-sm ring-1 ring-slate-100">
                <h3 className="mb-3 text-[14px] font-extrabold text-slate-900">处理订单</h3>
                {selected.status === "processing" && <div className="mb-2 grid grid-cols-2 gap-2"><input value={carrier} onChange={event => setCarrier(event.target.value)} placeholder="物流公司 *" className="h-10 rounded-[13px] bg-slate-50 px-3 text-[11px] outline-none ring-1 ring-slate-200" /><input value={trackingNo} onChange={event => setTrackingNo(event.target.value)} placeholder="运单号 *" className="h-10 rounded-[13px] bg-slate-50 px-3 text-[11px] outline-none ring-1 ring-slate-200" /></div>}
                <textarea value={note} onChange={event => setNote(event.target.value)} placeholder="平台内部客服备注，买家和商家不可见；取消或退款时必须填写具体原因" className="h-20 w-full resize-none rounded-[14px] bg-slate-50 p-3 text-[11px] leading-5 outline-none ring-1 ring-slate-200" />
                <button disabled={busy || (mainAction.action === "ship" && (carrier.trim().length < 2 || trackingNo.trim().length < 5))} onClick={() => void runAction(mainAction.action)} className="mt-3 flex h-11 w-full items-center justify-center gap-2 rounded-[14px] bg-slate-950 text-[12px] font-extrabold text-white disabled:opacity-35"><MainActionIcon size={15} />{busy ? "正在处理..." : mainAction.label}</button>
                <div className="mt-2 grid grid-cols-2 gap-2">
                  {selected.status === "pending_payment" && <button disabled={busy || note.trim().length < 4} onClick={() => void runAction("cancel")} className="flex h-10 items-center justify-center gap-1.5 rounded-[13px] bg-slate-100 text-[11px] font-extrabold text-slate-600 disabled:opacity-35"><Ban size={14} />取消订单</button>}
                  {["paid", "processing", "shipped", "completed"].includes(selected.status) && <button disabled={busy || note.trim().length < 4} onClick={() => void runAction("refund")} className="flex h-10 items-center justify-center gap-1.5 rounded-[13px] bg-rose-50 text-[11px] font-extrabold text-rose-700 disabled:opacity-35"><RefreshCw size={14} />记录退款</button>}
                </div>
              </section>
            )}

            {!mainAction && <section className="flex items-start gap-3 rounded-[18px] bg-white p-4 text-[11px] leading-5 text-slate-600 ring-1 ring-slate-100"><Clock3 size={17} className="mt-0.5 text-slate-400" /><div><strong>订单已进入终态</strong><p className="mt-1">{selected.admin_note || "无需继续履约操作"}</p></div></section>}
          </>
        )}

        {notice && <p className="rounded-[14px] bg-slate-900 px-3 py-2.5 text-center text-[11px] font-bold text-white">{notice}</p>}
      </main>
    </div>
  );
}
