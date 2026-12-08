import { CatalogImage } from "./CatalogImage";
import { useCallback, useMemo, useState } from "react";
import { Ban, CheckCircle2, ChevronLeft, Clock3, Loader2, PackageCheck, Search, ShieldCheck, Truck } from "lucide-react";
import {
  getAdminOrder,
  listAdminOrders,
  updateAdminOrder,
} from "../features/orders/api";
import type {
  AdminOrderAction,
  AdminOrderQueueItem,
  AdminOrderStatus,
  ApiOrder,
  OrderQueuePage,
} from "../features/orders/types";
import { AfterSalesOperationsPage } from "../features/after-sales/AfterSalesOperationsPage";
import { useOrderQueue } from "../features/orders/useOrderQueue";
import { useOrderActionIntent } from "../features/orders/useOrderActionIntent";
import { ManagementSplitView } from "../features/management/ManagementSplitView";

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
  if (status === "pending_payment") return { action:"cancel", label:"关闭待付款订单", icon:Ban };
  if (status === "paid") return { action:"start_processing", label:"开始生产", icon:PackageCheck };
  if (status === "processing") return { action:"ship", label:"确认发货", icon:Truck };
  return null;
}

const PLATFORM_ORDER_FILTERS = [['all','全部'],['pending_payment','待付款'],['paid','待生产'],['processing','生产中'],['shipped','已发货'],['completed','已完成'],['refunded','已退款']] as const satisfies readonly (readonly [AdminOrderStatus, string])[];

