import { InfoTip } from "../../components/InfoTip";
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
      className="space-y-2.5 rounded-xl border border-slate-200 bg-slate-50/60 p-3.5 sm:col-span-2"
    >
      <legend className="sr-only">APP 展示方式</legend>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-1.5">
          <span className="text-[13px] font-semibold text-slate-900">APP 展示方式</span>
          <InfoTip
            label="APP 展示方式"
            text={`决定商品在 APP「展示」页的试穿或陈列方式，不影响「市场」与「创作」页浏览。当前：${selected.label} — ${selected.hint}`}
          />
        </div>
        <span className="rounded-md bg-white px-2 py-0.5 text-[11px] font-medium text-slate-700 ring-1 ring-slate-200">
          {selected.label}
        </span>
      </div>

      <div className="space-y-2">
        <div className="flex flex-wrap items-center gap-1.5" role="group" aria-label="人物穿戴部位">
          <span className="mr-1 text-[11px] font-medium text-slate-500">人物穿戴</span>
          {WEARABLE_OPTIONS.map(option => {
            const active = value === option.value;
            return (
              <button
                key={option.value}
                type="button"
                aria-pressed={active}
                onClick={() => onChange(option.value)}
                className={`h-8 rounded-md px-2.5 text-[12px] font-medium transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-slate-900 disabled:opacity-40 ${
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

        <div className="flex flex-wrap items-center gap-1.5" role="group" aria-label="其他展示方式">
          <span className="mr-1 text-[11px] font-medium text-slate-500">其他展示</span>
          {STANDALONE_OPTIONS.map(option => {
            const active = value === option.value;
            return (
              <button
                key={option.value}
                type="button"
                aria-pressed={active}
                onClick={() => onChange(option.value)}
                className={`h-8 rounded-md px-2.5 text-[12px] font-medium transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-slate-900 disabled:opacity-40 ${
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
    </fieldset>
  );
}
