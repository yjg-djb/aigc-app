import { CatalogImage } from "./CatalogImage";
import { useEffect, useRef } from "react";
import { CheckCircle2, ClipboardList, Clock3, Loader2, Search, X } from "lucide-react";
import type { MerchantFulfillmentQueueItem, MerchantOrderAction, MerchantOrderStatus } from "../features/orders/types";
import type { MerchantDetail } from "../features/orders/merchantOrderContract";
import type { MerchantStore } from "../features/merchant/types";
import { MerchantDesignDownload } from "../features/orders/MerchantDesignDownload";
import { MERCHANT_ORDER_FILTERS, STATUS_LABELS, formatDate, idleNotice, primaryAction, statusClass } from "./MerchantOrderManagementPage";

export interface MerchantOrderConsoleContext {
  store: MerchantStore; status: MerchantOrderStatus; setStatus: (status: MerchantOrderStatus) => void; query: string; setQuery: (query: string) => void;
  orders: MerchantFulfillmentQueueItem[]; loading: boolean; error: string; retry: () => void; hasMore: boolean; loadingMore: boolean; loadMore: () => void;
  continuationError: string; retryMore: () => void; detailLoading: boolean; detailError: string; selected: MerchantDetail | null; openOrder: (id: string) => void; closeOrder: () => void;
  note: string; setNote: (note: string) => void; carrier: string; setCarrier: (carrier: string) => void; trackingNo: string; setTrackingNo: (trackingNo: string) => void;
  busy: boolean; notice: string; runAction: (action: MerchantOrderAction) => void; openAfterSales: () => void;
  /** A write whose outcome the server has not confirmed yet: everything stays locked until it is re-read or retried with the same key. */
  pending: { label: string; key: string; receiptOnly: boolean } | null; checking: boolean; retryPending: () => void;
}

const input = "h-10 w-full rounded-lg border border-slate-200 bg-white px-3 text-[14px] outline-none focus:border-slate-400 focus:ring-2 focus:ring-slate-100";
const card = "rounded-xl border border-slate-200 bg-white";
const primary = "inline-flex h-10 items-center justify-center gap-2 rounded-lg bg-slate-900 px-4 text-[14px] font-semibold text-white hover:bg-slate-800 disabled:cursor-not-allowed disabled:opacity-40";
const secondary = "inline-flex h-10 items-center gap-2 rounded-lg border border-slate-200 bg-white px-4 text-[14px] font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-40";
const money = (value: number) => `¥${Number(value).toLocaleString("zh-CN")}`;

