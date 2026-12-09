import { useRef, useState } from "react";
import type { OperationsController } from "./operationsController";
import type { OperationAction } from "./operationsContract";
import type { AfterSaleRequest } from "./types";
import { operationLabels } from "./operationsLabels";

const inputClass = "mt-1 min-h-11 w-full rounded-xl bg-white px-3 py-2 text-sm ring-1 ring-slate-300 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-600 disabled:bg-slate-100";

function Rule1OutcomeBanner({ row, action }: { row: AfterSaleRequest; action: OperationAction }) {
  if (action !== "accept" && action !== "approve_inspection") return null;
  if (action === "accept" && row.request_type === "return_refund") {
    return (
      <div className="rounded-xl border border-blue-200 bg-blue-50 p-3 text-xs leading-5 text-blue-900">
        <strong>退货退款直通：</strong>提交受理后，系统将自动把店铺默认退货收件地址发送给买家并进入「待买家退货」，无需平台预审。收到退货并验货通过后再按直退规则退款。
      </div>
    );
  }
  if (row.direct_refund_eligible === true) {
    const limit = row.direct_refund_limit ?? 2000;
    return (
      <div className="rounded-xl border border-emerald-200 bg-emerald-50 p-3 text-xs leading-5 text-emerald-900">
        <strong>符合商家直退条件（未结算且 ≤ ¥{limit}）：</strong>提交后将直接核准全额 ¥{row.requested_amount.toFixed(2)} 并进入「待退款」队列，免平台售后初审；实际原路退款执行与到账状态以服务端支付通道回执（及当前通道授权范围核对结果）为准。
      </div>
    );
  }
  if (row.direct_refund_eligible === false) {
    const limit = row.direct_refund_limit ?? 2000;
    const reason = row.is_settled ? "该订单已完成结算入账" : `单笔申请金额超过 ¥${limit} 直退限额`;
    return (
      <div className="rounded-xl border border-violet-200 bg-violet-50 p-3 text-xs leading-5 text-violet-900">
        <strong>需转平台资金复核（{reason}）：</strong>提交后将保留商家同意与验货结论并转入平台复核队列，由平台核对资金与通道状态后安排退款。
      </div>
    );
  }
  return null;
}

export function AfterSalesOperationForm({ row, action, controller, locked, error }: { row: AfterSaleRequest; action: OperationAction; controller: OperationsController; locked: boolean; error: string }) {
  const [note, setNote] = useState(""), [approvedAmount, setApprovedAmount] = useState(""), [carrier, setCarrier] = useState(""), [trackingNo, setTrackingNo] = useState("");
  const errorRef = useRef<HTMLParagraphElement>(null);
  return <form aria-label="售后处理确认" onSubmit={async event => { event.preventDefault(); await controller.submit({ action, note, approvedAmount, carrier, trackingNo }); if (controller.getSnapshot().detailError) errorRef.current?.focus(); }} className="space-y-4">
    <h3 className="text-base font-extrabold text-slate-950">确认{operationLabels[action]}</h3>
    <Rule1OutcomeBanner row={row} action={action} />
    <p className="text-sm leading-6 text-slate-600">已读取当前售后详情。请核对订单和相关证据，填写本次处理依据后提交。</p>
    <label className="block text-sm font-semibold text-slate-800">处理说明<textarea required minLength={4} maxLength={1000} disabled={locked} value={note} onChange={event => setNote(event.target.value)} aria-describedby="after-sale-note-help after-sale-operation-error" className={`${inputClass} min-h-24 resize-y`}/><span id="after-sale-note-help" className="mt-1 block text-xs font-normal text-slate-500">说明 4 至 1000 字；填写实际核对结果。</span></label>
    {action === "approve" && <label className="block text-sm font-semibold text-slate-800">核准金额（元）<input required disabled={locked} value={approvedAmount} inputMode="decimal" maxLength={18} onChange={event => setApprovedAmount(event.target.value)} aria-describedby="after-sale-amount-help after-sale-operation-error" className={inputClass}/><span id="after-sale-amount-help" className="mt-1 block text-xs font-normal text-slate-500">请明确填写，最多两位小数；不得超过申请金额 ¥{row.requested_amount.toFixed(2)}。批准售后不代表退款到账。</span></label>}
    {action === "ship_replacement" && <div className="grid gap-3 sm:grid-cols-2"><label className="block text-sm font-semibold text-slate-800">物流公司<input required maxLength={100} disabled={locked} value={carrier} onChange={event => setCarrier(event.target.value)} aria-describedby="after-sale-operation-error" className={inputClass}/></label><label className="block text-sm font-semibold text-slate-800">运单号<input required minLength={5} maxLength={120} disabled={locked} value={trackingNo} onChange={event => setTrackingNo(event.target.value)} aria-describedby="after-sale-operation-error" className={inputClass}/></label></div>}
    {(action === "prepare_refund" || action === "retry_refund") && <p className="rounded-xl bg-amber-50 p-3 text-sm leading-6 text-amber-950">本操作提交退款任务。渠道处理与到账结果需继续读取服务端状态，不能凭任务受理认定退款成功。</p>}
    <p id="after-sale-operation-error" ref={errorRef} tabIndex={-1} role={error ? "alert" : undefined} className={error ? "rounded-xl bg-rose-50 p-3 text-sm leading-6 text-rose-700 focus:outline-none focus:ring-2 focus:ring-rose-500" : "sr-only"}>{error}</p>
    <div className="flex flex-wrap gap-3"><button type="submit" disabled={locked} className="min-h-11 rounded-xl bg-slate-950 px-4 text-sm font-bold text-white disabled:opacity-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-600 focus-visible:ring-offset-2">{locked ? "等待结果确认" : `提交${operationLabels[action]}`}</button><button type="button" disabled={locked} onClick={controller.close} className="min-h-11 rounded-xl bg-white px-4 text-sm ring-1 ring-slate-300 disabled:opacity-50">取消本次处理</button></div>
  </form>;
}
