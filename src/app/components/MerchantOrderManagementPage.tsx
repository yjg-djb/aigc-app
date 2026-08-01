import { useCallback, useEffect, useMemo, useState } from "react";
import {
  CheckCircle2,
  ChevronLeft,
  ClipboardList,
  Clock3,
  Loader2,
  PackageCheck,
  Search,
  ShieldAlert,
  Truck,
  Upload,
} from "lucide-react";
import {
  executeMerchantFulfillmentBatch,
  listMerchantOrders,
  preflightMerchantFulfillmentBatch,
  updateMerchantOrder,
  type ApiOrderFulfillment,
  type MerchantFulfillmentBatchItemInput,
  type MerchantFulfillmentBatchPreflight,
  type MerchantOrderAction,
  type MerchantOrderStatus,
  type MerchantStore,
  type OrderFulfillmentStatus,
} from "../services/api";
import { createActionIdempotencyStore } from "../domain/actionIdempotency";
import {
  MERCHANT_ACTION_LABELS,
  nextMerchantFulfillmentAction,
  parseMerchantShippingCsv,
  PRODUCTION_STAGE_LABELS,
} from "../domain/merchantFulfillment";
import { useAsyncLoad } from "../hooks/useAsyncLoad";
import { describeApiError, formatApiErrorMessage } from "../services/api/errors";
import { MerchantAfterSalesPage } from "./MerchantAfterSalesPage";

const STATUS_LABELS: Record<OrderFulfillmentStatus, string> = {
  pending_payment: "待付款",
  paid: "待生产",
  processing: "生产中",
  shipped: "已发货",
  completed: "已完成",
  cancelled: "已取消",
  refunded: "已退款",
};

const PRODUCTION_FLOW = ["awaiting_materials", "materials_ready", "in_production", "quality_check", "ready_to_ship", "shipped", "completed"] as const;

function productionFlowIndex(order: ApiOrderFulfillment) {
  const fallback = order.status === "paid" ? "awaiting_materials"
    : order.status === "processing" ? "in_production"
      : order.status === "shipped" ? "shipped"
        : order.status === "completed" ? "completed"
          : "awaiting_materials";
  return Math.max(0, PRODUCTION_FLOW.indexOf((order.production_stage || fallback) as (typeof PRODUCTION_FLOW)[number]));
}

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

function primaryAction(order: ApiOrderFulfillment): { action: MerchantOrderAction; label: string; icon: typeof CheckCircle2 } | null {
  const action = nextMerchantFulfillmentAction(order);
  if (!action) return null;
  return {
    action,
    label:MERCHANT_ACTION_LABELS[action],
    icon:action === "ship" ? Truck : action === "complete" ? CheckCircle2 : PackageCheck,
  };
}

