import type { RefundInventoryEffect,RefundInventoryRemediationFilter,RefundInventorySummary } from "./types";

const LABELS:Readonly<Record<RefundInventoryRemediationFilter,string>>={all:"全部处置",unrequested:"未申请",pending:"待复核",approved:"已批准",retryable:"已拒绝 / 可重提",blocked:"不可自动处置"};
const BADGE_STYLES:Readonly<Record<Exclude<RefundInventoryRemediationFilter,"all">,string>>={unrequested:"bg-sky-100 text-sky-900",pending:"bg-violet-100 text-violet-900",approved:"bg-emerald-100 text-emerald-900",retryable:"bg-amber-200 text-amber-950",blocked:"bg-rose-100 text-rose-900"};

export function RefundInventoryRemediationBadge({item}:{item:RefundInventoryEffect}){
  if(item.remediationStatus==="not_applicable")return null;
  const status=item.remediationStatus;
  return <span className={`rounded-full px-2.5 py-1 text-xs font-extrabold ${BADGE_STYLES[status]}`} aria-label={`库存补偿处置：${LABELS[status]}，历史申请 ${item.compensationAttemptCount} 次`}>{LABELS[status]} · {item.compensationAttemptCount}</span>;
}

function Count({label,value}:{label:string;value:number}){return <div className="rounded-xl bg-white p-3 ring-1 ring-slate-200"><dt className="text-[11px] font-bold leading-5 text-slate-500">{label}</dt><dd className="mt-1 text-xl font-black tabular-nums text-slate-950">{value}</dd></div>;}

export function RefundInventoryRemediationOverview({summary,selected,busy,onSelect}:{summary:RefundInventorySummary;selected:RefundInventoryRemediationFilter;busy:boolean;onSelect:(value:RefundInventoryRemediationFilter)=>void}){
  const counts:readonly [string,number][]=[["未申请",summary.remediationUnrequestedEffects],["待复核",summary.remediationPendingEffects],["已批准",summary.remediationApprovedEffects],["已拒绝 / 可重提",summary.remediationRetryableEffects],["不可自动处置",summary.remediationBlockedEffects]];
  return <section aria-labelledby="refund-inventory-remediation-heading" aria-busy={busy} className="space-y-3 rounded-2xl bg-slate-100 p-4 ring-1 ring-slate-200"><div><h3 id="refund-inventory-remediation-heading" className="text-sm font-extrabold text-slate-950">派生补偿处置队列</h3><p className="mt-1 text-xs leading-5 text-slate-600">状态从不可变申请/复核事件按数据库快照计算，只用于分流；原退款库存效果、财务事实和逐项权限证据均不改写。未申请仍需打开 exact 详情核验当前订单项资格。</p></div><dl className="grid grid-cols-2 gap-2 sm:grid-cols-5">{counts.map(([label,value])=><Count key={label} label={label} value={value}/>)}</dl><div role="group" aria-label="库存补偿处置状态筛选" className="grid grid-cols-2 gap-2 sm:grid-cols-3">{(["all","unrequested","pending","approved","retryable","blocked"] as const).map(value=><button type="button" key={value} disabled={busy} aria-pressed={selected===value} onClick={()=>onSelect(value)} className={`min-h-11 rounded-xl px-3 py-2 text-xs font-extrabold leading-5 transition active:scale-[0.99] disabled:cursor-not-allowed disabled:opacity-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-600 focus-visible:ring-offset-2 ${selected===value?"bg-slate-950 text-white":"bg-white text-slate-700 ring-1 ring-slate-200"}`}>{LABELS[value]}</button>)}</div></section>;
}
