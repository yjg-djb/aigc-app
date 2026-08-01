import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  CircleDollarSign,
  ClipboardCheck,
  History,
  Loader2,
  PackageCheck,
  RotateCcw,
  TriangleAlert,
  Upload,
  Warehouse,
} from "lucide-react";

import {
  createMerchantCatalogTask,
  listMerchantCatalogTasks,
  preflightMerchantCatalogTask,
  rollbackMerchantCatalogTask,
  type MarketApiProduct,
  type MerchantCatalogTask,
  type MerchantCatalogTaskInput,
  type MerchantCatalogTaskPreflight,
  type MerchantCatalogTaskType,
} from "../services/api";
import { describeApiError, formatApiErrorMessage } from "../services/api/errors";
import { useAsyncLoad } from "../hooks/useAsyncLoad";
import { createActionIdempotencyStore } from "../domain/actionIdempotency";
import { ConfirmActionDialog } from "./ConfirmActionDialog";

const TYPE_META = {
  price_adjust:{ label:"批量改价", note:"修改商品基础售价；在售商品自动进入复审", Icon:CircleDollarSign, tone:"bg-emerald-50 text-emerald-700" },
  stock_adjust:{ label:"批量库存", note:"调整所选商品下全部规格的可售库存", Icon:Warehouse, tone:"bg-cyan-50 text-cyan-700" },
  status_change:{ label:"批量上下架", note:"批量提交审核、下架撤回或归档商品", Icon:PackageCheck, tone:"bg-violet-50 text-violet-700" },
  product_import:{ label:"商品导入", note:"逐行预检并导入合格商品", Icon:Upload, tone:"bg-indigo-50 text-indigo-700" },
} as const;

type OperationTaskType = Exclude<MerchantCatalogTaskType, "product_import">;
type Operation = Exclude<MerchantCatalogTaskInput["operation"], "import" | undefined>;
const OPERATION_TASK_TYPES: OperationTaskType[] = ["price_adjust", "stock_adjust", "status_change"];

const TASK_STATUS_META = {
  queued:{ label:"排队中", tone:"bg-slate-100 text-slate-600" },
  running:{ label:"执行中", tone:"bg-blue-50 text-blue-700" },
  retry_wait:{ label:"等待重试", tone:"bg-amber-50 text-amber-700" },
  completed:{ label:"已完成", tone:"bg-emerald-50 text-emerald-700" },
  partial:{ label:"部分完成", tone:"bg-amber-50 text-amber-700" },
  failed:{ label:"执行失败", tone:"bg-rose-50 text-rose-700" },
  rolled_back:{ label:"已回滚", tone:"bg-slate-100 text-slate-600" },
} as const;

function taskError(error: unknown, fallback: string) {
  return formatApiErrorMessage(describeApiError(error, fallback));
}

function operationOptions(taskType: OperationTaskType) {
  if (taskType === "status_change") return [
    ["submit_review", "提交审核（审核通过后上架）"],
    ["deactivate", "下架 / 撤回为草稿"],
    ["archive", "归档商品"],
  ] as const;
  return [
    ["set", taskType === "price_adjust" ? "统一设为" : "库存设为"],
    ["increase", taskType === "price_adjust" ? "统一增加" : "库存增加"],
    ["decrease", taskType === "price_adjust" ? "统一减少" : "库存减少"],
  ] as const;
}

function formatTaskTime(value?: string | null) {
  if (!value) return "—";
  return new Intl.DateTimeFormat("zh-CN", { month:"2-digit", day:"2-digit", hour:"2-digit", minute:"2-digit" }).format(new Date(value));
}

