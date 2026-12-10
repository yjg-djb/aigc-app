import { useMemo, useState } from "react";
import { Download, Landmark, Loader2 } from "lucide-react";
import type { SettlementEntry, SettlementReport, SettlementSummary } from "./types";

function money(value: unknown, currency: string): string {
  return new Intl.NumberFormat("zh-CN", {
    style: "currency",
    currency,
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  }).format(Number(value || 0));
}

const entryLabels: Record<string, string> = {
  sale: "销售收入",
  commission: "平台佣金",
  refund: "售后退款",
  commission_refund: "佣金退回",
  adjustment: "平台调整",
};

const entryTone: Record<string, string> = {
  sale: "bg-emerald-50 text-emerald-700",
  commission: "bg-slate-100 text-slate-700",
  refund: "bg-rose-50 text-rose-700",
  commission_refund: "bg-blue-50 text-blue-700",
  adjustment: "bg-amber-50 text-amber-800",
};

const batchLabels: Record<string, string> = {
  draft: "待平台审核",
  approved: "已批准，待打款",
  paid: "已打款",
  failed: "打款失败",
};

const batchTone: Record<string, string> = {
  draft: "bg-amber-50 text-amber-800",
  approved: "bg-blue-50 text-blue-700",
  paid: "bg-emerald-50 text-emerald-700",
  failed: "bg-rose-50 text-rose-700",
};

function readableSource(entry: SettlementEntry): { title: string; subtitle: string } {
  if (entry.after_sale_request_no && entry.order_no) {
    return { title: `售后 ${entry.after_sale_request_no}`, subtitle: `关联订单 ${entry.order_no}` };
  }
  if (entry.after_sale_request_no) {
    return { title: `售后 ${entry.after_sale_request_no}`, subtitle: entry.source_event_key };
  }
  if (entry.order_no) {
    return { title: `订单 ${entry.order_no}`, subtitle: entry.source_event_key };
  }
  return { title: entryLabels[entry.entry_type] ?? entry.entry_type, subtitle: entry.source_event_key };
}