/** Desktop management-console view of merchant orders (list + detail side by side). State and writes come from MerchantOrderManagementPage. */
export function MerchantOrderConsoleView({ ctx }: { ctx: MerchantOrderConsoleContext }) {
  const selected = ctx.selected, mainAction = selected ? primaryAction(selected.status) : null, MainIcon = mainAction?.icon || CheckCircle2;
  const detailRef = useRef<HTMLElement>(null), detailKey = selected?.id || (ctx.detailLoading ? "loading" : "");
  // Below the two-column breakpoint the detail renders under the table: bring it into view when an order opens.
  useEffect(() => { if (detailKey && !(typeof window.matchMedia === "function" && window.matchMedia("(min-width: 1280px)").matches)) detailRef.current?.scrollIntoView?.({ behavior: "smooth", block: "start" }); }, [detailKey]);
  return <div className="space-y-4">
    <div className="flex flex-wrap items-center justify-between gap-3">
      <div role="group" aria-label="订单状态筛选" className="flex flex-wrap gap-1 rounded-lg border border-slate-200 bg-white p-1">
        {MERCHANT_ORDER_FILTERS.map(([value, label]) => <button key={value} type="button" aria-pressed={ctx.status === value} onClick={() => ctx.setStatus(value)}
          className={`h-8 rounded-md px-3 text-[13px] ${ctx.status === value ? "bg-slate-900 font-semibold text-white" : "text-slate-600 hover:bg-slate-100"}`}>{label}</button>)}
      </div>
      <div className="flex flex-wrap items-center gap-2">
        <label className="flex h-10 w-64 items-center gap-2 rounded-lg border border-slate-200 bg-white px-3"><Search size={16} className="text-slate-400" aria-hidden="true" />
          <input aria-label="搜索店铺订单号" value={ctx.query} onChange={event => ctx.setQuery(event.target.value)} placeholder="搜索已加载的订单号" className="min-w-0 flex-1 bg-transparent text-[14px] outline-none" /></label>
        <button type="button" className={secondary} onClick={ctx.openAfterSales}><ClipboardList size={16} aria-hidden="true" />店铺售后</button>
      </div>
    </div>
    <p className="text-[13px] text-slate-500">只显示 {ctx.store.name} 的商品所在的履约单；买家付款后订单会出现在这里。</p>
    <div className={`grid gap-5 ${selected || ctx.detailLoading || ctx.detailError ? "xl:grid-cols-[minmax(0,1fr)_420px]" : ""}`}>
      <section aria-label="店铺订单列表" aria-busy={ctx.loading || ctx.loadingMore} className={`${card} overflow-hidden`}>
        {ctx.loading ? <div role="status" aria-live="polite" className="flex items-center justify-center gap-2 py-16 text-[14px] text-slate-500"><Loader2 size={18} className="animate-spin" aria-hidden="true" />正在读取店铺订单</div>
          : ctx.error ? <div role="alert" className="px-6 py-12 text-center"><p className="text-[14px] text-rose-700">{ctx.error}</p><button type="button" className={`${primary} mt-4`} onClick={ctx.retry}>重试</button></div>
          : ctx.orders.length === 0 ? <div className="px-6 py-16 text-center"><ClipboardList size={32} className="mx-auto mb-3 text-slate-300" aria-hidden="true" /><p className="text-[15px] font-semibold text-slate-700">当前没有匹配订单</p><p className="mt-1 text-[13px] text-slate-500">买家付款后，订单会出现在这里</p></div>
          : <div className="overflow-x-auto"><table className="w-full min-w-[640px] text-left text-[14px]">
            <thead className="bg-slate-50 text-[12px] font-semibold text-slate-500"><tr><th scope="col" className="px-5 py-3">订单号</th><th scope="col" className="px-4 py-3">下单时间</th><th scope="col" className="px-4 py-3">本店商品</th><th scope="col" className="px-4 py-3 text-right">金额</th><th scope="col" className="px-4 py-3">状态</th><th scope="col" className="px-5 py-3 text-right">操作</th></tr></thead>
            <tbody className="divide-y divide-slate-100">{ctx.orders.map(order => {
              const active = selected?.id === order.id;
              return <tr key={order.id} aria-selected={active} className={active ? "bg-slate-50" : "hover:bg-slate-50/60"}>
                <td className="px-5 py-3 font-semibold text-slate-900">{order.order_no}</td>
                <td className="px-4 py-3 text-slate-600">{formatDate(order.order_created_at)}</td>
                <td className="px-4 py-3 text-slate-600">{order.item_count} 件</td>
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
            <p className="mt-2 text-[13px] text-slate-500">下单于 {formatDate(selected.orders?.created_at || selected.created_at)}</p>
          </section>
          <section className={`${card} p-5`}>
            <h3 className="mb-3 text-[15px] font-semibold text-slate-900">本店商品</h3>
            <ul className="divide-y divide-slate-100">{selected.order_items?.map(item => <li key={item.id} className="flex gap-3 py-3 first:pt-0 last:pb-0">
              <div className="h-12 w-12 flex-shrink-0 overflow-hidden rounded-lg bg-slate-100">{item.product_image && <CatalogImage src={item.product_image} alt="" className="h-full w-full object-cover" />}</div>
              <div className="min-w-0 flex-1"><p className="truncate text-[14px] font-medium text-slate-900">{item.product_name}</p><p className="mt-0.5 text-[12px] text-slate-500">{[item.variant_name, item.sku || (item.variant_name ? "" : "无 SKU")].filter(Boolean).join(" · ")} · ×{item.quantity}</p>
                {Boolean(item.customization?.designer_purchase) && <MerchantDesignDownload itemId={item.id} productName={item.product_name} eligible={selected.orders?.payment_status === "paid" && ["paid", "processing", "shipped", "completed"].includes(selected.status) && selected.store_id === ctx.store.id && item.store_id === ctx.store.id && item.fulfillment_id === selected.id} />}</div>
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
            <button type="button" disabled={ctx.busy || (mainAction.action === "ship" && (ctx.carrier.trim().length < 2 || ctx.trackingNo.trim().length < 5))} onClick={() => ctx.runAction(mainAction.action)} className={`${primary} mt-3 w-full`}><MainIcon size={16} aria-hidden="true" />{ctx.busy ? "正在处理..." : mainAction.label}</button>
          </section> : <section className={`${card} flex items-start gap-3 p-5 text-[14px] leading-6 text-slate-600`}><Clock3 size={18} className="mt-0.5 text-slate-400" aria-hidden="true" /><div><strong className="text-slate-900">{idleNotice(selected.status, selected.merchant_note).title}</strong><p className="mt-1">{idleNotice(selected.status, selected.merchant_note).body}</p></div></section>}
        </>}
        {ctx.pending && <section role="status" className="space-y-3 rounded-xl border border-amber-200 bg-amber-50 p-5 text-[14px] leading-6 text-amber-950">
          <p>本次{ctx.pending.label}尚待服务端确认，原内容已锁定。保留当前页面可继续核对；重新进入后请先读取原订单。</p>
          <p className="break-all text-[13px]">操作编号：{ctx.pending.key}</p>
          <button type="button" disabled={ctx.checking} onClick={ctx.retryPending} className={secondary}>{ctx.checking ? "正在核对…" : ctx.pending.receiptOnly ? "仅重读履约结果" : "使用原操作重试"}</button>
        </section>}
      </aside>}
    </div>
    {ctx.notice && <p role="status" aria-live="polite" className="fixed bottom-6 right-6 z-40 max-w-sm rounded-lg bg-slate-900 px-4 py-3 text-[14px] text-white shadow-lg">{ctx.notice}</p>}
  </div>;
}
