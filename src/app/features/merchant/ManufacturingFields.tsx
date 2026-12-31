import { useState } from "react";
import { InfoTip } from "../../components/InfoTip";
import {
  CRAFT_MAX_WIDTH,
  CRAFT_MIN_WIDTH,
  CUSTOM_SCOPE_MAX_WIDTH,
  CUSTOM_SCOPE_MIN_WIDTH,
  PRODUCT_CUSTOM_SCOPE_MAX_ITEMS,
  findDuplicateCraft,
  validateCraftEntry,
  validateCustomScopeLabel,
} from "./appInputLimits";
import { addItem, ITEM_LIMIT, type CraftPresetGroup } from "./manufacturingPresets";

/** Selected items as removable tags, unselected presets as one-tap additions, plus a custom entry. */
export function ChipField({
  label,
  hint,
  value,
  onChange,
  presets,
  presetGroups,
  restrictTo,
  restrictHint,
  maxItems,
  craftMode = false,
}: {
  label: string;
  hint: string;
  value: readonly string[];
  onChange: (value: readonly string[]) => void;
  presets?: readonly string[];
  presetGroups?: readonly CraftPresetGroup[];
  restrictTo?: readonly string[];
  restrictHint?: string;
  maxItems?: number;
  craftMode?: boolean;
}) {
  const [draft, setDraft] = useState("");
  const [warning, setWarning] = useState("");
  const restricted = restrictTo !== undefined;
  const reachedLimit = maxItems !== undefined && value.length >= maxItems;
  const filterUnselected = (items: readonly string[]) =>
    items.filter(item => (craftMode ? !findDuplicateCraft(value, item) : !value.includes(item)));
  const suggestions = filterUnselected(restricted ? restrictTo : presets ?? []);
  const groupedSuggestions = !restricted && presetGroups?.length
    ? presetGroups
        .map(group => ({ ...group, items: filterUnselected(group.items) }))
        .filter(group => group.items.length > 0)
    : null;

  const add = (raw: string, fromPreset = false) => {
    const item = raw.trim();
    if (!item) return;
    if (craftMode) {
      if (fromPreset) {
        const dup = findDuplicateCraft(value, item);
        if (dup) {
          setWarning(dup === item ? `已添加「${item}」` : `与已有工艺「${dup}」同义，无需重复添加`);
          return;
        }
        if (maxItems !== undefined && value.length >= maxItems) {
          setWarning(`每件商品最多选择 ${maxItems} 项工艺`);
          return;
        }
      } else {
        const issue = validateCraftEntry(item, value, maxItems);
        if (issue) {
          setWarning(issue);
          return;
        }
      }
    } else if (maxItems !== undefined && value.length >= maxItems) {
      setWarning(`最多选择 ${maxItems} 项`);
      return;
    } else if (value.includes(item)) {
      setWarning(`已添加「${item}」`);
      return;
    }
    setWarning("");
    onChange(addItem(value, item, { maxItems, craftSynonymDedup: craftMode }));
    if (!fromPreset) setDraft("");
  };

  const tipText = [hint, restricted ? restrictHint : ""].filter(Boolean).join(" ");

  return (
    <div className="space-y-2 rounded-lg border border-slate-200 bg-slate-50/70 p-3">
      <div className="flex items-center gap-1.5">
        <span className="text-[12px] font-semibold text-slate-900">{label}</span>
        {tipText && <InfoTip label={label} text={tipText} />}
      </div>
      <fieldset aria-label={label} className="m-0 space-y-2 border-0 p-0">
        {maxItems !== undefined && (
          <div className="flex justify-end">
            <span className="shrink-0 text-[11px] font-medium tabular-nums text-slate-500">
              已选 {value.length}/{maxItems}
            </span>
          </div>
        )}
        <div className="flex flex-wrap gap-1.5" aria-label={`已选${label}`}>
          {value.length ? value.map(item => (
            <button
              key={item}
              type="button"
              onClick={() => { setWarning(""); onChange(value.filter(other => other !== item)); }}
              aria-label={`移除${label}：${item}`}
              className="rounded-md bg-slate-900 px-2.5 py-1 text-[11px] font-medium text-white hover:bg-slate-800"
            >
              {item} ×
            </button>
          )) : <span className="text-[11px] text-slate-400">尚未选择</span>}
        </div>
        {groupedSuggestions && groupedSuggestions.length > 0 ? (
          <div className="space-y-2 pt-0.5" aria-label={`可添加的${label}`}>
            {groupedSuggestions.map(group => (
              <div key={group.group} className="space-y-1">
                <div className="flex items-center gap-1.5 text-[10px] font-medium text-slate-500">
                  <span className="font-semibold text-slate-600">{group.group}</span>
                  <span>·</span>
                  <span>{group.hint}</span>
                </div>
                <div className="flex flex-wrap gap-1.5">
                  {group.items.map(item => (
                    <button
                      key={item}
                      type="button"
                      disabled={reachedLimit}
                      onClick={() => add(item, true)}
                      aria-label={`添加${label}：${item}`}
                      className="rounded-md border border-slate-200 bg-white px-2.5 py-1 text-[11px] font-medium text-slate-700 hover:bg-slate-100 disabled:cursor-not-allowed disabled:opacity-40"
                    >
                      + {item}
                    </button>
                  ))}
                </div>
              </div>
            ))}
          </div>
        ) : suggestions.length > 0 && (
          <div className="flex flex-wrap gap-1.5" aria-label={`可添加的${label}`}>
            {suggestions.map(item => (
              <button
                key={item}
                type="button"
                disabled={reachedLimit}
                onClick={() => add(item, true)}
                aria-label={`添加${label}：${item}`}
                className="rounded-md border border-slate-200 bg-white px-2.5 py-1 text-[11px] font-medium text-slate-700 hover:bg-slate-100 disabled:cursor-not-allowed disabled:opacity-40"
              >
                + {item}
              </button>
            ))}
          </div>
        )}
        {!restricted && (
          <div className="flex gap-2">
            <input
              value={draft}
              maxLength={ITEM_LIMIT}
              disabled={reachedLimit}
              onChange={event => { setDraft(event.target.value); if (warning) setWarning(""); }}
              aria-label={`自定义${label}`}
              onKeyDown={event => { if (event.key === "Enter") { event.preventDefault(); add(draft); } }}
              placeholder={craftMode ? `自定义工艺（${CRAFT_MIN_WIDTH}–${CRAFT_MAX_WIDTH} 字）` : `其他${label}`}
              className="h-10 min-w-0 flex-1 rounded-lg border border-slate-200 bg-white px-3 text-[12px] text-slate-900 outline-none focus:border-slate-400 disabled:opacity-50"
            />
            <button
              type="button"
              disabled={!draft.trim() || reachedLimit}
              onClick={() => add(draft)}
              className="h-10 shrink-0 whitespace-nowrap rounded-lg bg-slate-900 px-4 text-[12px] font-semibold text-white hover:bg-slate-800 disabled:opacity-40"
            >
              添加
            </button>
          </div>
        )}
        {warning && <p role="alert" className="text-[11px] font-medium text-rose-700">{warning}</p>}
      </fieldset>
    </div>
  );
}