function downloadEntriesCsv(entries: readonly SettlementEntry[], currency: string) {
  const esc = (v: unknown) => `"${String(v ?? "").replace(/"/gu, '""')}"`;
  const header = ["流水类型", "关联订单号", "关联售后单号", "金额", "币种", "入账时间", "流水来源编号"];
  const lines = [
    header.map(esc).join(","),
    ...entries.map(e => [
      entryLabels[e.entry_type] ?? e.entry_type,
      e.order_no ?? "",
      e.after_sale_request_no ?? "",
      Number(e.amount).toFixed(2),
      currency,
      e.created_at ? new Date(e.created_at).toLocaleString("zh-CN") : "",
      e.source_event_key,
    ].map(esc).join(",")),
  ];
  const blob = new Blob([`\uFEFF${lines.join("\r\n")}`], { type: "text/csv;charset=utf-8;" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = `store-settlement-ledger-${new Date().toISOString().slice(0, 10)}.csv`;
  document.body.appendChild(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(url);
}

export function SettlementSummarySection({ summary, currency }: { summary: SettlementSummary; currency: string }) {
  return (
    <section aria-labelledby="settlement-summary-title" className="mt-5 space-y-4">
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <div className="rounded-xl border border-slate-200 bg-white p-5">
          <p id="settlement-summary-title" className="text-xs font-medium text-slate-500">当前可结算余额 · {currency}</p>
          <p className={`mt-2 text-2xl font-black tabular-nums ${summary.available_balance < 0 ? "text-rose-700" : "text-slate-950"}`}>
            {money(summary.available_balance, currency)}
          </p>
        </div>
        <div className="rounded-xl border border-slate-200 bg-white p-5">
          <p className="text-xs font-medium text-slate-500">待释放</p>
          <p className="mt-2 text-2xl font-bold tabular-nums text-slate-900">{money(summary.pending_balance, currency)}</p>
        </div>
        <div className="rounded-xl border border-slate-200 bg-white p-5">
          <p className="text-xs font-medium text-slate-500">结算批次中（待打款）</p>
          <p className="mt-2 text-2xl font-bold tabular-nums text-blue-700">{money(summary.pending_payout_balance ?? summary.in_batch_balance, currency)}</p>
        </div>
        <div className="rounded-xl border border-slate-200 bg-white p-5">
          <p className="text-xs font-medium text-slate-500">累计已打款</p>
          <p className="mt-2 text-2xl font-bold tabular-nums text-emerald-700">{money(summary.paid_total, currency)}</p>
        </div>
      </div>

      <div className="flex flex-wrap items-center gap-x-6 gap-y-2 rounded-xl border border-slate-200 bg-white px-5 py-3.5 text-xs text-slate-600">
        <span>累计销售 <strong className="ml-1 tabular-nums text-slate-900">{money(summary.gross_sales, currency)}</strong></span>
        <span>平台佣金 <strong className="ml-1 tabular-nums text-slate-900">{money(summary.commission_fees, currency)}</strong></span>
        <span>售后退款 <strong className="ml-1 tabular-nums text-rose-700">{money(summary.refunds, currency)}</strong></span>
        <span>佣金退回 <strong className="ml-1 tabular-nums text-blue-700">{money(summary.commission_refunds, currency)}</strong></span>
        <span>累计净收益 <strong className="ml-1 tabular-nums text-emerald-700">{money(summary.net_total, currency)}</strong></span>
      </div>

      <details className="rounded-xl border border-slate-200 bg-white px-5 py-3.5 text-xs leading-6 text-slate-600">
        <summary className="cursor-pointer font-bold text-slate-800">这些金额怎么算</summary>
        <ul className="mt-2 list-disc space-y-1 pl-4">
          <li><strong>可结算余额</strong>：已过结算等待期、还没放进结算批次的金额，等于销售收入减平台佣金和售后退款。</li>
          <li><strong>待释放</strong>：还在结算等待期内的金额；等待期内仍可能发生售后退款，到期后转为可结算。</li>
          <li><strong>结算批次中</strong>：已放进结算批次、等待平台打款的金额。</li>
          <li><strong>累计已打款</strong>：平台已登记打款的批次合计。</li>
        </ul>
        <p className="mt-2">每一笔都来自下方的资金流水，以平台账本为准。</p>
      </details>
    </section>
  );
}

interface PageSectionProps {
  readonly report: SettlementReport;
  readonly busy: boolean;
  readonly error: string;
  loadMore(): Promise<void>;
}

function MoreButton({ label, busy, onPress }: { label: string; busy: boolean; onPress: () => void }) {
  return (
    <button
      type="button"
      disabled={busy}
      aria-busy={busy}
      onClick={onPress}
      className="mt-3 flex h-10 w-full cursor-pointer items-center justify-center gap-2 rounded-xl bg-white text-xs font-extrabold text-slate-800 ring-1 ring-slate-200 transition active:scale-[0.99] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-600 focus-visible:ring-offset-2 disabled:cursor-not-allowed disabled:opacity-50"
    >
      {busy && <Loader2 size={14} aria-hidden="true" className="animate-spin" />}
      {busy ? "正在加载" : label}
    </button>
  );
}

export function SettlementBatchesSection({ report, busy, error, loadMore }: PageSectionProps) {
  return (
    <section aria-labelledby="settlement-batches-title" className="mt-5 rounded-xl border border-slate-200 bg-white p-5">
      <h2 id="settlement-batches-title" className="flex items-center gap-2 text-sm font-extrabold text-slate-900">
        <Landmark size={15} aria-hidden="true" className="text-slate-500" />
        结算批次
      </h2>
      <div className="mt-3">
        {report.batches.length === 0 ? (
          <p className="rounded-xl bg-slate-50 p-6 text-center text-xs text-slate-500">
            还没有结算记录。可结算余额会由平台定期放入结算批次并打款。
          </p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[540px] text-left text-xs">
              <thead className="border-b border-slate-100 text-slate-500">
                <tr>
                  <th className="py-2 font-semibold">批次编号</th>
                  <th className="py-2 font-semibold">状态</th>
                  <th className="py-2 font-semibold">打款时间 / 凭证</th>
                  <th className="py-2 text-right font-semibold">应付金额</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {report.batches.map(batch => (
                  <tr key={batch.id} className="hover:bg-slate-50/70">
                    <td className="py-3 font-bold text-slate-900">{batch.batch_no}</td>
                    <td className="py-3">
                      <span className={`inline-block rounded-full px-2.5 py-0.5 text-[11px] font-semibold ${batchTone[batch.status] ?? "bg-slate-100 text-slate-700"}`}>
                        {batchLabels[batch.status] ?? batch.status}
                      </span>
                    </td>
                    <td className="py-3 text-slate-500">
                      {batch.paid_at ? new Date(batch.paid_at).toLocaleString("zh-CN") : "—"}
                      {batch.payout_reference ? ` · ${batch.payout_reference}` : ""}
                    </td>
                    <td className="py-3 text-right text-sm font-black tabular-nums text-slate-950">
                      {money(batch.payable_amount, report.currency)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
      {error && <p role="alert" className="mt-3 rounded-xl bg-rose-50 p-3 text-xs text-rose-700">{error}</p>}
      {report.batch_next_cursor && <MoreButton label={error ? "重试加载批次" : "加载更多批次"} busy={busy} onPress={() => void loadMore()} />}
      <p role="status" aria-live="polite" aria-atomic="true" className="sr-only">
        {busy ? "正在加载更多结算批次" : error || (!report.batch_next_cursor ? "结算批次已全部加载" : "")}
      </p>
    </section>
  );
}

const ENTRY_FILTERS = [
  ["all", "全部流水"],
  ["sale", "销售收入"],
  ["commission", "平台佣金"],
  ["refund", "售后退款"],
  ["commission_refund", "佣金退回"],
  ["adjustment", "平台调整"],
] as const;

export function SettlementEntriesSection({ report, busy, error, loadMore }: PageSectionProps) {
  const [typeFilter, setTypeFilter] = useState<string>("all");
  const filtered = useMemo(
    () => (typeFilter === "all" ? report.entries : report.entries.filter(e => e.entry_type === typeFilter)),
    [report.entries, typeFilter],
  );

  return (
    <section aria-labelledby="settlement-entries-title" className="mt-5 rounded-xl border border-slate-200 bg-white p-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h2 id="settlement-entries-title" className="text-sm font-extrabold text-slate-900">资金流水</h2>
        <div className="flex flex-wrap items-center gap-2">
          <div role="tablist" aria-label="按流水类型筛选" className="flex flex-wrap gap-1">
            {ENTRY_FILTERS.map(([key, label]) => (
              <button
                key={key}
                type="button"
                role="tab"
                aria-selected={typeFilter === key}
                onClick={() => setTypeFilter(key)}
                className={`h-7 rounded-md px-2.5 text-[11px] font-semibold transition ${
                  typeFilter === key ? "bg-slate-900 text-white" : "bg-slate-100 text-slate-600 hover:bg-slate-200"
                }`}
              >
                {label}
              </button>
            ))}
          </div>
          {filtered.length > 0 && (
            <button
              type="button"
              onClick={() => downloadEntriesCsv(filtered, report.currency)}
              className="inline-flex h-7 items-center gap-1 rounded-md border border-slate-200 bg-white px-2.5 text-[11px] font-semibold text-slate-700 hover:bg-slate-50"
            >
              <Download size={12} aria-hidden="true" />
              导出 CSV
            </button>
          )}
        </div>
      </div>

      <div className="mt-3">
        {filtered.length === 0 ? (
          <p className="rounded-xl bg-slate-50 p-6 text-center text-xs text-slate-500">
            {report.entries.length === 0 ? "还没有资金流水。买家付款、平台扣佣和售后退款都会记在这里。" : "当前筛选下暂无对应流水记录。"}
          </p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[600px] text-left text-xs">
              <thead className="border-b border-slate-100 text-slate-500">
                <tr>
                  <th className="py-2 font-semibold">流水类型</th>
                  <th className="py-2 font-semibold">关联业务单号</th>
                  <th className="py-2 font-semibold">入账时间</th>
                  <th className="py-2 text-right font-semibold">金额</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {filtered.map(entry => {
                  const ref = readableSource(entry);
                  return (
                    <tr key={entry.id} className="hover:bg-slate-50/70">
                      <td className="py-3">
                        <span className={`inline-block rounded-full px-2.5 py-0.5 text-[11px] font-semibold ${entryTone[entry.entry_type] ?? "bg-slate-100 text-slate-700"}`}>
                          {entryLabels[entry.entry_type] ?? entry.entry_type}
                        </span>
                      </td>
                      <td className="py-3">
                        <p className="font-semibold text-slate-900">{ref.title}</p>
                        <p className="mt-0.5 text-[11px] text-slate-400 [overflow-wrap:anywhere]" title="流水来源编号">{ref.subtitle}</p>
                      </td>
                      <td className="py-3 tabular-nums text-slate-500">
                        {entry.created_at ? new Date(entry.created_at).toLocaleString("zh-CN") : "—"}
                      </td>
                      <td className={`py-3 text-right text-sm font-bold tabular-nums ${entry.amount < 0 ? "text-rose-700" : "text-emerald-700"}`}>
                        {money(entry.amount, report.currency)}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>
      {error && <p role="alert" className="mt-3 rounded-xl bg-rose-50 p-3 text-xs text-rose-700">{error}</p>}
      {report.entry_next_cursor && <MoreButton label={error ? "重试加载流水" : "加载更多流水"} busy={busy} onPress={() => void loadMore()} />}
      <p role="status" aria-live="polite" aria-atomic="true" className="sr-only">
        {busy ? "正在加载更多资金流水" : error || (!report.entry_next_cursor ? "资金流水已全部加载" : "")}
      </p>
    </section>
  );
}
