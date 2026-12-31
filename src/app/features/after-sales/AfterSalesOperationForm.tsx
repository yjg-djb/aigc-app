import { useRef, useState } from "react";
import type { OperationsController } from "./operationsController";
import type { OperationAction, OperationReturnAddress, OperationRole } from "./operationsContract";
import type { AfterSaleRequest } from "./types";
import { operationLabels } from "./operationsLabels";
import { reauthenticate, requestMfa } from "../../services/identity";

const inputClass = "mt-1 min-h-11 w-full rounded-xl bg-white px-3 py-2 text-sm ring-1 ring-slate-300 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-600 disabled:bg-slate-100";

function Rule1OutcomeBanner({ row, action }: { row: AfterSaleRequest; action: OperationAction }) {
  if (action !== "accept" && action !== "approve_inspection") return null;
  if (action === "accept" && (row.request_type === "exchange" || row.request_type === "reship")) {
    return (
      <div className="rounded-xl border border-blue-200 bg-blue-50 p-3 text-xs leading-5 text-blue-900">
        <strong>{row.request_type === "reship" ? "补发受理：" : "换货受理："}</strong>
        提交后将进入「{row.request_type === "reship" ? "待补发发出" : "待换货发出"}」，备货发出并填写物流单号即可，无需退款审批。
      </div>
    );
  }
  if (action === "accept" && row.request_type === "return_refund") {
    return (
      <div className="rounded-xl border border-blue-200 bg-blue-50 p-3 text-xs leading-5 text-blue-900">
        <strong>退货退款直通：</strong>提交受理后，系统将把下方确认的退货收件地址发送给买家并进入「待买家退货」，无需平台预审。收到退货并验货通过后再按直退规则退款。
      </div>
    );
  }
  if (!["cancel_refund", "refund_only", "return_refund"].includes(row.request_type)) return null;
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
    const reason = row.is_settled
      ? "该订单已完成结算入账"
      : limit <= 0
        ? "当前商家自动直退已关闭，全部转人工复核"
        : `单笔申请金额超过 ¥${limit} 直退限额`;
    return (
      <div className="rounded-xl border border-violet-200 bg-violet-50 p-3 text-xs leading-5 text-violet-900">
        <strong>需转平台资金复核（{reason}）：</strong>提交后将保留商家同意与验货结论并转入平台复核队列，由平台核对资金与通道状态后安排退款。
      </div>
    );
  }
  return null;
}

function initialAddress(row: AfterSaleRequest, fallback?: Readonly<Record<string, unknown>> | null): OperationReturnAddress {
  const source = (row.return_address && Object.keys(row.return_address).length > 0 ? row.return_address : fallback) ?? {};
  return {
    recipient: String(source.recipient ?? source.name ?? ""),
    phone: String(source.phone ?? ""),
    province: String(source.province ?? ""),
    city: String(source.city ?? ""),
    district: String(source.district ?? ""),
    detail: String(source.detail ?? source.address ?? ""),
  };
}

