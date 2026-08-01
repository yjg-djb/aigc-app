import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  ArrowRight,
  Banknote,
  CheckCircle2,
  ChevronLeft,
  CircleAlert,
  Download,
  FileSearch,
  FileUp,
  Landmark,
  Loader2,
  RefreshCw,
  Scale,
  ShieldCheck,
  XCircle,
} from "lucide-react";
import {
  createAdminSettlementAdjustment,
  createAdminSettlementBatch,
  downloadAdminSettlementReconciliationCsv,
  importAdminSettlementReconciliation,
  listAdminSettlementAdjustments,
  listAdminSettlementBatches,
  listAdminSettlementReconciliations,
  listStoreApplications,
  updateAdminSettlementAdjustment,
  updateAdminSettlementBatch,
  type ApiSettlementAdjustment,
  type ApiSettlementReconciliation,
  type ApiSettlementReconciliationItem,
  type ApiStoreSettlementBatch,
  type MerchantStore,
  type ReconciliationDifferenceType,
} from "../services/api";
import { describeApiError, formatApiErrorMessage } from "../services/api/errors";
import { useAsyncLoad } from "../hooks/useAsyncLoad";
import { isPresentationDemoMode } from "../utils/runtimeMode";

type FinanceTab = "overview" | "batches" | "reconciliation" | "adjustments";

const DEMO_BATCHES: ApiStoreSettlementBatch[] = [
  { id:"d-b1", batch_no:"ST202607290018", store_id:"d-store", currency:"CNY", period_start:"2026-07-20T00:00:00.000Z", period_end:"2026-07-27T00:00:00.000Z", cutoff_at:"2026-07-28T00:00:00.000Z", entry_count:18, payable_amount:12860, status:"processing", payout_provider:"alipay", version:3, created_at:"2026-07-28T03:10:00.000Z", updated_at:"2026-07-29T01:15:00.000Z" },
  { id:"d-b2", batch_no:"ST202607290022", store_id:"d-store-2", currency:"CNY", period_start:"2026-07-21T00:00:00.000Z", period_end:"2026-07-28T00:00:00.000Z", cutoff_at:"2026-07-28T08:00:00.000Z", entry_count:9, payable_amount:6384.50, status:"pending_approval", version:1, created_at:"2026-07-29T02:20:00.000Z", updated_at:"2026-07-29T02:20:00.000Z" },
  { id:"d-b3", batch_no:"ST202607280009", store_id:"d-store-3", currency:"CNY", period_start:"2026-07-18T00:00:00.000Z", period_end:"2026-07-25T00:00:00.000Z", cutoff_at:"2026-07-26T00:00:00.000Z", entry_count:26, payable_amount:21306, status:"paid", payout_provider:"stripe", payout_reference:"po_demo_873892", paid_at:"2026-07-28T09:30:00.000Z", version:4, created_at:"2026-07-26T02:00:00.000Z", updated_at:"2026-07-28T09:30:00.000Z" },
];

const DEMO_ITEMS: ApiSettlementReconciliationItem[] = [
  { id:"d-i1", import_id:"d-r1", settlement_batch_id:"d-b3", source_row:2, provider_reference:"po_demo_873892", provider_amount:21306, internal_amount:21306, difference_amount:0, currency:"CNY", provider_status:"paid", internal_status:"paid", difference_type:"matched", provider_paid_at:"2026-07-28T09:30:00.000Z", raw_payload:{}, created_at:"2026-07-29T03:00:00.000Z", store_settlement_batches:{ ...DEMO_BATCHES[2] } },
  { id:"d-i2", import_id:"d-r1", settlement_batch_id:"d-b1", source_row:3, provider_reference:"po_demo_450218", provider_amount:12660, internal_amount:12860, difference_amount:200, currency:"CNY", provider_status:"paid", internal_status:"processing", difference_type:"amount_mismatch", provider_paid_at:"2026-07-29T01:15:00.000Z", raw_payload:{}, created_at:"2026-07-29T03:00:00.000Z", store_settlement_batches:{ ...DEMO_BATCHES[0] } },
  { id:"d-i3", import_id:"d-r1", source_row:4, provider_reference:"po_external_0091", provider_amount:1880, difference_amount:-1880, currency:"CNY", provider_status:"paid", difference_type:"missing_internal", provider_paid_at:"2026-07-29T01:18:00.000Z", raw_payload:{}, created_at:"2026-07-29T03:00:00.000Z" },
];

const DEMO_IMPORTS: ApiSettlementReconciliation[] = [{
  id:"d-r1", import_no:"RC202607290300", provider:"alipay", source_filename:"alipay-20260729.csv", file_sha256:"demo", currency:"CNY",
  period_start:"2026-07-28T09:30:00.000Z", period_end:"2026-07-29T01:18:00.000Z", row_count:3, matched_count:1, difference_count:2,
  status:"completed", imported_by:"d-admin-1", created_at:"2026-07-29T03:00:00.000Z", completed_at:"2026-07-29T03:00:01.000Z", settlement_reconciliation_items:DEMO_ITEMS,
}];