export function MerchantCatalogTaskCenter({
  products,
  onChanged,
  onDirtyChange,
}: {
  products: MarketApiProduct[];
  onChanged: () => Promise<void>;
  onDirtyChange?: (dirty: boolean) => void;
}) {
  const [taskType, setTaskType] = useState<OperationTaskType>("price_adjust");
  const [operation, setOperation] = useState<Operation>("set");
  const [value, setValue] = useState("");
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());
  const [preflight, setPreflight] = useState<MerchantCatalogTaskPreflight | null>(null);
  const [tasks, setTasks] = useState<MerchantCatalogTask[]>([]);
  const [expandedTaskIds, setExpandedTaskIds] = useState<Set<string>>(new Set());
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [loadError, setLoadError] = useState("");
  const [notice, setNotice] = useState("");
  const [executeConfirmOpen, setExecuteConfirmOpen] = useState(false);
  const [rollbackCandidate, setRollbackCandidate] = useState<MerchantCatalogTask | null>(null);
  const [taskAttempts] = useState(createActionIdempotencyStore);
  const taskStatusRef = useRef(new Map<string, MerchantCatalogTask["status"]>());

  const loadTasks = useCallback(async (silent = false) => {
    if (!silent) {
      setLoading(true);
      setLoadError("");
    }
    try {
      const nextTasks = await listMerchantCatalogTasks();
      const finished = nextTasks.some(task => {
        const previous = taskStatusRef.current.get(task.id);
        return previous && ["queued", "running", "retry_wait"].includes(previous) && !["queued", "running", "retry_wait"].includes(task.status);
      });
      taskStatusRef.current = new Map(nextTasks.map(task => [task.id, task.status]));
      setTasks(nextTasks);
      if (finished) await onChanged();
    } catch (error) {
      if (!silent) setLoadError(taskError(error, "无法读取批量任务记录"));
    } finally {
      if (!silent) setLoading(false);
    }
  }, [onChanged]);

  useAsyncLoad(loadTasks);
  const hasActiveTasks = tasks.some(task => ["queued", "running", "retry_wait"].includes(task.status));
  useEffect(() => {
    if (!hasActiveTasks) return;
    const timer = window.setInterval(() => void loadTasks(true), 1500);
    return () => window.clearInterval(timer);
  }, [hasActiveTasks, loadTasks]);
  useEffect(() => onDirtyChange?.(selectedIds.size > 0 || Boolean(preflight)), [onDirtyChange, preflight, selectedIds]);
  useEffect(() => () => onDirtyChange?.(false), [onDirtyChange]);

  const selectedProducts = useMemo(() => products.filter(product => selectedIds.has(product.id)), [products, selectedIds]);
  const hasValidValue = taskType === "status_change"
    || (value.trim() !== "" && Number.isFinite(Number(value)) && Number(value) >= 0 && (taskType !== "stock_adjust" || Number.isInteger(Number(value))));
  const input = useMemo<MerchantCatalogTaskInput>(() => ({
    task_type:taskType,
    product_ids:[...selectedIds],
    operation,
    ...(taskType === "status_change" ? {} : { value:Number(value) }),
  }), [operation, selectedIds, taskType, value]);

  const resetPreflight = () => {
    setPreflight(null);
    setNotice("");
  };

  const changeTaskType = (nextType: OperationTaskType) => {
    setTaskType(nextType);
    setOperation(nextType === "status_change" ? "submit_review" : "set");
    setValue("");
    resetPreflight();
  };

  const toggleProduct = (productId: string) => {
    setSelectedIds(current => {
      const next = new Set(current);
      if (next.has(productId)) next.delete(productId);
      else next.add(productId);
      return next;
    });
    resetPreflight();
  };

  const runPreflight = async () => {
    if (!selectedIds.size || !hasValidValue || busy) return;
    setBusy(true);
    setNotice("");
    try {
      setPreflight(await preflightMerchantCatalogTask(input));
    } catch (error) {
      setNotice(taskError(error, "批量任务预检失败"));
    } finally {
      setBusy(false);
    }
  };

  const executeTask = async () => {
    if (!preflight?.eligible_items || busy) return;
    setBusy(true);
    setNotice("");
    const attempt = taskAttempts.begin("merchant_catalog_task", "selected_products", input);
    try {
      const task = await createMerchantCatalogTask(input, attempt.idempotencyKey);
      taskAttempts.complete(attempt);
      setNotice(`任务已进入后台队列：共 ${task.total_items} 项，将分片执行并自动刷新进度`);
      setSelectedIds(new Set());
      setPreflight(null);
      setExecuteConfirmOpen(false);
      setExpandedTaskIds(new Set([task.id]));
      await loadTasks(true);
    } catch (error) {
      setNotice(taskError(error, "批量任务执行失败"));
    } finally {
      setBusy(false);
    }
  };

  const rollbackTask = async (task: MerchantCatalogTask) => {
    if (busy) return;
    setBusy(true);
    setNotice("");
    try {
      const result = await rollbackMerchantCatalogTask(task.id);
      setRollbackCandidate(null);
      setNotice(result.status === "rolled_back" ? "批量任务已完整回滚" : "部分项目已回滚；任务后被修改的项目已安全跳过");
      await Promise.all([loadTasks(), onChanged()]);
    } catch (error) {
      setNotice(taskError(error, "批量任务回滚失败"));
    } finally {
      setBusy(false);
    }
  };

  const actionHint = busy
    ? "当前任务正在处理，请稍候。"
    : !selectedIds.size
      ? "先选择至少一个商品，再进行任务预检。"
      : !hasValidValue
        ? `请输入有效的${taskType === "price_adjust" ? "价格" : "库存"}调整值。`
        : !preflight?.eligible_items
          ? "先完成预检；只有通过预检的项目才能执行。"
          : `预检已通过 ${preflight.eligible_items} 项，执行前还会再次确认影响范围。`;

  return (
    <div className="space-y-4" data-testid="merchant-catalog-task-center">
      <section className="rounded-[22px] bg-slate-950 p-4 text-white shadow-sm">
        <div className="flex items-start gap-3">
          <ClipboardCheck size={19} className="mt-0.5 flex-shrink-0 text-cyan-300" />
          <div><h2 className="text-[15px] font-extrabold">批量经营任务中心</h2><p className="mt-1 text-[10px] font-bold leading-4 text-white/55">先预检再执行，逐项记录结果；成功项目可在 24 小时内受控回滚。</p></div>
        </div>
      </section>

      <section className="rounded-[22px] bg-white p-4 shadow-sm ring-1 ring-slate-100">
        <div className="grid grid-cols-3 gap-2">
          {OPERATION_TASK_TYPES.map(type => {
            const meta = TYPE_META[type];
            return <button key={type} type="button" aria-pressed={taskType === type} onClick={() => changeTaskType(type)} className={`rounded-[14px] p-3 text-left ring-1 ${taskType === type ? "bg-slate-950 text-white ring-slate-950" : "bg-slate-50 text-slate-600 ring-slate-100"}`}><meta.Icon size={16} /><p className="mt-2 text-[10px] font-extrabold">{meta.label}</p></button>;
          })}
        </div>
        <p className="mt-3 rounded-[13px] bg-slate-50 px-3 py-2 text-[9px] font-bold leading-4 text-slate-500">{TYPE_META[taskType].note}</p>

        <div className="mt-3 grid grid-cols-2 gap-2">
          <select aria-label="批量操作方式" value={operation} onChange={event => { setOperation(event.target.value as Operation); resetPreflight(); }} className={`${taskType === "status_change" ? "col-span-2" : ""} h-11 rounded-[13px] bg-slate-50 px-3 text-[11px] font-bold outline-none ring-1 ring-slate-200`}>
            {operationOptions(taskType).map(([key, label]) => <option key={key} value={key}>{label}</option>)}
          </select>
          {taskType !== "status_change" && <input aria-label={taskType === "price_adjust" ? "价格调整值" : "库存调整值"} value={value} onChange={event => { setValue(event.target.value); resetPreflight(); }} inputMode={taskType === "stock_adjust" ? "numeric" : "decimal"} placeholder={taskType === "price_adjust" ? "金额（元）" : "数量（件）"} className="h-11 rounded-[13px] bg-slate-50 px-3 text-[11px] outline-none ring-1 ring-slate-200" />}
        </div>

        <div className="mt-4 flex items-center justify-between gap-3">
          <div><p className="text-[11px] font-extrabold text-slate-800">选择商品</p><p className="mt-0.5 text-[9px] font-semibold text-slate-600">已选择 {selectedIds.size} / {products.length}</p></div>
          <button onClick={() => { setSelectedIds(selectedIds.size === products.length ? new Set() : new Set(products.map(product => product.id))); resetPreflight(); }} className="rounded-full bg-slate-50 px-3 py-2 text-[9px] font-extrabold text-slate-600 ring-1 ring-slate-200">{selectedIds.size === products.length ? "取消全选" : "全选"}</button>
        </div>
        <div className="mt-2 max-h-52 space-y-2 overflow-y-auto pr-1 scrollbar-hide">
          {products.map(product => (
            <label key={product.id} className={`flex cursor-pointer items-center gap-3 rounded-[14px] p-3 ring-1 ${selectedIds.has(product.id) ? "bg-cyan-50 ring-cyan-200" : "bg-slate-50 ring-slate-100"}`}>
              <span className="sr-only">选择商品 {product.name}</span>
              <input type="checkbox" checked={selectedIds.has(product.id)} onChange={() => toggleProduct(product.id)} className="h-4 w-4 accent-cyan-600" />
              <div className="min-w-0 flex-1"><p className="truncate text-[11px] font-extrabold text-slate-800">{product.name}</p><p className="mt-0.5 truncate text-[9px] text-slate-400">{product.sku || "无 SKU"} · ¥{Number(product.base_price).toLocaleString("zh-CN")} · {product.status || "draft"}</p></div>
            </label>
          ))}
        </div>
        {!products.length && <p className="mt-3 rounded-[14px] bg-slate-50 py-8 text-center text-[11px] font-bold text-slate-600">店铺还没有可批量处理的商品</p>}

        {preflight && (
          <div role="status" aria-live="polite" className={`mt-3 rounded-[16px] p-3 ${preflight.failed_items ? "bg-amber-50 text-amber-800" : "bg-emerald-50 text-emerald-800"}`}>
            <div className="flex items-center gap-2">{preflight.failed_items ? <TriangleAlert size={15} /> : <CheckCircle2 size={15} />}<p className="text-[11px] font-extrabold">预检：可执行 {preflight.eligible_items} 项，失败 {preflight.failed_items} 项</p></div>
            {preflight.issues.length > 0 && <div className="mt-2 space-y-1">{preflight.issues.slice(0, 5).map((issue, index) => <p key={`${issue.label}-${index}`} className="text-[9px] font-bold leading-4">{issue.label}：{issue.message}</p>)}</div>}
          </div>
        )}
        <p id="catalog-task-action-hint" className="mt-3 text-[9px] font-bold leading-4 text-slate-500">
          {actionHint}
        </p>
        <div className="mt-3 grid grid-cols-2 gap-2">
          <button aria-describedby="catalog-task-action-hint" disabled={busy || !selectedIds.size || !hasValidValue} onClick={() => void runPreflight()} className="h-11 rounded-[14px] bg-white text-[11px] font-extrabold text-slate-700 ring-1 ring-slate-200 disabled:opacity-35">{busy ? "正在处理..." : "预检任务"}</button>
          <button aria-describedby="catalog-task-action-hint" disabled={busy || !preflight?.eligible_items} onClick={() => setExecuteConfirmOpen(true)} className="h-11 rounded-[14px] bg-slate-950 text-[11px] font-extrabold text-white disabled:opacity-35">确认执行</button>
        </div>
      </section>

      <section className="space-y-3">
        <div className="flex items-center justify-between"><div className="flex items-center gap-2"><History size={16} /><h2 className="text-[14px] font-extrabold text-slate-900">任务记录</h2></div><button disabled={loading} onClick={() => void loadTasks()} className="text-[10px] font-extrabold text-slate-700 disabled:opacity-40">刷新</button></div>
        {loading ? <div className="flex items-center justify-center gap-2 py-10 text-[11px] font-bold text-slate-600"><Loader2 size={16} className="animate-spin" />正在读取任务</div> : loadError ? <div role="alert" className="rounded-[16px] bg-rose-50 p-4 text-center text-[10px] font-bold text-rose-700">{loadError}<button onClick={() => void loadTasks()} className="ml-2 underline">重试</button></div> : tasks.length === 0 ? <div className="rounded-[18px] bg-white py-10 text-center text-[11px] font-bold text-slate-600 ring-1 ring-slate-100">还没有批量任务记录</div> : tasks.map(task => {
          const meta = TYPE_META[task.task_type];
          const state = TASK_STATUS_META[task.status];
          const expanded = expandedTaskIds.has(task.id);
          const progress = task.total_items ? Math.round((task.processed_items / task.total_items) * 100) : 0;
          return (
            <article key={task.id} className="rounded-[20px] bg-white p-4 shadow-sm ring-1 ring-slate-100">
              <div className="flex items-start justify-between gap-3"><div className="flex min-w-0 items-start gap-3"><div className={`flex h-9 w-9 flex-shrink-0 items-center justify-center rounded-[12px] ${meta.tone}`}><meta.Icon size={16} /></div><div className="min-w-0"><h3 className="text-[12px] font-extrabold text-slate-900">{meta.label}</h3><p className="mt-1 text-[9px] text-slate-400">{formatTaskTime(task.created_at)} · 已处理 {task.processed_items}/{task.total_items} · 成功 {task.succeeded_items} / 失败 {task.failed_items}</p></div></div><span className={`rounded-full px-2 py-1 text-[9px] font-extrabold ${state.tone}`}>{state.label}</span></div>
              <div role="progressbar" aria-label={`${meta.label}处理进度`} aria-valuemin={0} aria-valuemax={100} aria-valuenow={progress} className="mt-3 h-1.5 overflow-hidden rounded-full bg-slate-100"><div className="h-full rounded-full bg-cyan-500" style={{ width:`${progress}%` }} /></div>
              {task.status === "retry_wait" && <p className="mt-2 rounded-[10px] bg-amber-50 px-2.5 py-2 text-[8px] font-bold leading-3 text-amber-700">后台服务暂时不可用，系统将在 {formatTaskTime(task.next_attempt_at)} 自动重试（{task.attempt_count || 0}/{task.max_attempts || 5}）</p>}
              <div className="mt-3 grid grid-cols-2 gap-2">
                <button onClick={() => setExpandedTaskIds(current => { const next = new Set(current); if (next.has(task.id)) next.delete(task.id); else next.add(task.id); return next; })} className="flex h-9 items-center justify-center gap-1 rounded-[12px] bg-slate-50 text-[10px] font-extrabold text-slate-600 ring-1 ring-slate-100">{expanded ? <ChevronUp size={13} /> : <ChevronDown size={13} />}结果明细</button>
                <button disabled={busy || !task.rollback_supported || !["completed", "partial"].includes(task.status) || !task.rollback_deadline} onClick={() => setRollbackCandidate(task)} className="flex h-9 items-center justify-center gap-1 rounded-[12px] bg-amber-50 text-[10px] font-extrabold text-amber-700 disabled:opacity-35"><RotateCcw size={13} />回滚任务</button>
              </div>
              {expanded && <div className="mt-3 space-y-2 border-t border-slate-100 pt-3">{task.items.map(item => <div key={item.id} className="rounded-[12px] bg-slate-50 px-3 py-2"><div className="flex items-center justify-between gap-2"><p className="truncate text-[9px] font-extrabold text-slate-700">{item.source_row ? `第 ${item.source_row} 行 · ` : ""}{item.label}</p><span className={`flex-shrink-0 text-[8px] font-extrabold ${item.status === "succeeded" ? "text-emerald-600" : item.status === "pending" || item.status === "processing" ? "text-blue-600" : item.status === "rolled_back" ? "text-slate-500" : "text-rose-600"}`}>{item.status === "succeeded" ? "成功" : item.status === "pending" ? "待处理" : item.status === "processing" ? "处理中" : item.status === "rolled_back" ? "已回滚" : item.status === "rollback_failed" ? "回滚跳过" : "失败"}</span></div>{item.error_message && <p className="mt-1 text-[8px] font-bold leading-3 text-rose-500">{item.error_message}</p>}</div>)}</div>}
            </article>
          );
        })}
      </section>
      {notice && <p role="status" className="rounded-[14px] bg-slate-900 px-3 py-2.5 text-center text-[11px] font-bold text-white">{notice}</p>}
      {selectedProducts.some(product => product.status === "active") && taskType === "price_adjust" && <p className="rounded-[14px] bg-indigo-50 px-3 py-2.5 text-[9px] font-bold leading-4 text-indigo-700">所选商品包含在售商品：改价成功后将进入平台复审，审核通过前不会继续展示旧价格。</p>}
      <ConfirmActionDialog
        open={executeConfirmOpen}
        busy={busy}
        title={`确认执行${TYPE_META[taskType].label}`}
        description={`将处理 ${preflight?.eligible_items || 0} 个通过预检的商品。任务进入后台队列后会逐项留下结果记录，执行期间请勿重复提交。`}
        confirmLabel="确认并加入队列"
        onClose={() => setExecuteConfirmOpen(false)}
        onConfirm={() => void executeTask()}
      />
      <ConfirmActionDialog
        open={Boolean(rollbackCandidate)}
        busy={busy}
        tone="danger"
        title={`回滚${rollbackCandidate ? TYPE_META[rollbackCandidate.task_type].label : "批量任务"}`}
        description="系统只恢复仍保持本任务结果的项目；任务完成后又被修改的商品会安全跳过，不会覆盖后续经营数据。"
        confirmLabel="确认回滚"
        onClose={() => setRollbackCandidate(null)}
        onConfirm={() => {
          if (rollbackCandidate) void rollbackTask(rollbackCandidate);
        }}
      />
    </div>
  );
}
