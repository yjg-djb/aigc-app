import { CatalogImage } from "./CatalogImage";
import { InfoTip } from "./InfoTip";
import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import { Link, useInRouterContext, useLocation } from "react-router";
import { Ban, CheckCircle2, ChevronLeft, Clock3, Download, Loader2, PackageCheck, RefreshCw, Search, ShieldCheck, Truck } from "lucide-react";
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
import { OrderCustomizationSummary, type OrderItemCustomizationSummary } from "../features/orders/OrderCustomizationSummary";
import { useOrderQueue } from "../features/orders/useOrderQueue";
import { useOrderActionIntent } from "../features/orders/useOrderActionIntent";
import { ManagementSplitView } from "../features/management/ManagementSplitView";
import { paymentStatusLabel } from "../features/management/managementLabels";

type PlatformOrderItem = ApiOrder["order_items"][number] & {
  readonly customization_summary?: OrderItemCustomizationSummary | null;
};

interface PlatformOrderManagementProps {
  onBack: () => void;
  canManage?: boolean;
  layout?: "panel" | "console";
}

function SafeNavLink({ to, className, children }: { to: string; className: string; children: ReactNode }) {
  const inRouter = useInRouterContext();
  return inRouter ? <Link to={to} className={className}>{children}</Link> : <a href={to} className={className}>{children}</a>;
}

function parseOrderSearchParams(search: string): { readonly q: string; readonly exactOrder: string } {
  const params = new URLSearchParams(search);
  const exactOrder = (params.get("order") || "").trim();
  const q = exactOrder || (params.get("q") || "").trim();
  return { q, exactOrder };
}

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
  return new Intl.DateTimeFormat("zh-CN", { month: "short", day: "numeric", hour: "2-digit", minute: "2-digit" }).format(new Date(value));
}

function statusClass(status: ApiOrder["status"]) {
  if (["paid", "processing"].includes(status)) return "bg-indigo-50 text-indigo-700";
  if (status === "shipped") return "bg-cyan-50 text-cyan-700";
  if (status === "completed") return "bg-emerald-50 text-emerald-700";
  if (["cancelled", "refunded"].includes(status)) return "bg-slate-100 text-slate-500";
  return "bg-amber-50 text-amber-700";
}

function primaryAction(status: ApiOrder["status"]): { action: AdminOrderAction; label: string; icon: typeof CheckCircle2 } | null {
  if (status === "pending_payment") return { action: "cancel", label: "关闭待付款订单", icon: Ban };
  if (status === "paid") return { action: "start_processing", label: "开始生产", icon: PackageCheck };
  if (status === "processing") return { action: "ship", label: "确认发货", icon: Truck };
  return null;
}

const PLATFORM_ORDER_FILTERS = [
  ["all", "全部"],
  ["pending_payment", "待付款"],
  ["paid", "待生产"],
  ["processing", "生产中"],
  ["shipped", "已发货"],
  ["completed", "已完成"],
  ["cancelled", "已取消"],
  ["refunded", "已退款"],
] as const satisfies readonly (readonly [AdminOrderStatus, string])[];

function csvCell(value: unknown): string {
  const raw = String(value ?? "");
  const safe = /^[=+\-@\t\r]/u.test(raw) ? `'${raw}` : raw;
  return `"${safe.replaceAll('"', '""')}"`;
}

function platformOrdersCsvFilename(now: Date = new Date()): string {
  return `juxiang-platform-orders-${now.toISOString().slice(0, 10)}.csv`;
}