export function AfterSalesOperationForm({
  role = "merchant",
  row,
  action,
  controller,
  locked,
  error,
  defaultReturnAddress,
  reauthRequired = false,
}: {
  role?: OperationRole;
  row: AfterSaleRequest;
  action: OperationAction;
  controller: OperationsController;
  locked: boolean;
  error: string;
  defaultReturnAddress?: Readonly<Record<string, unknown>> | null;
  reauthRequired?: boolean;
}) {
  const [note, setNote] = useState(""), [approvedAmount, setApprovedAmount] = useState(""), [carrier, setCarrier] = useState(""), [trackingNo, setTrackingNo] = useState("");
  const isReplacementType = row.request_type === "exchange" || row.request_type === "reship";
  const alreadyReturned = Boolean(row.inspection_note || row.return_tracking_no);
  const needsReturnAddress = row.request_type === "return_refund" && (action === "accept" || (role === "platform" && action === "approve" && !alreadyReturned));
  const requireExplicitReturnAddress = action === "accept" && row.request_type === "return_refund";
  const [retAddr, setRetAddr] = useState<OperationReturnAddress>(() => initialAddress(row, defaultReturnAddress));
  const [editingReturnAddress, setEditingReturnAddress] = useState(() => needsReturnAddress && (!retAddr.recipient.trim() || !retAddr.phone.trim() || retAddr.detail.trim().length < 3));
  const errorRef = useRef<HTMLParagraphElement>(null);
  const hasStoredDefault = Boolean(retAddr.recipient.trim() && retAddr.phone.trim() && retAddr.detail.trim().length >= 3);
  return <form aria-label="售后处理确认" onSubmit={async event => {
    event.preventDefault();
    const hasAnyAddressInput = Boolean(
      retAddr.recipient.trim()
      || retAddr.phone.trim()
      || (retAddr.province ?? "").trim()
      || (retAddr.city ?? "").trim()
      || (retAddr.district ?? "").trim()
      || retAddr.detail.trim(),
    );
    const shouldAttachReturn = needsReturnAddress && hasAnyAddressInput;
    await controller.submit({
      action,
      note,
      approvedAmount: isReplacementType ? "" : approvedAmount,
      carrier,
      trackingNo,
      ...(shouldAttachReturn ? { returnAddress: retAddr } : {}),
    });
    if (controller.getSnapshot().detailError) errorRef.current?.focus();
  }} className="space-y-4">
    <h3 className="text-base font-extrabold text-slate-950">确认{operationLabels[action]}</h3>
    <Rule1OutcomeBanner row={row} action={action} />
    <p className="text-sm leading-6 text-slate-600">已读取当前售后详情。请核对订单和相关证据，填写本次处理依据后提交。</p>
    {needsReturnAddress && (
      <div className="space-y-2.5 rounded-xl border border-slate-200 bg-slate-50 p-3.5">
        <div className="flex items-center justify-between gap-2">
          <span className="text-xs font-bold text-slate-800">
            {requireExplicitReturnAddress
              ? "退货收件地址（同意退货必填）"
              : hasStoredDefault
                ? "退货收件地址（核对或修改后下发给买家）"
                : "退货收件地址（当前工单暂无退货地址，建议填写；留空将尝试沿用店铺默认地址）"}
          </span>
          {hasStoredDefault && (
            <button type="button" onClick={() => setEditingReturnAddress(v => !v)} className="text-xs font-semibold text-indigo-700 hover:underline">
              {editingReturnAddress ? "收起编辑" : "临时修改本次地址"}
            </button>
          )}
        </div>
        {!editingReturnAddress && hasStoredDefault ? (
          <p className="text-xs leading-5 text-slate-700">
            {retAddr.recipient} · {retAddr.phone} · {[retAddr.province, retAddr.city, retAddr.district, retAddr.detail].filter(Boolean).join("")}
          </p>
        ) : (
          <div className="grid gap-2 sm:grid-cols-2">
            <label className="block text-xs font-semibold text-slate-700">收件人<input required={requireExplicitReturnAddress} maxLength={40} disabled={locked} value={retAddr.recipient} onChange={e => setRetAddr(cur => ({ ...cur, recipient: e.target.value }))} className={inputClass} /></label>
            <label className="block text-xs font-semibold text-slate-700">联系电话<input required={requireExplicitReturnAddress} maxLength={30} disabled={locked} value={retAddr.phone} onChange={e => setRetAddr(cur => ({ ...cur, phone: e.target.value }))} className={inputClass} /></label>
            <label className="block text-xs font-semibold text-slate-700">省/直辖市<input maxLength={30} disabled={locked} value={retAddr.province ?? ""} onChange={e => setRetAddr(cur => ({ ...cur, province: e.target.value }))} className={inputClass} /></label>
            <label className="block text-xs font-semibold text-slate-700">市<input maxLength={30} disabled={locked} value={retAddr.city ?? ""} onChange={e => setRetAddr(cur => ({ ...cur, city: e.target.value }))} className={inputClass} /></label>
            <label className="block text-xs font-semibold text-slate-700 sm:col-span-2">区/县<input maxLength={30} disabled={locked} value={retAddr.district ?? ""} onChange={e => setRetAddr(cur => ({ ...cur, district: e.target.value }))} className={inputClass} /></label>
            <label className="block text-xs font-semibold text-slate-700 sm:col-span-2">详细退货地址<input required={requireExplicitReturnAddress} minLength={requireExplicitReturnAddress ? 3 : undefined} maxLength={200} disabled={locked} value={retAddr.detail} onChange={e => setRetAddr(cur => ({ ...cur, detail: e.target.value }))} placeholder="如：南山区科技园某大厦 B 座 1201" className={inputClass} /></label>
          </div>
        )}
      </div>
    )}
    <label className="block text-sm font-semibold text-slate-800">处理说明<textarea required minLength={4} maxLength={1000} disabled={locked} value={note} onChange={event => setNote(event.target.value)} aria-describedby="after-sale-note-help after-sale-operation-error" className={`${inputClass} min-h-24 resize-y`}/><span id="after-sale-note-help" className="mt-1 block text-xs font-normal text-slate-500">说明 4 至 1000 字；填写实际核对结果。</span></label>
    {action === "approve" && isReplacementType && (
      <div className="rounded-xl border border-blue-200 bg-blue-50 p-3 text-xs leading-5 text-blue-900">
        <strong>换货 / 补发不产生退款金额：</strong>
        批准后工单将进入「待{row.request_type === "reship" ? "补发" : "换货"}发出」，无需填写核准退款金额。
      </div>
    )}
    {action === "approve" && !isReplacementType && <label className="block text-sm font-semibold text-slate-800">核准金额（元）<input required disabled={locked} value={approvedAmount} inputMode="decimal" maxLength={18} onChange={event => setApprovedAmount(event.target.value)} aria-describedby="after-sale-amount-help after-sale-operation-error" className={inputClass}/><span id="after-sale-amount-help" className="mt-1 block text-xs font-normal text-slate-500">请明确填写，最多两位小数；不得超过申请金额 ¥{row.requested_amount.toFixed(2)}。批准售后不代表退款到账。</span></label>}
    {action === "ship_replacement" && <div className="grid gap-3 sm:grid-cols-2"><label className="block text-sm font-semibold text-slate-800">物流公司<input required maxLength={100} disabled={locked} value={carrier} onChange={event => setCarrier(event.target.value)} aria-describedby="after-sale-operation-error" className={inputClass}/></label><label className="block text-sm font-semibold text-slate-800">运单号<input required minLength={5} maxLength={120} disabled={locked} value={trackingNo} onChange={event => setTrackingNo(event.target.value)} aria-describedby="after-sale-operation-error" className={inputClass}/></label></div>}
    {(action === "prepare_refund" || action === "retry_refund") && <p className="rounded-xl bg-amber-50 p-3 text-sm leading-6 text-amber-950">本操作提交退款任务。渠道处理与到账结果需继续读取服务端状态，不能凭任务受理认定退款成功。</p>}
    {reauthRequired && (
      <div role="alert" className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-amber-200 bg-amber-50 p-3 text-xs text-amber-950">
        <span>
          {role === "platform"
            ? "当前资金及售后裁决操作需要完成二次验证后才能提交。"
            : "距离上次验证超过 10 分钟，需重新输入密码后再提交资金操作。"}
        </span>
        <button
          type="button"
          onClick={() => void (role === "platform" ? requestMfa?.() : reauthenticate?.())}
          className="h-8 rounded-lg bg-slate-900 px-3 text-xs font-semibold text-white"
        >
          {role === "platform" ? "完成二次验证" : "重新输入密码"}
        </button>
      </div>
    )}
    <p id="after-sale-operation-error" ref={errorRef} tabIndex={-1} role={error ? "alert" : undefined} className={error ? "rounded-xl bg-rose-50 p-3 text-sm leading-6 text-rose-700 focus:outline-none focus:ring-2 focus:ring-rose-500" : "sr-only"}>{error}</p>
    <div className="flex flex-wrap gap-3"><button type="submit" disabled={locked} className="min-h-11 rounded-xl bg-slate-950 px-4 text-sm font-bold text-white disabled:opacity-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-600 focus-visible:ring-offset-2">{locked ? "等待结果确认" : `提交${operationLabels[action]}`}</button><button type="button" disabled={locked} onClick={controller.close} className="min-h-11 rounded-xl bg-white px-4 text-sm ring-1 ring-slate-300 disabled:opacity-50">取消本次处理</button></div>
  </form>;
}