/** layout="console" renders an order table with the order detail alongside; the default "panel" is the in-app layout. */
export function PlatformOrderManagementPage({ onBack, layout = "panel" }: { onBack: () => void; layout?: "panel" | "console" }) {
  const [status, setStatus] = useState<AdminOrderStatus>("all");
  // The order-number search runs on the server (all orders, not only the loaded page); counts come with each page.
  const [applied, setApplied] = useState(""), [counts, setCounts] = useState<Record<string, number>>();
  const listOrders = useCallback(async (value: AdminOrderStatus, options: { cursor?: string | null; limit?: number } = {}): Promise<OrderQueuePage<AdminOrderQueueItem>> => {
    const page = await listAdminOrders(value, { ...options, q: applied || undefined }); if (page.counts) setCounts(page.counts); return page;
  }, [applied]);
  const queue = useOrderQueue(status, listOrders, getAdminOrder);
  const actionIntent = useOrderActionIntent();
  const selected = queue.selected;
  const [query, setQuery] = useState("");
  const [note, setNote] = useState("");
  const [carrier, setCarrier] = useState("");
  const [trackingNo, setTrackingNo] = useState("");
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState("");
  const [afterSalesOpen,setAfterSalesOpen]=useState(false);

  const shownOrders = queue.items;

  const openOrder = async (id: string) => {
    setNotice("");
    const order = await queue.open(id);
    if (!order) return;
    setNote(order.admin_note || "");
    setCarrier(order.tracking_carrier || "");
    setTrackingNo(order.tracking_no || "");
  };

  const runAction = async (action: AdminOrderAction) => {
    if (!selected || busy) return;
    const isCurrentSelection = queue.captureSelection(selected.id);
    setBusy(true);
    setNotice("");
    const command = {
      action,
      note: note.trim(),
      tracking_carrier: carrier.trim(),
      tracking_no: trackingNo.trim(),
    };
    const idempotencyKey = actionIntent.keyFor(JSON.stringify({ orderId:selected.id,...command }));
    try {
      await updateAdminOrder(selected.id, command, idempotencyKey);
      if (!isCurrentSelection()) return;
      const authoritative = await queue.refreshAfterWrite(selected.id);
      if (!isCurrentSelection()) return;
      if (!authoritative) {
        setNotice("操作已提交，但权威状态重读失败；请重试读取详情后再判断结果");
        return;
      }
      setNote(authoritative.admin_note || "");
      setCarrier(authoritative.tracking_carrier || "");
      setTrackingNo(authoritative.tracking_no || "");
      actionIntent.confirm(idempotencyKey);
      setNotice(action === "ship" ? "权威状态确认：订单已发货" : action === "cancel" ? "权威状态确认：待付款订单已关闭" : "权威状态确认：订单已更新");
    } catch (error) {
      if (!isCurrentSelection()) return;
      setNotice(error instanceof Error ? error.message : "订单处理失败");
    } finally {
      setBusy(false);
    }
  };

  const mainAction = selected ? primaryAction(selected.status) : null;
  const MainActionIcon = mainAction?.icon || CheckCircle2;

  if(afterSalesOpen)return <AfterSalesOperationsPage role="platform" onBack={()=>setAfterSalesOpen(false)}/>;
  const detailSections = selected ? <>
            <section className="rounded-[22px] bg-slate-950 p-4 text-white shadow-sm">
              <div className="flex items-start justify-between gap-3"><div><p className="text-[10px] font-bold text-white/50">{selected.order_no}</p><h2 className="mt-1 text-[18px] font-extrabold">¥{Number(selected.total).toLocaleString("zh-CN")}</h2></div><span className="rounded-full bg-white/10 px-2.5 py-1 text-[10px] font-extrabold">{STATUS_LABELS[selected.status]}</span></div>
              <p className="mt-3 text-[10px] text-white/60">下单于 {formatDate(selected.created_at)} · 支付状态 {selected.payment_status}</p>
            </section>

            <section className="rounded-[22px] bg-white p-4 shadow-sm ring-1 ring-slate-100">
              <h3 className="mb-3 text-[14px] font-extrabold text-slate-900">商品明细</h3>
              <div className="space-y-3">{selected.order_items.map(item => <div key={item.id} className="flex gap-3"><div className="h-14 w-14 flex-shrink-0 overflow-hidden rounded-[13px] bg-slate-100">{item.product_image && <CatalogImage src={item.product_image} alt={item.product_name} className="h-full w-full object-cover" />}</div><div className="min-w-0 flex-1"><p className="truncate text-[12px] font-extrabold text-slate-900">{item.product_name}</p><p className="mt-1 text-[10px] text-slate-400">{item.sku || "无 SKU"} · ×{item.quantity}</p></div><strong className="text-[12px] text-slate-900">¥{Number(item.line_total).toLocaleString("zh-CN")}</strong></div>)}</div>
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
                <textarea value={note} onChange={event => setNote(event.target.value)} placeholder="处理备注；取消时必须填写具体原因" className="h-20 w-full resize-none rounded-[14px] bg-slate-50 p-3 text-[11px] leading-5 outline-none ring-1 ring-slate-200" />
                <button disabled={busy || (mainAction.action === "cancel" && note.trim().length < 4) || (mainAction.action === "ship" && (carrier.trim().length < 2 || trackingNo.trim().length < 5))} onClick={() => void runAction(mainAction.action)} className="mt-3 flex h-11 w-full items-center justify-center gap-2 rounded-[14px] bg-slate-950 text-[12px] font-extrabold text-white disabled:opacity-35"><MainActionIcon size={15} />{busy ? "正在处理..." : mainAction.label}</button>
              </section>
            )}

            {!mainAction && <section className="flex items-start gap-3 rounded-[18px] bg-white p-4 text-[11px] leading-5 text-slate-600 ring-1 ring-slate-100"><Clock3 size={17} className="mt-0.5 text-slate-400" /><div><strong>{selected.status === "shipped" ? "等待买家确认收货" : "订单已进入终态"}</strong><p className="mt-1">{selected.status === "shipped" ? "买家确认或系统按期收货后，订单会更新为已完成。" : selected.admin_note || "无需继续履约操作"}</p></div></section>}
  </> : null;

  if (layout === "console") {
    const button = "inline-flex h-10 items-center gap-2 rounded-lg border border-slate-200 bg-white px-4 text-[14px] font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-40";
    const list = <>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div role="group" aria-label="订单状态筛选" className="flex flex-wrap gap-1 rounded-lg border border-slate-200 bg-white p-1">
          {PLATFORM_ORDER_FILTERS.map(([value, label]) => <button key={value} type="button" aria-pressed={status === value} onClick={() => setStatus(value)} className={`h-8 rounded-md px-3 text-[13px] ${status === value ? "bg-slate-900 font-semibold text-white" : "text-slate-600 hover:bg-slate-100"}`}>{label}{counts?.[value] !== undefined && <span className={`ml-1 tabular-nums ${status === value ? "text-slate-300" : "text-slate-400"}`}>{counts[value]}</span>}</button>)}
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <form role="search" onSubmit={event => { event.preventDefault(); setApplied(query.trim()); }} className="flex h-10 w-64 items-center gap-2 rounded-lg border border-slate-200 bg-white px-3"><Search size={16} className="text-slate-400" aria-hidden="true" /><input aria-label="搜索平台订单号" value={query} maxLength={80} onChange={event => { setQuery(event.target.value); if (!event.target.value) setApplied(""); }} placeholder="输入订单号，回车搜索" className="min-w-0 flex-1 bg-transparent text-[14px] outline-none" /></form>
          <button type="button" className={button} onClick={() => setAfterSalesOpen(true)}><ShieldCheck size={16} aria-hidden="true" />平台售后</button>
        </div>
      </div>
      <section aria-label="平台订单列表" aria-busy={queue.loading || queue.loadingMore} className="overflow-hidden rounded-xl border border-slate-200 bg-white">
        {queue.loading ? <div role="status" aria-live="polite" className="flex items-center justify-center gap-2 py-16 text-[14px] text-slate-500"><Loader2 size={18} className="animate-spin" aria-hidden="true" />正在读取订单</div>
          : queue.error ? <div role="alert" className="px-6 py-12 text-center"><p className="text-[14px] text-rose-700">{queue.error}</p><button type="button" onClick={() => void queue.retry()} className="mt-4 h-10 rounded-lg bg-slate-900 px-4 text-[14px] font-semibold text-white">重试</button></div>
          : shownOrders.length === 0 ? <div className="px-6 py-16 text-center"><PackageCheck size={32} className="mx-auto mb-3 text-slate-300" aria-hidden="true" /><p className="text-[15px] font-semibold text-slate-700">当前没有匹配订单</p></div>
          : <div className="overflow-x-auto"><table className="w-full min-w-[720px] text-left text-[14px]">
            <thead className="bg-slate-50 text-[12px] font-semibold text-slate-500"><tr><th scope="col" className="px-5 py-3">订单号</th><th scope="col" className="px-4 py-3">下单时间</th><th scope="col" className="px-4 py-3">商品 / 履约单</th><th scope="col" className="px-4 py-3 text-right">金额</th><th scope="col" className="px-4 py-3">状态</th><th scope="col" className="px-5 py-3 text-right">操作</th></tr></thead>
            <tbody className="divide-y divide-slate-100">{shownOrders.map(order => <tr key={order.id} aria-selected={selected?.id === order.id} className={selected?.id === order.id ? "bg-slate-50" : "hover:bg-slate-50/60"}>
              <td className="px-5 py-3 font-semibold text-slate-900">{order.order_no}</td><td className="px-4 py-3 text-slate-600">{formatDate(order.created_at)}</td>
              <td className="max-w-[260px] px-4 py-3 text-slate-600"><p className="truncate text-slate-900">{order.first_item_name || `${order.item_count} 件商品`}{order.first_item_name && order.item_count > 1 && <span className="text-slate-500"> 等 {order.item_count} 件</span>}</p><p className="truncate text-[12px] text-slate-500">{order.store_names || `${order.fulfillment_count} 个店铺`}</p></td>
              <td className="px-4 py-3 text-right font-semibold tabular-nums text-slate-900">¥{Number(order.total).toLocaleString("zh-CN")}</td>
              <td className="px-4 py-3"><span className={`inline-flex rounded-full px-2.5 py-1 text-[12px] font-semibold ${statusClass(order.status)}`}>{STATUS_LABELS[order.status]}</span></td>
              <td className="px-5 py-3 text-right"><button type="button" onClick={() => void openOrder(order.id)} className="h-8 rounded-md px-3 text-[13px] font-medium text-slate-700 hover:bg-slate-100">{selected?.id === order.id ? "查看中" : "查看 / 处理"}</button></td>
            </tr>)}</tbody></table></div>}
        {!queue.loading && !queue.error && shownOrders.length > 0 && (queue.hasMore || queue.continuationError) && <div className="flex items-center justify-between gap-3 border-t border-slate-100 px-5 py-3">
          {queue.continuationError ? <p role="alert" className="text-[13px] text-rose-700">{queue.continuationError}</p> : <span />}
          <button type="button" disabled={queue.loadingMore} className={button} onClick={() => void (queue.continuationError ? queue.retryMore() : queue.loadMore())}>{queue.loadingMore && <Loader2 size={15} className="animate-spin" aria-hidden="true" />}{queue.continuationError ? "重试续页" : queue.loadingMore ? "正在加载" : "加载更多"}</button>
        </div>}
      </section>
    </>;
    const pending = !selected && (queue.detailLoading || queue.detailError) ? <p role={queue.detailError ? "alert" : "status"} aria-live="polite" className={`rounded-xl border border-slate-200 bg-white px-5 py-6 text-[14px] ${queue.detailError ? "text-rose-700" : "text-slate-500"}`}>{queue.detailError || "正在读取完整订单详情"}</p> : null;
    return <ManagementSplitView list={list} detail={detailSections || pending} detailKey={selected?.id || (pending ? "pending" : null)} detailTitle="订单详情" onCloseDetail={queue.close} notice={notice ? { kind: "status", message: notice } : null} />;
  }


  return (
    <div className="flex h-full flex-col overflow-hidden bg-[#F7F8FB]">
      <header className="flex flex-shrink-0 items-center justify-between px-5 pb-3 pt-11">
        <button onClick={selected ? queue.close : onBack} className="flex h-11 w-11 items-center justify-center rounded-full bg-white ring-1 ring-slate-200" aria-label={selected ? "返回订单列表" : "返回市场"}><ChevronLeft size={18} /></button>
        <div className="text-center"><h1 className="text-[18px] font-extrabold text-slate-950">平台订单管理</h1><p className="text-[10px] text-slate-400">收款确认 · 生产 · 发货 · 售后</p></div>
        <button onClick={()=>setAfterSalesOpen(true)} aria-label="平台售后" className="flex h-11 w-11 items-center justify-center rounded-full bg-cyan-50 text-cyan-700"><ShieldCheck size={17} /></button>
      </header>

      <main className="min-h-0 flex-1 space-y-4 overflow-y-auto px-5 pb-8 scrollbar-hide">
        {!selected && (
          <>
            <div className="flex gap-2 overflow-x-auto pb-1 scrollbar-hide">
              {PLATFORM_ORDER_FILTERS.map(([value, label]) => <button key={value} onClick={() => setStatus(value)} aria-pressed={status === value} className={`h-11 flex-shrink-0 rounded-full px-4 text-[11px] font-extrabold ${status === value ? "bg-slate-950 text-white" : "bg-white text-slate-500 ring-1 ring-slate-200"}`}>{label}</button>)}
            </div>
            <div className="flex h-11 items-center gap-2 rounded-[14px] bg-white px-3 ring-1 ring-slate-200"><Search size={14} className="text-slate-400" /><input aria-label="搜索平台订单号" value={query} onKeyDown={event => { if (event.key === "Enter") setApplied(query.trim()); }} onChange={event => setQuery(event.target.value)} placeholder="搜索已加载的订单号" className="min-w-0 flex-1 bg-transparent text-[12px] outline-none" /></div>

            {queue.loading ? <div role="status" aria-live="polite" className="flex items-center justify-center gap-2 py-20 text-[12px] font-bold text-slate-400"><Loader2 size={17} className="animate-spin" />正在读取订单</div> : queue.error ? (
              <div role="alert" className="rounded-[22px] bg-white p-5 text-center ring-1 ring-rose-100"><p className="text-[12px] font-bold text-rose-700">{queue.error}</p><button onClick={()=>void queue.retry()} className="mt-3 h-11 rounded-[13px] bg-slate-950 px-5 text-[11px] font-extrabold text-white">重试</button></div>
            ) : shownOrders.length === 0 ? (
              <div className="rounded-[22px] bg-white py-16 text-center ring-1 ring-slate-100"><PackageCheck size={28} className="mx-auto mb-3 text-slate-300" /><p className="text-[13px] font-extrabold text-slate-700">当前没有匹配订单</p></div>
            ) : (
              <div className="space-y-3">
                {shownOrders.map(order => (
                  <button key={order.id} onClick={() => void openOrder(order.id)} className="min-h-11 w-full rounded-[20px] bg-white p-4 text-left shadow-sm ring-1 ring-slate-100">
                    <div className="flex items-start justify-between gap-3"><div><h2 className="text-[13px] font-extrabold text-slate-950">{order.order_no}</h2><p className="mt-1 text-[10px] text-slate-400">{formatDate(order.created_at)} · {order.item_count} 个商品 · {order.fulfillment_count} 个履约单</p></div><span className={`rounded-full px-2 py-1 text-[9px] font-extrabold ${statusClass(order.status)}`}>{STATUS_LABELS[order.status]}</span></div>
                    <div className="mt-3 flex items-center justify-end"><strong className="text-[15px] text-slate-950">¥{Number(order.total).toLocaleString("zh-CN")}</strong></div>
                  </button>
                ))}
                {queue.continuationError && <div role="alert" className="rounded-[14px] bg-rose-50 p-3 text-center text-[11px] font-bold text-rose-700">{queue.continuationError}<button onClick={()=>void queue.retryMore()} className="ml-2 underline">重试续页</button></div>}
                {queue.hasMore && <button disabled={queue.loadingMore} onClick={()=>void queue.loadMore()} className="flex h-11 w-full items-center justify-center gap-2 rounded-[14px] bg-white text-[11px] font-extrabold text-slate-700 ring-1 ring-slate-200 disabled:opacity-50">{queue.loadingMore && <Loader2 size={15} className="animate-spin" />}{queue.loadingMore ? "正在加载" : "加载更多"}</button>}
              </div>
            )}
            {(queue.detailLoading || queue.detailError) && <p role={queue.detailError ? "alert" : "status"} aria-live="polite" className="rounded-[14px] bg-slate-900 px-3 py-2.5 text-center text-[11px] font-bold text-white">{queue.detailError || "正在读取完整订单详情"}</p>}
          </>
        )}

        {selected && detailSections}

        {notice && <p role="status" aria-live="polite" className="rounded-[14px] bg-slate-900 px-3 py-2.5 text-center text-[11px] font-bold text-white">{notice}</p>}
      </main>
    </div>
  );
}
