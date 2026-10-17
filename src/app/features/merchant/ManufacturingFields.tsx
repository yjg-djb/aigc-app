import { useState } from "react";
import { addItem, ITEM_LIMIT } from "./manufacturingPresets";

/** Selected items as removable tags, unselected presets as one-tap additions, plus a custom entry. */
export function ChipField({ label, hint, value, onChange, presets, restrictTo, restrictHint }: {
  label: string; hint: string; value: readonly string[]; onChange: (value: readonly string[]) => void;
  presets?: readonly string[]; restrictTo?: readonly string[]; restrictHint?: string;
}) {
  const [draft, setDraft] = useState("");
  const restricted = restrictTo !== undefined;
  const suggestions = (restricted ? restrictTo : presets ?? []).filter(item => !value.includes(item));
  const add = (item: string) => { onChange(addItem(value, item)); setDraft(""); };
  return <fieldset className="space-y-2 rounded-[13px] bg-slate-50 p-3 ring-1 ring-slate-200">
    <legend className="text-[11px] font-extrabold text-slate-700">{label}</legend>
    <p className="text-[10px] font-bold text-slate-400">{hint}</p>
    <div className="flex flex-wrap gap-2" aria-label={`已选${label}`}>
      {value.length ? value.map(item => <button key={item} type="button" onClick={() => onChange(value.filter(other => other !== item))} aria-label={`移除${label}：${item}`}
        className="rounded-full bg-indigo-50 px-3 py-1 text-[11px] font-bold text-indigo-700 ring-1 ring-indigo-100">{item} ×</button>)
        : <span className="text-[10px] font-bold text-slate-400">尚未选择</span>}
    </div>
    {suggestions.length > 0 && <div className="flex flex-wrap gap-2" aria-label={`可添加的${label}`}>
      {suggestions.map(item => <button key={item} type="button" onClick={() => add(item)} aria-label={`添加${label}：${item}`}
        className="rounded-full bg-white px-3 py-1 text-[11px] font-bold text-slate-700 ring-1 ring-slate-200">+ {item}</button>)}
    </div>}
    {restricted ? restrictHint && <p className="text-[10px] font-bold text-slate-400">{restrictHint}</p>
      : <div className="flex gap-2"><input value={draft} maxLength={ITEM_LIMIT} onChange={event => setDraft(event.target.value)} aria-label={`自定义${label}`}
          onKeyDown={event => { if (event.key === "Enter") { event.preventDefault(); add(draft); } }} placeholder={`其他${label}`}
          className="h-11 w-full rounded-[13px] bg-white px-3 text-[11px] ring-1 ring-slate-200" />
        <button type="button" disabled={!draft.trim()} onClick={() => add(draft)} className="h-11 rounded-[13px] bg-slate-950 px-4 text-[11px] font-extrabold text-white disabled:opacity-40">添加</button></div>}
  </fieldset>;
}

export type FixedRow = { readonly label: string; readonly value: string };
export type EditableRow = { readonly label: string; readonly options: readonly string[] };

/** Fixed attributes: a name and the boundary that must not change. */
export function FixedRows({ rows, onChange, labels }: { rows: readonly FixedRow[]; onChange: (rows: readonly FixedRow[]) => void; labels: readonly string[] }) {
  const set = (index: number, patch: Partial<FixedRow>) => onChange(rows.map((row, at) => at === index ? { ...row, ...patch } : row));
  return <fieldset className="space-y-2 rounded-[13px] bg-slate-50 p-3 ring-1 ring-slate-200">
    <legend className="text-[11px] font-extrabold text-slate-700">固定属性（不能改的部分）</legend>
    <p className="text-[10px] font-bold text-slate-400">例如：版型＝宽松落肩。AI 设计时会保持这些不变。</p>
    {rows.map((row, index) => <div key={index} className="grid grid-cols-2 gap-2">
      <input value={row.label} maxLength={60} onChange={event => set(index, { label: event.target.value })} aria-label={`固定属性名称 ${index + 1}`} placeholder="名称" className="h-11 rounded-[13px] bg-white px-3 text-[11px] ring-1 ring-slate-200" />
      <div className="flex gap-2"><input value={row.value} maxLength={160} onChange={event => set(index, { value: event.target.value })} aria-label={`固定属性边界 ${index + 1}`} placeholder="不可变边界" className="h-11 w-full rounded-[13px] bg-white px-3 text-[11px] ring-1 ring-slate-200" />
        <button type="button" onClick={() => onChange(rows.filter((_, at) => at !== index))} aria-label={`删除固定属性 ${index + 1}`} className="h-11 rounded-[13px] bg-white px-3 text-[11px] font-bold text-slate-700 ring-1 ring-slate-200">×</button></div>
    </div>)}
    <div className="flex flex-wrap gap-2">{labels.filter(label => !rows.some(row => row.label === label)).map(label =>
      <button key={label} type="button" onClick={() => onChange([...rows, { label, value: "" }])} className="rounded-full bg-white px-3 py-1 text-[11px] font-bold text-slate-700 ring-1 ring-slate-200">+ {label}</button>)}
      <button type="button" onClick={() => onChange([...rows, { label: "", value: "" }])} className="rounded-full bg-white px-3 py-1 text-[11px] font-bold text-slate-700 ring-1 ring-slate-200">+ 其他</button></div>
  </fieldset>;
}

