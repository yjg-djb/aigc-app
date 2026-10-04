import { useId, useState } from "react";
import { allocationAmount, type AllocationProposal } from "./contract";
import { allocationButton, allocationInput } from "./styles";

export function AllocationRecord({ row, actorId, canManage, disabled, onReview }: { row: AllocationProposal; actorId: string; canManage: boolean; disabled: boolean; onReview: (id: string, decision: "approve" | "reject", note: string) => void }) {
  const prefix = useId(), [note, setNote] = useState(""), [decision, setDecision] = useState<"approve" | "reject">("approve");
  const labels = { pending: "待独立复核", approved: "已通过", rejected: "已拒绝" }, self = row.requestedBy === actorId;
  return <article className="min-w-0 space-y-3 rounded-xl border border-slate-200 p-4" aria-labelledby={`${prefix}-title`}>
    <h3 id={`${prefix}-title`} className="text-lg font-bold">分配记录 · {labels[row.status]}</h3>
    <dl className="grid gap-3 text-sm sm:grid-cols-2">{[["方案编号", row.id], ["退款编号", row.refundId], ["提交人", row.requestedBy], ["提交时间", new Date(row.createdAt).toLocaleString("zh-CN")], ["退款金额", allocationAmount(row.source.amountMinor, row.source.currency)], ["分配说明", row.reason], ["证据引用", row.evidenceRef], ...(row.reviewedBy ? [["复核人", row.reviewedBy], ["复核时间", new Date(row.reviewedAt!).toLocaleString("zh-CN")], ["复核说明", row.reviewNote!]] : [])].map(([label, value]) => <div key={label} className="min-w-0"><dt className="text-slate-600">{label}</dt><dd className="mt-1 break-words [overflow-wrap:anywhere] font-medium">{value}</dd></div>)}</dl>
    <ol aria-label="该方案的逐项金额" className="space-y-2">{row.items.map((item, index) => <li key={item.orderItemId} className="rounded-lg bg-slate-50 p-3 text-sm"><p className="font-semibold">商品 {index + 1}：{allocationAmount(item.amountMinor, row.source.currency)}</p><p className="break-all text-xs leading-5 text-slate-600">订单项：{item.orderItemId}</p></li>)}</ol>
    {row.status === "pending" && (self ? <p className="rounded-xl bg-amber-50 p-3 text-sm text-amber-950">你是提交人，不能批准或拒绝自己的方案。请由另一名具有管理权限的财务人员凭方案编号复核。</p> : canManage ? <form className="space-y-3 border-t border-slate-200 pt-3" onSubmit={event => { event.preventDefault(); onReview(row.id, decision, note); }}><fieldset disabled={disabled} className="space-y-3"><legend className="font-semibold">独立复核</legend>
      <label className="block text-sm font-semibold" htmlFor={`${prefix}-decision`}>复核结论</label><select id={`${prefix}-decision`} className={allocationInput} value={decision} onChange={event => setDecision(event.target.value === "reject" ? "reject" : "approve")}><option value="approve">通过分配</option><option value="reject">拒绝分配</option></select>
      <label className="block text-sm font-semibold" htmlFor={`${prefix}-note`}>复核说明（8–1000 字）</label><textarea id={`${prefix}-note`} required minLength={8} maxLength={1000} rows={3} className={allocationInput} value={note} onChange={event => setNote(event.target.value)}/>
      <p className="text-sm text-slate-600">请核对原退款材料与逐项金额。复核后记录不可修改；通过后将作为后续退款额度的依据。</p><button className={`${allocationButton} bg-slate-950 text-white hover:bg-slate-800`} type="submit">确认{decision === "approve" ? "通过" : "拒绝"}分配</button>
    </fieldset></form> : <p className="text-sm text-slate-600">当前账号仅可查看记录。</p>)}
  </article>;
}
