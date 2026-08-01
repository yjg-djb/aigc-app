import { useEffect, useState } from "react";
import {
  ArrowLeft,
  Banknote,
  CircleDollarSign,
  Clock3,
  Landmark,
  Loader2,
  RefreshCw,
  RotateCcw,
  ShieldAlert,
  WalletCards,
} from "lucide-react";

import {
  getMerchantSettlementReport,
  type ApiStoreSettlementEntry,
  type MerchantSettlementReport,
  type SettlementEntryType,
} from "../services/api";

const DEMO_REPORT: MerchantSettlementReport = {
  summary:{
    currency:"CNY",
    gross_sales:48320,
    commission_fees:3865.6,
    refunds:699,
    commission_refunds:55.92,
    net_total:43811.32,
    available_balance:31742.16,
    pending_balance:12069.16,
    in_batch_balance:8050,
    paid_total:23692.16,
    entry_count:24,
    batch_count:3,
  },
  batches:[
    { id:"batch-3", batch_no:"ST20260729003", store_id:"demo", currency:"CNY", period_start:"2026-07-22T00:00:00.000Z", period_end:"2026-07-28T23:59:59.000Z", cutoff_at:"2026-07-29T00:00:00.000Z", entry_count:8, payable_amount:8050, status:"processing", payout_provider:null, payout_reference:null, failure_message:null, approved_at:"2026-07-29T01:00:00.000Z", paid_at:null, version:3, created_at:"2026-07-29T00:10:00.000Z", updated_at:"2026-07-29T01:10:00.000Z" },
    { id:"batch-2", batch_no:"ST20260722002", store_id:"demo", currency:"CNY", period_start:"2026-07-15T00:00:00.000Z", period_end:"2026-07-21T23:59:59.000Z", cutoff_at:"2026-07-22T00:00:00.000Z", entry_count:7, payable_amount:9216, status:"paid", payout_provider:"bank_transfer", payout_reference:"PAYOUT202607220018", failure_message:null, approved_at:"2026-07-22T01:00:00.000Z", paid_at:"2026-07-22T08:30:00.000Z", version:4, created_at:"2026-07-22T00:10:00.000Z", updated_at:"2026-07-22T08:30:00.000Z" },
  ],
  refund_provider:{
    provider:"manual",
    mode:"manual",
    configured:false,
    message:"演示环境尚未绑定真实支付退款渠道，成功结果必须由平台凭渠道凭证确认。",
  },
  items:[
    { id:"demo-refund-commission", store_id:"demo", order_id:"order-3", fulfillment_id:"fulfillment-3", after_sale_id:"after-sale-1", payment_refund_id:"refund-1", entry_type:"commission_refund", amount:55.92, currency:"CNY", available_at:"2026-07-29T02:20:00.000Z", source_event_key:"refund:demo:commission", description:"退款对应佣金返还", metadata:{ commission_rate:0.08 }, created_at:"2026-07-29T02:20:00.000Z", status:"available" },
    { id:"demo-refund", store_id:"demo", order_id:"order-3", fulfillment_id:"fulfillment-3", after_sale_id:"after-sale-1", payment_refund_id:"refund-1", entry_type:"refund", amount:-699, currency:"CNY", available_at:"2026-07-29T02:20:00.000Z", source_event_key:"refund:demo:principal", description:"支付退款冲销销售收入", metadata:{ provider:"manual", provider_refund_id:"RF202607290018" }, created_at:"2026-07-29T02:20:00.000Z", status:"available" },
    { id:"demo-commission", store_id:"demo", order_id:"order-2", fulfillment_id:"fulfillment-2", entry_type:"commission", amount:-58.32, currency:"CNY", available_at:"2026-08-05T01:10:00.000Z", source_event_key:"fulfillment:demo:commission", description:"平台服务佣金", metadata:{ commission_rate:0.08 }, created_at:"2026-07-29T01:10:00.000Z", status:"pending" },
    { id:"demo-sale", store_id:"demo", order_id:"order-2", fulfillment_id:"fulfillment-2", entry_type:"sale", amount:729, currency:"CNY", available_at:"2026-08-05T01:10:00.000Z", source_event_key:"fulfillment:demo:sale", description:"履约完成销售收入", metadata:{ commission_rate:0.08, settlement_delay_days:7 }, created_at:"2026-07-29T01:10:00.000Z", status:"pending" },
  ],
};

