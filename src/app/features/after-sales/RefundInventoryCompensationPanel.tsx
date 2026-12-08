import { Check,Loader2,PackagePlus,ShieldAlert,X } from "lucide-react";
import { useMemo,useState } from "react";

import type { RefundInventoryCompensation,RefundInventoryEffectDetail } from "./types";

const COMPENSATABLE_REASONS=new Set([
  "inventory_scope_count_mismatch",
  "inventory_scope_item_mismatch",
  "inventory_variant_unavailable",
  "inventory_partially_restored",
  "inventory_partially_restored_at_preparation",
  "inventory_restore_incomplete",
]);
const STATUS_LABELS:Readonly<Record<RefundInventoryCompensation["status"],string>>={pending:"待复核",approved:"已批准",rejected:"已拒绝"};

interface Props{
  readonly detail:RefundInventoryEffectDetail;
  readonly busy:string;
  readonly error:string;
  readonly locked:boolean;
  readonly canManage:boolean;
  readonly actorId:string;
  readonly onCreate:(orderItemIds:readonly string[],reason:string)=>Promise<void>;
  readonly onReview:(id:string,action:"approve"|"reject",note:string)=>Promise<void>;
}

function formatTime(value:string):string{
  const date=new Date(value);
  return Number.isFinite(date.getTime())?new Intl.DateTimeFormat("zh-CN",{dateStyle:"short",timeStyle:"short"}).format(date):value;
}

function CompensationHistory({ items }: { readonly items: readonly RefundInventoryCompensation[] }) {
  if (items.length === 0) return null;
  return (
    <section aria-labelledby="refund-compensation-history-heading" className="mt-4 border-t border-slate-200 pt-4">
      <h5 id="refund-compensation-history-heading" className="text-xs font-bold text-slate-900">不可变补偿记录 · {items.length} 次</h5>
      <ol className="mt-3 max-h-72 space-y-2.5 overflow-y-auto" aria-label="退款库存补偿历史">
        {items.map(item => (
          <li key={item.id} className="rounded-lg border border-slate-200 bg-white p-3 text-xs leading-5">
            <div className="flex items-start justify-between gap-3">
              <strong className="break-all font-mono text-slate-900">{item.id}</strong>
              <span className={`shrink-0 rounded-full px-2 py-0.5 font-semibold ${item.status === "approved" ? "bg-emerald-50 text-emerald-700" : item.status === "rejected" ? "bg-rose-50 text-rose-700" : "bg-amber-50 text-amber-800"}`}>
                {STATUS_LABELS[item.status]}
              </span>
            </div>
            <p className="mt-1.5 break-words text-slate-700">{item.reason}</p>
            <p className="mt-1 text-slate-500">{item.expectedItemCount} 项 / {item.totalQuantity} 件 · {formatTime(item.createdAt)}</p>
            {item.reviewNote && <p className="mt-1.5 break-words text-slate-700">复核说明：{item.reviewNote}</p>}
            <ol className="mt-2 space-y-1 border-l-2 border-slate-200 pl-3" aria-label={`${item.id} 审计事件`}>
              {item.events.map(event => <li key={event.id} className="text-slate-500">{event.action} · {formatTime(event.createdAt)} · {event.note}</li>)}
            </ol>
          </li>
        ))}
      </ol>
    </section>
  );
}

