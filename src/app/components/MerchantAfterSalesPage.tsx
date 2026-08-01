import { useCallback, useMemo, useState } from "react";
import { CheckCircle2, ChevronLeft, Clock3, Loader2, Search, ShieldAlert } from "lucide-react";

import { createActionIdempotencyStore } from "../domain/actionIdempotency";
import {
  listMerchantAfterSales,
  updateMerchantAfterSale,
  type AfterSaleStatus,
  type ApiAfterSaleRequest,
  type MerchantAfterSaleAction,
  type MerchantStore,
} from "../services/api";
import { describeApiError, formatApiErrorMessage } from "../services/api/errors";
import { useAsyncLoad } from "../hooks/useAsyncLoad";
import { AfterSaleConversation } from "./AfterSaleConversation";

const STATUS_LABELS: Record<AfterSaleStatus, string> = {
  pending_merchant:"待商家处理", awaiting_consumer:"待买家补充", merchant_approved:"商家已同意",
  merchant_rejected:"商家未同意", pending_platform:"平台审核中", approved:"平台已批准",
  approved_pending_refund:"待登记退款", awaiting_consumer_return:"等待买家寄回", return_in_transit:"退货运输中",
  inspecting_return:"待验货", replacement_pending:"待换货 / 补发", replacement_shipped:"换货 / 补发已发出",
  refund_processing:"退款处理中", refund_failed:"退款失败", refund_confirmed:"退款已确认", resolved:"已完成",
  rejected:"平台未批准", withdrawn:"买家已撤回",
};
const TYPE_LABELS = { cancel_refund:"取消并退款", refund_only:"仅退款", return_refund:"退货退款", exchange:"换货", reship:"补发" } as const;

function merchantActions(request: ApiAfterSaleRequest): Array<{ action: MerchantAfterSaleAction; label: string; tone: string }> {
  if (request.status === "pending_merchant") return [
    { action:"accept", label:"同意申请", tone:"bg-slate-950 text-white" },
    { action:"request_evidence", label:"要求补充", tone:"bg-amber-50 text-amber-800" },
    { action:"reject", label:"不同意", tone:"bg-rose-50 text-rose-700" },
  ];
  if (["merchant_approved", "approved"].includes(request.status)) return [{ action:"complete", label:"确认售后完成", tone:"bg-slate-950 text-white" }];
  if (request.status === "return_in_transit") return [{ action:"receive_return", label:"确认收到退货", tone:"bg-indigo-600 text-white" }];
  if (request.status === "inspecting_return") return [
    { action:"approve_inspection", label:"验货通过", tone:"bg-slate-950 text-white" },
    { action:"reject_inspection", label:"验货有争议", tone:"bg-rose-50 text-rose-700" },
  ];
  if (request.status === "replacement_pending") return [{ action:"ship_replacement", label:"填写新运单并发货", tone:"bg-slate-950 text-white" }];
  return [];
}

function deadlineLabel(value?: string | null) {
  if (!value) return "";
  return `处理截止：${new Intl.DateTimeFormat("zh-CN", { month:"short", day:"numeric", hour:"2-digit", minute:"2-digit" }).format(new Date(value))}`;
}