/** Editable attributes: a name and the options a buyer may choose in the APP. */
export function EditableRows({ rows, onChange, labels }: { rows: readonly EditableRow[]; onChange: (rows: readonly EditableRow[]) => void; labels: readonly string[] }) {
  const [drafts, setDrafts] = useState<Readonly<Record<number, string>>>({});
  const set = (index: number, patch: Partial<EditableRow>) => onChange(rows.map((row, at) => at === index ? { ...row, ...patch } : row));
  const addOption = (index: number) => { const row = rows[index]; if (!row) return; set(index, { options: addItem(row.options, drafts[index] ?? "") }); setDrafts(current => ({ ...current, [index]: "" })); };
  return <fieldset className="space-y-2 rounded-[13px] bg-slate-50 p-3 ring-1 ring-slate-200">
    <legend className="text-[11px] font-extrabold text-slate-700">可编辑属性（用户可以选的部分）</legend>
    <p className="text-[10px] font-bold text-slate-400">例如：印花位置＝左胸、后背。用户在 APP 创作时从这些选项里选择。</p>
    {rows.map((row, index) => <div key={index} className="space-y-2 rounded-[13px] bg-white p-3 ring-1 ring-slate-200">
      <div className="flex gap-2"><input value={row.label} maxLength={60} onChange={event => set(index, { label: event.target.value })} aria-label={`可编辑属性名称 ${index + 1}`} placeholder="名称" className="h-11 w-full rounded-[13px] bg-slate-50 px-3 text-[11px] ring-1 ring-slate-200" />
        <button type="button" onClick={() => onChange(rows.filter((_, at) => at !== index))} aria-label={`删除可编辑属性 ${index + 1}`} className="h-11 rounded-[13px] bg-white px-3 text-[11px] font-bold text-slate-700 ring-1 ring-slate-200">×</button></div>
      <div className="flex flex-wrap gap-2">{row.options.map(option => <button key={option} type="button" onClick={() => set(index, { options: row.options.filter(other => other !== option) })} aria-label={`移除选项：${option}`}
        className="rounded-full bg-indigo-50 px-3 py-1 text-[11px] font-bold text-indigo-700 ring-1 ring-indigo-100">{option} ×</button>)}</div>
      <div className="flex gap-2"><input value={drafts[index] ?? ""} maxLength={ITEM_LIMIT} onChange={event => setDrafts(current => ({ ...current, [index]: event.target.value }))} aria-label={`添加选项 ${index + 1}`}
          onKeyDown={event => { if (event.key === "Enter") { event.preventDefault(); addOption(index); } }} placeholder="选项，例如：左胸" className="h-11 w-full rounded-[13px] bg-slate-50 px-3 text-[11px] ring-1 ring-slate-200" />
        <button type="button" disabled={!(drafts[index] ?? "").trim()} onClick={() => addOption(index)} className="h-11 rounded-[13px] bg-slate-950 px-4 text-[11px] font-extrabold text-white disabled:opacity-40">添加</button></div>
    </div>)}
    <div className="flex flex-wrap gap-2">{labels.filter(label => !rows.some(row => row.label === label)).map(label =>
      <button key={label} type="button" onClick={() => onChange([...rows, { label, options: [] }])} className="rounded-full bg-white px-3 py-1 text-[11px] font-bold text-slate-700 ring-1 ring-slate-200">+ {label}</button>)}
      <button type="button" onClick={() => onChange([...rows, { label: "", options: [] }])} className="rounded-full bg-white px-3 py-1 text-[11px] font-bold text-slate-700 ring-1 ring-slate-200">+ 其他</button></div>
  </fieldset>;
}