const ENTRY_META: Record<SettlementEntryType, { label: string; tone: string; Icon: typeof Banknote }> = {
  sale:{ label:"销售收入", tone:"bg-emerald-50 text-emerald-700", Icon:Banknote },
  commission:{ label:"平台佣金", tone:"bg-violet-50 text-violet-700", Icon:CircleDollarSign },
  refund:{ label:"退款冲销", tone:"bg-rose-50 text-rose-700", Icon:RotateCcw },
  commission_refund:{ label:"佣金返还", tone:"bg-cyan-50 text-cyan-700", Icon:RefreshCw },
  adjustment:{ label:"账务调整", tone:"bg-amber-50 text-amber-700", Icon:Landmark },
};

const BATCH_STATUS = {
  pending_approval:{ label:"待审批", tone:"bg-amber-50 text-amber-700" },
  approved:{ label:"已审批", tone:"bg-indigo-50 text-indigo-700" },
  processing:{ label:"打款中", tone:"bg-cyan-50 text-cyan-700" },
  paid:{ label:"已打款", tone:"bg-emerald-50 text-emerald-700" },
  failed:{ label:"打款失败", tone:"bg-rose-50 text-rose-700" },
} as const;

function money(value: number) {
  const sign = value < 0 ? "-" : "";
  return `${sign}¥${Math.abs(value).toLocaleString("zh-CN", { minimumFractionDigits:2, maximumFractionDigits:2 })}`;
}

function dateLabel(value: string) {
  return new Intl.DateTimeFormat("zh-CN", { month:"short", day:"numeric", hour:"2-digit", minute:"2-digit" }).format(new Date(value));
}

function LedgerItem({ item }: { item: ApiStoreSettlementEntry }) {
  const meta = ENTRY_META[item.entry_type];
  const Icon = meta.Icon;
  return (
    <article className="rounded-[18px] bg-white p-4 shadow-sm ring-1 ring-slate-200/70">
      <div className="flex items-start justify-between gap-3">
        <div className="flex min-w-0 items-start gap-3">
          <div className={`flex h-9 w-9 flex-shrink-0 items-center justify-center rounded-[12px] ${meta.tone}`}><Icon size={16} /></div>
          <div className="min-w-0"><p className="text-[11px] font-extrabold text-slate-900">{meta.label}</p><p className="mt-1 truncate text-[9px] text-slate-400">{item.description} · {dateLabel(item.created_at)}</p></div>
        </div>
        <div className="text-right"><p className={`text-[14px] font-black ${item.amount < 0 ? "text-rose-600" : "text-emerald-700"}`}>{item.amount > 0 ? "+" : ""}{money(item.amount)}</p><span className={`mt-1 inline-flex rounded-full px-2 py-0.5 text-[8px] font-extrabold ${item.status === "available" ? "bg-emerald-50 text-emerald-700" : "bg-amber-50 text-amber-700"}`}>{item.status === "available" ? "已入可结算" : `${dateLabel(item.available_at)} 可结算`}</span></div>
      </div>
    </article>
  );
}

