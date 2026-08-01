import { useId, useState, type ChangeEvent } from "react";
import { ClipboardCheck, TriangleAlert, Upload } from "lucide-react";
import type {
  MerchantCatalogTask,
  ProductImportPreflight,
} from "../services/api";

const MAX_IMPORT_FILE_BYTES = 2 * 1024 * 1024;
const SUPPORTED_IMPORT_FILE_PATTERN = /\.(csv|json)$/i;

export function StoreProductImportCenter({
  busy,
  bulkText,
  preflight,
  storeName,
  task,
  onFileReadError,
  onImport,
  onOpenTaskCenter,
  onPreflight,
  onTextChange,
}: {
  busy: boolean;
  bulkText: string;
  preflight: ProductImportPreflight | null;
  storeName: string;
  task: MerchantCatalogTask | null;
  onFileReadError: (message: string) => void;
  onImport: () => void;
  onOpenTaskCenter: () => void;
  onPreflight: () => void;
  onTextChange: (value: string) => void;
}) {
  const [readingFile, setReadingFile] = useState(false);
  const instructionsId = useId();
  const importStateId = useId();
  const processing = busy || readingFile;
  const hasSource = Boolean(bulkText.trim());
  const hasEligibleRows = Boolean(preflight?.eligible_items);

  const readImportFile = async (event: ChangeEvent<HTMLInputElement>) => {
    const input = event.currentTarget;
    const file = input.files?.[0];
    input.value = "";
    if (!file) return;

    if (!SUPPORTED_IMPORT_FILE_PATTERN.test(file.name)) {
      onFileReadError("仅支持 CSV 或 JSON 商品导入文件");
      return;
    }
    if (file.size > MAX_IMPORT_FILE_BYTES) {
      onFileReadError("导入文件不能超过 2 MB，请拆分后分批导入");
      return;
    }

    setReadingFile(true);
    try {
      onTextChange(await file.text());
    } catch {
      onFileReadError("无法读取导入文件，请确认文件未损坏后重试");
    } finally {
      setReadingFile(false);
    }
  };

  return (
    <div className="space-y-4" data-testid="product-import-center" aria-busy={processing}>
      <section className="rounded-[22px] bg-slate-950 p-4 text-white shadow-sm">
        <div className="flex items-start gap-3">
          <ClipboardCheck size={18} aria-hidden="true" className="mt-0.5 flex-shrink-0 text-cyan-300" />
          <div>
            <h2 className="text-[15px] font-extrabold">商品导入预检任务</h2>
            <p className="mt-1 text-[10px] font-bold leading-4 text-white/65">
              先逐行校验，再只导入合格商品；成功行可在 24 小时内从任务中心受控回滚。
            </p>
          </div>
        </div>
      </section>

      <section className="rounded-[22px] bg-white p-4 shadow-sm ring-1 ring-slate-100">
        <div className="mb-3 flex items-center justify-between gap-3">
          <div className="flex min-w-0 items-center gap-2">
            <Upload size={17} aria-hidden="true" className="flex-shrink-0" />
            <h2 className="truncate text-[14px] font-extrabold">导入到 {storeName}</h2>
          </div>
          <label className="flex h-9 flex-shrink-0 cursor-pointer items-center rounded-full bg-slate-100 px-3 text-[11px] font-extrabold text-slate-700">
            <input
              type="file"
              accept=".json,.csv,text/csv,application/json"
              className="sr-only"
              disabled={processing}
              onChange={event => void readImportFile(event)}
            />
            {readingFile ? "读取中..." : "选择文件"}
          </label>
        </div>

        <p id={instructionsId} className="mb-3 rounded-[13px] bg-slate-50 px-3 py-2 text-[10px] font-bold leading-4 text-slate-600">
          每行必须有唯一 SKU、名称、分类和价格。状态仅支持 draft 或 pending_review；CSV 支持带引号的逗号内容，单个文件最大 2 MB。
        </p>
        <label className="sr-only" htmlFor={`${instructionsId}-source`}>商品导入内容</label>
        <textarea
          id={`${instructionsId}-source`}
          value={bulkText}
          onChange={event => onTextChange(event.target.value)}
          aria-describedby={`${instructionsId} ${importStateId}`}
          placeholder={"粘贴 JSON 数组，或 CSV：\nsku,name,category,base_price,cover_url,material,customizable,status"}
          className="h-44 w-full resize-none rounded-[16px] bg-slate-50 p-3 text-[11px] leading-5 text-slate-900 outline-none ring-1 ring-slate-200"
        />

        <p id={importStateId} className="sr-only">
          {!hasSource
            ? "请先选择文件或粘贴导入内容"
            : preflight
              ? `预检完成，可导入 ${preflight.eligible_items} 行，失败 ${preflight.failed_items} 行`
              : "导入内容已就绪，请先执行预检"}
        </p>

        {preflight && (
          <div
            role="status"
            aria-live="polite"
            data-testid="product-import-preflight"
            className={`mt-3 rounded-[16px] p-3 ${preflight.failed_items ? "bg-amber-50 text-amber-900" : "bg-emerald-50 text-emerald-900"}`}
          >
            <div className="flex items-center gap-2">
              {preflight.failed_items
                ? <TriangleAlert size={15} aria-hidden="true" />
                : <ClipboardCheck size={15} aria-hidden="true" />}
              <p className="text-[11px] font-extrabold">
                预检：可导入 {preflight.eligible_items} 行，失败 {preflight.failed_items} 行
              </p>
            </div>
            <div className="mt-2 max-h-40 space-y-1.5 overflow-y-auto pr-1 scrollbar-hide">
              {preflight.rows.map(row => (
                <div key={`${row.source_row}-${row.label}`} className="flex items-start justify-between gap-2 rounded-[10px] bg-white/65 px-2.5 py-2">
                  <div className="min-w-0">
                    <p className="truncate text-[9px] font-extrabold">第 {row.source_row} 行 · {row.label}</p>
                    {row.message && <p className="mt-0.5 text-[8px] font-bold leading-3 text-rose-700">{row.message}</p>}
                  </div>
                  <span className={`flex-shrink-0 text-[8px] font-extrabold ${row.status === "eligible" ? "text-emerald-800" : "text-rose-700"}`}>
                    {row.status === "eligible" ? "可导入" : "需修正"}
                  </span>
                </div>
              ))}
            </div>
          </div>
        )}

        {task && (
          <div role="status" aria-live="polite" data-testid="product-import-result" className="mt-3 rounded-[16px] bg-indigo-50 p-3 text-indigo-950">
            <div className="flex items-center justify-between gap-3">
              <div>
                <p className="text-[9px] font-extrabold text-indigo-700">导入任务已受理</p>
                <p className="mt-1 text-[12px] font-extrabold">后台分片执行 · 共 {task.total_items} 行</p>
              </div>
              <button
                type="button"
                onClick={onOpenTaskCenter}
                className="h-9 flex-shrink-0 rounded-full bg-white px-3 py-2 text-[9px] font-extrabold text-indigo-800 ring-1 ring-indigo-100"
              >
                查看任务中心
              </button>
            </div>
            {task.items.some(item => item.error_message) && (
              <div className="mt-2 space-y-1">
                {task.items.filter(item => item.error_message).slice(0, 8).map(item => (
                  <p key={item.id} className="text-[8px] font-bold leading-3 text-rose-700">
                    第 {item.source_row || "—"} 行 · {item.label}：{item.error_message}
                  </p>
                ))}
              </div>
            )}
          </div>
        )}

        <div className="mt-3 grid grid-cols-2 gap-2">
          <button
            type="button"
            disabled={processing || !hasSource}
            onClick={onPreflight}
            aria-describedby={importStateId}
            className="h-11 rounded-[15px] bg-white px-3 text-[11px] font-extrabold text-slate-700 ring-1 ring-slate-200 disabled:cursor-not-allowed disabled:opacity-40"
          >
            {processing ? "正在处理..." : "预检导入"}
          </button>
          <button
            type="button"
            disabled={processing || !hasEligibleRows}
            onClick={onImport}
            aria-describedby={importStateId}
            className="h-11 rounded-[15px] bg-slate-950 px-3 text-[11px] font-extrabold text-white disabled:cursor-not-allowed disabled:opacity-40"
          >
            确认导入合格行
          </button>
        </div>
      </section>
    </div>
  );
}
