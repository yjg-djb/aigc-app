import { CatalogImage } from "./CatalogImage";
import { useEffect, useMemo, useRef, useState } from "react";
import { AlertTriangle, CheckCircle2, ClipboardList, Clock3, Edit3, Loader2, MessageCircle, Package, PackageCheck, Search, Sparkles, Truck, X } from "lucide-react";
import type { MerchantFulfillmentQueueItem, MerchantOrderAction, MerchantOrderStatus } from "../features/orders/types";
import type { MerchantDetail } from "../features/orders/merchantOrderContract";
import type { MerchantStore } from "../features/merchant/types";
import { MerchantDesignDownload } from "../features/orders/MerchantDesignDownload";
import { MERCHANT_ORDER_FILTERS, STATUS_LABELS, formatDate, idleNotice, primaryAction, statusClass } from "./MerchantOrderManagementPage";

export interface MerchantBatchExecutionItem {
  readonly id: string;
  readonly orderNo: string;
  readonly ok: boolean;
  readonly message: string;
}

export interface MerchantOrderConsoleContext {
  store: MerchantStore; status: MerchantOrderStatus; setStatus: (status: MerchantOrderStatus) => void; query: string; setQuery: (query: string) => void;
  orders: MerchantFulfillmentQueueItem[]; loading: boolean; error: string; retry: () => void; hasMore: boolean; loadingMore: boolean; loadMore: () => void;
  continuationError: string; retryMore: () => void; detailLoading: boolean; detailError: string; selected: MerchantDetail | null; openOrder: (id: string) => void; closeOrder: () => void;
  note: string; setNote: (note: string) => void; carrier: string; setCarrier: (carrier: string) => void; trackingNo: string; setTrackingNo: (trackingNo: string) => void;
  busy: boolean; notice: string; runAction: (action: MerchantOrderAction) => void; openAfterSales: () => void;
  onOpenInbox?: (orderId: string) => void;
  runBatchAction?: (action: "start_processing" | "ship", rows: readonly { id: string; orderNo: string; carrier?: string; trackingNo?: string }[]) => Promise<MerchantBatchExecutionItem[]>;
  /** A write whose outcome the server has not confirmed yet: everything stays locked until it is re-read or retried with the same key. */
  pending: { label: string; key: string; receiptOnly: boolean } | null; checking: boolean; retryPending: () => void;
}

const input = "h-10 w-full rounded-lg border border-slate-200 bg-white px-3 text-[14px] outline-none focus:border-slate-400 focus:ring-2 focus:ring-slate-100";
const card = "rounded-xl border border-slate-200 bg-white";
const primary = "inline-flex h-10 items-center justify-center gap-2 rounded-lg bg-slate-900 px-4 text-[14px] font-semibold text-white hover:bg-slate-800 disabled:cursor-not-allowed disabled:opacity-40";
const secondary = "inline-flex h-10 items-center gap-2 rounded-lg border border-slate-200 bg-white px-4 text-[14px] font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-40";
const money = (value: number) => `¥${Number(value).toLocaleString("zh-CN")}`;

function withinTrackingEditWindow(shippedAt?: string | null): boolean {
  if (!shippedAt) return false;
  const ts = Date.parse(shippedAt);
  return Number.isFinite(ts) && Date.now() - ts <= 24 * 3_600_000;
}

