import { Check, X } from "lucide-react";
import type { CreativeTemplate } from "../data/createTemplates";
import { useDialogAccessibility } from "../hooks/useDialogAccessibility";
import { ACTION_GRADIENT as AG } from "../styles/tokens";

type ColorOption = [string, string];

export function CreativeProductAttributesSheet({
  open,
  template,
  materialOptions,
  colorOptions,
  sizeOptions,
  positionOptions,
  activeMaterial,
  activeTone,
  activeAccent,
  activeSize,
  activePosition,
  engraving,
  onMaterialChange,
  onToneChange,
  onAccentChange,
  onSizeChange,
  onPositionChange,
  onEngravingChange,
  onClose,
}: {
  open: boolean;
  template: CreativeTemplate | null;
  materialOptions: string[];
  colorOptions: ColorOption[];
  sizeOptions: string[];
  positionOptions: string[];
  activeMaterial?: string;
  activeTone?: ColorOption;
  activeAccent?: ColorOption;
  activeSize?: string;
  activePosition?: string;
  engraving: string;
  onMaterialChange: (value: string) => void;
  onToneChange: (value: string) => void;
  onAccentChange: (value: string) => void;
  onSizeChange: (value: string) => void;
  onPositionChange: (value: string) => void;
  onEngravingChange: (value: string) => void;
  onClose: () => void;
}) {
  const dialogRef = useDialogAccessibility<HTMLDivElement>(open && Boolean(template), onClose);
  if (!open || !template) return null;

  return (
    <div ref={dialogRef} data-testid="creative-product-attributes" data-dialog-layer className="absolute inset-0 z-50 flex items-end bg-slate-950/24 backdrop-blur-[2px]">
      <button tabIndex={-1} aria-hidden="true" className="absolute inset-0 cursor-default" onClick={onClose} aria-label="关闭属性设置" />
      <div role="dialog" aria-modal="true" aria-labelledby="creative-attributes-title" className="relative max-h-[78%] w-full overflow-y-auto rounded-t-[30px] bg-white px-4 pb-4 pt-3 shadow-[0_-18px_52px_rgba(15,23,42,0.18)] scrollbar-hide">
        <div className="mx-auto mb-2.5 h-1 w-10 rounded-full bg-slate-200" />
        <div className="mb-3 flex items-start justify-between gap-3">
          <div>
            <h3 id="creative-attributes-title" className="text-[18px] font-extrabold text-slate-950">属性设置</h3>
            <p className="mt-0.5 text-[11px] font-semibold text-slate-400">{template.title}</p>
            <p className="mt-1 text-[9px] font-bold text-cyan-700">
              {[activeMaterial, activeTone?.[0], activeSize].filter(Boolean).join(" · ")}
            </p>
          </div>
          <button
            onClick={onClose}
            className="flex h-8 w-8 flex-shrink-0 items-center justify-center rounded-full bg-slate-100 text-slate-500"
            aria-label="完成属性设置"
          >
            <X size={15} />
          </button>
        </div>

        <div className="space-y-2.5">
          {materialOptions.length > 0 && (
            <div className="rounded-[18px] bg-slate-50/90 p-3 ring-1 ring-slate-200/80">
              <div className="mb-2 flex items-center justify-between">
                <p className="text-[11px] font-extrabold text-slate-700">材质</p>
                <span className="text-[9px] font-bold text-slate-400">{activeMaterial}</span>
              </div>
              <div className="flex flex-wrap gap-1.5">
                {materialOptions.map(item => (
                  <button
                    key={item}
                    onClick={() => onMaterialChange(item)}
                    aria-pressed={activeMaterial === item}
                    className={`flex h-8 items-center gap-1 rounded-full px-3 text-[11px] font-extrabold transition-all ${
                      activeMaterial === item
                        ? "bg-slate-950 text-white shadow-[0_6px_14px_rgba(15,23,42,0.18)] ring-2 ring-cyan-300/80"
                        : "bg-white text-slate-600 ring-1 ring-slate-200"
                    }`}
                  >
                    {activeMaterial === item && <Check size={11} strokeWidth={3} />}
                    {item}
                  </button>
                ))}
              </div>
            </div>
          )}

          {colorOptions.length > 0 && (
            <div className="rounded-[18px] bg-slate-50/90 p-3 ring-1 ring-slate-200/80">
              <div className="mb-2 flex items-center justify-between">
                <p className="text-[11px] font-extrabold text-slate-700">{template.kind === "clothing" || template.kind === "gear" ? "主色" : "颜色"}</p>
                <span className="text-[9px] font-bold text-slate-400">{activeTone?.[0]}</span>
              </div>
              <div className="grid grid-cols-4 gap-1.5">
                {colorOptions.map(([label, color]) => (
                  <button
                    key={label}
                    onClick={() => onToneChange(label)}
                    aria-pressed={activeTone?.[0] === label}
                    className={`relative min-w-0 rounded-[14px] p-2 text-left transition-all ${
                      activeTone?.[0] === label
                        ? "bg-white shadow-sm ring-2 ring-slate-950"
                        : "bg-white/75 ring-1 ring-slate-200"
                    }`}
                  >
                    <span className="mb-1.5 block h-6 w-6 rounded-full border-2 border-white shadow-[0_2px_7px_rgba(15,23,42,0.16)]" style={{background:color}} />
                    <span className="block truncate text-[10px] font-extrabold text-slate-700">{label}</span>
                    {activeTone?.[0] === label && (
                      <span className="absolute right-1.5 top-1.5 flex h-4 w-4 items-center justify-center rounded-full bg-slate-950 text-white">
                        <Check size={9} strokeWidth={3} />
                      </span>
                    )}
                  </button>
                ))}
              </div>
            </div>
          )}

          {template.attrs.accentColors && (
            <div className="rounded-[18px] bg-slate-50/90 p-3 ring-1 ring-slate-200/80">
              <div className="mb-2 flex items-center justify-between">
                <p className="text-[11px] font-extrabold text-slate-700">辅色</p>
                <span className="text-[9px] font-bold text-slate-400">{activeAccent?.[0]}</span>
              </div>
              <div className="grid grid-cols-4 gap-1.5">
                {template.attrs.accentColors.map(([label, color]) => (
                  <button
                    key={label}
                    onClick={() => onAccentChange(label)}
                    aria-pressed={activeAccent?.[0] === label}
                    className={`relative min-w-0 rounded-[14px] p-2 text-left transition-all ${
                      activeAccent?.[0] === label
                        ? "bg-white shadow-sm ring-2 ring-slate-950"
                        : "bg-white/75 ring-1 ring-slate-200"
                    }`}
                  >
                    <span className="mb-1.5 block h-6 w-6 rounded-full border-2 border-white shadow-[0_2px_7px_rgba(15,23,42,0.16)]" style={{background:color}} />
                    <span className="block truncate text-[10px] font-extrabold text-slate-700">{label}</span>
                    {activeAccent?.[0] === label && (
                      <span className="absolute right-1.5 top-1.5 flex h-4 w-4 items-center justify-center rounded-full bg-slate-950 text-white">
                        <Check size={9} strokeWidth={3} />
                      </span>
                    )}
                  </button>
                ))}
              </div>
            </div>
          )}

          <div className="grid grid-cols-[1fr_1.08fr] gap-2.5">
            {sizeOptions.length > 0 && (
              <div className="rounded-[18px] bg-slate-50/90 p-3 ring-1 ring-slate-200/80">
                <div className="mb-2 flex items-center justify-between">
                  <p className="text-[11px] font-extrabold text-slate-700">{template.kind === "gear" ? "板长" : template.kind === "clothing" ? "尺码" : "尺寸"}</p>
                  <span className="text-[9px] font-bold text-slate-400">{activeSize}</span>
                </div>
                <div className="flex flex-wrap gap-1.5">
                  {sizeOptions.map(item => (
                    <button
                      key={item}
                      onClick={() => onSizeChange(item)}
                      aria-pressed={activeSize === item}
                      className={`flex h-8 items-center gap-1 rounded-full px-2.5 text-[10px] font-extrabold transition-all ${
                        activeSize === item
                          ? "bg-slate-950 text-white shadow-sm ring-2 ring-cyan-300/80"
                          : "bg-white text-slate-600 ring-1 ring-slate-200"
                      }`}
                    >
                      {activeSize === item && <Check size={10} strokeWidth={3} />}
                      {item}
                    </button>
                  ))}
                </div>
              </div>
            )}
            <div className="rounded-[18px] bg-slate-50/90 p-3 ring-1 ring-slate-200/80">
              <div className="mb-2 flex items-center justify-between">
                <p className="text-[11px] font-extrabold text-slate-700">{template.attrs.engraveLabel ?? "刻字"}</p>
                <span className="text-[9px] font-bold text-slate-400">{engraving.length}/16</span>
              </div>
              <div className="rounded-[13px] bg-white px-2.5 py-2 ring-1 ring-slate-200 focus-within:ring-2 focus-within:ring-cyan-200">
                <input
                  value={engraving}
                  onChange={event => onEngravingChange(event.target.value.slice(0, 16))}
                  placeholder="名字 / 日期 / 暗号"
                  className="w-full bg-transparent text-[11px] outline-none placeholder:text-slate-400"
                />
              </div>
            </div>
          </div>

          {positionOptions.length > 0 && (
            <div className="rounded-[18px] bg-slate-50/90 p-3 ring-1 ring-slate-200/80">
              <div className="mb-2 flex items-center justify-between">
                <p className="text-[11px] font-extrabold text-slate-700">{template.kind === "gear" ? "图案 / 贴纸位置" : "图案位置"}</p>
                <span className="text-[9px] font-bold text-slate-400">{activePosition}</span>
              </div>
              <div className="flex flex-wrap gap-1.5">
                {positionOptions.map(item => (
                  <button
                    key={item}
                    onClick={() => onPositionChange(item)}
                    aria-pressed={activePosition === item}
                    className={`flex h-8 items-center gap-1 rounded-full px-3 text-[10px] font-extrabold transition-all ${
                      activePosition === item
                        ? "bg-slate-950 text-white shadow-sm ring-2 ring-cyan-300/80"
                        : "bg-white text-slate-600 ring-1 ring-slate-200"
                    }`}
                  >
                    {activePosition === item && <Check size={10} strokeWidth={3} />}
                    {item}
                  </button>
                ))}
              </div>
            </div>
          )}

          <button
            onClick={onClose}
            className="h-11 w-full rounded-[15px] text-[13px] font-extrabold text-white shadow-[0_9px_22px_rgba(15,23,42,0.18)]"
            style={{background:AG}}
          >
            应用属性
          </button>
        </div>
      </div>
    </div>
  );
}
