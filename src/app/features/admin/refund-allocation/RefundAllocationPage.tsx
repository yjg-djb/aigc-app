import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import type { AllocationController } from "./controller";
import { allocationAmount } from "./contract";
import { AllocationForm } from "./AllocationForm";
import { AllocationRecord } from "./AllocationRecord";
import { allocationButton, allocationInput } from "./styles";

export function RefundAllocationPage({ controller, initialRefundId = "" }: { controller: AllocationController; initialRefundId?: string }) {
  const state = useSyncExternalStore(controller.subscribe, controller.getSnapshot), [kind, setKind] = useState<"refund" | "proposal">("refund"), [id, setId] = useState(initialRefundId);
  const errorRef = useRef<HTMLParagraphElement>(null), locked = state.busy || Boolean(state.intent), rows = state.snapshot?.proposals ?? (state.proposal ? [state.proposal] : []);
  const source = state.snapshot?.source ?? state.proposal?.source;
  useEffect(() => { if (state.error) errorRef.current?.focus(); }, [state.error]);
  useEffect(() => { if (initialRefundId) void controller.load({ kind: "refund", id: initialRefundId }); }, [controller, initialRefundId]);
  return <section aria-labelledby="allocation-title" aria-busy={state.loading || state.busy} className="mt-5 min-w-0 space-y-4 text-base leading-6 text-slate-950">
    <header><h2 id="allocation-title" className="text-xl font-bold">退款金额分配</h2><p className="mt-1 text-sm text-slate-600">核对多商品退款的金额归属。提交方案后由另一名财务独立复核；本操作不会发起退款或调整库存。</p></header>
    <form className="space-y-3 rounded-2xl bg-white p-4 ring-1 ring-slate-200" onSubmit={event => { event.preventDefault(); void controller.load({ kind, id: id.trim().toLowerCase() }); }}>
      <div className="grid gap-3 sm:grid-cols-[10rem_1fr]"><label className="block text-sm font-semibold">查询类型<select className={`${allocationInput} mt-1`} value={kind} disabled={locked} onChange={event => setKind(event.target.value === "proposal" ? "proposal" : "refund")}><option value="refund">退款编号</option><option value="proposal">方案编号</option></select></label><label className="block min-w-0 text-sm font-semibold">{kind === "refund" ? "退款编号" : "方案编号"}<input className={`${allocationInput} mt-1`} required value={id} disabled={locked} onChange={event => setId(event.target.value)} autoCapitalize="none" spellCheck={false}/></label></div>
      <p className="text-sm text-slate-600">退款编号可查询原退款及已有方案；复核人员可使用方案编号读取审计记录。</p><div className="flex flex-wrap gap-2"><button type="submit" disabled={locked || state.loading} className={`${allocationButton} bg-slate-950 text-white hover:bg-slate-800`}>查询分配记录</button>{state.query && <button type="button" disabled={locked || state.loading} className={`${allocationButton} bg-slate-100 hover:bg-slate-200`} onClick={() => void controller.refresh()}>刷新当前记录</button>}</div>
    </form>
    {state.error && <p ref={errorRef} role="alert" tabIndex={-1} className="rounded-xl bg-amber-50 p-4 text-sm text-amber-950 focus-visible:outline-amber-700">{state.error}</p>}
    {state.notice && <p role="status" className="rounded-xl bg-emerald-50 p-4 text-sm text-emerald-950">{state.notice}</p>}
    {state.loading && <p role="status" className="text-sm text-slate-600">正在核对当前财务权限与服务端记录…</p>}
    {state.intent && <div className="space-y-3 rounded-xl bg-amber-50 p-4 text-sm text-amber-950"><p>{state.intent.receipt ? "已取得操作回执，正在等待回读确认。" : "当前操作尚待确认，原内容已锁定。"} 保留当前页面可继续核对；重新进入后请先查询原退款或方案记录。</p><p className="break-all">操作编号：{state.intent.command.key}</p><button type="button" disabled={state.busy} className={`${allocationButton} bg-white ring-1 ring-amber-300`} onClick={() => void controller.retry()}>{state.busy ? "正在核对…" : state.intent.receipt ? "仅重读确认结果" : "使用原操作重试"}</button></div>}
    {source && <div className="min-w-0 space-y-4 rounded-2xl bg-white p-4 ring-1 ring-slate-200"><dl className="grid gap-3 text-sm sm:grid-cols-2">{[["原退款金额", allocationAmount(source.amountMinor, source.currency)], ["支付渠道", source.provider], ["退款编号", source.refundId], ["订单编号", source.orderId], ["履约编号", source.fulfillmentId], ["当前财务权限", state.access?.canManage ? "可提交与独立复核" : "仅可查看"]].map(([label, value]) => <div key={label} className="min-w-0"><dt className="text-slate-600">{label}</dt><dd className="mt-1 break-all font-semibold">{value}</dd></div>)}</dl>
      {state.snapshot && rows.length === 0 && <p className="text-sm text-slate-600">此退款尚无金额分配方案。</p>}
      {state.snapshot && state.access?.canManage && rows.every(row => row.status === "rejected") && rows.length < 20 && <AllocationForm key={`${source.refundId}:${state.revision}`} snapshot={state.snapshot} disabled={locked || state.loading} onSubmit={(items, reason, evidence) => void controller.propose(items, reason, evidence)}/>}
      {state.snapshot && !state.access?.canManage && <p className="text-sm text-slate-600">当前账号仅可查看，提交与复核需要财务管理权限。</p>}
      {rows.length >= 20 && rows.every(row => row.status === "rejected") && <p className="text-sm text-amber-900">该退款已达到方案尝试上限，请联系平台管理员核对。</p>}
      {rows.map(row => <AllocationRecord key={`${row.id}:${row.status}`} row={row} actorId={state.access!.userId} canManage={Boolean(state.access?.canManage)} disabled={locked || state.loading} onReview={(proposalId, decision, note) => void controller.review(proposalId, decision, note)}/>)}
      {state.proposal && <button type="button" disabled={locked || state.loading} className={`${allocationButton} bg-slate-100 hover:bg-slate-200`} onClick={() => { setKind("refund"); setId(source.refundId); void controller.load({ kind: "refund", id: source.refundId }); }}>查询该退款的全部方案</button>}
    </div>}
  </section>;
}