/** Desktop management-console view of merchant orders (list + detail side by side, batch fulfillment modal, 24h tracking edit). */
export function MerchantOrderConsoleView({ ctx }: { ctx: MerchantOrderConsoleContext }) {
  const selected = ctx.selected, mainAction = selected ? primaryAction(selected.status) : null, MainIcon = mainAction?.icon || CheckCircle2;
  const detailRef = useRef<HTMLElement>(null), detailKey = selected?.id || (ctx.detailLoading ? "loading" : "");
  const [checkedIds, setCheckedIds] = useState<string[]>([]);
  const [batchModal, setBatchModal] = useState<"start_processing" | "ship" | null>(null);
  const [batchTracking, setBatchTracking] = useState<Record<string, { carrier: string; trackingNo: string }>>({});
  const [batchBusy, setBatchBusy] = useState(false);
  const [batchResults, setBatchResults] = useState<MerchantBatchExecutionItem[] | null>(null);
  const [editTrackingOpen, setEditTrackingOpen] = useState(false);

  useEffect(() => {
    setCheckedIds([]);
  }, [ctx.status]);

  useEffect(() => {
    setEditTrackingOpen(false);
    if (detailKey && !(typeof window.matchMedia === "function" && window.matchMedia("(min-width: 1280px)").matches)) {
      detailRef.current?.scrollIntoView?.({ behavior: "smooth", block: "start" });
    }
  }, [detailKey]);

  const checkedOrders = useMemo(
    () => ctx.orders.filter(order => checkedIds.includes(order.id)),
    [ctx.orders, checkedIds],
  );
  const selectedQueueItem = useMemo(
    () => (selected ? ctx.orders.find(order => order.id === selected.id) ?? null : null),
    [ctx.orders, selected],
  );

  const toggleCheck = (id: string) =>
    setCheckedIds(cur => (cur.includes(id) ? cur.filter(item => item !== id) : [...cur, id]));

  const toggleAllVisible = () => {
    const selectable = ctx.orders.filter(o => (o.status === "paid" || o.status === "processing") && !o.open_after_sale_id).map(o => o.id);
    if (selectable.length > 0 && selectable.every(id => checkedIds.includes(id))) {
      setCheckedIds(cur => cur.filter(id => !selectable.includes(id)));
    } else {
      setCheckedIds(selectable);
    }
  };

  const openBatch = (mode: "start_processing" | "ship") => {
    setBatchResults(null);
    if (mode === "ship") {
      const next: Record<string, { carrier: string; trackingNo: string }> = {};
      for (const order of checkedOrders) {
        if (order.status === "processing" && !order.open_after_sale_id) {
          next[order.id] = batchTracking[order.id] ?? { carrier: order.tracking_carrier || "顺丰速运", trackingNo: order.tracking_no || "" };
        }
      }
      setBatchTracking(next);
    }
    setBatchModal(mode);
  };

  const executeBatch = async () => {
    if (!batchModal || !ctx.runBatchAction) return;
    const targets = checkedOrders
      .filter(order => !order.open_after_sale_id && (batchModal === "start_processing" ? order.status === "paid" : order.status === "processing"))
      .map(order => ({
        id: order.id,
        orderNo: order.order_no,
        ...(batchModal === "ship" ? { carrier: batchTracking[order.id]?.carrier ?? "", trackingNo: batchTracking[order.id]?.trackingNo ?? "" } : {}),
      }));
    if (!targets.length) return;
    setBatchBusy(true);
    try {
      const res = await ctx.runBatchAction(batchModal, targets);
      setBatchResults(res);
      setCheckedIds(cur => cur.filter(id => !res.some(item => item.id === id && item.ok)));
    } finally {
      setBatchBusy(false);
    }
  };

  const eligiblePaidCount = checkedOrders.filter(o => o.status === "paid" && !o.open_after_sale_id).length;
  const eligibleProcessingCount = checkedOrders.filter(o => o.status === "processing" && !o.open_after_sale_id).length;
  const canEditTracking = selected?.status === "shipped" && withinTrackingEditWindow(selected.shipped_at);
  const isUnshippedAfterSaleBlock = (order: { status: string; open_after_sale_id?: string | null; open_after_sale_type?: string | null } | null) =>
    Boolean(order?.open_after_sale_id && ["paid", "processing"].includes(order.status) && (!order.open_after_sale_type || ["cancel_refund", "refund_only"].includes(order.open_after_sale_type)));
  const selectedShipmentBlocked = Boolean(selected && isUnshippedAfterSaleBlock(selectedQueueItem));

  return <div className="space-y-4">
    <div className="flex flex-wrap items-center justify-between gap-3">
      <div role="group" aria-label="订单状态筛选" className="flex flex-wrap gap-1 rounded-lg border border-slate-200 bg-white p-1">
        {MERCHANT_ORDER_FILTERS.map(([value, label]) => <button key={value} type="button" aria-pressed={ctx.status === value} onClick={() => ctx.setStatus(value)}
          className={`h-8 rounded-md px-3 text-[13px] ${ctx.status === value ? "bg-slate-900 font-semibold text-white" : "text-slate-600 hover:bg-slate-100"}`}>{label}</button>)}
      </div>
      <div className="flex flex-wrap items-center gap-2">
        <label className="flex h-10 w-64 items-center gap-2 rounded-lg border border-slate-200 bg-white px-3"><Search size={16} className="text-slate-400" aria-hidden="true" />
          <input aria-label="搜索店铺订单号" value={ctx.query} onChange={event => ctx.setQuery(event.target.value)} placeholder="搜索已加载的订单号" className="min-w-0 flex-1 bg-transparent text-[14px] outline-none" /></label>
      </div>
    </div>

    {checkedOrders.length > 0 && ctx.runBatchAction && (
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-indigo-200 bg-indigo-50 px-4 py-2.5 text-[13px] text-indigo-950">
        <span>已勾选 <strong>{checkedOrders.length}</strong> 笔订单（待生产 {eligiblePaidCount} · 生产中 {eligibleProcessingCount}）</span>
        <div className="flex flex-wrap gap-2">
          {eligiblePaidCount > 0 && (
            <button type="button" onClick={() => openBatch("start_processing")} className="inline-flex h-8 items-center gap-1.5 rounded-lg bg-slate-900 px-3 text-xs font-semibold text-white hover:bg-slate-800">
              <PackageCheck size={14} aria-hidden="true" />
              批量开始生产 ({eligiblePaidCount})
            </button>
          )}
          {eligibleProcessingCount > 0 && (
            <button type="button" onClick={() => openBatch("ship")} className="inline-flex h-8 items-center gap-1.5 rounded-lg bg-indigo-700 px-3 text-xs font-semibold text-white hover:bg-indigo-800">
              <Truck size={14} aria-hidden="true" />
              批量发货 ({eligibleProcessingCount})
            </button>
          )}
          <button type="button" onClick={() => setCheckedIds([])} className="h-8 rounded-lg px-2.5 text-xs font-medium text-indigo-700 hover:bg-indigo-100">取消勾选</button>
        </div>
      </div>
    )}

    <p className="text-[13px] text-slate-500">只显示 {ctx.store.name} 的商品所在的履约单；存在未完结取消/退款售后的订单会自动拦截发货，防止发出已退款包裹。</p>
    <div className={`grid gap-5 ${selected || ctx.detailLoading || ctx.detailError ? "xl:grid-cols-[minmax(0,1fr)_420px]" : ""}`}>
      <section aria-label="店铺订单列表" aria-busy={ctx.loading || ctx.loadingMore} className={`${card} overflow-hidden`}>
        {ctx.loading ? <div role="status" aria-live="polite" className="flex items-center justify-center gap-2 py-16 text-[14px] text-slate-500"><Loader2 size={18} className="animate-spin" aria-hidden="true" />正在读取店铺订单</div>
          : ctx.error ? <div role="alert" className="px-6 py-12 text-center"><p className="text-[14px] text-rose-700">{ctx.error}</p><button type="button" className={`${primary} mt-4`} onClick={ctx.retry}>重试</button></div>
          : ctx.orders.length === 0 ? <div className="px-6 py-16 text-center"><ClipboardList size={32} className="mx-auto mb-3 text-slate-300" aria-hidden="true" /><p className="text-[15px] font-semibold text-slate-700">当前没有匹配订单</p><p className="mt-1 text-[13px] text-slate-500">买家付款后，订单会出现在这里</p></div>
          : <div className="overflow-x-auto"><table className="w-full min-w-[740px] text-left text-[14px]">
            <thead className="bg-slate-50 text-[12px] font-semibold text-slate-500"><tr>
              <th scope="col" className="w-10 px-4 py-3"><input type="checkbox" aria-label="全选可批量处理订单" onChange={toggleAllVisible} checked={ctx.orders.some(o => (o.status === "paid" || o.status === "processing") && !o.open_after_sale_id) && ctx.orders.filter(o => (o.status === "paid" || o.status === "processing") && !o.open_after_sale_id).every(o => checkedIds.includes(o.id))} className="h-4 w-4 rounded border-slate-300" /></th>
              <th scope="col" className="px-4 py-3">订单与商品</th><th scope="col" className="px-4 py-3">下单时间</th><th scope="col" className="px-4 py-3 text-right">金额</th><th scope="col" className="px-4 py-3">状态</th><th scope="col" className="px-5 py-3 text-right">操作</th></tr></thead>
            <tbody className="divide-y divide-slate-100">{ctx.orders.map(order => {
              const active = selected?.id === order.id;
              const batchable = (order.status === "paid" || order.status === "processing") && !order.open_after_sale_id;
              return <tr key={order.id} aria-selected={active} className={active ? "bg-slate-50" : "hover:bg-slate-50/60"}>
                <td className="px-4 py-3">
                  <input type="checkbox" disabled={!batchable} aria-label={`选择订单 ${order.order_no}`} checked={checkedIds.includes(order.id)} onChange={() => toggleCheck(order.id)} className="h-4 w-4 rounded border-slate-300 disabled:opacity-30" />
                </td>
                <td className="px-4 py-3">
                  <div className="flex items-center gap-3">
                    {order.first_product_image ? (
                      <CatalogImage src={order.first_product_image} alt="" className="h-10 w-10 shrink-0 rounded-lg border border-slate-200 object-cover" />
                    ) : (
                      <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg bg-slate-100 text-slate-400" aria-hidden="true"><Package size={16} /></span>
                    )}
                    <div className="min-w-0">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <span className="font-semibold text-slate-900">{order.order_no}</span>
                        {order.has_customization && <span className="inline-flex items-center gap-0.5 rounded bg-indigo-50 px-1.5 py-0.5 text-[10px] font-semibold text-indigo-700"><Sparkles size={10} aria-hidden="true" />含定制</span>}
                        {isUnshippedAfterSaleBlock(order)
                          ? <span className="inline-flex items-center gap-0.5 rounded bg-rose-50 px-1.5 py-0.5 text-[10px] font-semibold text-rose-700 ring-1 ring-rose-200"><AlertTriangle size={10} aria-hidden="true" />售后拦截·禁发</span>
                          : order.open_after_sale_id
                            ? <span className="inline-flex items-center gap-0.5 rounded bg-amber-50 px-1.5 py-0.5 text-[10px] font-semibold text-amber-800 ring-1 ring-amber-200"><AlertTriangle size={10} aria-hidden="true" />售后处理中</span>
                            : null}
                      </div>
                      <p className="mt-0.5 truncate text-[12px] text-slate-500">
                        {order.first_product_name ? `${order.first_product_name} · ` : ""}{order.item_count} 件{order.buyer_name ? ` · ${order.buyer_name}` : ""}
                      </p>
                    </div>
                  </div>
                </td>
                <td className="px-4 py-3 text-slate-600">{formatDate(order.order_created_at)}</td>
                <td className="px-4 py-3 text-right font-semibold tabular-nums text-slate-900">{money(order.subtotal)}</td>
                <td className="px-4 py-3"><span className={`inline-flex rounded-full px-2.5 py-1 text-[12px] font-semibold ${statusClass(order.status)}`}>{STATUS_LABELS[order.status]}</span></td>
                <td className="px-5 py-3 text-right"><button type="button" onClick={() => ctx.openOrder(order.id)} className="h-8 rounded-md px-3 text-[13px] font-medium text-slate-700 hover:bg-slate-100">{active ? "查看中" : "查看 / 处理"}</button></td>
              </tr>;
            })}</tbody></table></div>}
        {!ctx.loading && !ctx.error && ctx.orders.length > 0 && (ctx.hasMore || ctx.continuationError) && <div className="flex items-center justify-between gap-3 border-t border-slate-100 px-5 py-3">
          {ctx.continuationError ? <p role="alert" className="text-[13px] text-rose-700">{ctx.continuationError}</p> : <span />}
          <button type="button" disabled={ctx.loadingMore} className={secondary} onClick={ctx.continuationError ? ctx.retryMore : ctx.loadMore}>{ctx.loadingMore && <Loader2 size={15} className="animate-spin" aria-hidden="true" />}{ctx.continuationError ? "重试续页" : ctx.loadingMore ? "正在加载" : "加载更多"}</button>
        </div>}
      </section>

      {(selected || ctx.detailLoading || ctx.detailError) && <aside ref={detailRef} aria-label="订单详情" className="space-y-4 xl:sticky xl:top-[96px] xl:self-start">
        {!selected ? <p role={ctx.detailError ? "alert" : "status"} aria-live="polite" className={`${card} px-5 py-6 text-[14px] ${ctx.detailError ? "text-rose-700" : "text-slate-500"}`}>{ctx.detailError || "正在读取完整店铺订单详情"}</p> : <>
          <section className={`${card} p-5`}>
            <div className="flex items-start justify-between gap-3">
              <div><p className="text-[13px] text-slate-500">{selected.orders?.order_no || selected.id}</p><p className="mt-1 text-[24px] font-bold tabular-nums text-slate-900">{money(selected.subtotal)}</p></div>
              <div className="flex items-center gap-2"><span className={`rounded-full px-2.5 py-1 text-[12px] font-semibold ${statusClass(selected.status)}`}>{STATUS_LABELS[selected.status]}</span>
                <button type="button" onClick={ctx.closeOrder} aria-label="关闭订单详情" className="flex h-8 w-8 items-center justify-center rounded-md text-slate-500 hover:bg-slate-100"><X size={16} aria-hidden="true" /></button></div>
            </div>
            <div className="mt-2 flex flex-wrap items-center justify-between gap-2">
              <p className="text-[13px] text-slate-500">下单于 {formatDate(selected.orders?.created_at || selected.created_at)}</p>
              {ctx.onOpenInbox && (
                <button type="button" onClick={() => ctx.onOpenInbox!(selected.order_id)} className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-2.5 text-xs font-semibold text-slate-700 hover:bg-slate-50">
                  <MessageCircle size={13} aria-hidden="true" />
                  联系买家
                </button>
              )}
            </div>
            {selectedQueueItem?.open_after_sale_id && (
              <div role="alert" className={`mt-3 rounded-lg border p-3 text-xs leading-5 ${selectedShipmentBlocked ? "border-rose-200 bg-rose-50 text-rose-800" : "border-amber-200 bg-amber-50 text-amber-900"}`}>
                <p>
                  {selectedShipmentBlocked
                    ? <><strong>⛔ 存在进行中的取消/退款售后：</strong>请先前往「店铺售后」处理该笔售后，处理完结前禁止开始生产或发货。</>
                    : <><strong>存在进行中的售后申请：</strong>该订单已有买家售后记录正在处理中。</>}
                </p>
                <button type="button" onClick={ctx.openAfterSales} className="mt-2 inline-flex h-7 items-center rounded-md bg-white px-2.5 text-[11px] font-semibold text-slate-800 ring-1 ring-slate-200 hover:bg-slate-50">
                  前往处理售后 →
                </button>
              </div>
            )}
          </section>
          <section className={`${card} p-5`}>
            <h3 className="mb-3 text-[15px] font-semibold text-slate-900">本店商品</h3>
            <ul className="divide-y divide-slate-100">{selected.order_items?.map(item => <li key={item.id} className="flex gap-3 py-3 first:pt-0 last:pb-0">
              <div className="h-12 w-12 flex-shrink-0 overflow-hidden rounded-lg bg-slate-100">{item.product_image && <CatalogImage src={item.product_image} alt="" className="h-full w-full object-cover" />}</div>
              <div className="min-w-0 flex-1"><p className="truncate text-[14px] font-medium text-slate-900">{item.product_name}</p><p className="mt-0.5 text-[12px] text-slate-500">{[item.variant_name, item.sku || (item.variant_name ? "" : "无 SKU")].filter(Boolean).join(" · ")} · ×{item.quantity}</p>
                {Boolean(item.customization?.designer_purchase) && <MerchantDesignDownload itemId={item.id} productName={item.product_name} eligible={selected.orders?.payment_status === "paid" && ["paid", "processing", "shipped", "completed"].includes(selected.status) && selected.store_id === ctx.store.id && item.store_id === ctx.store.id && item.fulfillment_id === selected.id} />}
                {item.customization && Object.entries(item.customization).filter(([k, v]) => k !== "designer_purchase" && v !== null && v !== undefined && String(v).trim() !== "").length > 0 && (
                  <div className="mt-1.5 rounded-md bg-indigo-50/70 px-2 py-1 text-[11px] text-indigo-900">
                    定制参数：{Object.entries(item.customization)
                      .filter(([k, v]) => k !== "designer_purchase" && v !== null && v !== undefined && String(v).trim() !== "")
                      .map(([k, v]) => `${k}: ${typeof v === "object" ? JSON.stringify(v) : String(v)}`)
                      .join(" · ")}
                  </div>
                )}</div>
              <strong className="text-[14px] tabular-nums text-slate-900">{money(item.line_total)}</strong></li>)}</ul>
          </section>
          <section className={`${card} p-5 text-[14px] leading-7 text-slate-600`}>
            <h3 className="mb-2 text-[15px] font-semibold text-slate-900">收货与定制信息</h3>
            <dl className="grid grid-cols-[72px_minmax(0,1fr)] gap-x-2">
              <dt className="text-slate-500">收货人</dt><dd>{selected.orders?.addresses?.recipient || "--"} {selected.orders?.addresses?.phone || ""}</dd>
              <dt className="text-slate-500">地址</dt><dd>{[selected.orders?.addresses?.province, selected.orders?.addresses?.city, selected.orders?.addresses?.district, selected.orders?.addresses?.detail].filter(Boolean).join("") || "--"}</dd>
              <dt className="text-slate-500">买家备注</dt><dd>{selected.orders?.note || "无"}</dd>
              {selected.tracking_no && <><dt className="text-slate-500">物流</dt><dd>{selected.tracking_carrier} · {selected.tracking_no}</dd></>}
            </dl>
          </section>
          {mainAction ? <section className={`${card} p-5`}>
            <h3 className="mb-3 text-[15px] font-semibold text-slate-900">处理本店订单</h3>
            {selected.status === "processing" && <div className="mb-3 grid grid-cols-2 gap-2">
              <label className="flex flex-col gap-1 text-[13px] font-medium text-slate-700">物流公司 *<input className={input} value={ctx.carrier} onChange={event => ctx.setCarrier(event.target.value)} placeholder="例如：顺丰速运" /></label>
              <label className="flex flex-col gap-1 text-[13px] font-medium text-slate-700">运单号 *<input className={input} value={ctx.trackingNo} onChange={event => ctx.setTrackingNo(event.target.value)} placeholder="运单号" /></label></div>}
            <label className="flex flex-col gap-1 text-[13px] font-medium text-slate-700">履约备注（选填）<textarea value={ctx.note} onChange={event => ctx.setNote(event.target.value)} placeholder="给平台和买家的履约备注" className={`${input} h-20 resize-none py-2`} /></label>
            <button type="button" disabled={ctx.busy || selectedShipmentBlocked || (mainAction.action === "ship" && (ctx.carrier.trim().length < 2 || ctx.trackingNo.trim().length < 5))} onClick={() => ctx.runAction(mainAction.action)} className={`${primary} mt-3 w-full`}><MainIcon size={16} aria-hidden="true" />{ctx.busy ? "正在处理..." : selectedShipmentBlocked ? "售后拦截中（暂不可履约）" : mainAction.label}</button>
          </section> : <section className={`${card} p-5 space-y-3`}>
            <div className="flex items-start gap-3 text-[14px] leading-6 text-slate-600">
              <Clock3 size={18} className="mt-0.5 text-slate-400" aria-hidden="true" />
              <div className="flex-1"><strong className="text-slate-900">{idleNotice(selected.status, selected.merchant_note).title}</strong><p className="mt-1">{idleNotice(selected.status, selected.merchant_note).body}</p></div>
            </div>
            {canEditTracking && (
              <div className="border-t border-slate-100 pt-3">
                {!editTrackingOpen ? (
                  <button type="button" onClick={() => setEditTrackingOpen(true)} className="inline-flex h-9 items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 text-xs font-semibold text-slate-700 hover:bg-slate-50">
                    <Edit3 size={13} aria-hidden="true" />
                    24 小时内修改运单号
                  </button>
                ) : (
                  <div className="space-y-2.5 rounded-lg bg-slate-50 p-3">
                    <p className="text-xs font-semibold text-slate-700">更正物流公司或运单号（发货 24 小时内有效）</p>
                    <div className="grid grid-cols-2 gap-2">
                      <input aria-label="修改物流公司" className={input} value={ctx.carrier} onChange={e => ctx.setCarrier(e.target.value)} placeholder="物流公司" />
                      <input aria-label="修改运单号" className={input} value={ctx.trackingNo} onChange={e => ctx.setTrackingNo(e.target.value)} placeholder="新运单号" />
                    </div>
                    <div className="flex justify-end gap-2">
                      <button type="button" onClick={() => setEditTrackingOpen(false)} className="h-8 rounded-lg border border-slate-200 bg-white px-3 text-xs font-medium text-slate-700">取消</button>
                      <button type="button" disabled={ctx.busy || ctx.carrier.trim().length < 2 || ctx.trackingNo.trim().length < 5} onClick={() => ctx.runAction("update_tracking")} className="h-8 rounded-lg bg-slate-900 px-3 text-xs font-semibold text-white disabled:opacity-40">{ctx.busy ? "更新中…" : "保存新运单号"}</button>
                    </div>
                  </div>
                )}
              </div>
            )}
          </section>}
        </>}
        {ctx.pending && <section role="status" className="space-y-3 rounded-xl border border-amber-200 bg-amber-50 p-5 text-[14px] leading-6 text-amber-950">
          <p>本次{ctx.pending.label}尚待服务端确认，原内容已锁定。保留当前页面可继续核对；重新进入后请先读取原订单。</p>
          <p className="break-all text-[13px]">操作编号：{ctx.pending.key}</p>
          <button type="button" disabled={ctx.checking} onClick={ctx.retryPending} className={secondary}>{ctx.checking ? "正在核对…" : ctx.pending.receiptOnly ? "仅重读履约结果" : "使用原操作重试"}</button>
        </section>}
      </aside>}
    </div>

    {batchModal && (
      <div role="dialog" aria-modal="true" aria-label={batchModal === "ship" ? "批量发货" : "批量开始生产"} className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/40 p-4">
        <div className="max-h-[85vh] w-full max-w-2xl overflow-y-auto rounded-2xl bg-white p-6 shadow-xl">
          <div className="flex items-center justify-between border-b border-slate-100 pb-3">
            <h3 className="text-base font-bold text-slate-900">{batchModal === "ship" ? "批量填写运单并发货" : "批量开始生产"}</h3>
            <button type="button" disabled={batchBusy} onClick={() => setBatchModal(null)} aria-label="关闭批量操作弹窗" className="flex h-8 w-8 items-center justify-center rounded-lg text-slate-500 hover:bg-slate-100"><X size={16} /></button>
          </div>
          <p className="mt-2 text-xs text-slate-500">系统先执行服务端批量预检，再逐单写入独立幂等回执；存在取消/退款售后的订单会自动拦截跳过。</p>

          {!batchResults ? (
            <div className="mt-4 space-y-2.5">
              {checkedOrders
                .filter(o => !o.open_after_sale_id && (batchModal === "start_processing" ? o.status === "paid" : o.status === "processing"))
                .map(order => (
                  <div key={order.id} className="rounded-xl border border-slate-200 p-3">
                    <div className="flex items-center justify-between text-xs">
                      <strong className="text-slate-900">{order.order_no}</strong>
                      <span className="text-slate-500">{order.first_product_name || `${order.item_count} 件商品`} · {money(order.subtotal)}</span>
                    </div>
                    {batchModal === "ship" && (
                      <div className="mt-2 grid grid-cols-2 gap-2">
                        <input className={input} placeholder="物流公司 *" value={batchTracking[order.id]?.carrier ?? ""} onChange={e => setBatchTracking(cur => ({ ...cur, [order.id]: { carrier: e.target.value, trackingNo: cur[order.id]?.trackingNo ?? "" } }))} />
                        <input className={input} placeholder="运单号（至少 5 位）*" value={batchTracking[order.id]?.trackingNo ?? ""} onChange={e => setBatchTracking(cur => ({ ...cur, [order.id]: { carrier: cur[order.id]?.carrier ?? "", trackingNo: e.target.value } }))} />
                      </div>
                    )}
                  </div>
                ))}
              <div className="flex justify-end gap-2 pt-3">
                <button type="button" disabled={batchBusy} onClick={() => setBatchModal(null)} className={secondary}>取消</button>
                <button
                  type="button"
                  disabled={batchBusy || (batchModal === "ship" && checkedOrders.filter(o => o.status === "processing" && !o.open_after_sale_id).some(o => (batchTracking[o.id]?.carrier.trim().length ?? 0) < 2 || (batchTracking[o.id]?.trackingNo.trim().length ?? 0) < 5))}
                  onClick={() => void executeBatch()}
                  className={primary}
                >
                  {batchBusy ? "正在逐单提交…" : batchModal === "ship" ? "确认批量发货" : "确认批量开始生产"}
                </button>
              </div>
            </div>
          ) : (
            <div className="mt-4 space-y-2">
              {batchResults.map(item => (
                <div key={item.id} className={`flex items-center justify-between rounded-lg px-3 py-2 text-xs ${item.ok ? "bg-emerald-50 text-emerald-800" : "bg-rose-50 text-rose-800"}`}>
                  <strong className="tabular-nums">{item.orderNo}</strong>
                  <span>{item.ok ? `✓ ${item.message}` : `✕ ${item.message}`}</span>
                </div>
              ))}
              <div className="flex justify-end pt-3">
                <button type="button" onClick={() => setBatchModal(null)} className={primary}>完成</button>
              </div>
            </div>
          )}
        </div>
      </div>
    )}

    {ctx.notice && <p role="status" aria-live="polite" className="fixed bottom-6 right-6 z-40 max-w-sm rounded-lg bg-slate-900 px-4 py-3 text-[14px] text-white shadow-lg">{ctx.notice}</p>}
  </div>;
}