const DEMO_ADJUSTMENTS: ApiSettlementAdjustment[] = [{
  id:"d-a1", adjustment_no:"AD202607290318", reconciliation_item_id:"d-i2", store_id:"d-store", amount:200, currency:"CNY",
  reason:"渠道手续费误扣，补入下期结算", status:"pending_approval", requested_by:"d-admin-1", created_at:"2026-07-29T03:18:00.000Z", settlement_reconciliation_items:DEMO_ITEMS[1],
}];

const DEMO_STORES: MerchantStore[] = [
  { id:"d-store", name:"IDO LAB 城市机能店", slug:"ido-lab", store_type:"merchant", status:"active" },
  { id:"d-store-2", name:"Aurora Jewelry", slug:"aurora", store_type:"brand", status:"active" },
];

const BATCH_STATUS = {
  pending_approval:{ label:"待审批", tone:"bg-amber-50 text-amber-700" },
  approved:{ label:"待打款", tone:"bg-indigo-50 text-indigo-700" },
  processing:{ label:"打款中", tone:"bg-cyan-50 text-cyan-700" },
  paid:{ label:"已打款", tone:"bg-emerald-50 text-emerald-700" },
  failed:{ label:"打款失败", tone:"bg-rose-50 text-rose-700" },
} as const;

const DIFFERENCE_META: Record<ReconciliationDifferenceType, { label: string; tone: string }> = {
  matched:{ label:"一致", tone:"bg-emerald-50 text-emerald-700" },
  missing_internal:{ label:"平台缺失", tone:"bg-rose-50 text-rose-700" },
  missing_provider:{ label:"渠道缺失", tone:"bg-rose-50 text-rose-700" },
  amount_mismatch:{ label:"金额差异", tone:"bg-amber-50 text-amber-700" },
  currency_mismatch:{ label:"币种差异", tone:"bg-violet-50 text-violet-700" },
  status_mismatch:{ label:"状态差异", tone:"bg-cyan-50 text-cyan-700" },
};

function money(value?: number | null, currency = "CNY") {
  return new Intl.NumberFormat("zh-CN", { style:"currency", currency, maximumFractionDigits:2 }).format(Number(value || 0));
}

function shortDate(value?: string | null) {
  if (!value) return "--";
  return new Intl.DateTimeFormat("zh-CN", { month:"2-digit", day:"2-digit", hour:"2-digit", minute:"2-digit" }).format(new Date(value));
}

function downloadText(filename: string, text: string) {
  const url = URL.createObjectURL(new Blob([text], { type:"text/csv;charset=utf-8" }));
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = filename;
  anchor.click();
  URL.revokeObjectURL(url);
}