export type FixedRow = { readonly label: string; readonly value: string };
export type EditableRow = { readonly label: string; readonly options: readonly string[] };

/** Fixed attributes: a name and the boundary that must not change. */
export function FixedRows({ rows, onChange, labels }: { rows: readonly FixedRow[]; onChange: (rows: readonly FixedRow[]) => void; labels: readonly string[] }) {
  const set = (index: number, patch: Partial<FixedRow>) => onChange(rows.map((row, at) => at === index ? { ...row, ...patch } : row));
  return (
    <div className="space-y-2 rounded-lg border border-slate-200 bg-slate-50/70 p-3">
      <div className="flex items-center gap-1.5">
        <span className="text-[12px] font-semibold text-slate-900">固定不可变项（选填）</span>
        <InfoTip label="固定不可变项" text="例如：版型＝宽松落肩。买家在 APP 创作页设计时会保持这些结构不变。" />
      </div>
      <fieldset aria-label="固定不可变项（选填）" className="m-0 space-y-2 border-0 p-0">
        {rows.map((row, index) => (
          <div key={index} className="grid grid-cols-2 gap-2">
            <input
              value={row.label}
              maxLength={60}
              onChange={event => set(index, { label: event.target.value })}
              aria-label={`固定属性名称 ${index + 1}`}
              placeholder="名称"
              className="h-10 rounded-lg border border-slate-200 bg-white px-3 text-[12px] text-slate-900 outline-none focus:border-slate-400"
            />
            <div className="flex gap-2">
              <input
                value={row.value}
                maxLength={160}
                onChange={event => set(index, { value: event.target.value })}
                aria-label={`固定属性边界 ${index + 1}`}
                placeholder="不可变说明"
                className="h-10 min-w-0 flex-1 rounded-lg border border-slate-200 bg-white px-3 text-[12px] text-slate-900 outline-none focus:border-slate-400"
              />
              <button
                type="button"
                onClick={() => onChange(rows.filter((_, at) => at !== index))}
                aria-label={`删除固定属性 ${index + 1}`}
                className="h-10 shrink-0 whitespace-nowrap rounded-lg border border-slate-200 bg-white px-3 text-[12px] font-medium text-slate-700 hover:bg-slate-100"
              >
                ×
              </button>
            </div>
          </div>
        ))}
        <div className="flex flex-wrap gap-1.5">
          {labels.filter(label => !rows.some(row => row.label === label)).map(label => (
            <button
              key={label}
              type="button"
              onClick={() => onChange([...rows, { label, value: "" }])}
              className="rounded-md border border-slate-200 bg-white px-2.5 py-1 text-[11px] font-medium text-slate-700 hover:bg-slate-100"
            >
              + {label}
            </button>
          ))}
          <button
            type="button"
            onClick={() => onChange([...rows, { label: "", value: "" }])}
            className="rounded-md border border-slate-200 bg-white px-2.5 py-1 text-[11px] font-medium text-slate-700 hover:bg-slate-100"
          >
            + 其他
          </button>
        </div>
      </fieldset>
    </div>
  );
}

