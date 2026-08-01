import { useCallback, useMemo, useState } from "react";
import { ChevronLeft, CircleDollarSign, Clock3, Loader2, Search, ShieldCheck } from "lucide-react";

import { createActionIdempotencyStore } from "../domain/actionIdempotency";
import { useAsyncLoad } from "../hooks/useAsyncLoad";
import {
  listAdminAfterSales,
  updateAdminAfterSale,
  type AfterSaleStatus,
  type ApiAfterSaleRequest,
  type PlatformAfterSaleAction,
} from "../services/api";
import { describeApiError, formatApiErrorMessage } from "../services/api/errors";
import { AfterSaleConversation } from "./AfterSaleConversation";

const STATUS_LABELS: Record<AfterSaleStatus, string> = {
  pending_merchant:"待商家处理", awaiting_consumer:"待买家补充", merchant_approved:"商家已同意",
  merchant_rejected:"商家未同意", pending_platform:"待平台裁决", approved:"平台已批准",
  approved_pending_refund:"批准待退款", awaiting_consumer_return:"等待买家寄回", return_in_transit:"退货运输中",
  inspecting_return:"商家验货中", replacement_pending:"待换货 / 补发", replacement_shipped:"新包裹已发出",
  refund_processing:"退款处理中", refund_failed:"退款失败", refund_confirmed:"退款已确认", resolved:"已完成",
  rejected:"平台未批准", withdrawn:"已撤回",
};
const TYPE_LABELS = { cancel_refund:"取消并退款", refund_only:"仅退款", return_refund:"退货退款", exchange:"换货", reship:"补发" } as const;