export function PlatformFinancePage({ onBack }: { onBack: () => void }) {
  const demo = isPresentationDemoMode();
  useEffect(() => {
    if (!demo) return;
    const url = new URL(window.location.href);
    if (url.searchParams.get("platform") === "1") return;
    url.searchParams.set("platform", "1");
    window.history.replaceState(window.history.state, "", url);
  }, [demo]);
  const [tab, setTab] = useState<FinanceTab>("overview");
  const [batches, setBatches] = useState<ApiStoreSettlementBatch[]>(demo ? DEMO_BATCHES : []);
  const [imports, setImports] = useState<ApiSettlementReconciliation[]>(demo ? DEMO_IMPORTS : []);
  const [adjustments, setAdjustments] = useState<ApiSettlementAdjustment[]>(demo ? DEMO_ADJUSTMENTS : []);
  const [stores, setStores] = useState<MerchantStore[]>(demo ? DEMO_STORES : []);
  const [loading, setLoading] = useState(!demo);
  const [loadError, setLoadError] = useState("");
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState("");
  const [selectedBatch, setSelectedBatch] = useState<ApiStoreSettlementBatch | null>(null);
  const [selectedDifference, setSelectedDifference] = useState<ApiSettlementReconciliationItem | null>(null);
  const [createOpen, setCreateOpen] = useState(false);
  const [storeId, setStoreId] = useState(DEMO_STORES[0].id);
  const [cutoffAt, setCutoffAt] = useState(() => new Date(Date.now() - 60_000).toISOString().slice(0, 16));
  const [provider, setProvider] = useState("alipay");
  const [payoutReference, setPayoutReference] = useState("");
  const [note, setNote] = useState("");
  const fileInput = useRef<HTMLInputElement>(null);

  const load = useCallback(async () => {
    if (demo) return;
    setLoading(true); setLoadError("");
    try {
      const [nextBatches, nextImports, nextAdjustments, nextStores] = await Promise.all([
        listAdminSettlementBatches(), listAdminSettlementReconciliations(), listAdminSettlementAdjustments(), listStoreApplications("active"),
      ]);
      setBatches(nextBatches); setImports(nextImports); setAdjustments(nextAdjustments);
      setStores(nextStores.filter(store => store.status === "active").map(store => ({ ...store, status:"active" as const })));
      setStoreId(current => current || nextStores[0]?.id || "");
    } catch (error) {
      setLoadError(formatApiErrorMessage(describeApiError(error, "平台财务数据读取失败")));
    } finally { setLoading(false); }
  }, [demo]);
  useAsyncLoad(load);

  const differences = useMemo(() => imports.flatMap(item => item.settlement_reconciliation_items || []).filter(item => item.difference_type !== "matched"), [imports]);
  const matchedCount = imports.reduce((sum, item) => sum + item.matched_count, 0);
  const differenceCount = imports.reduce((sum, item) => sum + item.difference_count, 0);
  const pendingBatchAmount = batches.filter(item => item.status !== "paid").reduce((sum, item) => sum + Number(item.payable_amount), 0);
  const pendingAdjustments = adjustments.filter(item => item.status === "pending_approval").length;

  const refresh = async () => { if (!demo) await load(); };

  const createBatch = async () => {
    if (!storeId || busy) return;
    setBusy(true); setNotice("");
    try {
      const created = demo
        ? { ...DEMO_BATCHES[1], id:`demo-${Date.now()}`, batch_no:`ST${Date.now()}`, store_id:storeId, cutoff_at:new Date(cutoffAt).toISOString(), created_at:new Date().toISOString(), updated_at:new Date().toISOString() }
        : await createAdminSettlementBatch({ storeId, cutoffAt:new Date(cutoffAt).toISOString(), currency:"CNY", idempotencyKey:crypto.randomUUID() });
      setBatches(current => [created, ...current]); setCreateOpen(false); setNotice("结算批次已生成，等待另一位管理员审批");
    } catch (error) { setNotice(formatApiErrorMessage(describeApiError(error, "结算批次创建失败"))); }
    finally { setBusy(false); }
  };

  const runBatchAction = async (action: "approve" | "start_payout" | "mark_paid" | "fail" | "retry") => {
    if (!selectedBatch || busy) return;
    if (["approve", "mark_paid"].includes(action) && !window.confirm(action === "approve" ? "确认已由另一位管理员复核该批次？" : "确认渠道打款凭证无误并标记为已打款？")) return;
    setBusy(true); setNotice("");
    try {
      const nextStatus = action === "approve" ? "approved" : action === "start_payout" || action === "retry" ? "processing" : action === "mark_paid" ? "paid" : "failed";
      const updated = demo
        ? { ...selectedBatch, status:nextStatus, payout_provider:action === "mark_paid" ? provider : selectedBatch.payout_provider, payout_reference:action === "mark_paid" ? payoutReference : selectedBatch.payout_reference, failure_message:action === "fail" ? note : null, paid_at:action === "mark_paid" ? new Date().toISOString() : selectedBatch.paid_at, updated_at:new Date().toISOString() } as ApiStoreSettlementBatch
        : await updateAdminSettlementBatch(selectedBatch.id, { action, note, payoutProvider:provider, payoutReference, idempotencyKey:crypto.randomUUID() });
      setBatches(current => current.map(item => item.id === updated.id ? updated : item)); setSelectedBatch(updated); setNotice("批次状态已更新并写入审计记录"); setNote("");
    } catch (error) { setNotice(formatApiErrorMessage(describeApiError(error, "批次处理失败"))); }
    finally { setBusy(false); }
  };

  const importCsv = async (file: File) => {
    setBusy(true); setNotice("");
    try {
      const csv = await file.text();
      const imported = demo
        ? { ...DEMO_IMPORTS[0], id:`demo-import-${Date.now()}`, import_no:`RC${Date.now()}`, provider, source_filename:file.name, row_count:Math.max(0, csv.trim().split(/\r?\n/u).length - 1), created_at:new Date().toISOString(), completed_at:new Date().toISOString(), settlement_reconciliation_items:[] }
        : await importAdminSettlementReconciliation({ provider, filename:file.name, csv, idempotencyKey:crypto.randomUUID() });
      setImports(current => [imported, ...current]); setNotice(`账单 ${file.name} 已导入，发现 ${imported.difference_count} 条差异`);
    } catch (error) { setNotice(formatApiErrorMessage(describeApiError(error, "渠道账单导入失败"))); }
    finally { setBusy(false); if (fileInput.current) fileInput.current.value = ""; }
  };

  const exportCsv = async () => {
    setBusy(true); setNotice("");
    try {
      if (demo) {
        const header = "\uFEFF渠道流水号,平台结算批次,渠道金额,平台金额,差异金额,币种,差异类型\r\n";
        const body = imports.flatMap(item => item.settlement_reconciliation_items).map(item => [item.provider_reference, item.store_settlement_batches?.batch_no || "", item.provider_amount ?? "", item.internal_amount ?? "", item.difference_amount, item.currency, item.difference_type].join(",")).join("\r\n");
        downloadText("settlement-reconciliation-demo.csv", `${header}${body}`);
      } else {
        const result = await downloadAdminSettlementReconciliationCsv();
        downloadText(result.filename || "settlement-reconciliation.csv", result.text);
      }
      setNotice("对账差异 CSV 已导出");
    } catch (error) { setNotice(formatApiErrorMessage(describeApiError(error, "对账结果导出失败"))); }
    finally { setBusy(false); }
  };

  const requestAdjustment = async () => {
    if (!selectedDifference || note.trim().length < 4 || busy) return;
    setBusy(true); setNotice("");
    try {
      const created = demo
        ? { ...DEMO_ADJUSTMENTS[0], id:`demo-adjust-${Date.now()}`, adjustment_no:`AD${Date.now()}`, reconciliation_item_id:selectedDifference.id, amount:selectedDifference.difference_amount, reason:note.trim(), created_at:new Date().toISOString(), settlement_reconciliation_items:selectedDifference }
        : await createAdminSettlementAdjustment({ itemId:selectedDifference.id, amount:selectedDifference.difference_amount, reason:note.trim(), idempotencyKey:crypto.randomUUID() });
      setAdjustments(current => [created, ...current]); setSelectedDifference(null); setNote(""); setTab("adjustments"); setNotice("调账申请已提交，需另一位管理员复核后才会进入商家账本");
    } catch (error) { setNotice(formatApiErrorMessage(describeApiError(error, "调账申请提交失败"))); }
    finally { setBusy(false); }
  };

  const reviewAdjustment = async (item: ApiSettlementAdjustment, action: "approve" | "reject") => {
    if (note.trim().length < 4 || busy) return;
    setBusy(true); setNotice("");
    try {
      const updated = demo
        ? { ...item, status:action === "approve" ? "applied" : "rejected", review_note:note.trim(), reviewed_at:new Date().toISOString(), applied_at:action === "approve" ? new Date().toISOString() : null } as ApiSettlementAdjustment
        : await updateAdminSettlementAdjustment(item.id, { action, note:note.trim(), idempotencyKey:crypto.randomUUID() });
      setAdjustments(current => current.map(row => row.id === item.id ? updated : row)); setNote(""); setNotice(action === "approve" ? "复核通过，调账已写入不可修改的商家结算账本" : "调账申请已驳回并保留审计记录");
    } catch (error) { setNotice(formatApiErrorMessage(describeApiError(error, "调账复核失败"))); }
    finally { setBusy(false); }
  };

  const tabs: Array<{ id: FinanceTab; label: string }> = [{ id:"overview", label:"总览" }, { id:"batches", label:"批次" }, { id:"reconciliation", label:"对账" }, { id:"adjustments", label:"调账" }];

  return (
    <div className="flex h-full flex-col overflow-hidden bg-[#F7F8FB]" data-testid="platform-finance-page">
      <header className="flex flex-shrink-0 items-center justify-between px-5 pb-3 pt-11">
        <button onClick={selectedBatch ? () => setSelectedBatch(null) : onBack} className="flex h-10 w-10 items-center justify-center rounded-full bg-white ring-1 ring-slate-200" aria-label={selectedBatch ? "返回结算批次" : "返回市场"}><ChevronLeft size={18} /></button>
        <div className="text-center"><h1 className="text-[18px] font-extrabold text-slate-950">平台财务运营</h1><p className="text-[10px] text-slate-400">结算 · 对账 · 双人复核</p></div>
        <button type="button" onClick={() => void refresh()} className="flex h-10 w-10 items-center justify-center rounded-full bg-indigo-50 text-indigo-700" aria-label="刷新财务数据"><RefreshCw size={16} className={loading ? "animate-spin" : ""} /></button>
      </header>

      <nav className="mx-5 mb-3 grid flex-shrink-0 grid-cols-4 rounded-[16px] bg-slate-100 p-1" aria-label="平台财务模块">
        {tabs.map(item => <button key={item.id} onClick={() => { setTab(item.id); setSelectedBatch(null); }} className={`h-9 rounded-[12px] text-[11px] font-extrabold ${tab === item.id ? "bg-white text-slate-950 shadow-sm" : "text-slate-500"}`}>{item.label}{item.id === "adjustments" && pendingAdjustments > 0 ? ` ${pendingAdjustments}` : ""}</button>)}
      </nav>

      <main className="min-h-0 flex-1 overflow-y-auto px-5 pb-8 scrollbar-hide">
        {loading ? <div className="flex items-center justify-center gap-2 py-24 text-[12px] font-bold text-slate-400"><Loader2 size={17} className="animate-spin" />正在读取平台财务数据</div> : loadError ? <div role="alert" className="rounded-[22px] bg-white px-5 py-12 text-center ring-1 ring-rose-100"><p className="text-[12px] font-bold text-rose-700">{loadError}</p><button onClick={() => void load()} className="mt-4 h-10 rounded-[12px] bg-slate-950 px-5 text-[11px] font-extrabold text-white">重新加载</button></div> : (
          <>
            {tab === "overview" && <div className="space-y-3">
              <section className="rounded-[22px] bg-slate-950 p-5 text-white"><div className="flex items-start justify-between"><div><p className="text-[10px] font-bold text-white/50">待处理结算总额</p><p className="mt-2 text-[28px] font-extrabold tracking-tight">{money(pendingBatchAmount)}</p></div><Landmark size={21} className="text-cyan-300" /></div><p className="mt-3 text-[10px] text-white/55">所有动作均保留操作者、幂等键和渠道凭证</p></section>
              <div className="grid grid-cols-3 gap-2">{[
                ["待审批批次", batches.filter(item => item.status === "pending_approval").length, "batches"],
                ["对账差异", differenceCount, "reconciliation"],
                ["待复核调账", pendingAdjustments, "adjustments"],
              ].map(([label, value, next]) => <button key={String(label)} onClick={() => setTab(next as FinanceTab)} className="rounded-[18px] bg-white p-3 text-left ring-1 ring-slate-100"><strong className="text-[19px] text-slate-950">{value}</strong><span className="mt-1 block text-[9px] font-bold text-slate-400">{label}</span></button>)}</div>
              <section className="rounded-[22px] bg-white p-4 ring-1 ring-slate-100"><div className="flex items-center justify-between"><div><h2 className="text-[14px] font-extrabold text-slate-900">本期对账质量</h2><p className="mt-1 text-[10px] text-slate-400">渠道账单与平台打款批次逐笔匹配</p></div><Scale size={18} className="text-indigo-600" /></div><div className="mt-4 grid grid-cols-2 gap-2"><div className="rounded-[14px] bg-emerald-50 p-3"><strong className="text-[18px] text-emerald-700">{matchedCount}</strong><p className="text-[9px] font-bold text-emerald-700">一致流水</p></div><div className="rounded-[14px] bg-amber-50 p-3"><strong className="text-[18px] text-amber-700">{differenceCount}</strong><p className="text-[9px] font-bold text-amber-700">需人工核验</p></div></div></section>
              <section className="space-y-2">{([
                ["处理结算批次", "创建、审批、打款与失败重试", "batches", Banknote],
                ["导入渠道账单", "自动识别金额、状态与缺失流水", "reconciliation", FileSearch],
                ["复核差异调账", "申请人与复核人必须分离", "adjustments", ShieldCheck],
              ] as const).map(([title, desc, next, Icon]) => <button key={String(title)} onClick={() => setTab(next)} className="flex w-full items-center gap-3 rounded-[18px] bg-white p-4 text-left ring-1 ring-slate-100"><span className="flex h-10 w-10 items-center justify-center rounded-[13px] bg-slate-100 text-slate-700"><Icon size={17} /></span><span className="min-w-0 flex-1"><strong className="block text-[12px] text-slate-900">{title}</strong><span className="mt-0.5 block text-[9px] text-slate-400">{desc}</span></span><ArrowRight size={15} className="text-slate-300" /></button>)}</section>
            </div>}

            {tab === "batches" && <div className="space-y-3">
              {!selectedBatch && <><button onClick={() => setCreateOpen(value => !value)} className="flex h-11 w-full items-center justify-center gap-2 rounded-[14px] bg-slate-950 text-[11px] font-extrabold text-white"><Banknote size={15} />生成结算批次</button>
                {createOpen && <section className="rounded-[20px] bg-white p-4 ring-1 ring-slate-100"><label className="text-[10px] font-bold text-slate-600">结算店铺<select value={storeId} onChange={event => setStoreId(event.target.value)} className="mt-1 h-10 w-full rounded-[12px] bg-slate-50 px-3 text-[11px] outline-none ring-1 ring-slate-200">{stores.map(store => <option key={store.id} value={store.id}>{store.name}</option>)}</select></label><label className="mt-3 block text-[10px] font-bold text-slate-600">结算截止时间<input type="datetime-local" value={cutoffAt} onChange={event => setCutoffAt(event.target.value)} className="mt-1 h-10 w-full rounded-[12px] bg-slate-50 px-3 text-[11px] outline-none ring-1 ring-slate-200" /></label><p className="mt-3 text-[9px] leading-4 text-slate-400">只冻结截止时间前已可结算且未进入其他批次的流水。</p><button disabled={busy || !storeId} onClick={() => void createBatch()} className="mt-3 h-10 w-full rounded-[12px] bg-indigo-600 text-[11px] font-extrabold text-white disabled:opacity-35">确认生成</button></section>}
                {batches.map(item => <button key={item.id} onClick={() => { setSelectedBatch(item); setProvider(item.payout_provider || "alipay"); setPayoutReference(item.payout_reference || ""); setNote(""); }} className="w-full rounded-[20px] bg-white p-4 text-left ring-1 ring-slate-100"><div className="flex items-start justify-between gap-3"><div><strong className="text-[12px] text-slate-900">{item.batch_no}</strong><p className="mt-1 text-[9px] text-slate-400">{item.entry_count} 条流水 · {shortDate(item.created_at)}</p></div><span className={`rounded-full px-2 py-1 text-[9px] font-extrabold ${BATCH_STATUS[item.status].tone}`}>{BATCH_STATUS[item.status].label}</span></div><div className="mt-3 flex items-end justify-between"><span className="text-[9px] text-slate-400">截止 {shortDate(item.cutoff_at)}</span><strong className="text-[16px] text-slate-950">{money(item.payable_amount, item.currency)}</strong></div></button>)}</>}
              {selectedBatch && <><section className="rounded-[22px] bg-slate-950 p-5 text-white"><div className="flex items-start justify-between"><div><p className="text-[10px] text-white/50">{selectedBatch.batch_no}</p><p className="mt-2 text-[25px] font-extrabold">{money(selectedBatch.payable_amount, selectedBatch.currency)}</p></div><span className="rounded-full bg-white/10 px-2.5 py-1 text-[10px] font-extrabold">{BATCH_STATUS[selectedBatch.status].label}</span></div><p className="mt-3 text-[10px] text-white/55">{selectedBatch.entry_count} 条不可变结算流水 · 版本 {selectedBatch.version}</p></section>
                {selectedBatch.status === "processing" && <section className="rounded-[20px] bg-white p-4 ring-1 ring-slate-100"><label className="text-[10px] font-bold text-slate-600">打款渠道<select value={provider} onChange={event => setProvider(event.target.value)} className="mt-1 h-10 w-full rounded-[12px] bg-slate-50 px-3 text-[11px] outline-none ring-1 ring-slate-200"><option value="alipay">支付宝</option><option value="wechat_pay">微信支付</option><option value="stripe">Stripe</option><option value="manual_bank">银行转账</option></select></label><label className="mt-3 block text-[10px] font-bold text-slate-600">渠道打款流水<input value={payoutReference} onChange={event => setPayoutReference(event.target.value)} placeholder="至少 6 位，作为对账主键" className="mt-1 h-10 w-full rounded-[12px] bg-slate-50 px-3 text-[11px] outline-none ring-1 ring-slate-200" /></label></section>}
                {selectedBatch.status === "processing" && <textarea value={note} onChange={event => setNote(event.target.value)} placeholder="打款失败时填写失败原因" className="h-20 w-full resize-none rounded-[14px] bg-white p-3 text-[11px] outline-none ring-1 ring-slate-200" />}
                {selectedBatch.status === "pending_approval" && <button disabled={busy} onClick={() => void runBatchAction("approve")} className="h-11 w-full rounded-[14px] bg-indigo-600 text-[11px] font-extrabold text-white disabled:opacity-35">另一管理员复核通过</button>}
                {selectedBatch.status === "approved" && <button disabled={busy} onClick={() => void runBatchAction("start_payout")} className="h-11 w-full rounded-[14px] bg-slate-950 text-[11px] font-extrabold text-white disabled:opacity-35">发起渠道打款</button>}
                {selectedBatch.status === "processing" && <div className="grid grid-cols-2 gap-2"><button disabled={busy || payoutReference.trim().length < 6} onClick={() => void runBatchAction("mark_paid")} className="h-11 rounded-[14px] bg-emerald-600 text-[11px] font-extrabold text-white disabled:opacity-35">登记打款成功</button><button disabled={busy || note.trim().length < 4} onClick={() => void runBatchAction("fail")} className="h-11 rounded-[14px] bg-rose-50 text-[11px] font-extrabold text-rose-700 disabled:opacity-35">登记打款失败</button></div>}
                {selectedBatch.status === "failed" && <button disabled={busy} onClick={() => void runBatchAction("retry")} className="h-11 w-full rounded-[14px] bg-slate-950 text-[11px] font-extrabold text-white disabled:opacity-35">重新发起打款</button>}
                {selectedBatch.status === "paid" && <section className="rounded-[18px] bg-emerald-50 p-4 text-[11px] leading-5 text-emerald-800"><CheckCircle2 size={18} className="mb-2" /><strong>渠道凭证已锁定</strong><p>{selectedBatch.payout_provider} · {selectedBatch.payout_reference}</p><p>打款时间：{shortDate(selectedBatch.paid_at)}</p></section>}</>}
            </div>}

            {tab === "reconciliation" && <div className="space-y-3">
              <section className="rounded-[20px] bg-white p-4 ring-1 ring-slate-100"><div className="flex items-center justify-between"><div><h2 className="text-[13px] font-extrabold text-slate-900">导入渠道账单</h2><p className="mt-1 text-[9px] text-slate-400">支持最多 2,000 条 CSV 流水</p></div><select value={provider} onChange={event => setProvider(event.target.value)} className="h-9 rounded-[11px] bg-slate-50 px-2 text-[10px] font-bold outline-none ring-1 ring-slate-200"><option value="alipay">支付宝</option><option value="wechat_pay">微信支付</option><option value="stripe">Stripe</option><option value="manual_bank">银行转账</option></select></div><input ref={fileInput} type="file" accept=".csv,text/csv" className="hidden" onChange={event => { const file = event.target.files?.[0]; if (file) void importCsv(file); }} /><button disabled={busy} onClick={() => fileInput.current?.click()} className="mt-3 flex h-11 w-full items-center justify-center gap-2 rounded-[14px] bg-slate-950 text-[11px] font-extrabold text-white disabled:opacity-35"><FileUp size={15} />选择 CSV 并开始核对</button><div className="mt-2 grid grid-cols-2 gap-2"><button onClick={() => downloadText("settlement-template.csv", "\uFEFFprovider_reference,provider_amount,currency,status,paid_at,batch_no\r\npo_example_001,100.00,CNY,paid,2026-07-29T10:00:00+08:00,ST202607290001\r\n")} className="h-9 rounded-[11px] bg-slate-100 text-[10px] font-bold text-slate-600">下载导入模板</button><button disabled={busy} onClick={() => void exportCsv()} className="flex h-9 items-center justify-center gap-1.5 rounded-[11px] bg-indigo-50 text-[10px] font-bold text-indigo-700 disabled:opacity-35"><Download size={13} />导出核对结果</button></div></section>
              {imports.map(item => <section key={item.id} className="rounded-[20px] bg-white p-4 ring-1 ring-slate-100"><div className="flex items-start justify-between gap-3"><div><strong className="text-[12px] text-slate-900">{item.source_filename}</strong><p className="mt-1 text-[9px] text-slate-400">{item.import_no} · {shortDate(item.created_at)}</p></div><span className="rounded-full bg-emerald-50 px-2 py-1 text-[9px] font-extrabold text-emerald-700">核对完成</span></div><div className="mt-3 grid grid-cols-3 gap-2 text-center"><div className="rounded-[12px] bg-slate-50 p-2"><strong className="text-[14px] text-slate-900">{item.row_count}</strong><p className="text-[8px] text-slate-400">导入</p></div><div className="rounded-[12px] bg-emerald-50 p-2"><strong className="text-[14px] text-emerald-700">{item.matched_count}</strong><p className="text-[8px] text-emerald-700">一致</p></div><div className="rounded-[12px] bg-amber-50 p-2"><strong className="text-[14px] text-amber-700">{item.difference_count}</strong><p className="text-[8px] text-amber-700">差异</p></div></div></section>)}
              {differences.length === 0 ? <div className="rounded-[20px] bg-white py-12 text-center ring-1 ring-slate-100"><CheckCircle2 size={24} className="mx-auto text-emerald-600" /><p className="mt-2 text-[12px] font-extrabold text-slate-800">当前没有待处理差异</p></div> : differences.map(item => <section key={item.id} className="rounded-[20px] bg-white p-4 ring-1 ring-slate-100"><div className="flex items-start justify-between gap-3"><div className="min-w-0"><strong className="block truncate text-[11px] text-slate-900">{item.provider_reference}</strong><p className="mt-1 text-[9px] text-slate-400">{item.store_settlement_batches?.batch_no || "未找到平台批次"}</p></div><span className={`rounded-full px-2 py-1 text-[9px] font-extrabold ${DIFFERENCE_META[item.difference_type].tone}`}>{DIFFERENCE_META[item.difference_type].label}</span></div><div className="mt-3 grid grid-cols-3 gap-2"><div><p className="text-[8px] text-slate-400">渠道金额</p><strong className="text-[11px] text-slate-800">{money(item.provider_amount, item.currency)}</strong></div><div><p className="text-[8px] text-slate-400">平台金额</p><strong className="text-[11px] text-slate-800">{money(item.internal_amount, item.currency)}</strong></div><div><p className="text-[8px] text-slate-400">待修正</p><strong className={`text-[11px] ${item.difference_amount >= 0 ? "text-emerald-700" : "text-rose-700"}`}>{money(item.difference_amount, item.currency)}</strong></div></div>{item.settlement_batch_id && item.difference_amount !== 0 && <button onClick={() => { setSelectedDifference(item); setNote(""); }} className="mt-3 h-9 w-full rounded-[11px] bg-amber-50 text-[10px] font-extrabold text-amber-800">申请差异调账</button>}</section>)}
              {selectedDifference && <section className="rounded-[20px] bg-slate-950 p-4 text-white"><div className="flex items-start justify-between"><div><p className="text-[9px] text-white/50">调账申请金额</p><strong className="mt-1 block text-[20px]">{money(selectedDifference.difference_amount, selectedDifference.currency)}</strong></div><button onClick={() => setSelectedDifference(null)} aria-label="关闭调账申请"><XCircle size={18} className="text-white/60" /></button></div><textarea value={note} onChange={event => setNote(event.target.value)} placeholder="填写差异来源与调账依据（至少 4 个字）" className="mt-3 h-20 w-full resize-none rounded-[12px] bg-white/10 p-3 text-[11px] text-white outline-none placeholder:text-slate-400 ring-1 ring-white/15" /><button disabled={busy || note.trim().length < 4} onClick={() => void requestAdjustment()} className="mt-3 h-10 w-full rounded-[12px] bg-white text-[11px] font-extrabold text-slate-950 disabled:opacity-35">提交另一管理员复核</button></section>}
            </div>}

            {tab === "adjustments" && <div className="space-y-3">
              <section className="flex items-start gap-3 rounded-[18px] bg-indigo-50 p-4 text-[10px] leading-5 text-indigo-800"><ShieldCheck size={17} className="mt-0.5 flex-shrink-0" /><p>申请人与复核人必须是不同管理员。复核通过后系统自动写入不可修改的商家结算账本，不允许直接改余额。</p></section>
              <textarea value={note} onChange={event => setNote(event.target.value)} placeholder="填写复核依据（至少 4 个字）" className="h-20 w-full resize-none rounded-[14px] bg-white p-3 text-[11px] outline-none ring-1 ring-slate-200" />
              {adjustments.length === 0 ? <div className="rounded-[20px] bg-white py-14 text-center ring-1 ring-slate-100"><Scale size={24} className="mx-auto text-slate-300" /><p className="mt-2 text-[12px] font-extrabold text-slate-700">暂无调账申请</p></div> : adjustments.map(item => <section key={item.id} className="rounded-[20px] bg-white p-4 ring-1 ring-slate-100"><div className="flex items-start justify-between gap-3"><div><strong className="text-[12px] text-slate-900">{item.adjustment_no}</strong><p className="mt-1 text-[9px] text-slate-400">{shortDate(item.created_at)} · 双人复核</p></div><span className={`rounded-full px-2 py-1 text-[9px] font-extrabold ${item.status === "pending_approval" ? "bg-amber-50 text-amber-700" : item.status === "applied" ? "bg-emerald-50 text-emerald-700" : "bg-slate-100 text-slate-500"}`}>{item.status === "pending_approval" ? "待复核" : item.status === "applied" ? "已入账" : "已驳回"}</span></div><div className="mt-3 flex items-end justify-between"><div><p className="text-[9px] text-slate-400">{item.reason}</p><p className="mt-1 text-[8px] text-slate-300">申请人 {item.requested_by.slice(0, 8)}</p></div><strong className={item.amount >= 0 ? "text-emerald-700" : "text-rose-700"}>{money(item.amount, item.currency)}</strong></div>{item.status === "pending_approval" && <div className="mt-3 grid grid-cols-2 gap-2"><button disabled={busy || note.trim().length < 4} onClick={() => void reviewAdjustment(item, "approve")} className="flex h-10 items-center justify-center gap-1.5 rounded-[12px] bg-emerald-600 text-[10px] font-extrabold text-white disabled:opacity-35"><CheckCircle2 size={13} />复核通过并入账</button><button disabled={busy || note.trim().length < 4} onClick={() => void reviewAdjustment(item, "reject")} className="flex h-10 items-center justify-center gap-1.5 rounded-[12px] bg-rose-50 text-[10px] font-extrabold text-rose-700 disabled:opacity-35"><XCircle size={13} />驳回申请</button></div>}{item.review_note && <p className="mt-3 rounded-[12px] bg-slate-50 p-2 text-[9px] leading-4 text-slate-500">复核意见：{item.review_note}</p>}</section>)}
            </div>}
          </>
        )}
        {notice && <div role="status" className="mt-3 flex items-start gap-2 rounded-[14px] bg-slate-900 px-3 py-2.5 text-[10px] font-bold leading-4 text-white"><CircleAlert size={14} className="mt-0.5 flex-shrink-0" />{notice}</div>}
        {busy && <p className="mt-2 flex items-center justify-center gap-2 text-[9px] text-slate-400"><Loader2 size={12} className="animate-spin" />正在安全处理，请勿重复提交</p>}
      </main>
    </div>
  );
}
