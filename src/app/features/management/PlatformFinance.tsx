import { useCallback, useEffect, useState } from "react";
import { useInRouterContext, useLocation, useNavigate } from "react-router";
import { ArrowLeft, Download, FileSpreadsheet, Plus, RefreshCw, Scale, Upload } from "lucide-react";

import { apiRequest } from "../../services/httpClient";
import { sendApiRequest } from "../../services/httpTransport";
import { getCurrentSession } from "../../services/identity";
import { RefundReviewPanel } from "../admin/RefundReviewPanel";
import { WechatpayRefundPanel } from "../admin/WechatpayRefundPanel";
import { FinanceOperationForm } from "./FinanceOperationForm";
import { managementLabel } from "./managementLabels";
import { useManagementPage } from "./useManagementPage";

interface Batch {
  id: string;
  store_id: string;
  store_name?: string | null;
  batch_no: string;
  status: string;
  payable_amount: number;
  currency: string;
  cutoff_at: string;
  payout_provider?: string;
  payout_reference?: string;
}

interface Statement {
  id: string;
  provider: string;
  filename: string;
  total_rows?: number;
  row_count?: number;
  matched_count: number;
  difference_count: number;
  created_at: string;
}

interface Difference {
  id: string;
  difference_type: string;
  provider_reference: string | null;
  internal_amount: number | null;
  provider_amount: number | null;
  difference_amount: number;
  internal_currency: string | null;
  provider_currency: string | null;
}

interface Adjustment {
  id: string;
  reconciliation_item_id: string;
  status: string;
  amount: number;
  reason: string;
  requested_by: string;
  batch_no?: string | null;
  difference_type?: string | null;
  difference_amount?: number | null;
}

interface StoreOption {
  id: string;
  name: string;
}

const button = "inline-flex h-8 items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 text-[13px] font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-40";
const primaryButton = "inline-flex h-8 items-center gap-1.5 rounded-lg bg-slate-900 px-3 text-[13px] font-semibold text-white hover:bg-slate-800 disabled:opacity-40";
const money = (value: unknown, currency = "CNY") => (value == null ? "无记录" : `${currency} ${Number(value).toFixed(2)}`);
const note = [{ name: "note", label: "处理说明（至少 4 个字符）", type: "textarea" as const }];

const STATUS_BADGE: Record<string, string> = {
  draft: "border-amber-200 bg-amber-50 text-amber-800",
  approved: "border-blue-200 bg-blue-50 text-blue-700",
  paid: "border-emerald-200 bg-emerald-50 text-emerald-700",
  failed: "border-rose-200 bg-rose-50 text-rose-700",
  pending: "border-amber-200 bg-amber-50 text-amber-800",
  rejected: "border-rose-200 bg-rose-50 text-rose-700",
};