export function PlatformAfterSalesPage({ onBack }: { onBack: () => void }) {
  const [status, setStatus] = useState<AfterSaleStatus | "all">("pending_platform");
  const [items, setItems] = useState<ApiAfterSaleRequest[]>([]);
  const [selected, setSelected] = useState<ApiAfterSaleRequest | null>(null);
  const [query, setQuery] = useState("");
  const [note, setNote] = useState("");
  const [approvedAmount, setApprovedAmount] = useState("");
  const [refundReference, setRefundReference] = useState("");
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState("");
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState("");
  const [attempts] = useState(createActionIdempotencyStore);

  const load = useCallback(async () => {
    setLoading(true); setLoadError("");
    try {
      const rows = await listAdminAfterSales(status);
      setItems(rows);
      setSelected(current => current ? rows.find(item => item.id === current.id) || null : null);
    } catch (error) {
      setLoadError(formatApiErrorMessage(describeApiError(error, "平台售后队列暂时无法读取")));
    } finally { setLoading(false); }
  }, [status]);
  useAsyncLoad(load);

  const shown = useMemo(() => {
    const normalized = query.trim().toLowerCase();
    if (!normalized) return items;
    return items.filter(item => [item.request_no, item.orders?.order_no, item.order_fulfillments?.store_name, item.reason].some(value => String(value || "").toLowerCase().includes(normalized)));
  }, [items, query]);

  const open = (item: ApiAfterSaleRequest) => {
    setSelected(item); setNote(item.platform_decision || "");
    setApprovedAmount(String(item.approved_amount ?? item.requested_amount));
    setRefundReference(item.refund_reference || item.payment_refunds?.[0]?.provider_refund_id || ""); setNotice("");
  };

  const runAction = async (action: PlatformAfterSaleAction) => {
    if (!selected || busy) return;
    if (action !== "prepare_refund" && note.trim().length < 4) {
      setNotice("请填写至少 4 个字的裁决或退款处理说明"); return;
    }
    if (action === "confirm_refund" && refundReference.trim().length < 6) {
      setNotice("确认退款成功前，请填写至少 6 位的支付渠道流水或退款凭证号"); return;
    }
    if (action === "confirm_refund" && !window.confirm("仅在支付渠道或人工退款凭证确认成功后执行。确定实际退款已经完成吗？")) return;
    const amount = action === "approve" ? Number(approvedAmount) : undefined;
    if (action === "approve" && (!Number.isFinite(amount) || Number(amount) < 0 || Number(amount) > Number(selected.requested_amount))) {
      setNotice("批准金额必须在申请金额范围内"); return;
    }
    const input = { action, note:note.trim(), approvedAmount:amount, refundReference:action === "confirm_refund" ? refundReference.trim() : undefined };
    const attempt = attempts.begin("platform_after_sale_action", selected.id, input);
    setBusy(true); setNotice("");
    try {
      const updated = await updateAdminAfterSale(selected.id, { ...input, idempotencyKey:attempt.idempotencyKey });
      attempts.complete(attempt); setSelected(updated);
      setNotice(action === "approve" && ["cancel_refund", "refund_only", "return_refund"].includes(updated.request_type) ? "审核已批准，仍需等待真实退款渠道结果" : action === "prepare_refund" ? "退款意图已登记，等待渠道处理结果" : action === "confirm_refund" ? "实际退款凭证已登记并通知买家" : action === "fail_refund" ? "失败结果已留痕，可在修复后重试" : action === "retry_refund" ? "已重新进入退款处理" : "平台裁决已记录");
      await load();
    } catch (error) {
      setNotice(formatApiErrorMessage(describeApiError(error, "平台售后操作失败")));
    } finally { setBusy(false); }
  };

  return (
    <div className="flex h-full flex-col overflow-hidden bg-[#F7F8FB]" data-testid="platform-after-sales-page">
      <header className="flex flex-shrink-0 items-center justify-between px-5 pb-3 pt-11"><button type="button" onClick={selected ? () => setSelected(null) : onBack} aria-label={selected ? "返回售后列表" : "返回订单管理"} className="flex h-10 w-10 items-center justify-center rounded-full bg-white ring-1 ring-slate-200"><ChevronLeft size={18} /></button><div className="text-center"><h1 className="text-[18px] font-extrabold text-slate-950">平台售后裁决</h1><p className="text-[10px] text-slate-400">争议复核 · 金额审批 · 退款确认</p></div><div className="flex h-10 w-10 items-center justify-center rounded-full bg-indigo-50 text-indigo-700"><ShieldCheck size={17} /></div></header>
      <main className="min-h-0 flex-1 space-y-4 overflow-y-auto px-5 pb-8 scrollbar-hide">
        {!selected ? <>
          <section className="rounded-[18px] bg-amber-50 p-4 text-[10px] leading-5 text-amber-900 ring-1 ring-amber-100"><strong>资金操作边界：</strong>“批准”只形成退款授权，不等于资金已经退回；只有支付渠道成功或人工凭证核验后，才可执行“确认实际退款”。</section>
          <div className="flex gap-2 overflow-x-auto pb-1 scrollbar-hide">{([['pending_platform','待裁决'],['approved_pending_refund','待登记'],['refund_processing','退款中'],['refund_failed','失败待重试'],['all','全部'],['refund_confirmed','退款完成'],['rejected','未批准']] as const).map(([value, label]) => <button type="button" key={value} onClick={() => setStatus(value)} className={`h-8 flex-shrink-0 rounded-full px-3 text-[10px] font-extrabold ${status === value ? "bg-slate-950 text-white" : "bg-white text-slate-500 ring-1 ring-slate-200"}`}>{label}</button>)}</div>
          <div className="flex h-10 items-center gap-2 rounded-[14px] bg-white px-3 ring-1 ring-slate-200"><Search size={14} className="text-slate-400" /><input value={query} onChange={event => setQuery(event.target.value)} placeholder="搜索售后单、订单或店铺" className="min-w-0 flex-1 bg-transparent text-[12px] outline-none" /></div>
          {loading ? <div className="flex items-center justify-center gap-2 py-20 text-[12px] font-bold text-slate-400"><Loader2 size={17} className="animate-spin" />正在读取平台售后队列</div> : loadError ? <button type="button" onClick={() => void load()} className="w-full rounded-[18px] bg-rose-50 p-5 text-[11px] font-bold text-rose-700">{loadError} · 点击重试</button> : shown.length === 0 ? <div className="rounded-[22px] bg-white py-16 text-center ring-1 ring-slate-100"><ShieldCheck size={28} className="mx-auto text-emerald-400" /><p className="mt-3 text-[13px] font-extrabold text-slate-700">当前队列已处理完毕</p></div> : <div className="space-y-3">{shown.map(item => <button type="button" key={item.id} onClick={() => open(item)} className="w-full rounded-[20px] bg-white p-4 text-left ring-1 ring-slate-100"><div className="flex items-start justify-between gap-3"><div><h2 className="text-[12px] font-extrabold text-slate-950">{TYPE_LABELS[item.request_type]} · {item.order_fulfillments?.store_name}</h2><p className="mt-1 text-[9px] text-slate-400">{item.request_no} · {item.orders?.order_no}</p></div><span className="rounded-full bg-indigo-50 px-2 py-1 text-[9px] font-extrabold text-indigo-700">{STATUS_LABELS[item.status]}</span></div><p className="mt-3 line-clamp-2 text-[10px] leading-5 text-slate-600">{item.reason}</p><div className="mt-3 flex justify-between text-[10px] text-slate-400"><span>申请金额</span><strong className="text-[14px] text-slate-950">¥{Number(item.requested_amount).toLocaleString("zh-CN")}</strong></div></button>)}</div>}
        </> : <>
          <section className="rounded-[22px] bg-slate-950 p-4 text-white"><div className="flex justify-between gap-3"><div><p className="text-[10px] text-white/50">{selected.request_no}</p><h2 className="mt-1 text-[17px] font-extrabold">{TYPE_LABELS[selected.request_type]} · ¥{Number(selected.requested_amount).toLocaleString("zh-CN")}</h2></div><span className="h-fit rounded-full bg-white/10 px-2 py-1 text-[9px] font-bold">{STATUS_LABELS[selected.status]}</span></div><p className="mt-3 text-[10px] text-white/60">{selected.order_fulfillments?.store_name} · 订单 {selected.orders?.order_no}</p>{selected.response_due_at && <p className="mt-2 text-[9px] font-bold text-indigo-200">处理截止：{new Intl.DateTimeFormat("zh-CN", { month:"short", day:"numeric", hour:"2-digit", minute:"2-digit" }).format(new Date(selected.response_due_at))}</p>}</section>
          <section className="rounded-[20px] bg-white p-4 ring-1 ring-slate-100"><h3 className="text-[13px] font-extrabold">申请与商家意见</h3><p className="mt-2 text-[10px] leading-5 text-slate-600"><strong>买家：</strong>{selected.reason}</p><p className="mt-2 text-[10px] leading-5 text-slate-600"><strong>商家：</strong>{selected.merchant_response || "未填写"}</p></section>
          <section className="rounded-[20px] bg-white p-4 ring-1 ring-slate-100"><h3 className="text-[13px] font-extrabold">完整操作历史</h3><div className="mt-3 space-y-3">{selected.after_sale_events?.map(event => <div key={event.id} className="flex gap-2 text-[10px] leading-5 text-slate-500"><Clock3 size={13} className="mt-1 flex-shrink-0" /><div><strong className="text-slate-800">{event.actor_role} · {STATUS_LABELS[event.to_status]}</strong><p>{event.note || "状态已更新"}</p></div></div>)}</div></section>
          <AfterSaleConversation requestId={selected.id} viewerRole="platform" />
          {Boolean(selected.payment_refunds?.length) && <section className="rounded-[20px] bg-white p-4 ring-1 ring-slate-100"><h3 className="text-[13px] font-extrabold">支付退款账本</h3>{selected.payment_refunds?.map(refund => <div key={refund.id} className="mt-3 rounded-[14px] bg-slate-50 p-3 text-[10px] leading-5 text-slate-600"><div className="flex items-center justify-between gap-3"><strong className="text-slate-900">{refund.refund_no}</strong><span className={`rounded-full px-2 py-0.5 text-[9px] font-bold ${refund.status === "succeeded" ? "bg-emerald-50 text-emerald-700" : refund.status === "failed" ? "bg-rose-50 text-rose-700" : "bg-amber-50 text-amber-700"}`}>{refund.status === "succeeded" ? "已成功" : refund.status === "failed" ? "处理失败" : "处理中"}</span></div><p className="mt-1">¥{Number(refund.amount).toLocaleString("zh-CN")} · 第 {refund.attempt_count} 次处理</p>{refund.provider_refund_id && <p>渠道 / 凭证号：{refund.provider_refund_id}</p>}{refund.failure_message && <p className="text-rose-600">{refund.failure_message}</p>}</div>)}</section>}
          {selected.status === "pending_platform" && <section className="rounded-[20px] bg-white p-4 ring-1 ring-slate-100"><label className="text-[10px] font-bold text-slate-600">批准金额<input type="number" min="0" max={selected.requested_amount} value={approvedAmount} onChange={event => setApprovedAmount(event.target.value)} className="mt-1 h-10 w-full rounded-[12px] bg-slate-50 px-3 text-[11px] outline-none ring-1 ring-slate-200" /></label><textarea value={note} onChange={event => setNote(event.target.value)} placeholder="平台裁决依据（至少 4 个字）" className="mt-3 h-20 w-full resize-none rounded-[12px] bg-slate-50 p-3 text-[11px] outline-none ring-1 ring-slate-200" /><div className="mt-3 grid grid-cols-2 gap-2"><button type="button" disabled={busy || note.trim().length < 4} onClick={() => void runAction("approve")} className="h-11 rounded-[13px] bg-indigo-600 text-[11px] font-extrabold text-white disabled:opacity-35">批准申请</button><button type="button" disabled={busy || note.trim().length < 4} onClick={() => void runAction("reject")} className="h-11 rounded-[13px] bg-rose-50 text-[11px] font-extrabold text-rose-700 disabled:opacity-35">不予批准</button></div></section>}
          {selected.status === "approved_pending_refund" && <section className="rounded-[20px] bg-white p-4 ring-1 ring-amber-100"><div className="flex gap-2 text-[10px] leading-5 text-amber-900"><CircleDollarSign size={16} className="mt-0.5 flex-shrink-0" />当前只是“已批准待退款”。先登记退款意图，再根据真实渠道结果确认成功或记录失败。</div><textarea value={note} onChange={event => setNote(event.target.value)} placeholder="本次退款处理备注（可选）" className="mt-3 h-20 w-full resize-none rounded-[12px] bg-slate-50 p-3 text-[11px] outline-none ring-1 ring-slate-200" /><button type="button" disabled={busy} onClick={() => void runAction("prepare_refund")} className="mt-3 h-11 w-full rounded-[13px] bg-indigo-600 text-[11px] font-extrabold text-white disabled:opacity-35">登记退款处理中</button></section>}
          {selected.status === "refund_processing" && <section className="rounded-[20px] bg-white p-4 ring-1 ring-indigo-100"><div className="flex gap-2 text-[10px] leading-5 text-slate-700"><CircleDollarSign size={16} className="mt-0.5 flex-shrink-0" />退款意图已进入处理。确认成功必须填写真实渠道流水 / 凭证号；尚未成功时请记录失败，不要提前宣告到账。</div><input value={refundReference} onChange={event => setRefundReference(event.target.value)} placeholder="支付渠道流水或退款凭证号（确认成功时必填）" className="mt-3 h-10 w-full rounded-[12px] bg-slate-50 px-3 text-[11px] outline-none ring-1 ring-slate-200" /><textarea value={note} onChange={event => setNote(event.target.value)} placeholder="渠道结果或失败原因（至少 4 个字）" className="mt-3 h-20 w-full resize-none rounded-[12px] bg-slate-50 p-3 text-[11px] outline-none ring-1 ring-slate-200" /><div className="mt-3 grid grid-cols-2 gap-2"><button type="button" disabled={busy || note.trim().length < 4 || refundReference.trim().length < 6} onClick={() => void runAction("confirm_refund")} className="h-11 rounded-[13px] bg-emerald-600 text-[11px] font-extrabold text-white disabled:opacity-35">凭证核对成功</button><button type="button" disabled={busy || note.trim().length < 4} onClick={() => void runAction("fail_refund")} className="h-11 rounded-[13px] bg-rose-50 text-[11px] font-extrabold text-rose-700 disabled:opacity-35">记录处理失败</button></div></section>}
          {selected.status === "refund_failed" && <section className="rounded-[20px] bg-rose-50 p-4 ring-1 ring-rose-100"><p className="text-[10px] leading-5 text-rose-800">失败结果已保留在退款账本中。修复渠道或人工处理问题后可重新发起，不会覆盖之前的事件。</p><textarea value={note} onChange={event => setNote(event.target.value)} placeholder="说明重试原因或修复内容（至少 4 个字）" className="mt-3 h-20 w-full resize-none rounded-[12px] bg-white p-3 text-[11px] outline-none ring-1 ring-rose-200" /><button type="button" disabled={busy || note.trim().length < 4} onClick={() => void runAction("retry_refund")} className="mt-3 h-11 w-full rounded-[13px] bg-slate-950 text-[11px] font-extrabold text-white disabled:opacity-35">重新进入退款处理</button></section>}
        </>}
        {notice && <p role="status" className="rounded-[13px] bg-slate-950 px-3 py-2.5 text-center text-[10px] font-bold text-white">{notice}</p>}
      </main>
    </div>
  );
}
