import { useCallback, useMemo, useState } from "react";
import { AlertTriangle, CheckCircle2, CircleDollarSign, Clock3, Loader2, RotateCcw, ShieldCheck } from "lucide-react";

import { createActionIdempotencyStore } from "../domain/actionIdempotency";
import {
  createAfterSaleRequest,
  listAfterSales,
  updateConsumerAfterSale,
  type AfterSaleRequestType,
  type AfterSaleStatus,
  type ApiAfterSaleRequest,
} from "../services/api";
import { describeApiError, formatApiErrorMessage } from "../services/api/errors";
import { useAsyncLoad } from "../hooks/useAsyncLoad";
import type { DisplayOrder } from "../utils/commerce";
import { AfterSaleConversation } from "./AfterSaleConversation";

const STATUS_LABELS: Record<AfterSaleStatus, string> = {
  pending_merchant:"等待商家处理",
  awaiting_consumer:"等待补充材料",
  merchant_approved:"商家已同意",
  merchant_rejected:"商家未同意",
  pending_platform:"等待平台审核",
  approved:"平台已批准",
  approved_pending_refund:"已批准，等待实际退款",
  awaiting_consumer_return:"等待寄回商品",
  return_in_transit:"退货运输中",
  inspecting_return:"商家验货中",
  replacement_pending:"等待换货 / 补发",
  replacement_shipped:"换货 / 补发已发出",
  refund_processing:"退款处理中",
  refund_failed:"退款处理失败",
  refund_confirmed:"退款已确认",
  resolved:"售后已完成",
  rejected:"平台未批准",
  withdrawn:"申请已撤回",
};

const TYPE_LABELS: Record<AfterSaleRequestType, string> = {
  cancel_refund:"取消并退款",
  refund_only:"仅退款",
  return_refund:"退货退款",
  exchange:"换货",
  reship:"补发",
};

const TERMINAL_STATUSES = new Set<AfterSaleStatus>(["refund_confirmed", "resolved", "rejected", "withdrawn"]);
const WITHDRAWABLE_STATUSES = new Set<AfterSaleStatus>(["pending_merchant", "awaiting_consumer", "merchant_rejected", "pending_platform"]);

function requestTypes(status: string): AfterSaleRequestType[] {
  if (["paid", "processing"].includes(status)) return ["cancel_refund", "refund_only"];
  if (["shipped", "completed"].includes(status)) return ["return_refund", "exchange", "reship"];
  return [];
}

function formatDate(value: string) {
  return new Intl.DateTimeFormat("zh-CN", { month:"short", day:"numeric", hour:"2-digit", minute:"2-digit" }).format(new Date(value));
}

function deadlineLabel(value?: string | null) {
  if (!value) return "";
  return `请于 ${formatDate(value)} 前处理`;
}