async function downloadReconciliationCsv(importId?: string) {
  const session = await getCurrentSession();
  const token = session?.access_token ?? null;
  const response = importId
    ? await sendApiRequest(`/api/admin/settlement-reconciliations/export.csv?importId=${encodeURIComponent(importId)}`, { method: "GET" }, token)
    : await sendApiRequest("/api/admin/settlement-reconciliations/export.csv", { method: "GET" }, token);
  if (!response.ok) {
    throw new Error(`对账差异导出失败（HTTP ${response.status}）`);
  }
  const text = await response.text();
  const blob = new Blob([text.startsWith("\ufeff") ? text : `\ufeff${text}`], { type: "text/csv;charset=utf-8" });
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = importId ? `settlement-reconciliation-${importId.slice(0, 8)}.csv` : `settlement-reconciliation-all-${new Date().toISOString().slice(0, 10)}.csv`;
  link.click();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export type PlatformFinanceTab = "batches" | "statements" | "adjustments" | "alipay-refunds" | "wechatpay-refunds";

export function resolvePlatformFinanceTab(search: string): PlatformFinanceTab {
  const params = new URLSearchParams(search);
  const tab = params.get("tab")?.trim().toLowerCase() ?? "";
  const channel = params.get("channel")?.trim().toLowerCase() ?? "";
  if (tab === "wechatpay-refunds" || tab === "wechat-refunds") return "wechatpay-refunds";
  if (tab === "alipay-refunds") return "alipay-refunds";
  if (tab === "refunds") {
    return channel.includes("wechat") || channel === "wx" ? "wechatpay-refunds" : "alipay-refunds";
  }
  if (tab === "statements" || tab === "adjustments" || tab === "batches") return tab;
  return "batches";
}

interface PlatformFinanceProps {
  canManage: boolean;
  permissions?: readonly string[] | null;
}

export function PlatformFinance(props: PlatformFinanceProps) {
  const inRouter = useInRouterContext();
  return inRouter
    ? <PlatformFinanceInRouter {...props} />
    : <PlatformFinanceInner {...props} locationSearch={typeof window === "undefined" ? "" : window.location.search} />;
}

function PlatformFinanceInRouter(props: PlatformFinanceProps) {
  const location = useLocation();
  const navigate = useNavigate();
  const syncTab = useCallback((next: PlatformFinanceTab) => {
    const params = new URLSearchParams(location.search);
    if (next === "batches") params.delete("tab");
    else params.set("tab", next);
    params.delete("channel");
    const searchStr = params.toString();
    navigate({ pathname: location.pathname, search: searchStr ? `?${searchStr}` : "", hash: location.hash }, { replace: true });
  }, [location.hash, location.pathname, location.search, navigate]);
  return <PlatformFinanceInner {...props} locationSearch={location.search} onSyncTab={syncTab} />;
}

function PlatformFinanceInner({
  canManage,
  permissions,
  locationSearch,
  onSyncTab,
}: PlatformFinanceProps & { locationSearch: string; onSyncTab?: (next: PlatformFinanceTab) => void }) {
  const [tab, setTab] = useState<PlatformFinanceTab>(() => resolvePlatformFinanceTab(locationSearch));
  const [prevSearch, setPrevSearch] = useState(locationSearch);
  if (prevSearch !== locationSearch) {
    setPrevSearch(locationSearch);
    setTab(resolvePlatformFinanceTab(locationSearch));
  }

  const switchTab = (next: PlatformFinanceTab) => {
    setTab(next);
    if (onSyncTab) {
      onSyncTab(next);
    } else if (typeof window !== "undefined") {
      try {
        const url = new URL(window.location.href);
        if (next === "batches") url.searchParams.delete("tab");
        else url.searchParams.set("tab", next);
        url.searchParams.delete("channel");
        window.history.replaceState(null, "", `${url.pathname}${url.search}${url.hash}`);
      } catch { /* ignore history sync failure */ }
    }
  };

  return (
    <section data-console-layout="flush" className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-slate-200 bg-white p-3">
        <nav aria-label="财务功能" className="inline-flex flex-wrap gap-1 rounded-lg bg-slate-100 p-1">
          {([
            ["batches", "结算批次", FileSpreadsheet],
            ["statements", "账单对账", Upload],
            ["adjustments", "调账复核", Scale],
            ["alipay-refunds", "支付宝退款", RefreshCw],
            ["wechatpay-refunds", "微信退款", RefreshCw],
          ] as const).map(([id, label, Icon]) => (
            <button
              key={id}
              type="button"
              aria-pressed={tab === id}
              onClick={() => switchTab(id)}
              className={`inline-flex h-8 items-center gap-1.5 rounded-md px-3.5 text-[13px] transition ${tab === id ? "bg-slate-900 font-semibold text-white shadow-sm" : "font-medium text-slate-600 hover:text-slate-900"}`}
            >
              <Icon size={13} aria-hidden="true" />
              {label}
            </button>
          ))}
        </nav>
        <p className="text-xs text-slate-500">登记打款凭证不会自动发起银行转账；调账申请与复核须双人分离</p>
      </div>

      {tab === "batches" ? (
        <Batches canManage={canManage} />
      ) : tab === "statements" ? (
        <Statements canManage={canManage} />
      ) : tab === "adjustments" ? (
        <Adjustments canManage={canManage} />
      ) : tab === "alipay-refunds" ? (
        <RefundReviewPanel key="alipay" provider="alipay" permissions={permissions} />
      ) : (
        <WechatpayRefundPanel key="wechatpay" provider="wechatpay" permissions={permissions} />
      )}
    </section>
  );
}

function Batches({ canManage }: { canManage: boolean }) {
  const [status, setStatus] = useState("all");
  return (
    <div className="space-y-4">
      <BatchQueue key={status} status={status} onStatusChange={setStatus} canManage={canManage} />
    </div>
  );
}

function BatchQueue({ status, onStatusChange, canManage }: { status: string; onStatusChange: (next: string) => void; canManage: boolean }) {
  const state = useManagementPage<Batch>(`/api/admin/settlement-batches?status=${status}`);
  const [editing, setEditing] = useState<{ item: Batch; action: string } | null>(null);
  const [create, setCreate] = useState(false);
  const [stores, setStores] = useState<StoreOption[]>([]);

  useEffect(() => {
    if (!create || !canManage || stores.length > 0) return;
    let active = true;
    void apiRequest<{ items: StoreOption[] }>("/api/admin/store-options")
      .then(result => {
        if (active && Array.isArray(result.items)) setStores(result.items);
      })
      .catch(() => undefined);
    return () => {
      active = false;
    };
  }, [create, canManage, stores.length]);

  const saved = () => {
    setEditing(null);
    setCreate(false);
    state.refresh();
  };

  const items = state.page?.items ?? [];
  const draftCount = items.filter(b => b.status === "draft").length;
  const approvedCount = items.filter(b => b.status === "approved").length;
  const totalPayable = items.reduce((sum, b) => sum + Number(b.payable_amount ?? 0), 0);

  return (
    <div className="space-y-4">
      {items.length > 0 && (
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
          <div className="rounded-xl border border-slate-200 bg-white p-4">
            <p className="text-xs font-medium text-slate-500">本页批次数</p>
            <p className="mt-1 text-2xl font-bold tabular-nums text-slate-900">{items.length}</p>
          </div>
          <div className="rounded-xl border border-slate-200 bg-white p-4">
            <p className="text-xs font-medium text-slate-500">待审核批次</p>
            <p className={`mt-1 text-2xl font-bold tabular-nums ${draftCount > 0 ? "text-amber-600" : "text-slate-900"}`}>{draftCount}</p>
          </div>
          <div className="rounded-xl border border-slate-200 bg-white p-4">
            <p className="text-xs font-medium text-slate-500">已批准待打款</p>
            <p className={`mt-1 text-2xl font-bold tabular-nums ${approvedCount > 0 ? "text-blue-600" : "text-slate-900"}`}>{approvedCount}</p>
          </div>
          <div className="rounded-xl border border-slate-200 bg-white p-4">
            <p className="text-xs font-medium text-slate-500">本页应付金额汇总</p>
            <p className="mt-1 text-2xl font-bold tabular-nums text-slate-900">¥{totalPayable.toLocaleString("zh-CN", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</p>
          </div>
        </div>
      )}

      <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-slate-200 bg-white p-3">
        <div role="group" aria-label="批次状态" className="inline-flex flex-wrap gap-1 rounded-lg bg-slate-100 p-1">
          {([
            ["all", "全部"],
            ["draft", "待审核"],
            ["approved", "已批准"],
            ["paid", "已登记打款"],
            ["failed", "打款失败"],
          ] as const).map(([id, label]) => (
            <button
              key={id}
              type="button"
              aria-pressed={status === id}
              onClick={() => onStatusChange(id)}
              className={`h-8 rounded-md px-3 text-xs transition ${status === id ? "bg-slate-900 font-semibold text-white shadow-sm" : "font-medium text-slate-600 hover:text-slate-900"}`}
            >
              {label}
            </button>
          ))}
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <button type="button" className={button} onClick={state.refresh}>
            <RefreshCw size={13} aria-hidden="true" />
            刷新批次
          </button>
          {canManage && (
            <button type="button" className={primaryButton} onClick={() => setCreate(value => !value)}>
              <Plus size={13} aria-hidden="true" />
              创建结算批次
            </button>
          )}
        </div>
      </div>

      {create && (
        <FinanceOperationForm
          title="生成待审核批次"
          path="/api/admin/settlement-batches"
          warning="确认后将汇总该店铺截至所选时间的可结算流水，生成待审核结算批次；不会自动触发打款。"
          fields={[
            {
              name: "store_id",
              label: "店铺编号（可输入或从下拉列表中选择营业店铺）",
              placeholder: "选择营业店铺或粘贴店铺编号",
              options: stores.map(s => ({ value: s.id, label: `${s.name} (${s.id.slice(0, 8)})` })),
            },
            { name: "cutoff_at", label: "结算截止时间（本地时间）", type: "datetime-local" },
            { name: "currency", label: "币种", value: "CNY" },
          ]}
          payload={values => ({ store_id: values.get("store_id"), cutoff_at: new Date(String(values.get("cutoff_at"))).toISOString(), currency: values.get("currency") })}
          onSaved={saved}
          onCancel={() => setCreate(false)}
        />
      )}

      {state.error && <p role="alert" className="rounded-xl border border-rose-200 bg-rose-50 px-4 py-3 text-sm text-rose-700">{state.error}</p>}
      {!state.page && !state.error && <p role="status" className="rounded-xl border border-slate-200 bg-white px-5 py-12 text-center text-sm text-slate-500">正在读取结算批次…</p>}
      {state.page?.items.length === 0 && (
        <div className="rounded-xl border border-slate-200 bg-white px-5 py-14 text-center text-sm text-slate-500">当前没有结算批次。</div>
      )}

      {items.length > 0 && (
        <div className="overflow-hidden rounded-xl border border-slate-200 bg-white">
          <div className="overflow-x-auto">
            <table className="w-full min-w-[780px] text-left text-sm">
              <thead className="border-b border-slate-200 bg-slate-50 text-xs font-semibold text-slate-500">
                <tr>
                  <th className="px-4 py-2.5">批次号</th>
                  <th className="px-3 py-2.5">店铺</th>
                  <th className="px-3 py-2.5">状态</th>
                  <th className="px-3 py-2.5 text-right">应结算金额</th>
                  <th className="px-3 py-2.5">截止时间</th>
                  <th className="px-3 py-2.5">渠道凭证</th>
                  {canManage && <th className="px-4 py-2.5 text-right">操作</th>}
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {items.map(item => (
                  <tr key={item.id} className="hover:bg-slate-50/60">
                    <td className="px-4 py-3 font-mono text-xs font-bold text-slate-900">{item.batch_no}</td>
                    <td className="px-3 py-3 text-xs">
                      <p className="font-semibold text-slate-800">{item.store_name || item.store_id}</p>
                      {item.store_name && <p className="font-mono text-[11px] text-slate-400">{item.store_id.slice(0, 8)}</p>}
                    </td>
                    <td className="whitespace-nowrap px-3 py-3">
                      <span className={`inline-block rounded-md border px-2.5 py-0.5 text-xs font-semibold ${STATUS_BADGE[item.status] || "border-slate-200 bg-slate-100 text-slate-600"}`}>
                        {managementLabel(item.status)}
                      </span>
                    </td>
                    <td className="whitespace-nowrap px-3 py-3 text-right font-semibold tabular-nums text-slate-900">
                      {money(item.payable_amount, item.currency)}
                    </td>
                    <td className="whitespace-nowrap px-3 py-3 text-xs text-slate-600">{new Date(item.cutoff_at).toLocaleString("zh-CN")}</td>
                    <td className="max-w-[200px] truncate px-3 py-3 font-mono text-xs text-slate-500">
                      {item.payout_reference ? `${item.payout_provider || ""} / ${item.payout_reference}` : "--"}
                    </td>
                    {canManage && (
                      <td className="whitespace-nowrap px-4 py-3 text-right">
                        <div className="inline-flex gap-2">
                          {(item.status === "draft"
                            ? [["approve", "审核批次"], ["mark_failed", "标记失败"]]
                            : item.status === "approved"
                              ? [["mark_paid", "登记打款凭证"], ["mark_failed", "登记失败"]]
                              : []
                          ).map(([action, label]) => (
                            <button key={action} type="button" className={button} onClick={() => setEditing({ item, action: action! })}>
                              {label}
                            </button>
                          ))}
                        </div>
                      </td>
                    )}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {editing && (
        <FinanceOperationForm
          key={`${editing.item.id}:${editing.action}`}
          title={editing.action === "approve" ? "确认批准批次" : editing.action === "mark_paid" ? "确认登记已打款" : "确认登记失败"}
          path={`/api/admin/settlement-batches/${editing.item.id}/actions`}
          warning={
            editing.action === "mark_paid"
              ? "确认后会登记该批次的已打款凭证。登记打款凭证不会自动向银行发起转账，请先核实实际渠道回单。"
              : editing.action === "approve"
                ? `确认批准批次 ${editing.item.batch_no}（应付 ${money(editing.item.payable_amount, editing.item.currency)}）进入待打款状态。`
                : `确认将批次 ${editing.item.batch_no} 标记为失败并记录原因。`
          }
          fields={[
            ...note,
            ...(editing.action === "mark_paid"
              ? [
                  { name: "payout_provider", label: "实际打款渠道", placeholder: "如：银行转账 / 支付宝 / 微信支付" },
                  { name: "payout_reference", label: "实际渠道流水 / 凭证号", placeholder: "粘贴银行或渠道打款回单号" },
                ]
              : []),
          ]}
          payload={values => ({
            action: editing.action,
            note: values.get("note"),
            payout_provider: values.get("payout_provider"),
            payout_reference: values.get("payout_reference"),
          })}
          onSaved={saved}
          onCancel={() => setEditing(null)}
        />
      )}

      {state.page?.next_cursor && (
        <div className="text-center">
          <button type="button" className={button} disabled={state.busy} onClick={() => void state.more()}>加载更多批次</button>
        </div>
      )}
    </div>
  );
}

function Statements({ canManage }: { canManage: boolean }) {
  const state = useManagementPage<Statement>("/api/admin/settlement-reconciliations");
  const [selected, setSelected] = useState<Statement | null>(null);
  const [importing, setImporting] = useState(false);
  const [exportError, setExportError] = useState("");
  const [exporting, setExporting] = useState(false);

  const exportAll = async () => {
    setExporting(true);
    setExportError("");
    try {
      await downloadReconciliationCsv();
    } catch (e) {
      setExportError(e instanceof Error ? e.message : "导出对账差异表格失败");
    } finally {
      setExporting(false);
    }
  };

  if (selected) {
    return (
      <div className="space-y-4">
        <button type="button" className={button} onClick={() => setSelected(null)}>
          <ArrowLeft size={13} aria-hidden="true" />
          返回账单列表
        </button>
        <StatementItems key={selected.id} statement={selected} canManage={canManage} />
      </div>
    );
  }

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-slate-200 bg-white p-3">
        <div className="flex flex-wrap gap-2">
          <button type="button" className={button} onClick={state.refresh}>
            <RefreshCw size={13} aria-hidden="true" />
            刷新账单
          </button>
          <button type="button" className={button} disabled={exporting} onClick={() => void exportAll()}>
            <Download size={13} aria-hidden="true" />
            {exporting ? "正在导出…" : "导出全部差异表格"}
          </button>
        </div>
        {canManage && (
          <button type="button" className={primaryButton} onClick={() => setImporting(value => !value)}>
            <Upload size={13} aria-hidden="true" />
            导入渠道账单
          </button>
        )}
      </div>

      {exportError && <p role="alert" className="rounded-xl border border-rose-200 bg-rose-50 px-4 py-3 text-sm text-rose-700">{exportError}</p>}

      {importing && (
        <FinanceOperationForm
          title="导入并核对账单"
          path="/api/admin/settlement-reconciliations"
          warning="确认后将导入渠道对账明细并与平台结算记录自动逐笔比对差异。"
          fields={[
            { name: "provider", label: "渠道名称（如：银行转账、支付宝、微信支付）", placeholder: "bank / alipay / wechatpay" },
            { name: "filename", label: "账单文件名称", value: "statement.csv" },
            { name: "csv", label: "对账明细内容（每行按“批次号,渠道流水号,金额,币种,状态”填写）", type: "textarea" },
          ]}
          payload={values => ({ provider: values.get("provider"), filename: values.get("filename"), csv: values.get("csv") })}
          onSaved={() => {
            setImporting(false);
            state.refresh();
          }}
          onCancel={() => setImporting(false)}
        />
      )}

      {state.error && <p role="alert" className="rounded-xl border border-rose-200 bg-rose-50 px-4 py-3 text-sm text-rose-700">{state.error}</p>}
      {!state.page && !state.error && <p role="status" className="rounded-xl border border-slate-200 bg-white px-5 py-12 text-center text-sm text-slate-500">正在读取账单…</p>}
      {state.page?.items.length === 0 && <div className="rounded-xl border border-slate-200 bg-white px-5 py-14 text-center text-sm text-slate-500">尚未导入渠道账单。</div>}

      {(state.page?.items.length ?? 0) > 0 && (
        <div className="overflow-hidden rounded-xl border border-slate-200 bg-white">
          <table className="w-full text-left text-sm">
            <thead className="border-b border-slate-200 bg-slate-50 text-xs font-semibold text-slate-500">
              <tr>
                <th className="px-4 py-2.5">账单文件</th>
                <th className="px-3 py-2.5">渠道</th>
                <th className="px-3 py-2.5 text-right">总行数</th>
                <th className="px-3 py-2.5 text-right">已匹配</th>
                <th className="px-3 py-2.5 text-right">差异</th>
                <th className="px-3 py-2.5">导入时间</th>
                <th className="px-4 py-2.5 text-right">操作</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {state.page?.items.map(item => (
                <tr key={item.id} className="hover:bg-slate-50/60">
                  <td className="px-4 py-3 font-semibold text-slate-900">{item.filename}</td>
                  <td className="px-3 py-3 text-xs text-slate-600">{item.provider}</td>
                  <td className="px-3 py-3 text-right tabular-nums text-xs text-slate-600">{item.total_rows ?? item.row_count ?? 0}</td>
                  <td className="px-3 py-3 text-right tabular-nums text-xs font-semibold text-emerald-700">{item.matched_count}</td>
                  <td className="px-3 py-3 text-right tabular-nums text-xs font-semibold">
                    <span className={item.difference_count > 0 ? "text-rose-700" : "text-slate-500"}>{item.difference_count}</span>
                  </td>
                  <td className="whitespace-nowrap px-3 py-3 text-xs text-slate-500">{new Date(item.created_at).toLocaleString("zh-CN")}</td>
                  <td className="px-4 py-3 text-right">
                    <button type="button" className={button} onClick={() => setSelected(item)}>查看明细</button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {state.page?.next_cursor && (
        <div className="text-center">
          <button type="button" className={button} disabled={state.busy} onClick={() => void state.more()}>加载更多账单</button>
        </div>
      )}
    </div>
  );
}

function StatementItems({ statement, canManage }: { statement: Statement; canManage: boolean }) {
  const state = useManagementPage<Difference>(`/api/admin/settlement-reconciliations/${statement.id}/items`);
  const [selected, setSelected] = useState<string | null>(null);
  const [onlyDiff, setOnlyDiff] = useState(false);
  const [notice, setNotice] = useState("");
  const [exportError, setExportError] = useState("");
  const [exporting, setExporting] = useState(false);

  const exportOne = async () => {
    setExporting(true);
    setExportError("");
    try {
      await downloadReconciliationCsv(statement.id);
    } catch (e) {
      setExportError(e instanceof Error ? e.message : "导出对账明细表格失败");
    } finally {
      setExporting(false);
    }
  };

  const rows = (state.page?.items ?? []).filter(item => !onlyDiff || item.difference_type !== "matched");
  const activeItem = rows.find(item => item.id === selected) ?? null;

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-slate-200 bg-white p-4">
        <div>
          <h3 className="text-base font-bold text-slate-900">{statement.filename} · 对账明细</h3>
          <p className="mt-0.5 text-xs text-slate-500">
            渠道 {statement.provider} · 已匹配 {statement.matched_count} 条 · 差异 {statement.difference_count} 条
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <button type="button" aria-pressed={onlyDiff} onClick={() => setOnlyDiff(v => !v)} className={onlyDiff ? primaryButton : button}>
            {onlyDiff ? "仅看差异项" : "筛选差异项"}
          </button>
          <button type="button" className={button} disabled={exporting} onClick={() => void exportOne()}>
            <Download size={13} aria-hidden="true" />
            {exporting ? "正在导出…" : "导出本账单明细"}
          </button>
        </div>
      </div>

      {notice && <p role="status" className="rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm text-emerald-800">{notice}</p>}
      {(state.error || exportError) && <p role="alert" className="rounded-xl border border-rose-200 bg-rose-50 px-4 py-3 text-sm text-rose-700">{state.error || exportError}</p>}

      {rows.length > 0 && (
        <div className="overflow-hidden rounded-xl border border-slate-200 bg-white">
          <table className="w-full text-left text-sm">
            <thead className="border-b border-slate-200 bg-slate-50 text-xs font-semibold text-slate-500">
              <tr>
                <th className="px-4 py-2.5">渠道凭证</th>
                <th className="px-3 py-2.5">核对结果</th>
                <th className="px-3 py-2.5 text-right">平台金额</th>
                <th className="px-3 py-2.5 text-right">渠道金额</th>
                <th className="px-3 py-2.5 text-right">差额</th>
                {canManage && <th className="px-4 py-2.5 text-right">操作</th>}
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {rows.map(item => (
                <tr key={item.id} className="hover:bg-slate-50/60">
                  <td className="px-4 py-3 font-mono text-xs font-semibold text-slate-900">{item.provider_reference || "渠道记录缺失"}</td>
                  <td className="px-3 py-3 text-xs">
                    <span className={`inline-block rounded-md border px-2.5 py-0.5 font-semibold ${item.difference_type === "matched" ? "border-emerald-200 bg-emerald-50 text-emerald-700" : "border-amber-200 bg-amber-50 text-amber-800"}`}>
                      {managementLabel(item.difference_type)}
                    </span>
                  </td>
                  <td className="px-3 py-3 text-right tabular-nums text-xs text-slate-700">{money(item.internal_amount, item.internal_currency || "CNY")}</td>
                  <td className="px-3 py-3 text-right tabular-nums text-xs text-slate-700">{money(item.provider_amount, item.provider_currency || "CNY")}</td>
                  <td className="px-3 py-3 text-right tabular-nums text-xs font-bold text-slate-900">{Number(item.difference_amount).toFixed(2)}</td>
                  {canManage && (
                    <td className="px-4 py-3 text-right">
                      {item.difference_type !== "matched" ? (
                        <button type="button" className={button} onClick={() => setSelected(item.id)}>申请差异调账</button>
                      ) : (
                        <span className="text-xs text-slate-400">--</span>
                      )}
                    </td>
                  )}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {activeItem && (
        <FinanceOperationForm
          key={activeItem.id}
          title="提交调账申请"
          path="/api/admin/settlement-adjustments"
          warning="调账申请提交后不会直接生效，需由另一位具备财务管理权限的人员在「调账复核」页审批。"
          fields={[
            { name: "amount", label: "调账金额（可为负数；不能为 0）", type: "number", value: String(activeItem.difference_amount) },
            { name: "reason", label: "调账依据（至少 4 个字符）", type: "textarea" },
          ]}
          payload={values => ({ item_id: activeItem.id, amount: Number(values.get("amount")), reason: values.get("reason") })}
          onSaved={() => {
            setSelected(null);
            setNotice("调账申请已提交，请另一位有权限的人员在调账复核页处理。");
            state.refresh();
          }}
          onCancel={() => setSelected(null)}
        />
      )}

      {state.page?.next_cursor && (
        <div className="text-center">
          <button type="button" className={button} disabled={state.busy} onClick={() => void state.more()}>加载更多明细</button>
        </div>
      )}
    </div>
  );
}

function Adjustments({ canManage }: { canManage: boolean }) {
  const [status, setStatus] = useState("all");
  return <AdjustmentQueue key={status} status={status} onStatusChange={setStatus} canManage={canManage} />;
}

function AdjustmentQueue({ status, onStatusChange, canManage }: { status: string; onStatusChange: (next: string) => void; canManage: boolean }) {
  const state = useManagementPage<Adjustment>(`/api/admin/settlement-adjustments?status=${status}`);
  const [selected, setSelected] = useState<{ id: string; action: string } | null>(null);
  const items = state.page?.items ?? [];

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-slate-200 bg-white p-3">
        <div role="group" aria-label="调账状态" className="inline-flex flex-wrap gap-1 rounded-lg bg-slate-100 p-1">
          {([
            ["all", "全部"],
            ["pending", "待复核"],
            ["approved", "已批准"],
            ["rejected", "已驳回"],
          ] as const).map(([id, label]) => (
            <button
              key={id}
              type="button"
              aria-pressed={status === id}
              onClick={() => onStatusChange(id)}
              className={`h-8 rounded-md px-3 text-xs transition ${status === id ? "bg-slate-900 font-semibold text-white shadow-sm" : "font-medium text-slate-600 hover:text-slate-900"}`}
            >
              {label}
            </button>
          ))}
        </div>
        <button type="button" className={button} onClick={state.refresh}>
          <RefreshCw size={13} aria-hidden="true" />
          刷新调账
        </button>
      </div>

      {state.error && <p role="alert" className="rounded-xl border border-rose-200 bg-rose-50 px-4 py-3 text-sm text-rose-700">{state.error}</p>}
      {!state.page && !state.error && <p role="status" className="rounded-xl border border-slate-200 bg-white px-5 py-12 text-center text-sm text-slate-500">正在读取调账…</p>}
      {state.page?.items.length === 0 && <div className="rounded-xl border border-slate-200 bg-white px-5 py-14 text-center text-sm text-slate-500">当前没有调账申请。</div>}

      {items.length > 0 && (
        <div className="overflow-hidden rounded-xl border border-slate-200 bg-white">
          <table className="w-full text-left text-sm">
            <thead className="border-b border-slate-200 bg-slate-50 text-xs font-semibold text-slate-500">
              <tr>
                <th className="px-4 py-2.5">状态</th>
                <th className="px-3 py-2.5 text-right">调整金额</th>
                <th className="px-3 py-2.5">关联差异 / 批次</th>
                <th className="px-3 py-2.5">调账原因</th>
                <th className="px-3 py-2.5">申请人</th>
                {canManage && <th className="px-4 py-2.5 text-right">操作</th>}
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {items.map(item => (
                <tr key={item.id} className="hover:bg-slate-50/60">
                  <td className="whitespace-nowrap px-4 py-3">
                    <span className={`inline-block rounded-md border px-2.5 py-0.5 text-xs font-semibold ${STATUS_BADGE[item.status] || "border-slate-200 bg-slate-100 text-slate-600"}`}>
                      {managementLabel(item.status)}
                    </span>
                  </td>
                  <td className="whitespace-nowrap px-3 py-3 text-right font-semibold tabular-nums text-slate-900">
                    {Number(item.amount).toFixed(2)}
                  </td>
                  <td className="px-3 py-3 text-xs text-slate-600">
                    {item.batch_no ? <span className="font-mono font-semibold text-slate-800">{item.batch_no}</span> : <span className="font-mono text-slate-400">{item.reconciliation_item_id.slice(0, 8)}</span>}
                    {item.difference_type && <span className="ml-1.5 text-slate-500">· {managementLabel(item.difference_type)}</span>}
                  </td>
                  <td className="max-w-[260px] px-3 py-3 text-xs text-slate-700">{item.reason}</td>
                  <td className="px-3 py-3 font-mono text-xs text-slate-500">{item.requested_by.slice(0, 8)}</td>
                  {canManage && (
                    <td className="whitespace-nowrap px-4 py-3 text-right">
                      {item.status === "pending" ? (
                        <div className="inline-flex gap-2">
                          <button type="button" className={primaryButton} onClick={() => setSelected({ id: item.id, action: "approve" })}>批准调账</button>
                          <button type="button" className={button} onClick={() => setSelected({ id: item.id, action: "reject" })}>驳回申请</button>
                        </div>
                      ) : (
                        <span className="text-xs text-slate-400">--</span>
                      )}
                    </td>
                  )}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {selected && (
        <FinanceOperationForm
          key={`${selected.id}:${selected.action}`}
          title={selected.action === "approve" ? "确认批准调账" : "确认驳回调账"}
          path={`/api/admin/settlement-adjustments/${selected.id}/actions`}
          warning={selected.action === "approve" ? "批准后调账金额将记入结算账本，申请人本人不能自审。" : "驳回后该调账申请将关闭，不会影响结算账本。"}
          fields={note}
          payload={values => ({ action: selected.action, note: values.get("note") })}
          onSaved={() => {
            setSelected(null);
            state.refresh();
          }}
          onCancel={() => setSelected(null)}
        />
      )}

      {state.page?.next_cursor && (
        <div className="text-center">
          <button type="button" className={button} disabled={state.busy} onClick={() => void state.more()}>加载更多调账</button>
        </div>
      )}
    </div>
  );
}

