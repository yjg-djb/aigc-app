import { PRODUCT_DISPLAY_OPTIONS, type ProductDisplayMode } from "./appInputLimits";

const WEARABLE_OPTIONS = PRODUCT_DISPLAY_OPTIONS.filter(option => option.group === "wearable");
const STANDALONE_OPTIONS = PRODUCT_DISPLAY_OPTIONS.filter(option => option.group === "standalone");

/** Plain-Chinese selector for how a product appears in the APP「展示」page. */
export function ProductDisplayModeField({
  value,
  disabled = false,
  onChange,
}: {
  value: ProductDisplayMode;
  disabled?: boolean;
  onChange: (value: ProductDisplayMode) => void;
}) {
  const selected = PRODUCT_DISPLAY_OPTIONS.find(option => option.value === value) ?? PRODUCT_DISPLAY_OPTIONS[PRODUCT_DISPLAY_OPTIONS.length - 1]!;

  return (
    <fieldset
      disabled={disabled}
      className="space-y-3 rounded-xl border border-slate-200 bg-slate-50/60 p-3.5 sm:col-span-2"
    >
      <legend className="px-1 text-[13px] font-semibold text-slate-900">APP 展示方式</legend>
      <p className="text-[12px] text-slate-500">
        选择商品在 APP「展示」页的呈现方式；不影响商品在「市场」和「创作」页的正常浏览。
      </p>

      <div className="space-y-2.5">
        <div className="space-y-1.5">
          <p className="text-[11px] font-medium text-slate-500">人物穿戴</p>
          <div className="flex flex-wrap gap-1.5" role="group" aria-label="人物穿戴部位">
            {WEARABLE_OPTIONS.map(option => {
              const active = value === option.value;
              return (
                <button
                  key={option.value}
                  type="button"
                  aria-pressed={active}
                  onClick={() => onChange(option.value)}
                  className={`h-8 rounded-lg px-3 text-[12px] font-medium transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-slate-900 disabled:opacity-40 ${
                    active
                      ? "bg-slate-900 text-white"
                      : "border border-slate-200 bg-white text-slate-700 hover:bg-slate-100"
                  }`}
                >
                  {option.shortLabel}
                </button>
              );
            })}
          </div>
        </div>

        <div className="space-y-1.5">
          <p className="text-[11px] font-medium text-slate-500">其他展示</p>
          <div className="flex flex-wrap gap-1.5" role="group" aria-label="其他展示方式">
            {STANDALONE_OPTIONS.map(option => {
              const active = value === option.value;
              return (
                <button
                  key={option.value}
                  type="button"
                  aria-pressed={active}
                  onClick={() => onChange(option.value)}
                  className={`h-8 rounded-lg px-3 text-[12px] font-medium transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-slate-900 disabled:opacity-40 ${
                    active
                      ? "bg-slate-900 text-white"
                      : "border border-slate-200 bg-white text-slate-700 hover:bg-slate-100"
                  }`}
                >
                  {option.shortLabel}
                </button>
              );
            })}
          </div>
        </div>
      </div>

      <p className="text-[12px] leading-5 text-slate-600">
        当前选择：<strong className="font-semibold text-slate-900">{selected.label}</strong> — {selected.hint}
      </p>
    </fieldset>
  );
}
