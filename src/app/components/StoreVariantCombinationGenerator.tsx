import { Factory, Plus, Sparkles, Trash2, X } from "lucide-react";

import type { ProductVariantAxisDraft } from "../utils/productVariantCombinations";

export type VariantCombinationDefaults = {
  skuPrefix: string;
  price: string;
  stock: string;
  lowStockThreshold: string;
  weightGrams: string;
  imageUrl: string;
  manufacturingMaterials: string;
  manufacturingProcesses: string;
  manufacturingLimitations: string;
  qualityChecks: string;
};

type StoreVariantCombinationGeneratorProps = {
  axes: ProductVariantAxisDraft[];
  busy: boolean;
  combinationCount: number;
  combinationPreview: string[];
  defaults: VariantCombinationDefaults;
  onAddAxis: () => void;
  onAxisChange: (index: number, patch: Partial<ProductVariantAxisDraft>) => void;
  onClose: () => void;
  onDefaultsChange: <K extends keyof VariantCombinationDefaults>(
    field: K,
    value: VariantCombinationDefaults[K],
  ) => void;
  onGenerate: () => void;
  onRemoveAxis: (index: number) => void;
  ready: boolean;
};

export function StoreVariantCombinationGenerator({
  axes,
  busy,
  combinationCount,
  combinationPreview,
  defaults,
  onAddAxis,
  onAxisChange,
  onClose,
  onDefaultsChange,
  onGenerate,
  onRemoveAxis,
  ready,
}: StoreVariantCombinationGeneratorProps) {
  return (
    <section
      aria-labelledby="variant-combination-generator-title"
      data-testid="variant-combination-generator"
      className="rounded-[22px] bg-white p-4 shadow-sm ring-1 ring-cyan-100"
    >
      <div className="mb-3 flex items-center justify-between">
        <div>
          <div className="flex items-center gap-2">
            <Sparkles size={17} className="text-cyan-600" />
            <h2 id="variant-combination-generator-title" className="text-[15px] font-extrabold">
              规格组合生成器
            </h2>
          </div>
          <p className="mt-1 text-[10px] font-bold text-slate-400">
            平台销售属性驱动，最多 3 个属性、100 个组合
          </p>
        </div>
        <button
          type="button"
          onClick={onClose}
          className="flex h-8 w-8 items-center justify-center rounded-full bg-slate-100 text-slate-500"
          aria-label="关闭规格组合生成器"
        >
          <X size={15} />
        </button>
      </div>

      <div className="space-y-3">
        {axes.map((axis, index) => (
          <fieldset key={`${axis.key}-${index}`} className="rounded-[16px] bg-slate-50 p-3 ring-1 ring-slate-100">
            <legend className="px-1 text-[10px] font-extrabold text-slate-600">
              销售属性 {index + 1}
            </legend>
            <div className="grid grid-cols-[1fr_auto] gap-2">
              <input
                aria-label={`销售属性 ${index + 1} 名称`}
                value={axis.label}
                onChange={event => onAxisChange(index, { label:event.target.value })}
                className="h-10 rounded-[12px] bg-white px-3 text-[11px] font-bold outline-none ring-1 ring-slate-200"
              />
              <button
                type="button"
                aria-label={`删除销售属性 ${index + 1}`}
                disabled={axes.length <= 1}
                onClick={() => onRemoveAxis(index)}
                className="flex h-10 w-10 items-center justify-center rounded-[12px] bg-white text-rose-500 ring-1 ring-slate-200 disabled:opacity-30"
              >
                <Trash2 size={14} />
              </button>
              <textarea
                aria-label={`${axis.label || `销售属性 ${index + 1}`}选项`}
                value={axis.valuesText}
                onChange={event => onAxisChange(index, { valuesText:event.target.value })}
                placeholder="每行一个选项，例如：石墨黑、冰川白"
                className="col-span-2 h-20 resize-none rounded-[12px] bg-white p-3 text-[11px] leading-5 outline-none ring-1 ring-slate-200"
              />
            </div>
          </fieldset>
        ))}
        {axes.length < 3 && (
          <button
            type="button"
            onClick={onAddAxis}
            className="flex h-10 w-full items-center justify-center gap-2 rounded-[13px] bg-cyan-50 text-[11px] font-extrabold text-cyan-700 ring-1 ring-cyan-100"
          >
            <Plus size={14} />增加销售属性
          </button>
        )}
      </div>

      <div className="mt-4 grid grid-cols-2 gap-2">
        <input aria-label="SKU 前缀" value={defaults.skuPrefix} onChange={event => onDefaultsChange("skuPrefix", event.target.value)} placeholder="SKU 前缀 *" className="col-span-2 h-10 rounded-[12px] bg-slate-50 px-3 text-[11px] outline-none ring-1 ring-slate-200" />
        <input aria-label="统一售价" value={defaults.price} onChange={event => onDefaultsChange("price", event.target.value)} inputMode="decimal" placeholder="统一售价 *" className="h-10 rounded-[12px] bg-slate-50 px-3 text-[11px] outline-none ring-1 ring-slate-200" />
        <input aria-label="初始库存" value={defaults.stock} onChange={event => onDefaultsChange("stock", event.target.value)} inputMode="numeric" placeholder="初始库存 *" className="h-10 rounded-[12px] bg-slate-50 px-3 text-[11px] outline-none ring-1 ring-slate-200" />
        <input aria-label="低库存阈值" value={defaults.lowStockThreshold} onChange={event => onDefaultsChange("lowStockThreshold", event.target.value)} inputMode="numeric" placeholder="低库存阈值 *" className="h-10 rounded-[12px] bg-slate-50 px-3 text-[11px] outline-none ring-1 ring-slate-200" />
        <input aria-label="重量（克）" value={defaults.weightGrams} onChange={event => onDefaultsChange("weightGrams", event.target.value)} inputMode="numeric" placeholder="重量（克）" className="h-10 rounded-[12px] bg-slate-50 px-3 text-[11px] outline-none ring-1 ring-slate-200" />
        <input aria-label="统一规格图片 URL" value={defaults.imageUrl} onChange={event => onDefaultsChange("imageUrl", event.target.value)} placeholder="统一规格图片 URL" className="h-10 rounded-[12px] bg-slate-50 px-3 text-[11px] outline-none ring-1 ring-slate-200" />
      </div>

      <div className="mt-4 rounded-[16px] bg-cyan-50/70 p-3 ring-1 ring-cyan-100">
        <div className="flex items-center gap-2">
          <Factory size={14} className="text-cyan-700" />
          <h3 className="text-[11px] font-extrabold text-cyan-900">这一批 SKU 的制造规格</h3>
        </div>
        <p className="mt-1 text-[9px] leading-4 text-cyan-700/70">
          组合生成后，每个 SKU 都会绑定同一组材料、工艺、限制和质检要求。
        </p>
        <div className="mt-3 grid grid-cols-2 gap-2">
          {([
            ["manufacturingMaterials", "材料 *"],
            ["manufacturingProcesses", "工艺 *"],
            ["manufacturingLimitations", "生产限制 *"],
            ["qualityChecks", "质检要求 *"],
          ] as const).map(([field, label]) => (
            <textarea
              key={field}
              aria-label={`批量${label}`}
              value={defaults[field]}
              onChange={event => onDefaultsChange(field, event.target.value)}
              placeholder={`${label}\n每行一项`}
              className="h-20 resize-none rounded-[12px] bg-white p-2.5 text-[10px] leading-4 outline-none ring-1 ring-cyan-100"
            />
          ))}
        </div>
      </div>

      <div
        role="status"
        aria-live="polite"
        className={`mt-3 rounded-[14px] px-3 py-2.5 ${
          combinationCount > 0 && combinationCount <= 100
            ? "bg-emerald-50 text-emerald-700"
            : "bg-amber-50 text-amber-700"
        }`}
      >
        <p className="text-[11px] font-extrabold">
          {combinationCount ? `将生成 ${combinationCount} 个规格` : "请至少填写一个销售属性选项"}
        </p>
        {combinationPreview.length > 0 && (
          <p className="mt-1 text-[9px] font-bold leading-4 opacity-75">
            预览：{combinationPreview.join("、")}
            {combinationCount > combinationPreview.length ? "…" : ""}
          </p>
        )}
      </div>
      <button
        type="button"
        disabled={busy || !ready}
        onClick={onGenerate}
        className="mt-3 h-11 w-full rounded-[15px] bg-slate-950 text-[13px] font-extrabold text-white disabled:opacity-40"
      >
        {busy ? "正在生成..." : `确认生成 ${combinationCount || 0} 个规格`}
      </button>
    </section>
  );
}