function exportOrdersCsv(orders: readonly AdminOrderQueueItem[]) {
  const header = ["订单号", "下单时间", "买家", "店铺", "商品摘要", "件数", "运单号", "实付金额", "订单状态", "支付状态"];
  const lines = [
    header.map(csvCell).join(","),
    ...orders.map(order => [
      order.order_no,
      formatDate(order.created_at),
      order.buyer_name || "",
      order.store_names || `${order.fulfillment_count} 个店铺`,
      order.first_item_name || `${order.item_count} 件商品`,
      order.item_count,
      order.tracking_no ? `${order.tracking_carrier || ""} ${order.tracking_no}`.trim() : "",
      Number(order.total).toFixed(2),
      STATUS_LABELS[order.status],
      paymentStatusLabel(order.payment_status),
    ].map(csvCell).join(",")),
  ];
  const blob = new Blob(["\ufeff" + lines.join("\r\n")], { type: "text/csv;charset=utf-8" });
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = platformOrdersCsvFilename();
  link.click();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function PlatformOrderManagementWithRouter(props: PlatformOrderManagementProps) {
  const { search } = useLocation();
  return <PlatformOrderManagementInner {...props} locationSearch={search} />;
}

/** layout="console" renders an order table with the order detail alongside; the default "panel" is the in-app layout. */
export function PlatformOrderManagementPage(props: PlatformOrderManagementProps) {
  const inRouter = useInRouterContext();
  if (inRouter) return <PlatformOrderManagementWithRouter {...props} />;
  const fallbackSearch = typeof window !== "undefined" ? window.location.search : "";
  return <PlatformOrderManagementInner {...props} locationSearch={fallbackSearch} />;
}

function PlatformOrderManagementInner({
  onBack,
  canManage = true,
  layout = "panel",
  locationSearch,
}: PlatformOrderManagementProps & { locationSearch: string }) {
  const initialSearch = parseOrderSearchParams(locationSearch);
  const [status, setStatus] = useState<AdminOrderStatus>("all");
  // The search runs on the server (all orders, not only the loaded page); counts come with each page.
  const [applied, setApplied] = useState(initialSearch.q);
  const [counts, setCounts] = useState<Record<string, number>>();
  const listOrders = useCallback(async (value: AdminOrderStatus, options: { cursor?: string | null; limit?: number } = {}): Promise<OrderQueuePage<AdminOrderQueueItem>> => {
    const page = await listAdminOrders(value, { ...options, q: applied || undefined });
    if (page.counts) setCounts(page.counts);
    return page;
  }, [applied]);
  const queue = useOrderQueue(status, listOrders, getAdminOrder);
  const actionIntent = useOrderActionIntent();
  const selected = queue.selected;
  const [query, setQuery] = useState(initialSearch.q);
  const [note, setNote] = useState("");
  const [carrier, setCarrier] = useState("");
  const [trackingNo, setTrackingNo] = useState("");
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<{ kind: "status" | "error"; message: string } | null>(null);
  const [afterSalesOpen, setAfterSalesOpen] = useState(false);
  const [syncedSearch, setSyncedSearch] = useState(locationSearch);
  const autoOpenedOrderRef = useRef<string>("");

  if (locationSearch !== syncedSearch) {
    setSyncedSearch(locationSearch);
    const parsed = parseOrderSearchParams(locationSearch);
    setQuery(parsed.q);
    setApplied(parsed.q);
  }

  const shownOrders = queue.items;
  const selectedQueueRow = selected ? shownOrders.find(row => row.id === selected.id) ?? null : null;

  const openOrder = useCallback(async (id: string) => {
    setNotice(null);
    const order = await queue.open(id);
    if (!order) return;
    setNote(order.admin_note || "");
    setCarrier(order.tracking_carrier || "");
    setTrackingNo(order.tracking_no || "");
  }, [queue]);

  useEffect(() => {
    const { exactOrder } = parseOrderSearchParams(locationSearch);
    const openKey = `${locationSearch}::${exactOrder}`;
    if (!exactOrder || queue.loading || selected || autoOpenedOrderRef.current === openKey) return;
    const matched = shownOrders.find(row => row.order_no.toLowerCase() === exactOrder.toLowerCase() || row.id.toLowerCase() === exactOrder.toLowerCase());
    if (!matched) return;
    autoOpenedOrderRef.current = openKey;
    let cancelled = false;
    queueMicrotask(() => {
      if (!cancelled) void openOrder(matched.id);
    });
    return () => {
      cancelled = true;
    };
  }, [locationSearch, openOrder, queue.loading, selected, shownOrders]);

  const runAction = async (action: AdminOrderAction) => {
    if (!selected || busy) return;
    const isCurrentSelection = queue.captureSelection(selected.id);
    setBusy(true);
    setNotice(null);
    const command = {
      action,
      note: note.trim(),
      tracking_carrier: carrier.trim(),
      tracking_no: trackingNo.trim(),
    };
    const idempotencyKey = actionIntent.keyFor(JSON.stringify({ orderId: selected.id, ...command }));
    try {
      await updateAdminOrder(selected.id, command, idempotencyKey);
      if (!isCurrentSelection()) return;
      const authoritative = await queue.refreshAfterWrite(selected.id);
      if (!isCurrentSelection()) return;
      if (!authoritative) {
        setNotice({ kind: "error", message: "操作已提交，但权威状态重读失败；请重试读取详情后再判断结果" });
        return;
      }
      setNote(authoritative.admin_note || "");
      setCarrier(authoritative.tracking_carrier || "");
      setTrackingNo(authoritative.tracking_no || "");
      actionIntent.confirm(idempotencyKey);
      setNotice({
        kind: "status",
        message: action === "ship" ? "权威状态确认：订单已发货" : action === "cancel" ? "权威状态确认：待付款订单已关闭" : "权威状态确认：订单已更新",
      });
    } catch (error) {
      if (!isCurrentSelection()) return;
      setNotice({ kind: "error", message: error instanceof Error ? error.message : "订单处理失败" });
    } finally {
      setBusy(false);
    }
  };

  const mainAction = selected ? primaryAction(selected.status) : null;
  const MainActionIcon = mainAction?.icon || CheckCircle2;

  if (afterSalesOpen) return <AfterSalesOperationsPage role="platform" onBack={() => setAfterSalesOpen(false)} />;

  const detailCard = layout === "console"
    ? "rounded-xl border border-slate-200 bg-white p-4"
    : "rounded-[22px] bg-white p-4 shadow-sm ring-1 ring-slate-100";

  const detailSections = selected ? <>
    {layout === "console" ? (
      <section className="rounded-xl border border-slate-200 bg-white p-4">
        <div className="flex items-start justify-between gap-3">
          <div>
            <p className="font-mono text-xs font-semibold text-slate-500">{selected.order_no}</p>
            <h2 className="mt-1 text-xl font-bold tabular-nums text-slate-900">¥{Number(selected.total).toLocaleString("zh-CN", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</h2>
          </div>
          <div className="flex flex-wrap items-center justify-end gap-1.5">
            {selectedQueueRow?.open_after_sale_status && (
              <SafeNavLink
                to={`/manage/platform/after-sales?order=${encodeURIComponent(selected.order_no)}`}
                className="inline-flex items-center rounded-md bg-rose-50 px-2 py-1 text-xs font-semibold text-rose-700 ring-1 ring-rose-200 hover:bg-rose-100"
              >
                售后处理中 →
              </SafeNavLink>
            )}
            <span className={`rounded-md px-2.5 py-1 text-xs font-semibold ${statusClass(selected.status)}`}>{STATUS_LABELS[selected.status]}</span>
          </div>
        </div>
        <div className="mt-3 flex flex-wrap items-center justify-between gap-2 border-t border-slate-100 pt-2.5 text-xs text-slate-500">
          <div className="flex flex-wrap gap-x-4 gap-y-1">
            <span>下单：{formatDate(selected.created_at)}</span>
            <span>支付：{paymentStatusLabel(selected.payment_status)}</span>
            <span>商品小计 ¥{Number(selected.subtotal).toFixed(2)}</span>
            {Number(selected.shipping_fee) > 0 && <span>运费 ¥{Number(selected.shipping_fee).toFixed(2)}</span>}
            {Number(selected.discount) > 0 && <span>优惠 -¥{Number(selected.discount).toFixed(2)}</span>}
          </div>
          {!selectedQueueRow?.open_after_sale_status && (
            <SafeNavLink
              to={`/manage/platform/after-sales?order=${encodeURIComponent(selected.order_no)}`}
              className="font-semibold text-indigo-700 hover:underline"
            >
              查看关联售后 →
            </SafeNavLink>
          )}
        </div>
      </section>
    ) : (
      <section className="rounded-[22px] bg-slate-950 p-4 text-white shadow-sm">
        <div className="flex items-start justify-between gap-3">
          <div>
            <p className="text-[10px] font-bold text-white/50">{selected.order_no}</p>
            <h2 className="mt-1 text-[18px] font-extrabold">¥{Number(selected.total).toLocaleString("zh-CN")}</h2>
          </div>
          <span className="rounded-md bg-white/10 px-2.5 py-1 text-[10px] font-extrabold">{STATUS_LABELS[selected.status]}</span>
        </div>
        <p className="mt-3 text-[10px] text-white/60">下单于 {formatDate(selected.created_at)} · 支付状态 {paymentStatusLabel(selected.payment_status)}</p>
      </section>
    )}

    <section className={detailCard}>
      <h3 className="mb-3 text-sm font-bold text-slate-900">商品明细</h3>
      <div className="space-y-3">
        {selected.order_items.map(rawItem => {
          const item = rawItem as PlatformOrderItem;
          const hasCustom = Boolean(
            (item.customization && Object.keys(item.customization).length > 0) || item.customization_summary,
          );
          return (
            <div key={item.id} className="flex gap-3">
              <div className="h-12 w-12 flex-shrink-0 overflow-hidden rounded-lg border border-slate-200 bg-slate-100">
                {item.product_image && <CatalogImage src={item.product_image} alt={item.product_name} className="h-full w-full object-cover" />}
              </div>
              <div className="min-w-0 flex-1">
                <p className="truncate text-xs font-bold text-slate-900">{item.product_name}</p>
                <p className="mt-0.5 text-xs text-slate-500">
                  {item.variant_name ? `${item.variant_name} · ` : ""}
                  {item.sku || "无 SKU"} · ×{item.quantity}
                </p>
                <OrderCustomizationSummary item={item} role="platform" eligible={hasCustom} />
              </div>
              <strong className="text-xs tabular-nums text-slate-900">¥{Number(item.line_total).toLocaleString("zh-CN")}</strong>
            </div>
          );
        })}
      </div>
    </section>

    {Boolean(selected.order_fulfillments?.length) && (
      <section className={detailCard}>
        <h3 className="mb-3 text-sm font-bold text-slate-900">分店铺履约</h3>
        <div className="space-y-2">
          {selected.order_fulfillments?.map(fulfillment => (
            <div key={fulfillment.id} className="rounded-lg bg-slate-50 p-3">
              <div className="flex items-center justify-between gap-3">
                <SafeNavLink
                  to={`/manage/platform/stores?q=${encodeURIComponent(fulfillment.store_name)}`}
                  className="truncate text-xs font-bold text-slate-800 hover:text-indigo-700 hover:underline"
                >
                  {fulfillment.store_name}
                </SafeNavLink>
                <span className={`rounded-md px-2 py-0.5 text-[11px] font-semibold ${statusClass(fulfillment.status)}`}>{STATUS_LABELS[fulfillment.status]}</span>
              </div>
              <div className="mt-1.5 flex items-center justify-between text-xs text-slate-500">
                <span>{fulfillment.tracking_no ? `${fulfillment.tracking_carrier} · ${fulfillment.tracking_no}` : "暂未填写物流"}</span>
                <strong className="tabular-nums text-slate-700">¥{Number(fulfillment.subtotal).toLocaleString("zh-CN")}</strong>
              </div>
            </div>
          ))}
        </div>
      </section>
    )}

    <section className={`${detailCard} space-y-1 text-xs leading-6 text-slate-600`}>
      <h3 className="mb-1.5 text-sm font-bold text-slate-900">收货与履约</h3>
      <p><strong className="text-slate-800">收货人：</strong>{selected.addresses?.recipient || "--"} {selected.addresses?.phone || ""}</p>
      <p><strong className="text-slate-800">地址：</strong>{[selected.addresses?.province, selected.addresses?.city, selected.addresses?.district, selected.addresses?.detail].filter(Boolean).join("") || "--"}</p>
      <p><strong className="text-slate-800">买家备注：</strong>{selected.note || "无"}</p>
      {selected.tracking_no && <p><strong className="text-slate-800">物流：</strong>{selected.tracking_carrier} · {selected.tracking_no}</p>}
    </section>

    {mainAction && (
      <section className={detailCard}>
        <div className="mb-3 flex items-center gap-1.5">
          <h3 className="text-sm font-bold text-slate-900">处理订单</h3>
          <InfoTip label="平台订单操作说明" text="所有状态流转与幂等回执均由服务端权威校验；存在未完结取消/退款售后时系统会自动拦截开始生产或发货。" />
        </div>
        {!canManage ? (
          <p className="rounded-lg bg-slate-50 px-3 py-2 text-xs font-medium text-slate-600">当前账号仅可查看平台订单记录，无订单操作权限。</p>
        ) : (
          <>
            {selected.status === "processing" && (
              <div className="mb-2.5 grid grid-cols-2 gap-2">
                <input value={carrier} onChange={event => setCarrier(event.target.value)} placeholder="物流公司 *" className="h-9 rounded-lg border border-slate-200 bg-slate-50 px-3 text-xs outline-none focus:border-slate-500 focus:bg-white" />
                <input value={trackingNo} onChange={event => setTrackingNo(event.target.value)} placeholder="运单号 *" className="h-9 rounded-lg border border-slate-200 bg-slate-50 px-3 text-xs outline-none focus:border-slate-500 focus:bg-white" />
              </div>
            )}
            <textarea value={note} onChange={event => setNote(event.target.value)} placeholder="处理备注；取消时必须填写具体原因" className="h-20 w-full resize-none rounded-lg border border-slate-200 bg-slate-50 p-3 text-xs leading-5 outline-none focus:border-slate-500 focus:bg-white" />
            <button
              type="button"
              disabled={busy || (mainAction.action === "cancel" && note.trim().length < 4) || (mainAction.action === "ship" && (carrier.trim().length < 2 || trackingNo.trim().length < 5))}
              onClick={() => void runAction(mainAction.action)}
              className="mt-3 flex h-10 w-full items-center justify-center gap-2 rounded-lg bg-slate-900 text-xs font-semibold text-white hover:bg-slate-800 disabled:opacity-40"
            >
              <MainActionIcon size={15} />
              {busy ? "正在处理..." : mainAction.label}
            </button>
          </>
        )}
      </section>
    )}

    {!mainAction && (
      <section className={`${detailCard} flex items-start gap-3 text-xs leading-5 text-slate-600`}>
        <Clock3 size={16} className="mt-0.5 shrink-0 text-slate-400" />
        <div className="min-w-0 flex-1">
          <div className="flex items-center gap-1.5">
            <strong className="text-slate-800">{selected.status === "shipped" ? "等待买家确认收货" : "订单已进入终态"}</strong>
            {selected.status === "shipped" && (
              <InfoTip label="自动收货说明" text="买家确认收货或发货满期后，系统将自动更新订单为已完成；若存在进行中的售后，自动收货将自动暂停。" />
            )}
          </div>
          {selected.status !== "shipped" && <p className="mt-1">{selected.admin_note || "无需继续履约操作"}</p>}
        </div>
      </section>
    )}
  </> : null;

  if (layout === "console") {
    const button = "inline-flex h-8 items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 text-[13px] font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-40";
    const list = (
      <div data-console-layout="flush" className="space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-slate-200 bg-white p-3">
          <div className="flex flex-wrap items-center gap-2">
            <div role="group" aria-label="订单状态筛选" className="inline-flex flex-wrap gap-1 rounded-lg bg-slate-100 p-1">
              {PLATFORM_ORDER_FILTERS.map(([value, label]) => (
                <button
                  key={value}
                  type="button"
                  aria-pressed={status === value}
                  onClick={() => setStatus(value)}
                  className={`h-8 rounded-md px-3 text-[13px] transition ${status === value ? "bg-slate-900 font-semibold text-white shadow-sm" : "font-medium text-slate-600 hover:text-slate-900"}`}
                >
                  {label}
                  {counts?.[value] !== undefined && (
                    <span aria-hidden="true" className={`ml-1 tabular-nums ${status === value ? "text-slate-300" : "text-slate-400"}`}>{counts[value]}</span>
                  )}
                </button>
              ))}
            </div>
            <InfoTip
              label="平台订单筛选说明"
              text="支持按订单号、买家姓名、店铺名或运单号在全平台订单中检索；点击店铺名或售后标签可直接跳转对应治理模块。"
            />
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <form
              role="search"
              onSubmit={event => {
                event.preventDefault();
                setApplied(query.trim());
              }}
              className="flex h-8 w-64 items-center gap-2 rounded-lg border border-slate-200 bg-slate-50 px-2.5 focus-within:border-slate-500 focus-within:bg-white"
            >
              <Search size={14} className="text-slate-400" aria-hidden="true" />
              <input
                aria-label="搜索平台订单号"
                value={query}
                maxLength={80}
                onChange={event => {
                  setQuery(event.target.value);
                  if (!event.target.value) setApplied("");
                }}
                placeholder="搜索订单号、买家、店铺或运单号"
                className="min-w-0 flex-1 bg-transparent text-xs text-slate-900 outline-none"
              />
            </form>
            <button type="button" className={button} disabled={shownOrders.length === 0} onClick={() => exportOrdersCsv(shownOrders)}>
              <Download size={13} aria-hidden="true" />
              导出当前页 CSV
            </button>
            <button type="button" className={button} disabled={queue.loading} onClick={() => void queue.retry()}>
              <RefreshCw size={13} aria-hidden="true" />
              刷新
            </button>
          </div>
        </div>

        <section aria-label="平台订单列表" aria-busy={queue.loading || queue.loadingMore} className="overflow-hidden rounded-xl border border-slate-200 bg-white">
          {queue.loading ? (
            <div role="status" aria-live="polite" className="flex items-center justify-center gap-2 py-16 text-sm text-slate-500">
              <Loader2 size={18} className="animate-spin" aria-hidden="true" />
              正在读取订单
            </div>
          ) : queue.error ? (
            <div role="alert" className="px-6 py-12 text-center">
              <p className="text-sm text-rose-700">{queue.error}</p>
              <button type="button" onClick={() => void queue.retry()} className="mt-4 h-9 rounded-lg bg-slate-900 px-4 text-sm font-semibold text-white">重试</button>
            </div>
          ) : shownOrders.length === 0 ? (
            <div className="px-6 py-16 text-center">
              <PackageCheck size={32} className="mx-auto mb-3 text-slate-300" aria-hidden="true" />
              <p className="text-sm font-semibold text-slate-700">当前没有匹配订单</p>
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full min-w-[780px] text-left text-sm">
                <thead className="border-b border-slate-200 bg-slate-50 text-xs font-semibold text-slate-500">
                  <tr>
                    <th scope="col" className="px-4 py-2.5">订单号 / 买家</th>
                    <th scope="col" className="px-3 py-2.5">下单时间</th>
                    <th scope="col" className="px-3 py-2.5">商品 / 店铺</th>
                    <th scope="col" className="px-3 py-2.5 text-right">金额</th>
                    <th scope="col" className="px-3 py-2.5">状态</th>
                    <th scope="col" className="px-4 py-2.5 text-right">操作</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {shownOrders.map(order => {
                    const storeNameList = order.store_names
                      ? order.store_names.split("、").map(name => name.trim()).filter(Boolean)
                      : [];
                    return (
                      <tr key={order.id} aria-selected={selected?.id === order.id} className={selected?.id === order.id ? "bg-slate-900/[0.04]" : "hover:bg-slate-50/60"}>
                        <td className="px-4 py-3 align-top">
                          <p className="font-mono text-xs font-semibold text-slate-900">{order.order_no}</p>
                          <div className="mt-1 flex flex-wrap items-center gap-1.5 text-xs text-slate-500">
                            {order.buyer_name && <span>{order.buyer_name}</span>}
                            {order.has_customization && (
                              <span className="inline-flex items-center gap-0.5 rounded-md bg-violet-50 px-1.5 py-0.5 text-[10px] font-semibold text-violet-700">AI 定制</span>
                            )}
                            {order.open_after_sale_status && (
                              <SafeNavLink
                                to={`/manage/platform/after-sales?order=${encodeURIComponent(order.order_no)}`}
                                className="inline-flex items-center rounded-md bg-rose-50 px-1.5 py-0.5 text-[10px] font-semibold text-rose-700 hover:bg-rose-100 hover:underline"
                              >
                                售后中
                              </SafeNavLink>
                            )}
                          </div>
                        </td>
                        <td className="whitespace-nowrap px-3 py-3 align-top text-xs text-slate-600">{formatDate(order.created_at)}</td>
                        <td className="max-w-[260px] px-3 py-3 align-top text-xs text-slate-600">
                          <p className="truncate font-medium text-slate-900">
                            {order.first_item_name || `${order.item_count} 件商品`}
                            {order.first_item_name && order.item_count > 1 && <span className="text-slate-500"> 等 {order.item_count} 件</span>}
                          </p>
                          <p className="mt-0.5 truncate text-slate-500">
                            {storeNameList.length > 0
                              ? storeNameList.map((storeName, idx) => (
                                  <span key={`${order.id}-store-${storeName}`}>
                                    {idx > 0 && "、"}
                                    <SafeNavLink
                                      to={`/manage/platform/stores?q=${encodeURIComponent(storeName)}`}
                                      className="text-slate-600 hover:text-indigo-700 hover:underline"
                                    >
                                      {storeName}
                                    </SafeNavLink>
                                  </span>
                                ))
                              : `${order.fulfillment_count} 个店铺`}
                          </p>
                          {order.tracking_no && <p className="mt-0.5 truncate font-mono text-[11px] text-slate-400">{order.tracking_carrier} {order.tracking_no}</p>}
                        </td>
                        <td className="whitespace-nowrap px-3 py-3 text-right align-top">
                          <p className="font-semibold tabular-nums text-slate-900">¥{Number(order.total).toLocaleString("zh-CN")}</p>
                          <p className="mt-0.5 text-[11px] text-slate-400">{paymentStatusLabel(order.payment_status)}</p>
                        </td>
                        <td className="whitespace-nowrap px-3 py-3 align-top">
                          <span className={`inline-flex rounded-md px-2.5 py-0.5 text-xs font-semibold ${statusClass(order.status)}`}>{STATUS_LABELS[order.status]}</span>
                        </td>
                        <td className="whitespace-nowrap px-4 py-3 text-right align-top">
                          <button type="button" onClick={() => void openOrder(order.id)} className="h-8 rounded-md px-3 text-xs font-semibold text-slate-700 hover:bg-slate-100">
                            {selected?.id === order.id ? "查看中" : "查看 / 处理"}
                          </button>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
          {!queue.loading && !queue.error && shownOrders.length > 0 && (queue.hasMore || queue.continuationError) && (
            <div className="flex items-center justify-between gap-3 border-t border-slate-100 px-4 py-3">
              {queue.continuationError ? <p role="alert" className="text-xs text-rose-700">{queue.continuationError}</p> : <span />}
              <button type="button" disabled={queue.loadingMore} className={button} onClick={() => void (queue.continuationError ? queue.retryMore() : queue.loadMore())}>
                {queue.loadingMore && <Loader2 size={14} className="animate-spin" aria-hidden="true" />}
                {queue.continuationError ? "重试续页" : queue.loadingMore ? "正在加载" : "加载更多"}
              </button>
            </div>
          )}
        </section>
      </div>
    );
    const pending = !selected && (queue.detailLoading || queue.detailError) ? (
      <p role={queue.detailError ? "alert" : "status"} aria-live="polite" className={`rounded-xl border border-slate-200 bg-white px-5 py-6 text-sm ${queue.detailError ? "text-rose-700" : "text-slate-500"}`}>
        {queue.detailError || "正在读取完整订单详情"}
      </p>
    ) : null;
    return <ManagementSplitView list={list} detail={detailSections || pending} detailKey={selected?.id || (pending ? "pending" : null)} detailTitle="订单详情" onCloseDetail={queue.close} notice={notice} />;
  }

  return (
    <div className="flex h-full flex-col overflow-hidden bg-[#F7F8FB]">
      <header className="flex flex-shrink-0 items-center justify-between px-5 pb-3 pt-11">
        <button onClick={selected ? queue.close : onBack} className="flex h-11 w-11 items-center justify-center rounded-full bg-white ring-1 ring-slate-200" aria-label={selected ? "返回订单列表" : "返回市场"}><ChevronLeft size={18} /></button>
        <div className="text-center"><h1 className="text-[18px] font-extrabold text-slate-950">平台订单管理</h1><p className="text-[10px] text-slate-400">收款确认 · 生产 · 发货 · 售后</p></div>
        <button onClick={() => setAfterSalesOpen(true)} aria-label="平台售后" className="flex h-11 w-11 items-center justify-center rounded-full bg-cyan-50 text-cyan-700"><ShieldCheck size={17} /></button>
      </header>

      <main className="min-h-0 flex-1 space-y-4 overflow-y-auto px-5 pb-8 scrollbar-hide">
        {!selected && (
          <>
            <div className="flex gap-2 overflow-x-auto pb-1 scrollbar-hide">
              {PLATFORM_ORDER_FILTERS.map(([value, label]) => <button key={value} onClick={() => setStatus(value)} aria-pressed={status === value} className={`h-11 flex-shrink-0 rounded-md px-4 text-[11px] font-extrabold ${status === value ? "bg-slate-950 text-white" : "bg-white text-slate-500 ring-1 ring-slate-200"}`}>{label}</button>)}
            </div>
            <div className="flex h-11 items-center gap-2 rounded-[14px] bg-white px-3 ring-1 ring-slate-200"><Search size={14} className="text-slate-400" /><input aria-label="搜索平台订单号" value={query} onKeyDown={event => { if (event.key === "Enter") setApplied(query.trim()); }} onChange={event => setQuery(event.target.value)} placeholder="搜索已加载的订单号" className="min-w-0 flex-1 bg-transparent text-[12px] outline-none" /></div>

            {queue.loading ? <div role="status" aria-live="polite" className="flex items-center justify-center gap-2 py-20 text-[12px] font-bold text-slate-400"><Loader2 size={17} className="animate-spin" />正在读取订单</div> : queue.error ? (
              <div role="alert" className="rounded-[22px] bg-white p-5 text-center ring-1 ring-rose-100"><p className="text-[12px] font-bold text-rose-700">{queue.error}</p><button onClick={() => void queue.retry()} className="mt-3 h-11 rounded-[13px] bg-slate-950 px-5 text-[11px] font-extrabold text-white">重试</button></div>
            ) : shownOrders.length === 0 ? (
              <div className="rounded-[22px] bg-white py-16 text-center ring-1 ring-slate-100"><PackageCheck size={28} className="mx-auto mb-3 text-slate-300" /><p className="text-[13px] font-extrabold text-slate-700">当前没有匹配订单</p></div>
            ) : (
              <div className="space-y-3">
                {shownOrders.map(order => (
                  <button key={order.id} onClick={() => void openOrder(order.id)} className="min-h-11 w-full rounded-[20px] bg-white p-4 text-left shadow-sm ring-1 ring-slate-100">
                    <div className="flex items-start justify-between gap-3"><div><h2 className="text-[13px] font-extrabold text-slate-950">{order.order_no}</h2><p className="mt-1 text-[10px] text-slate-400">{formatDate(order.created_at)} · {order.item_count} 个商品 · {order.fulfillment_count} 个履约单</p></div><span className={`rounded-md px-2 py-1 text-[9px] font-extrabold ${statusClass(order.status)}`}>{STATUS_LABELS[order.status]}</span></div>
                    <div className="mt-3 flex items-center justify-end"><strong className="text-[15px] text-slate-950">¥{Number(order.total).toLocaleString("zh-CN")}</strong></div>
                  </button>
                ))}
                {queue.continuationError && <div role="alert" className="rounded-[14px] bg-rose-50 p-3 text-center text-[11px] font-bold text-rose-700">{queue.continuationError}<button onClick={() => void queue.retryMore()} className="ml-2 underline">重试续页</button></div>}
                {queue.hasMore && <button disabled={queue.loadingMore} onClick={() => void queue.loadMore()} className="flex h-11 w-full items-center justify-center gap-2 rounded-[14px] bg-white text-[11px] font-extrabold text-slate-700 ring-1 ring-slate-200 disabled:opacity-50">{queue.loadingMore && <Loader2 size={15} className="animate-spin" />}{queue.loadingMore ? "正在加载" : "加载更多"}</button>}
              </div>
            )}
            {(queue.detailLoading || queue.detailError) && <p role={queue.detailError ? "alert" : "status"} aria-live="polite" className="rounded-[14px] bg-slate-900 px-3 py-2.5 text-center text-[11px] font-bold text-white">{queue.detailError || "正在读取完整订单详情"}</p>}
          </>
        )}

        {selected && detailSections}

        {notice && <p role={notice.kind === "error" ? "alert" : "status"} aria-live="polite" className={`rounded-[14px] px-3 py-2.5 text-center text-[11px] font-bold ${notice.kind === "error" ? "bg-rose-50 text-rose-700" : "bg-slate-900 text-white"}`}>{notice.message}</p>}
      </main>
    </div>
  );
}