export function MerchantAfterSalesPage({ store, onBack }: { store: MerchantStore; onBack: () => void }) {
  const [status, setStatus] = useState<AfterSaleStatus | "all">("all");
  const [items, setItems] = useState<ApiAfterSaleRequest[]>([]);
  const [selected, setSelected] = useState<ApiAfterSaleRequest | null>(null);
  const [query, setQuery] = useState("");
  const [note, setNote] = useState("");
  const [returnAddress, setReturnAddress] = useState("");
  const [trackingCarrier, setTrackingCarrier] = useState("");
  const [trackingNo, setTrackingNo] = useState("");
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState("");
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState("");
  const [attempts] = useState(createActionIdempotencyStore);

  const load = useCallback(async () => {
    setLoading(true); setLoadError("");
    try {
      const rows = await listMerchantAfterSales(status);
      setItems(rows);
      setSelected(current => current ? rows.find(item => item.id === current.id) || null : null);
    } catch (error) {
      setLoadError(formatApiErrorMessage(describeApiError(error, "店铺售后队列暂时无法读取")));
    } finally { setLoading(false); }
  }, [status]);
  useAsyncLoad(load);

  const shown = useMemo(() => {
    const normalized = query.trim().toLowerCase();
    if (!normalized) return items;
    return items.filter(item => [item.request_no, item.orders?.order_no, item.reason].some(value => String(value || "").toLowerCase().includes(normalized)));
  }, [items, query]);

  const runAction = async (action: MerchantAfterSaleAction) => {
    if (!selected || busy) return;
    if (!["accept", "receive_return", "ship_replacement"].includes(action) && note.trim().length < 4) {
      setNotice("请填写至少 4 个字的处理说明"); return;
    }
    if (action === "accept" && selected.request_type === "return_refund" && returnAddress.trim().length < 8) {
      setNotice("同意退货退款前，请填写完整退货地址、联系人和电话"); return;
    }
    if (action === "ship_replacement" && (trackingCarrier.trim().length < 2 || trackingNo.trim().length < 5)) {
      setNotice("请填写完整的换货 / 补发物流公司和运单号"); return;
    }
    const input = {
      action,
      note:note.trim(),
      logistics:action === "accept" && selected.request_type === "return_refund"
        ? { returnAddress:returnAddress.trim() }
        : action === "ship_replacement" ? { trackingCarrier:trackingCarrier.trim(), trackingNo:trackingNo.trim() } : undefined,
    };
    const attempt = attempts.begin("merchant_after_sale_action", selected.id, input);
    setBusy(true); setNotice("");
    try {
      const updated = await updateMerchantAfterSale(selected.id, { ...input, idempotencyKey:attempt.idempotencyKey });
      attempts.complete(attempt); setSelected(updated); setNote(""); setReturnAddress(""); setTrackingCarrier(""); setTrackingNo("");
      setNotice(action === "accept" && ["cancel_refund", "refund_only", "return_refund"].includes(updated.request_type) ? "商家意见已提交平台；商家不能直接确认资金退款" : "售后状态已更新");
      await load();
    } catch (error) {
      setNotice(formatApiErrorMessage(describeApiError(error, "售后处理失败")));
    } finally { setBusy(false); }
  };

  const actions = selected ? merchantActions(selected) : [];
  return (
    <div className="flex h-full flex-col overflow-hidden bg-[#F7F8FB]" data-testid="merchant-after-sales-page">
      <header className="flex flex-shrink-0 items-center justify-between px-5 pb-3 pt-11">
        <button type="button" onClick={selected ? () => setSelected(null) : onBack} aria-label={selected ? "返回售后列表" : "返回订单履约"} className="flex h-10 w-10 items-center justify-center rounded-full bg-white ring-1 ring-slate-200"><ChevronLeft size={18} /></button>
        <div className="text-center"><h1 className="text-[18px] font-extrabold text-slate-950">店铺售后队列</h1><p className="text-[10px] font-medium text-slate-600">{store.name} · 仅本店权限</p></div>
        <div className="flex h-10 w-10 items-center justify-center rounded-full bg-rose-50 text-rose-700"><ShieldAlert size={17} /></div>
      </header>
      <main className="min-h-0 flex-1 space-y-4 overflow-y-auto px-5 pb-8 scrollbar-hide">
        {!selected ? <>
          <section className="rounded-[18px] bg-slate-950 p-4 text-white"><p className="text-[10px] font-extrabold text-white">权限边界</p><p className="mt-1 text-[12px] font-bold leading-5">商家可受理、驳回、要求举证及完成换货/补发；涉及退款资金时只提交意见，由平台确认。</p></section>
          <div className="flex gap-2 overflow-x-auto pb-1 scrollbar-hide">{([['all','全部'],['pending_merchant','待处理'],['return_in_transit','待收货'],['inspecting_return','待验货'],['replacement_pending','待发货'],['pending_platform','平台审核'],['refund_processing','退款中'],['resolved','已完成']] as const).map(([value, label]) => <button type="button" key={value} aria-pressed={status === value} onClick={() => setStatus(value)} className={`h-8 flex-shrink-0 rounded-full px-3 text-[10px] font-extrabold ${status === value ? "bg-slate-950 text-white" : "bg-white text-slate-500 ring-1 ring-slate-200"}`}>{label}</button>)}</div>
          <div className="flex h-10 items-center gap-2 rounded-[14px] bg-white px-3 ring-1 ring-slate-200"><Search size={14} className="text-slate-400" aria-hidden="true" /><input value={query} onChange={event => setQuery(event.target.value)} aria-label="搜索店铺售后" placeholder="搜索售后单号、订单号或原因" className="min-w-0 flex-1 bg-transparent text-[12px] outline-none" /></div>
          {loading ? <div className="flex items-center justify-center gap-2 py-20 text-[12px] font-bold text-slate-400"><Loader2 size={17} className="animate-spin" />正在读取售后队列</div> : loadError ? <button type="button" onClick={() => void load()} className="w-full rounded-[18px] bg-rose-50 p-5 text-[11px] font-bold text-rose-700">{loadError} · 点击重试</button> : shown.length === 0 ? <div className="rounded-[22px] bg-white py-16 text-center ring-1 ring-slate-100"><CheckCircle2 size={28} className="mx-auto text-emerald-400" /><p className="mt-3 text-[13px] font-extrabold text-slate-700">当前没有匹配的售后申请</p></div> : <div className="space-y-3">{shown.map(item => <button type="button" key={item.id} onClick={() => { setSelected(item); setNote(""); setReturnAddress(""); setTrackingCarrier(""); setTrackingNo(""); setNotice(""); }} className="w-full rounded-[20px] bg-white p-4 text-left shadow-sm ring-1 ring-slate-100"><div className="flex items-start justify-between gap-3"><div><h2 className="text-[12px] font-extrabold text-slate-950">{TYPE_LABELS[item.request_type]} · {item.orders?.order_no}</h2><p className="mt-1 text-[9px] font-medium text-slate-600">{item.request_no}</p></div><span className="rounded-full bg-indigo-50 px-2 py-1 text-[9px] font-extrabold text-indigo-700">{STATUS_LABELS[item.status]}</span></div><p className="mt-3 line-clamp-2 text-[10px] leading-5 text-slate-600">{item.reason}</p><div className="mt-3 flex justify-between text-[10px] text-slate-600"><span>申请金额</span><strong className="text-[14px] text-slate-950">¥{Number(item.requested_amount).toLocaleString("zh-CN")}</strong></div></button>)}</div>}
        </> : <>
          <section className="rounded-[22px] bg-slate-950 p-4 text-white"><div className="flex justify-between gap-3"><div><p className="text-[10px] text-white/50">{selected.request_no}</p><h2 className="mt-1 text-[17px] font-extrabold">{TYPE_LABELS[selected.request_type]} · ¥{Number(selected.requested_amount).toLocaleString("zh-CN")}</h2></div><span className="h-fit rounded-full bg-white/10 px-2 py-1 text-[9px] font-bold">{STATUS_LABELS[selected.status]}</span></div><p className="mt-3 text-[10px] text-white/60">订单 {selected.orders?.order_no} · {selected.order_fulfillments?.store_name}</p>{selected.response_due_at && <p className="mt-2 text-[9px] font-bold text-indigo-200">{deadlineLabel(selected.response_due_at)}</p>}</section>
          <section className="rounded-[20px] bg-white p-4 ring-1 ring-slate-100"><h3 className="text-[13px] font-extrabold">买家申请</h3><p className="mt-2 text-[11px] leading-6 text-slate-600">{selected.reason}</p></section>
          {(selected.return_tracking_no || selected.replacement_tracking_no || selected.return_address?.detail) && <section className="rounded-[20px] bg-white p-4 text-[10px] leading-5 text-slate-600 ring-1 ring-slate-100"><h3 className="text-[13px] font-extrabold text-slate-900">退换货物流</h3>{selected.return_address?.detail && <p className="mt-2"><strong>退货地址：</strong>{selected.return_address.detail}</p>}{selected.return_tracking_no && <p className="mt-1"><strong>买家寄回：</strong>{selected.return_tracking_carrier} · {selected.return_tracking_no}</p>}{selected.replacement_tracking_no && <p className="mt-1"><strong>新包裹：</strong>{selected.replacement_tracking_carrier} · {selected.replacement_tracking_no}</p>}</section>}
          <section className="rounded-[20px] bg-white p-4 ring-1 ring-slate-100"><h3 className="text-[13px] font-extrabold">操作历史</h3><div className="mt-3 space-y-3">{selected.after_sale_events?.map(event => <div key={event.id} className="flex gap-2 text-[10px] leading-5 text-slate-500"><Clock3 size={13} className="mt-1 flex-shrink-0" /><div><strong className="text-slate-800">{STATUS_LABELS[event.to_status]}</strong><p>{event.note || "状态已更新"}</p></div></div>)}</div></section>
          {selected.refund_receipt && <section className="rounded-[20px] bg-white p-4 text-[10px] leading-5 text-slate-600 ring-1 ring-slate-100"><div className="flex items-center justify-between gap-3"><h3 className="text-[13px] font-extrabold text-slate-900">退款公开回执</h3><span className={`rounded-full px-2 py-0.5 text-[9px] font-bold ${selected.refund_receipt.status === "succeeded" ? "bg-emerald-50 text-emerald-700" : selected.refund_receipt.status === "failed" ? "bg-rose-50 text-rose-700" : "bg-indigo-50 text-indigo-700"}`}>{selected.refund_receipt.status === "succeeded" ? "渠道已确认" : selected.refund_receipt.status === "failed" ? "暂未完成" : "处理中"}</span></div><p className="mt-2">¥{Number(selected.refund_receipt.amount).toLocaleString("zh-CN")} · {selected.refund_receipt.channel_label}{selected.refund_receipt.reference_masked ? ` · ${selected.refund_receipt.reference_masked}` : ""}</p><p className="text-[9px] text-slate-400">仅展示脱敏结果；渠道原始标识与失败载荷仅平台可见。</p></section>}
          <AfterSaleConversation requestId={selected.id} viewerRole="merchant" />
          {actions.length > 0 && <section className="rounded-[20px] bg-white p-4 ring-1 ring-slate-100">{selected.status === "pending_merchant" && selected.request_type === "return_refund" && <textarea value={returnAddress} onChange={event => setReturnAddress(event.target.value)} aria-label="退货地址、联系人和电话" placeholder="退货地址、联系人和电话（同意退货退款时必填）" className="mb-3 h-20 w-full resize-none rounded-[13px] bg-amber-50 p-3 text-[11px] outline-none ring-1 ring-amber-200" />}{selected.status === "replacement_pending" && <div className="mb-3 grid grid-cols-2 gap-2"><input value={trackingCarrier} onChange={event => setTrackingCarrier(event.target.value)} aria-label="换货物流公司" placeholder="物流公司" className="h-10 rounded-[12px] bg-slate-50 px-3 text-[11px] outline-none ring-1 ring-slate-200" /><input value={trackingNo} onChange={event => setTrackingNo(event.target.value)} aria-label="换货新运单号" placeholder="新运单号" className="h-10 rounded-[12px] bg-slate-50 px-3 text-[11px] outline-none ring-1 ring-slate-200" /></div>}<textarea value={note} onChange={event => setNote(event.target.value)} aria-label="售后处理说明" placeholder="处理说明；驳回、验货结论或完成时必填" className="h-20 w-full resize-none rounded-[13px] bg-slate-50 p-3 text-[11px] outline-none ring-1 ring-slate-200" /><div className="mt-3 grid grid-cols-2 gap-2">{actions.map(item => <button type="button" key={item.action} disabled={busy} onClick={() => void runAction(item.action)} className={`min-h-10 rounded-[12px] px-3 text-[10px] font-extrabold disabled:opacity-40 ${item.tone}`}>{busy ? "处理中..." : item.label}</button>)}</div></section>}
          {actions.length === 0 && <section className="flex gap-2 rounded-[18px] bg-white p-4 text-[10px] leading-5 text-slate-600 ring-1 ring-slate-100"><Clock3 size={15} className="mt-0.5 flex-shrink-0" />当前状态无需商家操作；等待买家补充、平台审核或实际退款确认。</section>}
        </>}
        {notice && <p role="status" className="rounded-[13px] bg-slate-950 px-3 py-2.5 text-center text-[10px] font-bold text-white">{notice}</p>}
      </main>
    </div>
  );
}
