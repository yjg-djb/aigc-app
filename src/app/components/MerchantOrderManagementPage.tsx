import { CatalogImage } from "./CatalogImage";
import { useMemo, useState, useSyncExternalStore } from "react";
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
import type {
  MerchantOrderAction,
  MerchantOrderStatus,
  OrderFulfillmentStatus,
} from "../features/orders/types";
import type { MerchantStore } from "../features/merchant/types";
import { AfterSalesOperationsPage } from "../features/after-sales/AfterSalesOperationsPage";
import { useOrderQueue } from "../features/orders/useOrderQueue";
import { useMerchantOrderConnection, type MerchantConnection } from "../features/orders/useMerchantOrderConnection";
import type { MerchantDetail } from "../features/orders/merchantOrderContract";
import { MerchantDesignDownload } from "../features/orders/MerchantDesignDownload";
import { apiRequest } from "../services/httpClient";
import { MerchantOrderConsoleView, type MerchantBatchExecutionItem } from "./MerchantOrderConsoleView";

export const STATUS_LABELS: Record<OrderFulfillmentStatus, string> = {
  pending_payment: "待付款",
  paid: "待生产",
  processing: "生产中",
  shipped: "已发货",
  completed: "已完成",
  cancelled: "已取消",
  refunded: "已退款",
};

export function formatDate(value?: string | null) {
  if (!value) return "--";
  return new Intl.DateTimeFormat("zh-CN", {
    month: "short",
    day: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  }).format(new Date(value));
}

export function statusClass(status: OrderFulfillmentStatus) {
  if (["paid", "processing"].includes(status)) return "bg-indigo-50 text-indigo-700";
  if (status === "shipped") return "bg-cyan-50 text-cyan-700";
  if (status === "completed") return "bg-emerald-50 text-emerald-700";
  if (["cancelled", "refunded"].includes(status)) return "bg-slate-100 text-slate-500";
  return "bg-amber-50 text-amber-700";
}

/** No store action remains once goods ship: the buyer confirms receipt, or the platform completes it 7 days after shipment. */
export function idleNotice(status: OrderFulfillmentStatus, merchantNote: string | null | undefined): { title: string; body: string } {
  if (status === "shipped") return { title: "等待买家确认收货", body: "买家确认收货，或发货 7 天后系统自动完成。" };
  return { title: "当前无需继续操作", body: merchantNote || "该店铺履约单已进入终态" };
}

export function primaryAction(status: OrderFulfillmentStatus): { action: MerchantOrderAction; label: string; icon: typeof CheckCircle2 } | null {
  if (status === "paid") return { action:"start_processing", label:"开始生产", icon:PackageCheck };
  if (status === "processing") return { action:"ship", label:"确认发货", icon:Truck };
  return null;
}

export const MERCHANT_ORDER_FILTERS = [['all','全部'],['paid','待生产'],['processing','生产中'],['shipped','已发货'],['completed','已完成'],['cancelled','已取消'],['refunded','已退款']] as const satisfies readonly (readonly [MerchantOrderStatus, string])[];

/** layout="console" renders the desktop management-console view; the default "panel" is the in-app layout. */
export function MerchantOrderManagementPage({ store, onBack, onSignIn, onOpenInbox, layout = "panel" }: { store: MerchantStore; onBack: () => void; onSignIn?: () => void; onOpenInbox?: (orderId: string) => void; layout?: "panel" | "console" }) {
  const identity = useMerchantOrderConnection(store.id);
  if (!identity.connection) return <section className="space-y-4 p-5"><p role="status" className="text-sm text-slate-700">{identity.message}</p><button type="button" onClick={onSignIn ?? identity.retry} className="min-h-11 rounded-xl bg-slate-950 px-4 text-sm text-white">{onSignIn ? "重新登录" : "重新核验身份"}</button><button type="button" onClick={onBack} className="ml-3 min-h-11 rounded-xl bg-slate-100 px-4 text-sm">{layout === "console" ? "返回看板" : "返回市场"}</button></section>;
  return <MerchantOrderWorkspace key={`${store.id}:${identity.revision}:${identity.connection.id}`} store={store} onBack={onBack} onOpenInbox={onOpenInbox} connection={identity.connection} layout={layout}/>;
}