export function RefundInventoryCompensationPanel({ detail, busy, error, locked, canManage, actorId, onCreate, onReview }: Props) {
  const [selected, setSelected] = useState<readonly string[]>([]);
  const [reason, setReason] = useState("");
  const [reviewNote, setReviewNote] = useState("");
  const pending = detail.inventoryCompensations.find(item => item.status === "pending");
  const approved = detail.inventoryCompensations.some(item => item.status === "approved");
  const eligible = detail.outcome === "reconciliation" && detail.itemAuthorityBound && COMPENSATABLE_REASONS.has(detail.decisionReason) && !pending && !approved;
  const selectable = useMemo(() => detail.inventoryScopeItems.filter(item => !item.wasInventoryRestored && item.productId && item.variantId), [detail.inventoryScopeItems]);
  const selfReview = pending?.requestedBy === actorId;
  const fieldsDisabled = locked || !canManage;
  const createDisabled = fieldsDisabled || selected.length === 0 || reason.trim().length < 8 || reason.trim().length > 500;
  const reviewDisabled = fieldsDisabled || selfReview || reviewNote.trim().length < 8 || reviewNote.trim().length > 500;
  function toggle(id: string): void { setSelected(current => current.includes(id) ? current.filter(value => value !== id) : [...current, id]); }

  return (
    <section aria-labelledby="refund-inventory-compensation-heading" className="mt-4 rounded-xl border border-slate-200 bg-slate-50/70 p-4">
      <div className="flex gap-2.5">
        <ShieldAlert size={17} aria-hidden="true" className="mt-0.5 shrink-0 text-amber-600" />
        <div>
          <h4 id="refund-inventory-compensation-heading" className="text-sm font-bold text-slate-900">受控库存补偿</h4>
          <p className="mt-1 text-xs leading-5 text-slate-600">仅处理技术性回库失败；申请人与复核人必须不同。批准只恢复所选库存并追加流水，不改退款、支付、结算或原始权限证据。</p>
        </div>
      </div>
      {!canManage && <p role="status" className="mt-3 rounded-lg border border-slate-200 bg-white p-3 text-xs leading-5 text-slate-600">当前账号具有查看权限，申请和复核需要售后管理权限。</p>}
      {error && <p role="alert" className="mt-3 rounded-lg border border-rose-200 bg-rose-50 p-3 text-xs leading-5 text-rose-700">{error}</p>}
      {pending ? (
        <div className="mt-4 rounded-lg border border-amber-200 bg-amber-50/80 p-3.5">
          <p className="text-xs font-bold text-amber-900">待另一位 AAL2 管理员复核</p>
          {selfReview && <p role="status" className="mt-1.5 text-xs leading-5 text-amber-900">你是本次申请人，请由另一位具有售后管理权限的管理员复核。</p>}
          <p className="mt-2 break-words text-xs leading-5 text-slate-700">申请原因：{pending.reason}</p>
          <ul className="mt-2 space-y-1 text-xs text-slate-600" aria-label="待复核补偿订单项">
            {pending.items.map(item => <li key={item.orderItemId} className="break-all">#{item.ordinal} · {item.orderItemId} · {item.quantity} 件</li>)}
          </ul>
          <label htmlFor={`compensation-review-${pending.id}`} className="mt-3 block text-xs font-semibold text-slate-700">复核说明（8–500 字）</label>
          <textarea id={`compensation-review-${pending.id}`} value={reviewNote} maxLength={500} onChange={event => setReviewNote(event.target.value)} disabled={fieldsDisabled || selfReview} className="mt-1.5 min-h-24 w-full resize-y rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500 disabled:opacity-50" aria-describedby={`compensation-review-hint-${pending.id}`} />
          <p id={`compensation-review-hint-${pending.id}`} className="mt-1 text-[11px] text-slate-500">提交后以服务端权威重读为准；申请人自审会被明确拒绝。</p>
          <div className="mt-3 grid grid-cols-2 gap-2">
            <button type="button" disabled={reviewDisabled} aria-busy={busy === `${pending.id}:reject`} onClick={() => void onReview(pending.id, "reject", reviewNote)} className="flex h-10 items-center justify-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 text-xs font-semibold text-slate-700 hover:bg-slate-50 disabled:cursor-not-allowed disabled:opacity-40 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-slate-500">
              <X size={14} aria-hidden="true" />{busy === `${pending.id}:reject` ? "拒绝中" : "拒绝"}
            </button>
            <button type="button" disabled={reviewDisabled} aria-busy={busy === `${pending.id}:approve`} onClick={() => void onReview(pending.id, "approve", reviewNote)} className="flex h-10 items-center justify-center gap-1.5 rounded-lg bg-emerald-600 px-3 text-xs font-semibold text-white hover:bg-emerald-700 disabled:cursor-not-allowed disabled:opacity-40 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-600">
              {busy === `${pending.id}:approve` ? <Loader2 size={14} aria-hidden="true" className="animate-spin" /> : <Check size={14} aria-hidden="true" />}{busy === `${pending.id}:approve` ? "批准中" : "批准补偿"}
            </button>
          </div>
        </div>
      ) : eligible ? (
        <div className="mt-4">
          <fieldset disabled={fieldsDisabled}>
            <legend className="text-xs font-bold text-slate-900">明确选择需恢复的订单项</legend>
            <div className="mt-2 space-y-2">
              {selectable.map(item => (
                <label key={item.orderItemId} className="flex min-h-10 cursor-pointer items-center gap-3 rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs text-slate-800 hover:bg-slate-50">
                  <input type="checkbox" checked={selected.includes(item.orderItemId)} onChange={() => toggle(item.orderItemId)} className="h-4 w-4 shrink-0 accent-slate-900" />
                  <span className="min-w-0 break-all">#{item.ordinal} · {item.orderItemId}<span className="ml-2 text-slate-500">{item.quantity} 件</span></span>
                </label>
              ))}
            </div>
          </fieldset>
          {selectable.length === 0 && <p role="status" className="mt-2 rounded-lg border border-amber-200 bg-amber-50 p-3 text-xs leading-5 text-amber-900">没有同时具备商品、规格且准备时未回库的可选项，服务端也会拒绝补偿。</p>}
          <label htmlFor={`compensation-reason-${detail.refundId}`} className="mt-3 block text-xs font-semibold text-slate-700">申请核对原因（8–500 字）</label>
          <textarea id={`compensation-reason-${detail.refundId}`} value={reason} maxLength={500} onChange={event => setReason(event.target.value)} disabled={fieldsDisabled} className="mt-1.5 min-h-24 w-full resize-y rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500 disabled:opacity-50" />
          <button type="button" disabled={createDisabled} aria-busy={busy === "create"} onClick={() => void onCreate(selected, reason)} className="mt-3 flex h-10 w-full items-center justify-center gap-1.5 rounded-lg bg-slate-900 px-4 text-xs font-semibold text-white hover:bg-slate-800 disabled:cursor-not-allowed disabled:opacity-40 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500">
            {busy === "create" ? <Loader2 size={14} aria-hidden="true" className="animate-spin" /> : <PackagePlus size={14} aria-hidden="true" />}{busy === "create" ? "提交中" : "提交双人复核"}
          </button>
        </div>
      ) : !pending && !approved && (
        <p role="status" className="mt-4 rounded-lg border border-slate-200 bg-white p-3 text-xs leading-5 text-slate-600">
          该记录不满足技术性补偿边界。无需回库、业务资格不足、已恢复或逐项权限不完整的记录保持只读。
        </p>
      )}
      {approved && <p role="status" aria-live="polite" className="mt-4 rounded-lg border border-emerald-200 bg-emerald-50 p-3 text-xs leading-5 text-emerald-900">补偿已获双人复核批准；库存结果以下方不可变记录和服务端权威重读为准。</p>}
      <CompensationHistory items={detail.inventoryCompensations} />
    </section>
  );
}