/** Editable attributes: a name and the options a buyer may choose in the APP. */
export function EditableRows({
  rows,
  onChange,
  labels,
  maxRows = PRODUCT_CUSTOM_SCOPE_MAX_ITEMS,
  title = "可编辑属性（用户可以选的部分）",
}: {
  rows: readonly EditableRow[];
  onChange: (rows: readonly EditableRow[]) => void;
  labels: readonly string[];
  maxRows?: number;
  title?: string;
}) {
  const [drafts, setDrafts] = useState<Readonly<Record<number, string>>>({});
  const [customScopeDraft, setCustomScopeDraft] = useState("");
  const [scopeWarning, setScopeWarning] = useState("");
  const [rowWarnings, setRowWarnings] = useState<Readonly<Record<number, string>>>({});

  const reachedMaxRows = rows.length >= maxRows;

  const set = (index: number, patch: Partial<EditableRow>) => {
    if (patch.label !== undefined) {
      const otherLabels = rows.filter((_, at) => at !== index).map(item => item.label);
      const issue = patch.label.trim() ? validateCustomScopeLabel(patch.label, otherLabels) : null;
      setRowWarnings(current => ({ ...current, [index]: issue ?? "" }));
    }
    onChange(rows.map((row, at) => at === index ? { ...row, ...patch } : row));
  };

  const addOption = (index: number) => {
    const row = rows[index];
    if (!row) return;
    const candidate = (drafts[index] ?? "").trim();
    if (!candidate) return;
    set(index, { options: addItem(row.options, candidate) });
    setDrafts(current => ({ ...current, [index]: "" }));
  };

  const addScope = (rawLabel: string) => {
    if (reachedMaxRows) {
      setScopeWarning(`每件商品最多设置 ${maxRows} 项可定制内容`);
      return;
    }
    const existingLabels = rows.map(row => row.label);
    const issue = validateCustomScopeLabel(rawLabel, existingLabels);
    if (issue) {
      setScopeWarning(issue);
      return;
    }
    setScopeWarning("");
    onChange([...rows, { label: rawLabel.trim(), options: [] }]);
    setCustomScopeDraft("");
  };

  return (
    <div className="space-y-2 rounded-lg border border-slate-200 bg-slate-50/70 p-3">
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-1.5">
          <span className="text-[12px] font-semibold text-slate-900">{title}</span>
          <InfoTip
            label={title}
            text={`每项名称 ${CUSTOM_SCOPE_MIN_WIDTH}–${CUSTOM_SCOPE_MAX_WIDTH} 字，最多 ${maxRows} 项。颜色、尺码、材质、型号请在「规格与库存」维护，无需在此重复添加。`}
          />
        </div>
        <span className="shrink-0 text-[11px] font-medium tabular-nums text-slate-500">
          已选 {rows.length}/{maxRows}
        </span>
      </div>
      <fieldset aria-label={title} className="m-0 space-y-2 border-0 p-0">
        {rows.map((row, index) => (
          <div key={index} className="space-y-2 rounded-lg border border-slate-200 bg-white p-3">
            <div className="flex gap-2">
              <input
                value={row.label}
                maxLength={60}
                onChange={event => set(index, { label: event.target.value })}
                aria-label={`可编辑属性名称 ${index + 1}`}
                placeholder={`内容名称（${CUSTOM_SCOPE_MIN_WIDTH}–${CUSTOM_SCOPE_MAX_WIDTH} 字）`}
                className="h-10 min-w-0 flex-1 rounded-lg border border-slate-200 bg-slate-50 px-3 text-[12px] text-slate-900 outline-none focus:border-slate-400 focus:bg-white"
              />
              <button
                type="button"
                onClick={() => {
                  setRowWarnings(current => { const next = { ...current }; delete next[index]; return next; });
                  onChange(rows.filter((_, at) => at !== index));
                }}
                aria-label={`删除可编辑属性 ${index + 1}`}
                className="h-10 shrink-0 whitespace-nowrap rounded-lg border border-slate-200 bg-white px-3 text-[12px] font-medium text-slate-700 hover:bg-slate-100"
              >
                ×
              </button>
            </div>
            {rowWarnings[index] && <p role="alert" className="text-[11px] font-medium text-rose-700">{rowWarnings[index]}</p>}
            <div className="flex flex-wrap gap-1.5">
              {row.options.map(option => (
                <button
                  key={option}
                  type="button"
                  onClick={() => set(index, { options: row.options.filter(other => other !== option) })}
                  aria-label={`移除选项：${option}`}
                  className="rounded-md bg-slate-900 px-2.5 py-1 text-[11px] font-medium text-white hover:bg-slate-800"
                >
                  {option} ×
                </button>
              ))}
            </div>
            <div className="flex gap-2">
              <input
                value={drafts[index] ?? ""}
                maxLength={ITEM_LIMIT}
                onChange={event => setDrafts(current => ({ ...current, [index]: event.target.value }))}
                aria-label={`添加选项 ${index + 1}`}
                onKeyDown={event => { if (event.key === "Enter") { event.preventDefault(); addOption(index); } }}
                placeholder="选项，例如：左胸 / 衬线体"
                className="h-10 min-w-0 flex-1 rounded-lg border border-slate-200 bg-slate-50 px-3 text-[12px] text-slate-900 outline-none focus:border-slate-400 focus:bg-white"
              />
              <button
                type="button"
                disabled={!(drafts[index] ?? "").trim()}
                onClick={() => addOption(index)}
                className="h-10 shrink-0 whitespace-nowrap rounded-lg bg-slate-900 px-4 text-[12px] font-semibold text-white hover:bg-slate-800 disabled:opacity-40"
              >
                添加
              </button>
            </div>
          </div>
        ))}
        <div className="flex flex-wrap gap-1.5">
          {labels.filter(label => !rows.some(row => row.label === label)).map(label => (
            <button
              key={label}
              type="button"
              disabled={reachedMaxRows}
              onClick={() => addScope(label)}
              className="rounded-md border border-slate-200 bg-white px-2.5 py-1 text-[11px] font-medium text-slate-700 hover:bg-slate-100 disabled:cursor-not-allowed disabled:opacity-40"
            >
              + {label}
            </button>
          ))}
        </div>
        <div className="flex gap-2">
          <input
            value={customScopeDraft}
            maxLength={20}
            disabled={reachedMaxRows}
            onChange={event => { setCustomScopeDraft(event.target.value); if (scopeWarning) setScopeWarning(""); }}
            onKeyDown={event => { if (event.key === "Enter") { event.preventDefault(); addScope(customScopeDraft); } }}
            aria-label="自定义可定制内容"
            placeholder={`自定义可定制内容（${CUSTOM_SCOPE_MIN_WIDTH}–${CUSTOM_SCOPE_MAX_WIDTH} 字，如：徽章）`}
            className="h-10 min-w-0 flex-1 rounded-lg border border-slate-200 bg-white px-3 text-[12px] text-slate-900 outline-none focus:border-slate-400 disabled:opacity-50"
          />
          <button
            type="button"
            disabled={!customScopeDraft.trim() || reachedMaxRows}
            onClick={() => addScope(customScopeDraft)}
            className="h-10 shrink-0 whitespace-nowrap rounded-lg border border-slate-200 bg-white px-3 text-[12px] font-semibold text-slate-900 hover:bg-slate-100 disabled:opacity-40"
          >
            添加内容
          </button>
        </div>
        {scopeWarning && <p role="alert" className="text-[11px] font-medium text-rose-700">{scopeWarning}</p>}
      </fieldset>
    </div>
  );
}