function readInitialOrderSearch(): { status: MerchantOrderStatus; query: string } {
  if (typeof window === "undefined") return { status: "all", query: "" };
  const params = new URLSearchParams(window.location.search);
  const rawStatus = params.get("status");
  const validStatus = MERCHANT_ORDER_FILTERS.some(([value]) => value === rawStatus)
    ? (rawStatus as MerchantOrderStatus)
    : "all";
  return { status: validStatus, query: (params.get("q") || "").trim().slice(0, 64) };
}

function MerchantOrderWorkspace({ store, onBack, onOpenInbox, connection, layout }: { store: MerchantStore; onBack: () => void; onOpenInbox?: (orderId: string) => void; connection: MerchantConnection; layout: "panel" | "console" }) {
  const initialSearch = useMemo(() => readInitialOrderSearch(), []);
  const [status, setStatus] = useState<MerchantOrderStatus>(initialSearch.status);
  const queue = useOrderQueue(status, connection.api.list, connection.api.read);
  const actionState = useSyncExternalStore(connection.actions.subscribe, connection.actions.getSnapshot);
  const selected = queue.selected;
  const [query, setQuery] = useState(initialSearch.query);
  const [note, setNote] = useState("");
  const [carrier, setCarrier] = useState("");
  const [trackingNo, setTrackingNo] = useState("");
  const busy = actionState.busy, locked = busy || Boolean(actionState.intent), notice = actionState.notice;
  const [afterSalesOpen,setAfterSalesOpen]=useState(false);

  const shownOrders = useMemo(() => {
    const normalized = query.trim().toLowerCase();
    if (!normalized) return queue.items;
    return queue.items.filter(order => order.order_no.toLowerCase().includes(normalized));
  }, [queue.items, query]);

  const openOrder = async (id: string) => {
    if (locked) return;
    connection.actions.clearNotice();
    const order = await queue.open(id);
    if (!order) return;
    setNote(order.merchant_note || "");
    setCarrier(order.tracking_carrier || "");
    setTrackingNo(order.tracking_no || "");
  };

  const runAction = async (action: MerchantOrderAction) => {
    if (!selected || locked) return;
    const isCurrentSelection = queue.captureSelection(selected.id);
    const command = {
      action,
      note: note.trim(),
      tracking_carrier: carrier.trim(),
      tracking_no: trackingNo.trim(),
    };
    const authoritative = await connection.actions.run(selected, command);
    if (authoritative && isCurrentSelection()) accept(authoritative);
  };

  const accept = (detail: MerchantDetail) => {
    queue.acceptVerifiedDetail(detail);
    setNote(detail.merchant_note || ""); setCarrier(detail.tracking_carrier || ""); setTrackingNo(detail.tracking_no || "");
  };
  const retryAction = async () => {
    const id = actionState.intent?.original.id; if (!id) return;
    const isSelected = queue.captureSelection(id), detail = await connection.actions.retry();
    if (detail && isSelected()) accept(detail);
  };

  const mainAction = selected ? primaryAction(selected.status) : null;
  const MainActionIcon = mainAction?.icon || CheckCircle2;

  const runBatchAction = async (
    action: "start_processing" | "ship",
    rows: readonly { id: string; orderNo: string; carrier?: string; trackingNo?: string }[],
  ): Promise<MerchantBatchExecutionItem[]> => {
    const results: MerchantBatchExecutionItem[] = [];
    const preflightMap = new Map<string, { status: string; message: string | null }>();
    try {
      const preflight = await apiRequest<{ rows?: { fulfillment_id: string; status: string; message: string | null }[] }>(
        "/api/merchant/orders/batch/preflight",
        {
          method: "POST",
          body: JSON.stringify({
            action,
            items: rows.map(row => ({
              fulfillment_id: row.id,
              tracking_carrier: row.carrier?.trim() || null,
              tracking_no: row.trackingNo?.trim() || null,
            })),
          }),
        },
      );
      for (const item of preflight.rows ?? []) preflightMap.set(item.fulfillment_id, { status: item.status, message: item.message });
    } catch {
      // Fallback to direct per-item authoritative check when preflight endpoint is unavailable.
    }
    for (const row of rows) {
      const check = preflightMap.get(row.id);
      if (check && check.status !== "eligible") {
        results.push({ id: row.id, orderNo: row.orderNo, ok: false, message: check.message || "状态不符合批量处理条件" });
        continue;
      }
      try {
        const fresh = await connection.api.read(row.id);
        await connection.api.write(
          fresh,
          {
            action,
            note: fresh.merchant_note || "",
            tracking_carrier: row.carrier?.trim() || "",
            tracking_no: row.trackingNo?.trim() || "",
          },
          crypto.randomUUID(),
        );
        results.push({ id: row.id, orderNo: row.orderNo, ok: true, message: action === "ship" ? "已发货" : "已开始生产" });
      } catch (error) {
        results.push({
          id: row.id,
          orderNo: row.orderNo,
          ok: false,
          message: error instanceof Error ? error.message : "处理失败",
        });
      }
    }
    await queue.retry();
    return results;
  };

  if(afterSalesOpen)return <AfterSalesOperationsPage role="merchant" onBack={()=>{setAfterSalesOpen(false);if(selected)void openOrder(selected.id);else void queue.retry();}} onOpenInbox={onOpenInbox}/>;
  if (layout === "console") return <MerchantOrderConsoleView ctx={{
    store, status, setStatus, query, setQuery, orders: shownOrders, loading: queue.loading, error: queue.error, retry: () => void queue.retry(),
    hasMore: queue.hasMore, loadingMore: queue.loadingMore, loadMore: () => void queue.loadMore(), continuationError: queue.continuationError, retryMore: () => void queue.retryMore(),
    detailLoading: queue.detailLoading, detailError: queue.detailError, selected, openOrder: id => void openOrder(id), closeOrder: queue.close,
    note, setNote, carrier, setCarrier, trackingNo, setTrackingNo, busy: locked, notice, runAction: action => void runAction(action), openAfterSales: () => setAfterSalesOpen(true),
    onOpenInbox, runBatchAction,
    pending: actionState.intent ? { label: actionState.intent.command.action === "ship" ? "发货" : actionState.intent.command.action === "update_tracking" ? "修改运单" : "履约变更", key: actionState.intent.key, receiptOnly: Boolean(actionState.intent.receipt) } : null,
    checking: busy, retryPending: () => void retryAction(),
  }} />;

  return (
    <div className="flex h-full flex-col overflow-hidden bg-[#F7F8FB]">
      <header className="flex flex-shrink-0 items-center justify-between px-5 pb-3 pt-11">
        <button disabled={locked} onClick={selected ? () => { connection.actions.clearNotice(); queue.close(); } : onBack} className="flex h-11 w-11 items-center justify-center rounded-full bg-white ring-1 ring-slate-200" aria-label={selected ? "返回订单列表" : "返回市场"}><ChevronLeft size={18} /></button>
        <div className="min-w-0 px-2 text-center"><h1 className="truncate text-[18px] font-extrabold text-slate-950">店铺订单</h1><p className="max-w-[210px] truncate text-[10px] text-slate-400">{store.name} · 仅显示本店商品</p></div>
        <button disabled={locked} onClick={()=>setAfterSalesOpen(true)} aria-label="店铺售后" className="flex h-11 w-11 items-center justify-center rounded-full bg-indigo-50 text-indigo-700"><ClipboardList size={17} /></button>
      </header>

      <main className="min-h-0 flex-1 space-y-4 overflow-y-auto px-5 pb-8 scrollbar-hide">
        {!selected && (
          <>
            <div className="flex gap-2 overflow-x-auto pb-1 scrollbar-hide">
              {MERCHANT_ORDER_FILTERS.map(([value, label]) => <button key={value} disabled={locked} onClick={() => setStatus(value)} aria-pressed={status === value} className={`h-11 flex-shrink-0 rounded-full px-4 text-[11px] font-extrabold ${status === value ? "bg-slate-950 text-white" : "bg-white text-slate-500 ring-1 ring-slate-200"}`}>{label}</button>)}
            </div>
            <div className="flex h-11 items-center gap-2 rounded-[14px] bg-white px-3 ring-1 ring-slate-200"><Search size={14} className="text-slate-400" /><input aria-label="搜索店铺订单号" value={query} onChange={event => setQuery(event.target.value)} placeholder="搜索已加载的订单号" className="min-w-0 flex-1 bg-transparent text-[12px] outline-none" /></div>

            {queue.loading ? <div role="status" aria-live="polite" className="flex items-center justify-center gap-2 py-20 text-[12px] font-bold text-slate-400"><Loader2 size={17} className="animate-spin" />正在读取店铺订单</div> : queue.error ? (
              <div role="alert" className="rounded-[22px] bg-white p-5 text-center ring-1 ring-rose-100"><p className="text-[12px] font-bold text-rose-700">{queue.error}</p><button onClick={()=>void queue.retry()} className="mt-3 h-11 rounded-[13px] bg-slate-950 px-5 text-[11px] font-extrabold text-white">重试</button></div>
            ) : shownOrders.length === 0 ? (
              <div className="rounded-[22px] bg-white py-16 text-center ring-1 ring-slate-100"><ClipboardList size={28} className="mx-auto mb-3 text-slate-300" /><p className="text-[13px] font-extrabold text-slate-700">当前没有匹配订单</p><p className="mt-1 text-[10px] text-slate-400">买家付款后，订单会出现在这里</p></div>
            ) : (
              <div className="space-y-3">
                {shownOrders.map(order => (
                  <button key={order.id} disabled={locked} onClick={() => void openOrder(order.id)} className="min-h-11 w-full rounded-[20px] bg-white p-4 text-left shadow-sm ring-1 ring-slate-100">
                    <div className="flex items-start justify-between gap-3"><div><h2 className="text-[13px] font-extrabold text-slate-950">{order.order_no}</h2><p className="mt-1 text-[10px] text-slate-400">{formatDate(order.order_created_at)} · {order.item_count} 个本店商品</p></div><span className={`rounded-full px-2 py-1 text-[9px] font-extrabold ${statusClass(order.status)}`}>{STATUS_LABELS[order.status]}</span></div>
                    <div className="mt-3 flex items-center justify-end"><strong className="text-[15px] text-slate-950">¥{Number(order.subtotal).toLocaleString("zh-CN")}</strong></div>
                  </button>
                ))}
                {queue.continuationError && <div role="alert" className="rounded-[14px] bg-rose-50 p-3 text-center text-[11px] font-bold text-rose-700">{queue.continuationError}<button onClick={()=>void queue.retryMore()} className="ml-2 underline">重试续页</button></div>}
                {queue.hasMore && <button disabled={queue.loadingMore} onClick={()=>void queue.loadMore()} className="flex h-11 w-full items-center justify-center gap-2 rounded-[14px] bg-white text-[11px] font-extrabold text-slate-700 ring-1 ring-slate-200 disabled:opacity-50">{queue.loadingMore && <Loader2 size={15} className="animate-spin" />}{queue.loadingMore ? "正在加载" : "加载更多"}</button>}
              </div>
            )}
            {(queue.detailLoading || queue.detailError) && <p role={queue.detailError ? "alert" : "status"} aria-live="polite" className="rounded-[14px] bg-slate-900 px-3 py-2.5 text-center text-[11px] font-bold text-white">{queue.detailError || "正在读取完整店铺订单详情"}</p>}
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
              <div className="space-y-3">{selected.order_items?.map(item => <div key={item.id} className="flex gap-3"><div className="h-14 w-14 flex-shrink-0 overflow-hidden rounded-[13px] bg-slate-100">{item.product_image && <CatalogImage src={item.product_image} alt={item.product_name} className="h-full w-full object-cover" />}</div><div className="min-w-0 flex-1"><p className="truncate text-[12px] font-extrabold text-slate-900">{item.product_name}</p><p className="mt-1 text-[10px] text-slate-400">{[item.variant_name, item.sku || (item.variant_name ? "" : "无 SKU")].filter(Boolean).join(" · ")} · ×{item.quantity}</p>{Boolean(item.customization?.designer_purchase) && <MerchantDesignDownload itemId={item.id} productName={item.product_name} eligible={selected.orders?.payment_status === "paid" && ["paid", "processing", "shipped", "completed"].includes(selected.status) && selected.store_id === store.id && item.store_id === store.id && item.fulfillment_id === selected.id} />}</div><strong className="text-[12px] text-slate-900">¥{Number(item.line_total).toLocaleString("zh-CN")}</strong></div>)}</div>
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
                {selected.status === "processing" && <div className="mb-2 grid grid-cols-2 gap-2"><input aria-label="物流公司" maxLength={100} disabled={locked} value={carrier} onChange={event => setCarrier(event.target.value)} placeholder="物流公司 *" className="h-10 rounded-[13px] bg-slate-50 px-3 text-[11px] outline-none ring-1 ring-slate-200" /><input aria-label="运单号" maxLength={120} disabled={locked} value={trackingNo} onChange={event => setTrackingNo(event.target.value)} placeholder="运单号 *" className="h-10 rounded-[13px] bg-slate-50 px-3 text-[11px] outline-none ring-1 ring-slate-200" /></div>}
                <textarea aria-label="履约备注" maxLength={500} disabled={locked} value={note} onChange={event => setNote(event.target.value)} placeholder="给平台和买家的履约备注（选填）" className="h-20 w-full resize-none rounded-[14px] bg-slate-50 p-3 text-[11px] leading-5 outline-none ring-1 ring-slate-200" />
                <button disabled={locked || (mainAction.action === "ship" && (carrier.trim().length < 2 || trackingNo.trim().length < 5))} onClick={() => void runAction(mainAction.action)} className="mt-3 flex h-11 w-full items-center justify-center gap-2 rounded-[14px] bg-slate-950 text-[12px] font-extrabold text-white disabled:opacity-35"><MainActionIcon size={15} />{busy ? "正在处理..." : mainAction.label}</button>
              </section>
            )}

            {!mainAction && <section className="flex items-start gap-3 rounded-[18px] bg-white p-4 text-[11px] leading-5 text-slate-600 ring-1 ring-slate-100"><Clock3 size={17} className="mt-0.5 text-slate-400" /><div><strong>{idleNotice(selected.status, selected.merchant_note).title}</strong><p className="mt-1">{idleNotice(selected.status, selected.merchant_note).body}</p></div></section>}
          </>
        )}

        {selected && !locked && <button type="button" disabled={queue.detailLoading} onClick={() => void openOrder(selected.id)} className="min-h-11 w-full rounded-xl bg-white px-4 text-sm font-semibold text-slate-900 ring-1 ring-slate-200">刷新当前履约详情</button>}
        {actionState.intent && <section className="space-y-3 rounded-xl bg-amber-50 p-4 text-sm text-amber-950"><p>本次{actionState.intent.command.action === "ship" ? "发货" : "履约变更"}尚待服务端确认，原内容已锁定。保留当前页面可继续核对；重新进入后请先读取原订单。</p><p className="break-all">操作编号：{actionState.intent.key}</p><button type="button" disabled={busy} onClick={() => void retryAction()} className="min-h-11 rounded-xl bg-white px-4 font-semibold ring-1 ring-amber-300 disabled:opacity-50">{busy ? "正在核对…" : actionState.intent.receipt ? "仅重读履约结果" : "使用原操作重试"}</button></section>}
        {notice && <p role="status" aria-live="polite" className="rounded-[14px] bg-slate-900 px-3 py-2.5 text-center text-[11px] font-bold text-white">{notice}</p>}
      </main>
    </div>
  );
}
