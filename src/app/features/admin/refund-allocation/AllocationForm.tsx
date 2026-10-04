import { useId, useState } from "react";
import { allocationAmount, parseAllocationAmount, type AllocationLine, type AllocationSnapshot } from "./contract";
import { allocationButton, allocationInput } from "./styles";

export function AllocationForm({ snapshot, disabled, onSubmit }: { snapshot: AllocationSnapshot; disabled: boolean; onSubmit: (items: readonly AllocationLine[], reason: string, evidenceRef: string) => void }) {
  const prefix = useId(), [amounts, setAmounts] = useState<Record<string, string>>({}), [reason, setReason] = useState(""), [evidence, setEvidence] = useState("");
  const s = snapshot.source, lines = s.items.map(item => ({ orderItemId: item.orderItemId, amountMinor: parseAllocationAmount(amounts[item.orderItemId] ?? "") }));
  const total = lines.reduce((sum, item) => sum + (item.amountMinor ?? 0), 0), valid = lines.every(item => item.amountMinor !== null) && Number.isSafeInteger(total);
  return <form className="space-y-4 border-t border-slate-200 pt-4" onSubmit={event => { event.preventDefault(); onSubmit(lines.map(item => ({ ...item, amountMinor: item.amountMinor ?? -1 })), reason, evidence); }}>
    <h3 className="text-lg font-bold">提交逐项分配</h3>
    <p id={`${prefix}-help`} className="text-sm text-slate-600">按原退款证据填写每件商品的金额，未分配填 0。合计必须等于退款总额；商品剩余额度将在提交与复核时重新校验。</p>
    <fieldset disabled={disabled} className="space-y-4"><legend className="sr-only">逐项金额与分配依据</legend>
      {s.items.map((item, index) => <div key={item.orderItemId} className="min-w-0 rounded-xl bg-slate-50 p-3">
        <label htmlFor={`${prefix}-${item.orderItemId}`} className="block text-sm font-semibold">商品 {index + 1} 分配金额（{s.currency}）</label>
        <p className="mt-1 break-all text-xs leading-5 text-slate-600">订单项：{item.orderItemId}</p><p className="text-sm text-slate-600">原商品金额：{allocationAmount(item.lineTotalMinor, s.currency)}</p>
        <input id={`${prefix}-${item.orderItemId}`} type="text" inputMode="decimal" required pattern="(0|[1-9][0-9]{0,13})(\.[0-9]{1,2})?" maxLength={17} title="请填写非负金额，最多两位小数，例如 20.00；未分配填 0" aria-describedby={`${prefix}-help`} className={`${allocationInput} mt-2`} value={amounts[item.orderItemId] ?? ""} onChange={event => setAmounts(prior => ({ ...prior, [item.orderItemId]: event.target.value }))}/>
      </div>)}
      <p role="status" aria-atomic="true" className="rounded-xl bg-indigo-50 p-3 text-sm font-semibold text-indigo-950">已填合计：{Number.isSafeInteger(total) ? allocationAmount(total, s.currency) : "金额超出范围"} / 应分配：{allocationAmount(s.amountMinor, s.currency)}{!valid ? " · 请完整填写有效金额" : total === s.amountMinor ? " · 合计一致" : " · 合计尚不一致"}</p>
      <label className="block text-sm font-semibold" htmlFor={`${prefix}-reason`}>分配说明（8–1000 字）</label><textarea id={`${prefix}-reason`} required minLength={8} maxLength={1000} rows={3} className={allocationInput} value={reason} onChange={event => setReason(event.target.value)}/>
      <label className="block text-sm font-semibold" htmlFor={`${prefix}-evidence`}>证据引用（8–200 字）</label><input id={`${prefix}-evidence`} required minLength={8} maxLength={200} className={allocationInput} value={evidence} onChange={event => setEvidence(event.target.value)} aria-describedby={`${prefix}-evidence-help`}/><p id={`${prefix}-evidence-help`} className="text-sm text-slate-600">填写可核对的内部材料编号或引用；此处仅记录引用，不上传或打开文件。</p>
      <button type="submit" className={`${allocationButton} bg-slate-950 text-white hover:bg-slate-800`}>提交给另一名财务复核</button>
    </fieldset>
  </form>;
}