export function MerchantSettlementPage({ demo = false, onBack }: { demo?: boolean; onBack: () => void }) {
  const [report, setReport] = useState<MerchantSettlementReport | null>(demo ? DEMO_REPORT : null);
  const [status, setStatus] = useState<"loading" | "ready" | "error">(demo ? "ready" : "loading");
  const [reloadKey, setReloadKey] = useState(0);

  useEffect(() => {
    if (demo) return undefined;
    let cancelled = false;
    void (async () => {
      await Promise.resolve();
      if (cancelled) return;
      setStatus("loading");
      try {
        const nextReport = await getMerchantSettlementReport();
        if (cancelled) return;
        setReport(nextReport);
        setStatus("ready");
      } catch {
        if (!cancelled) setStatus("error");
      }
    })();
    return () => { cancelled = true; };
  }, [demo, reloadKey]);

  if (status === "loading") return <div className="flex h-full items-center justify-center bg-[#F7F8FB]"><div className="text-center"><Loader2 size={22} className="mx-auto animate-spin text-indigo-600" /><p className="mt-3 text-[11px] font-bold text-slate-500">正在读取结算账本</p></div></div>;
  if (status === "error" || !report) return <div className="flex h-full items-center justify-center bg-[#F7F8FB] p-5"><section className="w-full max-w-md rounded-[24px] bg-white p-6 text-center ring-1 ring-slate-200"><ShieldAlert size={28} className="mx-auto text-rose-500" /><h2 className="mt-4 text-[17px] font-extrabold text-slate-950">结算账本暂时无法读取</h2><p className="mt-2 text-[10px] leading-5 text-slate-500">为避免展示不完整金额，页面不会使用缓存余额替代真实账本。</p><button onClick={() => setReloadKey(key => key + 1)} className="mt-5 h-11 w-full rounded-[15px] bg-slate-950 text-[11px] font-extrabold text-white">重新读取</button></section></div>;

  const { summary } = report;
  return (
    <div className="h-full overflow-y-auto bg-[#F7F8FB] p-4 sm:p-6" data-testid="merchant-settlement-page">
      <div className="mx-auto max-w-5xl pb-8">
        <header className="flex items-center justify-between gap-3">
          <div className="flex items-center gap-3"><button onClick={onBack} aria-label="返回经营概览" className="flex h-10 w-10 items-center justify-center rounded-full bg-white text-slate-600 shadow-sm ring-1 ring-slate-200"><ArrowLeft size={16} /></button><div><p className="text-[9px] font-black text-indigo-600">商家工作台 / 资金</p><h1 className="text-[20px] font-extrabold text-slate-950">结算与对账</h1></div></div>
          {demo && <span className="rounded-full bg-violet-50 px-3 py-1.5 text-[9px] font-extrabold text-violet-700">演示账本</span>}
        </header>

        <section className="mt-5 overflow-hidden rounded-[24px] bg-[linear-gradient(135deg,#080B1A_0%,#17113E_58%,#172E5A_100%)] p-5 text-white shadow-xl">
          <div className="flex items-start justify-between gap-4"><div><p className="text-[10px] font-bold text-white/50">当前可结算余额</p><p className="mt-2 text-[30px] font-black">{money(summary.available_balance)}</p><p className="mt-2 text-[9px] text-white/45">仅由不可变资金流水汇总，不直接修改余额。</p></div><div className="flex h-11 w-11 items-center justify-center rounded-[15px] bg-white/10 text-cyan-200 ring-1 ring-white/10"><WalletCards size={21} /></div></div>
          <div className="mt-5 grid grid-cols-3 gap-2"><div className="rounded-[15px] bg-white/8 p-3 ring-1 ring-white/10"><p className="text-[8px] text-white/45">批次处理中</p><p className="mt-1 text-[13px] font-extrabold">{money(summary.in_batch_balance)}</p></div><div className="rounded-[15px] bg-white/8 p-3 ring-1 ring-white/10"><p className="text-[8px] text-white/45">待释放</p><p className="mt-1 text-[13px] font-extrabold">{money(summary.pending_balance)}</p></div><div className="rounded-[15px] bg-white/8 p-3 ring-1 ring-white/10"><p className="text-[8px] text-white/45">累计已打款</p><p className="mt-1 text-[13px] font-extrabold">{money(summary.paid_total)}</p></div></div>
        </section>

        <div className="mt-4 grid grid-cols-3 gap-2">
          {[["销售收入", summary.gross_sales, "text-emerald-700"], ["平台佣金", -summary.commission_fees, "text-violet-700"], ["退款净冲销", -(summary.refunds - summary.commission_refunds), "text-rose-700"]].map(([label, value, tone]) => <section key={String(label)} className="rounded-[17px] bg-white p-3 shadow-sm ring-1 ring-slate-200/70"><p className="text-[8px] font-bold text-slate-400">{label}</p><p className={`mt-1 text-[13px] font-black ${tone}`}>{money(Number(value))}</p></section>)}
        </div>

        <section className={`mt-4 rounded-[18px] p-4 ring-1 ${report.refund_provider.configured ? "bg-emerald-50 text-emerald-900 ring-emerald-100" : "bg-amber-50 text-amber-900 ring-amber-100"}`}>
          <div className="flex items-start gap-3"><ShieldAlert size={17} className="mt-0.5 flex-shrink-0" /><div><p className="text-[11px] font-extrabold">{report.refund_provider.configured ? "真实退款渠道已配置" : "退款渠道适配边界"}</p><p className="mt-1 text-[9px] leading-4 opacity-70">{report.refund_provider.message}</p></div></div>
        </section>

        <section className="mt-5">
          <div className="mb-3 flex items-center justify-between"><div className="flex items-center gap-2"><Landmark size={16} className="text-indigo-600" /><h2 className="text-[14px] font-extrabold text-slate-900">结算批次</h2></div><span className="text-[9px] font-bold text-slate-400">共 {summary.batch_count} 批</span></div>
          {report.batches.length ? <div className="space-y-2">{report.batches.slice(0, 3).map(batch => { const state = BATCH_STATUS[batch.status]; return <article key={batch.id} className="rounded-[18px] bg-white p-4 shadow-sm ring-1 ring-slate-200/70"><div className="flex items-start justify-between gap-3"><div><p className="text-[11px] font-extrabold text-slate-900">{batch.batch_no}</p><p className="mt-1 text-[9px] text-slate-400">{batch.entry_count} 笔流水 · 截止 {dateLabel(batch.cutoff_at)}</p></div><div className="text-right"><p className="text-[14px] font-black text-slate-950">{money(batch.payable_amount)}</p><span className={`mt-1 inline-flex rounded-full px-2 py-0.5 text-[8px] font-extrabold ${state.tone}`}>{state.label}</span></div></div>{batch.payout_reference && <p className="mt-2 truncate text-[9px] text-slate-400">打款凭证：{batch.payout_reference}</p>}</article>; })}</div> : <div className="rounded-[18px] bg-white p-5 text-center ring-1 ring-slate-200"><p className="text-[10px] font-bold text-slate-500">暂无结算批次，可结算流水会等待平台生成批次。</p></div>}
        </section>

        <section className="mt-5">
          <div className="mb-3 flex items-center justify-between"><div className="flex items-center gap-2"><Clock3 size={16} className="text-indigo-600" /><h2 className="text-[14px] font-extrabold text-slate-900">资金流水</h2></div><span className="text-[9px] font-bold text-slate-400">共 {summary.entry_count} 条</span></div>
          {report.items.length ? <div className="space-y-2.5">{report.items.map(item => <LedgerItem key={item.id} item={item} />)}</div> : <div className="rounded-[22px] bg-white py-14 text-center ring-1 ring-slate-200"><Landmark size={26} className="mx-auto text-slate-300" /><p className="mt-3 text-[12px] font-extrabold text-slate-600">暂无结算流水</p><p className="mt-1 text-[9px] text-slate-400">履约完成后会自动生成销售和佣金记录。</p></div>}
        </section>
      </div>
    </div>
  );
}