export function MerchantOrderManagementPage({
  store,
  onBack,
  onDirtyChange,
}: {
  store: MerchantStore;
  onBack: () => void;
  onDirtyChange?: (dirty: boolean) => void;
}) {
  const [status, setStatus] = useState<MerchantOrderStatus>("all");
  const [orders, setOrders] = useState<ApiOrderFulfillment[]>([]);
  const [selected, setSelected] = useState<ApiOrderFulfillment | null>(null);
  const [query, setQuery] = useState("");
  const [internalNote, setInternalNote] = useState("");
  const [consumerNote, setConsumerNote] = useState("");
  const [carrier, setCarrier] = useState("");
  const [trackingNo, setTrackingNo] = useState("");
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());
  const [batchAction, setBatchAction] = useState<MerchantOrderAction>("mark_materials_ready");
  const [batchShippingItems, setBatchShippingItems] = useState<MerchantFulfillmentBatchItemInput[]>([]);
  const [batchInternalNote, setBatchInternalNote] = useState("");
  const [batchConsumerNote, setBatchConsumerNote] = useState("");
  const [batchPreflight, setBatchPreflight] = useState<MerchantFulfillmentBatchPreflight | null>(null);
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
      const rows = await listMerchantOrders(status);
      setOrders(rows);
      setSelected(current => current ? rows.find(order => order.id === current.id) || null : null);
    } catch (error) {
      setLoadError(formatApiErrorMessage(describeApiError(error, "无法读取店铺订单")));
    } finally {
      setLoading(false);
    }
  }, [status]);

  useAsyncLoad(load);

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
    setInternalNote(order.merchant_note || "");
    setConsumerNote(order.consumer_note || "");
    setCarrier(order.tracking_carrier || "");
    setTrackingNo(order.tracking_no || "");
    setNotice("");
  };

  const runAction = async (action: MerchantOrderAction) => {
    if (!selected || busy) return;
    if (action === "complete" && !window.confirm("确认该店铺履约单已经完成吗？")) return;
    setBusy(true);
    setNotice("");
    const input = {
      action,
      internal_note:internalNote.trim(),
      consumer_note:consumerNote.trim(),
      tracking_carrier: carrier.trim(),
      tracking_no: trackingNo.trim(),
    };
    const attempt = actionAttempts.begin("store_fulfillment", selected.id, input);
    try {
      const updated = await updateMerchantOrder(selected.id, {
        ...input,
        idempotencyKey: attempt.idempotencyKey,
      });
      actionAttempts.complete(attempt);
      setSelected({ ...selected, ...updated });
      setNotice(action === "ship" ? "物流信息已提交并通知买家" : "店铺订单状态已更新");
      await load();
    } catch (error) {
      const failure = describeApiError(error, "店铺订单处理失败");
      setNotice(formatApiErrorMessage(failure));
      if (failure.recoveryAction === "refresh") await load();
    } finally {
      setBusy(false);
    }
  };

  const batchInput = useMemo(() => ({
    action:batchAction,
    items:[...selectedIds].map(fulfillmentId => batchAction === "ship"
      ? batchShippingItems.find(item => item.fulfillment_id === fulfillmentId) || { fulfillment_id:fulfillmentId }
      : { fulfillment_id:fulfillmentId }),
    internal_note:batchInternalNote.trim(),
    consumer_note:batchConsumerNote.trim(),
  }), [batchAction, batchConsumerNote, batchInternalNote, batchShippingItems, selectedIds]);

  const toggleSelection = (fulfillmentId: string) => {
    setSelectedIds(current => {
      const next = new Set(current);
      if (next.has(fulfillmentId)) next.delete(fulfillmentId);
      else next.add(fulfillmentId);
      return next;
    });
    setBatchPreflight(null);
  };

  const runBatchPreflight = async () => {
    if (!selectedIds.size || busy) return;
    setBusy(true);
    setNotice("");
    try {
      setBatchPreflight(await preflightMerchantFulfillmentBatch(batchInput));
    } catch (error) {
      setNotice(formatApiErrorMessage(describeApiError(error, "批量履约预检失败")));
    } finally {
      setBusy(false);
    }
  };

  const executeBatch = async () => {
    if (!batchPreflight?.eligible_items || busy) return;
    setBusy(true);
    setNotice("");
    const attempt = actionAttempts.begin("store_fulfillment_batch", store.id, batchInput);
    try {
      const task = await executeMerchantFulfillmentBatch(batchInput, attempt.idempotencyKey);
      actionAttempts.complete(attempt);
      setNotice(`批量任务 ${task.task_no}：成功 ${task.succeeded_items} 单，失败 ${task.failed_items} 单`);
      setSelectedIds(new Set());
      setBatchShippingItems([]);
      setBatchPreflight(null);
      await load();
    } catch (error) {
      setNotice(formatApiErrorMessage(describeApiError(error, "批量履约执行失败")));
    } finally {
      setBusy(false);
    }
  };

  const importShippingCsv = async (file?: File) => {
    if (!file) return;
    try {
      const parsed = parseMerchantShippingCsv(await file.text(), orders);
      if (!parsed.items.length) throw new Error(parsed.issues[0] || "CSV 没有可导入的发货记录");
      setBatchAction("ship");
      setBatchShippingItems(parsed.items);
      setSelectedIds(new Set(parsed.items.map(item => item.fulfillment_id)));
      setBatchPreflight(null);
      setNotice(parsed.issues.length ? `已载入 ${parsed.items.length} 单，另有 ${parsed.issues.length} 行需修正` : `已载入 ${parsed.items.length} 条发货记录，请先预检`);
    } catch (error) {
      setNotice(error instanceof Error ? error.message : "发货 CSV 读取失败");
    }
  };

  const mainAction = selected ? primaryAction(selected) : null;
  const selectedProductionIndex = selected ? productionFlowIndex(selected) : 0;
  const MainActionIcon = mainAction?.icon || CheckCircle2;
  const hasUnsavedChanges = Boolean(selected && (
    internalNote !== (selected.merchant_note || "")
    || consumerNote !== (selected.consumer_note || "")
    || carrier !== (selected.tracking_carrier || "")
    || trackingNo !== (selected.tracking_no || "")
  )) || selectedIds.size > 0 || Boolean(batchPreflight);

  useEffect(() => onDirtyChange?.(hasUnsavedChanges), [hasUnsavedChanges, onDirtyChange]);
  useEffect(() => () => onDirtyChange?.(false), [onDirtyChange]);

  const leaveOrder = () => {
    if (hasUnsavedChanges && !window.confirm("当前履约信息尚未提交，确认离开吗？")) return;
    if (selected) setSelected(null);
    else onBack();
  };

  if (afterSalesOpen) return <MerchantAfterSalesPage store={store} onBack={() => setAfterSalesOpen(false)} />;

  return (
    <div className="flex h-full flex-col overflow-hidden bg-[#F7F8FB]">
      <header className="flex flex-shrink-0 items-center justify-between px-5 pb-3 pt-11">
        <button onClick={leaveOrder} className="flex h-10 w-10 items-center justify-center rounded-full bg-white ring-1 ring-slate-200" aria-label={selected ? "返回订单列表" : "返回经营概览"}><ChevronLeft size={18} /></button>
        <div className="min-w-0 px-2 text-center"><h1 className="truncate text-[18px] font-extrabold text-slate-950">店铺订单</h1><p className="max-w-[230px] truncate text-[10px] font-medium text-slate-600">商家工作台 / 订单履约{selected ? " / 订单详情" : ""} · {store.name}</p></div>
        <div className="flex h-10 w-10 items-center justify-center rounded-full bg-indigo-50 text-indigo-700"><ClipboardList size={17} /></div>
      </header>

      <main className="min-h-0 flex-1 space-y-4 overflow-y-auto px-5 pb-8 scrollbar-hide">
        {!selected && (
          <>
            <button type="button" onClick={() => setAfterSalesOpen(true)} className="flex w-full items-center justify-between rounded-[18px] bg-slate-950 p-4 text-left text-white"><span><strong className="block text-[13px]">售后处理队列</strong><span className="mt-1 block text-[9px] text-white/55">受理 · 举证 · 平台退款边界 · 操作历史</span></span><ShieldAlert size={18} className="text-rose-300" /></button>
            <div className="flex gap-2 overflow-x-auto pb-1 scrollbar-hide">
              {([['all','全部'],['paid','待生产'],['processing','生产中'],['shipped','已发货'],['completed','已完成'],['refunded','已退款']] as const).map(([value, label]) => <button type="button" key={value} aria-pressed={status === value} onClick={() => setStatus(value)} className={`h-8 flex-shrink-0 rounded-full px-3 text-[10px] font-extrabold ${status === value ? "bg-slate-950 text-white" : "bg-white text-slate-500 ring-1 ring-slate-200"}`}>{label}</button>)}
            </div>
            <div className="flex h-10 items-center gap-2 rounded-[14px] bg-white px-3 ring-1 ring-slate-200"><Search size={14} className="text-slate-400" aria-hidden="true" /><input value={query} onChange={event => setQuery(event.target.value)} aria-label="搜索店铺订单" placeholder="搜索订单号、收货人或商品" className="min-w-0 flex-1 bg-transparent text-[12px] outline-none" /></div>

            {shownOrders.length > 0 && <div className="flex items-center justify-between rounded-[14px] bg-white px-3 py-2 ring-1 ring-slate-200"><button type="button" onClick={() => { setSelectedIds(selectedIds.size === shownOrders.length ? new Set() : new Set(shownOrders.map(order => order.id))); setBatchPreflight(null); }} className="text-[10px] font-extrabold text-slate-700">{selectedIds.size === shownOrders.length ? "取消全选" : "选择当前列表"}</button><span className="text-[10px] text-slate-400">已选 {selectedIds.size} 单</span></div>}

            {selectedIds.size > 0 && (
              <section className="rounded-[22px] bg-white p-4 shadow-sm ring-1 ring-slate-100">
                <div className="flex items-center justify-between"><div><h2 className="text-[13px] font-extrabold text-slate-950">批量履约</h2><p className="mt-1 text-[9px] text-slate-400">先预检，再逐单执行并保留结果</p></div><button type="button" onClick={() => { setSelectedIds(new Set()); setBatchPreflight(null); }} className="text-[10px] font-bold text-slate-500">清空</button></div>
                <div className="mt-3 grid grid-cols-2 gap-2">
                  <select value={batchAction} onChange={event => { setBatchAction(event.target.value as MerchantOrderAction); setBatchPreflight(null); }} className="h-10 rounded-[13px] bg-slate-50 px-3 text-[11px] font-bold outline-none ring-1 ring-slate-200">
                    {(Object.entries(MERCHANT_ACTION_LABELS) as Array<[MerchantOrderAction, string]>).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
                  </select>
                  <label className="flex h-10 cursor-pointer items-center justify-center gap-2 rounded-[13px] bg-indigo-50 text-[10px] font-extrabold text-indigo-700"><Upload size={14} />导入发货 CSV<input type="file" accept=".csv,text/csv" className="hidden" onChange={event => void importShippingCsv(event.target.files?.[0])} /></label>
                </div>
                <textarea value={batchConsumerNote} onChange={event => { setBatchConsumerNote(event.target.value); setBatchPreflight(null); }} placeholder="买家可见进度说明（应用到本批订单）" className="mt-2 h-16 w-full resize-none rounded-[14px] bg-slate-50 p-3 text-[11px] leading-5 outline-none ring-1 ring-slate-200" />
                <textarea value={batchInternalNote} onChange={event => { setBatchInternalNote(event.target.value); setBatchPreflight(null); }} placeholder="商家内部备注，买家不可见" className="mt-2 h-16 w-full resize-none rounded-[14px] bg-slate-50 p-3 text-[11px] leading-5 outline-none ring-1 ring-slate-200" />
                {batchPreflight && <div className={`mt-3 rounded-[14px] px-3 py-2.5 text-[10px] font-bold ${batchPreflight.failed_items ? "bg-amber-50 text-amber-800" : "bg-emerald-50 text-emerald-800"}`}><p>可执行 {batchPreflight.eligible_items} 单，失败 {batchPreflight.failed_items} 单</p>{batchPreflight.rows.filter(row => row.status === "failed").slice(0, 3).map(row => <p key={row.fulfillment_id} className="mt-1 font-medium">{row.order_no || row.fulfillment_id}：{row.message}</p>)}</div>}
                <div className="mt-3 grid grid-cols-2 gap-2"><button type="button" disabled={busy} onClick={() => void runBatchPreflight()} className="h-10 rounded-[13px] bg-slate-100 text-[11px] font-extrabold text-slate-700 disabled:opacity-35">{busy ? "处理中..." : "批量预检"}</button><button type="button" disabled={busy || !batchPreflight?.eligible_items} onClick={() => void executeBatch()} className="h-10 rounded-[13px] bg-slate-950 text-[11px] font-extrabold text-white disabled:opacity-35">确认执行</button></div>
              </section>
            )}

            {loading ? <div className="flex items-center justify-center gap-2 py-20 text-[12px] font-bold text-slate-400"><Loader2 size={17} className="animate-spin" />正在读取店铺订单</div> : loadError ? (
              <div role="alert" className="rounded-[22px] bg-white px-5 py-12 text-center ring-1 ring-rose-100"><p className="text-[12px] font-bold leading-5 text-rose-700">{loadError}</p><button onClick={() => void load()} className="mt-4 h-10 rounded-[12px] bg-slate-950 px-5 text-[11px] font-extrabold text-white">重新加载</button></div>
            ) : shownOrders.length === 0 ? (
              <div className="rounded-[22px] bg-white py-16 text-center ring-1 ring-slate-100"><ClipboardList size={28} className="mx-auto mb-3 text-slate-300" /><p className="text-[13px] font-extrabold text-slate-700">当前没有匹配订单</p><p className="mt-1 text-[10px] font-medium text-slate-600">买家付款后，订单会出现在这里</p></div>
            ) : (
              <div className="space-y-3">
                {shownOrders.map(order => (
                  <div key={order.id} className="flex w-full gap-3 rounded-[20px] bg-white p-4 text-left shadow-sm ring-1 ring-slate-100">
                    <button type="button" aria-label={selectedIds.has(order.id) ? "取消选择订单" : "选择订单"} onClick={() => toggleSelection(order.id)} className={`mt-0.5 flex h-5 w-5 flex-shrink-0 items-center justify-center rounded-full ring-1 ${selectedIds.has(order.id) ? "bg-slate-950 text-white ring-slate-950" : "bg-white text-transparent ring-slate-300"}`}><CheckCircle2 size={13} /></button>
                    <button type="button" onClick={() => openOrder(order)} className="min-w-0 flex-1 text-left">
                      <div className="flex items-start justify-between gap-3"><div className="min-w-0"><h2 className="truncate text-[13px] font-extrabold text-slate-950">{order.orders?.order_no || "店铺履约单"}</h2><p className="mt-1 text-[10px] text-slate-400">{formatDate(order.orders?.created_at || order.created_at)} · {order.order_items?.length || 0} 个本店商品</p></div><span className={`flex-shrink-0 rounded-full px-2 py-1 text-[9px] font-extrabold ${statusClass(order.status)}`}>{order.production_stage ? PRODUCTION_STAGE_LABELS[order.production_stage] : STATUS_LABELS[order.status]}</span></div>
                      <p className="mt-3 truncate text-[11px] font-bold text-slate-600">{order.order_items?.map(item => item.product_name).join("、") || "暂无商品明细"}</p>
                      <div className="mt-3 flex items-center justify-between"><span className="text-[10px] text-slate-400">{order.orders?.addresses?.recipient || "未填写收货人"}</span><strong className="text-[15px] text-slate-950">¥{Number(order.subtotal).toLocaleString("zh-CN")}</strong></div>
                    </button>
                  </div>
                ))}
              </div>
            )}
          </>
        )}

        {selected && (
          <>
            <section className="rounded-[22px] bg-slate-950 p-4 text-white shadow-sm">
              <div className="flex items-start justify-between gap-3"><div><p className="text-[10px] font-bold text-white/50">{selected.orders?.order_no || selected.id}</p><h2 className="mt-1 text-[18px] font-extrabold">¥{Number(selected.subtotal).toLocaleString("zh-CN")}</h2></div><span className="rounded-full bg-white/10 px-2.5 py-1 text-[10px] font-extrabold">{selected.production_stage ? PRODUCTION_STAGE_LABELS[selected.production_stage] : STATUS_LABELS[selected.status]}</span></div>
              <p className="mt-3 text-[10px] text-white/60">下单于 {formatDate(selected.orders?.created_at || selected.created_at)} · 本页只包含 {store.name} 的商品</p>
            </section>

            <section className="rounded-[22px] bg-white p-4 shadow-sm ring-1 ring-slate-100">
              <div className="flex items-center justify-between"><h3 className="text-[14px] font-extrabold text-slate-900">生产节点</h3><span className="text-[9px] font-bold text-slate-400">每次推进都会通知买家</span></div>
              <div className="mt-4 flex items-start justify-between gap-1">{PRODUCTION_FLOW.map((stage, index) => {
                const active = index <= selectedProductionIndex;
                return <div key={stage} className="min-w-0 flex-1 text-center"><div className={`mx-auto h-2 w-2 rounded-full ${active ? "bg-indigo-600" : "bg-slate-200"}`} /><p className={`mt-2 truncate text-[8px] font-bold ${active ? "text-slate-700" : "text-slate-300"}`}>{PRODUCTION_STAGE_LABELS[stage]}</p></div>;
              })}</div>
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
                {mainAction.action === "ship" && <div className="mb-2 grid grid-cols-2 gap-2"><input value={carrier} onChange={event => setCarrier(event.target.value)} placeholder="物流公司 *" className="h-10 rounded-[13px] bg-slate-50 px-3 text-[11px] outline-none ring-1 ring-slate-200" /><input value={trackingNo} onChange={event => setTrackingNo(event.target.value)} placeholder="运单号 *" className="h-10 rounded-[13px] bg-slate-50 px-3 text-[11px] outline-none ring-1 ring-slate-200" /></div>}
                <textarea value={consumerNote} onChange={event => setConsumerNote(event.target.value)} placeholder="买家可见进度说明（会展示在订单详情）" className="h-20 w-full resize-none rounded-[14px] bg-slate-50 p-3 text-[11px] leading-5 outline-none ring-1 ring-slate-200" />
                <textarea value={internalNote} onChange={event => setInternalNote(event.target.value)} placeholder="商家内部备注（买家不可见）" className="mt-2 h-20 w-full resize-none rounded-[14px] bg-slate-50 p-3 text-[11px] leading-5 outline-none ring-1 ring-slate-200" />
                <button disabled={busy || (mainAction.action === "ship" && (carrier.trim().length < 2 || trackingNo.trim().length < 5))} onClick={() => void runAction(mainAction.action)} className="mt-3 flex h-11 w-full items-center justify-center gap-2 rounded-[14px] bg-slate-950 text-[12px] font-extrabold text-white disabled:opacity-35"><MainActionIcon size={15} />{busy ? "正在处理..." : mainAction.label}</button>
              </section>
            )}

            {!mainAction && <section className="flex items-start gap-3 rounded-[18px] bg-white p-4 text-[11px] leading-5 text-slate-600 ring-1 ring-slate-100"><Clock3 size={17} className="mt-0.5 text-slate-400" /><div><strong>当前无需继续操作</strong><p className="mt-1">{selected.merchant_note || "该店铺履约单已进入终态"}</p><p className="mt-1 text-slate-400">此处为商家内部备注，买家端不会显示。</p></div></section>}
          </>
        )}

        {notice && <p role="status" className="rounded-[14px] bg-slate-900 px-3 py-2.5 text-center text-[11px] font-bold text-white">{notice}</p>}
      </main>
    </div>
  );
}