export function ConsumerAfterSalesPanel({ order }: { order: DisplayOrder }) {
  const [requests, setRequests] = useState<ApiAfterSaleRequest[]>([]);
  const [loading, setLoading] = useState(Boolean(order.remoteId));
  const [loadError, setLoadError] = useState("");
  const [formOpen, setFormOpen] = useState(false);
  const [fulfillmentId, setFulfillmentId] = useState("");
  const [requestType, setRequestType] = useState<AfterSaleRequestType>("cancel_refund");
  const [reason, setReason] = useState("");
  const [evidenceNote, setEvidenceNote] = useState("");
  const [actionNote, setActionNote] = useState("");
  const [trackingCarrier, setTrackingCarrier] = useState("");
  const [trackingNo, setTrackingNo] = useState("");
  const [busyId, setBusyId] = useState("");
  const [notice, setNotice] = useState("");
  const [attempts] = useState(createActionIdempotencyStore);

  const load = useCallback(async () => {
    if (!order.remoteId) return;
    setLoading(true);
    setLoadError("");
    try {
      setRequests(await listAfterSales(order.remoteId));
    } catch (error) {
      setLoadError(formatApiErrorMessage(describeApiError(error, "售后进度暂时无法读取")));
    } finally {
      setLoading(false);
    }
  }, [order.remoteId]);

  useAsyncLoad(load);

  const eligibleFulfillments = useMemo(() => (order.fulfillments || []).filter(fulfillment => {
    const hasActiveRequest = requests.some(request => request.fulfillment_id === fulfillment.id && !TERMINAL_STATUSES.has(request.status));
    return requestTypes(fulfillment.statusCode).length > 0 && !hasActiveRequest;
  }), [order.fulfillments, requests]);

  const selectedFulfillment = eligibleFulfillments.find(item => item.id === fulfillmentId) || eligibleFulfillments[0];
  const availableTypes = requestTypes(selectedFulfillment?.statusCode || "");
  const effectiveRequestType = availableTypes.includes(requestType) ? requestType : availableTypes[0] || "refund_only";

  const submit = async () => {
    if (!selectedFulfillment || reason.trim().length < 4 || busyId) return;
    const input = {
      fulfillmentId:selectedFulfillment.id,
      requestType:effectiveRequestType,
      reasonCode:"other",
      reason:reason.trim(),
      evidence:evidenceNote.trim() ? { description:evidenceNote.trim() } : {},
    };
    const attempt = attempts.begin("consumer_after_sale_create", selectedFulfillment.id, input);
    setBusyId("create");
    setNotice("");
    try {
      await createAfterSaleRequest({ ...input, idempotencyKey:attempt.idempotencyKey });
      attempts.complete(attempt);
      setReason("");
      setEvidenceNote("");
      setFormOpen(false);
      setNotice("售后申请已提交，商家只能处理本店履约部分");
      await load();
    } catch (error) {
      setNotice(formatApiErrorMessage(describeApiError(error, "售后申请提交失败")));
    } finally {
      setBusyId("");
    }
  };

  const runAction = async (request: ApiAfterSaleRequest, action: "withdraw" | "supplement" | "escalate" | "submit_return" | "confirm_resolution") => {
    if (busyId) return;
    const note = action === "withdraw" ? actionNote.trim() : actionNote.trim();
    if (["supplement", "escalate"].includes(action) && note.length < 4) {
      setNotice("请先填写至少 4 个字的补充或申诉说明");
      return;
    }
    if (action === "submit_return" && (trackingCarrier.trim().length < 2 || trackingNo.trim().length < 5)) {
      setNotice("请填写完整的物流公司和退货运单号");
      return;
    }
    const input = {
      action,
      note,
      evidence:action === "supplement" ? { description:note } : {},
      logistics:action === "submit_return" ? { trackingCarrier:trackingCarrier.trim(), trackingNo:trackingNo.trim() } : undefined,
    };
    const attempt = attempts.begin("consumer_after_sale_action", request.id, input);
    setBusyId(request.id);
    setNotice("");
    try {
      await updateConsumerAfterSale(request.id, { ...input, idempotencyKey:attempt.idempotencyKey });
      attempts.complete(attempt);
      setActionNote("");
      setTrackingCarrier(""); setTrackingNo("");
      setNotice(action === "withdraw" ? "申请已撤回" : action === "escalate" ? "申请已提交平台复核" : action === "submit_return" ? "退货运单已提交，等待商家收货" : action === "confirm_resolution" ? "已确认收到换货 / 补发商品" : "补充材料已提交商家");
      await load();
    } catch (error) {
      setNotice(formatApiErrorMessage(describeApiError(error, "售后状态更新失败")));
    } finally {
      setBusyId("");
    }
  };

  if (!order.remoteId) return null;

  return (
    <section className="mb-4 rounded-2xl border border-border bg-card p-4" data-testid="consumer-after-sales-panel">
      <div className="flex items-start justify-between gap-3">
        <div><h3 className="text-[14px] font-bold">售后与退款</h3><p className="mt-1 text-[10px] leading-4 text-slate-400">按店铺履约申请 · 全程记录 · 资金由平台确认</p></div>
        {eligibleFulfillments.length > 0 && <button type="button" onClick={() => setFormOpen(open => !open)} className="rounded-full bg-slate-950 px-3 py-2 text-[10px] font-extrabold text-white">{formOpen ? "收起" : "申请售后"}</button>}
      </div>

      {formOpen && selectedFulfillment && (
        <div className="mt-4 space-y-3 rounded-[16px] bg-slate-50 p-3 ring-1 ring-slate-200">
          <label className="block text-[10px] font-bold text-slate-600">售后店铺<select value={selectedFulfillment.id} onChange={event => setFulfillmentId(event.target.value)} className="mt-1 h-10 w-full rounded-[12px] bg-white px-3 text-[11px] outline-none ring-1 ring-slate-200">{eligibleFulfillments.map(item => <option key={item.id} value={item.id}>{item.storeName} · ¥{item.subtotal.toLocaleString("zh-CN")}</option>)}</select></label>
          <div className="grid grid-cols-3 gap-2">{availableTypes.map(type => <button type="button" key={type} onClick={() => setRequestType(type)} className={`min-h-9 rounded-[11px] px-2 text-[10px] font-extrabold ${effectiveRequestType === type ? "bg-slate-950 text-white" : "bg-white text-slate-600 ring-1 ring-slate-200"}`}>{TYPE_LABELS[type]}</button>)}</div>
          <textarea value={reason} onChange={event => setReason(event.target.value)} placeholder="请说明问题、期望处理方式（至少 4 个字）" className="h-20 w-full resize-none rounded-[12px] bg-white p-3 text-[11px] leading-5 outline-none ring-1 ring-slate-200" />
          <input value={evidenceNote} onChange={event => setEvidenceNote(event.target.value)} placeholder="证据说明（可选，后续可继续补充）" className="h-10 w-full rounded-[12px] bg-white px-3 text-[11px] outline-none ring-1 ring-slate-200" />
          <button type="button" disabled={busyId === "create" || reason.trim().length < 4} onClick={() => void submit()} className="flex h-11 w-full items-center justify-center gap-2 rounded-[13px] bg-indigo-600 text-[11px] font-extrabold text-white disabled:opacity-35">{busyId === "create" && <Loader2 size={14} className="animate-spin" />}提交申请</button>
        </div>
      )}

      {loading ? <div className="flex items-center justify-center gap-2 py-8 text-[11px] font-bold text-slate-400"><Loader2 size={15} className="animate-spin" />正在读取售后进度</div> : loadError ? <button type="button" onClick={() => void load()} className="mt-3 w-full rounded-[13px] bg-rose-50 p-3 text-[10px] font-bold text-rose-700">{loadError} · 点击重试</button> : requests.length === 0 ? (
        <div className="mt-3 flex items-start gap-2 rounded-[14px] bg-emerald-50 p-3 text-[10px] leading-5 text-emerald-800"><ShieldCheck size={15} className="mt-0.5 flex-shrink-0" />当前没有售后申请。申请后可在这里查看商家处理、平台复核与实际退款确认。</div>
      ) : <div className="mt-4 space-y-3">{requests.map(request => (
        <article key={request.id} className="rounded-[16px] bg-slate-50 p-3 ring-1 ring-slate-200">
          <div className="flex items-start justify-between gap-2"><div><p className="text-[11px] font-extrabold text-slate-900">{TYPE_LABELS[request.request_type]} · {request.order_fulfillments?.store_name}</p><p className="mt-1 text-[9px] text-slate-400">{request.request_no} · {formatDate(request.created_at)}</p></div><span className="rounded-full bg-white px-2 py-1 text-[9px] font-extrabold text-indigo-700 ring-1 ring-indigo-100">{STATUS_LABELS[request.status]}</span></div>
          <p className="mt-3 text-[10px] leading-5 text-slate-600">{request.reason}</p>
          {request.response_due_at && !TERMINAL_STATUSES.has(request.status) && <div className="mt-2 flex items-center gap-1.5 text-[9px] font-bold text-slate-400"><Clock3 size={12} />{deadlineLabel(request.response_due_at)}</div>}
          {["approved_pending_refund", "refund_processing", "refund_failed"].includes(request.status) && <div className="mt-2 flex gap-2 rounded-[11px] bg-amber-50 p-2.5 text-[9px] leading-4 text-amber-800"><AlertTriangle size={13} className="flex-shrink-0" />{request.status === "refund_processing" ? "退款已登记处理中，仍需等待支付渠道流水确认。" : request.status === "refund_failed" ? "本次退款处理失败，平台会保留记录并重新处理。" : "平台已批准，但尚未确认资金实际退回。"}</div>}
          {request.status === "awaiting_consumer_return" && <div className="mt-2 rounded-[11px] bg-white p-2.5 text-[9px] leading-4 text-slate-600 ring-1 ring-slate-200"><strong className="text-slate-900">退货地址</strong><p className="mt-1">{request.return_address?.detail || "等待商家补充退货地址"}</p></div>}
          {request.return_tracking_no && <p className="mt-2 text-[9px] text-slate-500">退货物流：{request.return_tracking_carrier} · {request.return_tracking_no}</p>}
          {request.replacement_tracking_no && <p className="mt-2 text-[9px] text-slate-500">换货 / 补发物流：{request.replacement_tracking_carrier} · {request.replacement_tracking_no}</p>}
          {request.refund_receipt && <div data-testid="refund-receipt" className={`mt-3 rounded-[13px] p-3 ring-1 ${request.refund_receipt.status === "succeeded" ? "bg-emerald-50 ring-emerald-100" : request.refund_receipt.status === "failed" ? "bg-rose-50 ring-rose-100" : "bg-indigo-50 ring-indigo-100"}`}><div className="flex items-start gap-2"><CircleDollarSign size={15} className={`mt-0.5 flex-shrink-0 ${request.refund_receipt.status === "succeeded" ? "text-emerald-700" : request.refund_receipt.status === "failed" ? "text-rose-700" : "text-indigo-700"}`} /><div className="min-w-0 flex-1"><div className="flex items-center justify-between gap-2"><strong className="text-[10px] text-slate-900">退款结果回执</strong><span className="text-[9px] font-extrabold text-slate-700">{request.refund_receipt.status === "succeeded" ? "渠道已确认" : request.refund_receipt.status === "failed" ? "暂未完成" : "渠道处理中"}</span></div><p className="mt-1 text-[9px] leading-4 text-slate-600">¥{Number(request.refund_receipt.amount).toLocaleString("zh-CN")} · {request.refund_receipt.channel_label}{request.refund_receipt.reference_masked ? ` · ${request.refund_receipt.reference_masked}` : ""}</p><p className="mt-1 text-[8px] text-slate-400">回执 {request.refund_receipt.receipt_no} · 更新于 {formatDate(request.refund_receipt.updated_at)}</p>{request.refund_receipt.failure_summary && <p className="mt-1 text-[9px] leading-4 text-rose-700">{request.refund_receipt.failure_summary}</p>}</div></div></div>}
          {Boolean(request.after_sale_events?.length) && <div className="mt-3 space-y-2 border-t border-slate-200 pt-3">{request.after_sale_events?.map(event => <div key={event.id} className="flex gap-2 text-[9px] leading-4 text-slate-500"><Clock3 size={12} className="mt-0.5 flex-shrink-0" /><span><strong className="text-slate-700">{STATUS_LABELS[event.to_status]}</strong>{event.note ? ` · ${event.note}` : ""}</span></div>)}</div>}
          <AfterSaleConversation requestId={request.id} viewerRole="consumer" />
          {["awaiting_consumer", "merchant_rejected"].includes(request.status) && <textarea value={actionNote} onChange={event => setActionNote(event.target.value)} placeholder={request.status === "awaiting_consumer" ? "补充材料说明" : "向平台说明申诉理由"} className="mt-3 h-16 w-full resize-none rounded-[11px] bg-white p-2.5 text-[10px] outline-none ring-1 ring-slate-200" />}
          {request.status === "awaiting_consumer_return" && <div className="mt-3 grid grid-cols-2 gap-2"><input value={trackingCarrier} onChange={event => setTrackingCarrier(event.target.value)} placeholder="物流公司" className="h-9 rounded-[11px] bg-white px-2.5 text-[10px] outline-none ring-1 ring-slate-200" /><input value={trackingNo} onChange={event => setTrackingNo(event.target.value)} placeholder="退货运单号" className="h-9 rounded-[11px] bg-white px-2.5 text-[10px] outline-none ring-1 ring-slate-200" /><button type="button" disabled={busyId === request.id} onClick={() => void runAction(request, "submit_return")} className="col-span-2 h-9 rounded-[11px] bg-indigo-600 text-[10px] font-extrabold text-white disabled:opacity-40">提交退货物流</button></div>}
          {!TERMINAL_STATUSES.has(request.status) && <div className="mt-3 flex gap-2">{request.status === "awaiting_consumer" && <button type="button" onClick={() => void runAction(request, "supplement")} className="flex h-9 flex-1 items-center justify-center gap-1 rounded-[11px] bg-indigo-600 text-[10px] font-extrabold text-white"><RotateCcw size={12} />补充材料</button>}{request.status === "merchant_rejected" && <button type="button" onClick={() => void runAction(request, "escalate")} className="flex h-9 flex-1 items-center justify-center gap-1 rounded-[11px] bg-slate-950 text-[10px] font-extrabold text-white"><ShieldCheck size={12} />平台复核</button>}{request.status === "replacement_shipped" && <button type="button" onClick={() => void runAction(request, "confirm_resolution")} className="flex h-9 flex-1 items-center justify-center gap-1 rounded-[11px] bg-emerald-600 text-[10px] font-extrabold text-white"><CheckCircle2 size={12} />确认收货并完成</button>}{WITHDRAWABLE_STATUSES.has(request.status) && <button type="button" disabled={busyId === request.id} onClick={() => void runAction(request, "withdraw")} className="h-9 rounded-[11px] bg-white px-3 text-[10px] font-extrabold text-slate-500 ring-1 ring-slate-200">撤回</button>}</div>}
          {TERMINAL_STATUSES.has(request.status) && <div className="mt-3 flex items-center gap-1.5 text-[9px] font-bold text-emerald-700"><CheckCircle2 size={13} />该售后流程已结束</div>}
        </article>
      ))}</div>}
      {notice && <p role="status" className="mt-3 rounded-[12px] bg-slate-950 px-3 py-2 text-center text-[10px] font-bold text-white">{notice}</p>}
    </section>
  );
}
