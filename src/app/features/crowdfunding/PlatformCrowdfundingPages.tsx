import { useCallback, useEffect, useState } from "react";
import {
  formatDate, formatYuan, listReviewQueue, readCommunitySettings, reviewCampaign, saveCommunitySettings,
  type CommunitySettings, type CommunitySettingsRecord, type StoreCampaign,
} from "./api";

const input = "min-h-10 w-full rounded-lg border border-slate-200 bg-white px-3 text-[14px] outline-none focus:border-slate-900";

/** Platform · 众筹审核 (user-approved 2026-11-04): automatic checks beside the human ones; a rejection needs a reason the store sees. */
export function PlatformCrowdfundingReview({ canReview }: { canReview: boolean }) {
  const [items, setItems] = useState<StoreCampaign[] | null>(null), [selected, setSelected] = useState<string | null>(null);
  const [note, setNote] = useState(""), [busy, setBusy] = useState(false), [error, setError] = useState(""), [notice, setNotice] = useState("");
  const load = useCallback(async () => {
    try { const result = await listReviewQueue(); setItems(result.items); setSelected(current => result.items.some(item => item.id === current) ? current : result.items[0]?.id ?? null); setError(""); }
    catch (e) { setError(e instanceof Error ? e.message : "审核列表读取失败"); }
  }, []);
  useEffect(() => { void load(); }, [load]);
  const item = items?.find(entry => entry.id === selected) ?? null;
  const decide = async (action: "approve" | "reject") => {
    if (!item) return;
    setBusy(true); setError(""); setNotice("");
    try { await reviewCampaign(item.id, action, note.trim(), item.version); setNote(""); setNotice(action === "approve" ? `「${item.title}」已通过并上线` : `已驳回「${item.title}」，店铺会看到原因`); await load(); }
    catch (e) { setError(e instanceof Error ? e.message : "审核失败，请刷新后重试"); } finally { setBusy(false); }
  };
  const checks = item?.checks;
  const check = (ok: boolean | undefined, text: string) => <li className="flex gap-2 py-1"><span className={ok ? "font-bold text-emerald-700" : "font-bold text-rose-700"}>{ok ? "✓" : "✕"}</span>{text}</li>;
  return <section className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_minmax(0,1.1fr)]">
    <div className="rounded-xl border border-slate-200 bg-white p-5">
      <h2 className="text-[16px] font-bold">待审核{items ? ` · ${items.length}` : ""}</h2>
      {error && <p role="alert" className="mt-3 rounded-lg bg-rose-50 p-3 text-[13px] text-rose-800">{error}</p>}
      {notice && <p role="status" className="mt-3 rounded-lg bg-emerald-50 p-3 text-[13px] text-emerald-800">{notice}</p>}
      {!items ? <p role="status" className="mt-4 text-[13px] text-slate-500">正在读取…</p> : items.length === 0 ? <p className="mt-4 text-[13px] text-slate-500">没有待审核的众筹。</p> :
        <ul className="mt-3 divide-y divide-slate-100">{items.map(entry => <li key={entry.id}><button type="button" onClick={() => setSelected(entry.id)}
          className={`flex w-full items-center gap-3 rounded-lg px-2 py-2.5 text-left text-[13px] ${entry.id === selected ? "bg-slate-100" : ""}`}>
          {entry.cover_url ? <img src={entry.cover_url} alt="" className="h-10 w-10 rounded-lg object-cover" /> : <span className="h-10 w-10 rounded-lg bg-slate-100" />}
          <span className="min-w-0 flex-1"><span className="block truncate font-semibold">{entry.title}</span><span className="text-[12px] text-slate-500">{entry.store.name} · 提交于 {formatDate(entry.updated_at)}</span></span></button></li>)}</ul>}
    </div>
    {item && <div className="rounded-xl border border-slate-200 bg-white p-5">
      <h3 className="text-[15px] font-bold">{item.title}</h3>
      <p className="mt-1 text-[13px] text-slate-500">{item.store.name} · {item.category} · 目标 {item.target_quantity} 件 · 预计 {formatYuan(item.price_min)}–{formatYuan(item.price_max)} · {item.duration_days} 天 · 发货 {item.ship_days} 天内 · 每人最多 {item.per_user_limit} 件</p>
      <div className="mt-3 flex flex-wrap gap-2">{[item.cover_url, ...item.image_urls].filter((url): url is string => Boolean(url)).map(url => <img key={url} src={url} alt="" className="h-20 w-20 rounded-lg object-cover" />)}</div>
      <p className="mt-3 whitespace-pre-wrap text-[13px] leading-6">{item.description}</p>
      {item.options.length > 0 && <p className="mt-2 text-[13px] text-slate-600">规格：{item.options.map(option => `${option.name}（${option.values.join("、")}）`).join("；")}</p>}
      <ul className="mt-4 rounded-lg bg-slate-50 p-3 text-[13px]">
        {check(checks?.store_open, "店铺资质有效，店铺状态正常")}
        {check(checks?.category_open, `品类“${item.category}”允许上架商品`)}
        {check(checks?.rules_met, checks?.rules_met ? "时长、件数、价格倍数、每人上限都在平台范围内" : `超出平台规则：${checks?.rules_message ?? ""}`)}
        {check(checks?.live_below_limit, `店铺进行中的众筹 ${checks?.store_live ?? 0} 个（上限 ${checks?.live_limit ?? "—"}）`)}
        <li className="flex gap-2 py-1"><span className="font-bold text-amber-700">!</span>图片与介绍需人工确认：无违规内容、无未授权 IP 或品牌</li>
      </ul>
      {canReview ? <>
        <label className="mt-4 block"><span className="mb-1 block text-[13px] font-semibold">审核意见（驳回时必填，店铺可见）</span>
          <textarea className={`${input} min-h-20 py-2`} maxLength={300} value={note} onChange={event => setNote(event.target.value)} disabled={busy} /></label>
        <div className="mt-4 flex justify-end gap-2">
          <button type="button" disabled={busy || note.trim().length < 2} onClick={() => void decide("reject")} className="h-9 rounded-lg border border-rose-200 px-4 text-[13px] font-semibold text-rose-700 disabled:opacity-40">驳回</button>
          <button type="button" disabled={busy || !checks?.store_open || !checks?.live_below_limit} onClick={() => void decide("approve")} className="h-9 rounded-lg bg-slate-900 px-4 text-[13px] font-bold text-white disabled:opacity-40">通过并上线</button>
        </div></> : <p className="mt-4 text-[13px] text-slate-500">当前角色只能查看，不能审核。</p>}
    </div>}
  </section>;
}

type NumberKey<T> = { [K in keyof T]: T[K] extends number ? K : never }[keyof T];

/** Platform · 众筹与创作者设置: creator thresholds and crowdfunding ranges, versioned with a recorded reason. */
export function CommunitySettingsPage({ canManage }: { canManage: boolean }) {
  const [record, setRecord] = useState<CommunitySettingsRecord | null>(null), [draft, setDraft] = useState<CommunitySettings | null>(null);
  const [reason, setReason] = useState(""), [busy, setBusy] = useState(false), [error, setError] = useState(""), [notice, setNotice] = useState("");
  const load = useCallback(async () => {
    try { const value = await readCommunitySettings(); setRecord(value); setDraft(value.settings); setError(""); } catch (e) { setError(e instanceof Error ? e.message : "设置读取失败"); }
  }, []);
  useEffect(() => { void load(); }, [load]);
  if (!draft || !record) return <div className="rounded-xl border bg-white p-5">{error ? <p role="alert" className="text-rose-700">{error}</p> : <p role="status">正在读取设置…</p>}</div>;
  const creator = <K extends NumberKey<CommunitySettings["creator"]>>(key: K, label: string, unit: string, locked = false) =>
    <Setting key={key} label={label} unit={unit} locked={locked} disabled={!canManage || busy || locked} value={draft.creator[key]} onChange={value => setDraft({ ...draft, creator: { ...draft.creator, [key]: value } })} />;
  const crowd = <K extends NumberKey<CommunitySettings["crowdfunding"]>>(key: K, label: string, unit: string, step = 1) =>
    <Setting key={key} label={label} unit={unit} step={step} disabled={!canManage || busy} value={draft.crowdfunding[key]} onChange={value => setDraft({ ...draft, crowdfunding: { ...draft.crowdfunding, [key]: value } })} />;
  const save = async () => {
    setBusy(true); setError(""); setNotice("");
    try { const saved = await saveCommunitySettings(draft, record.version, reason.trim()); setRecord(saved); setDraft(saved.settings); setReason(""); setNotice(`已保存，当前为第 ${saved.version} 版`); }
    catch (e) { setError(e instanceof Error ? e.message : "保存失败，请刷新后重试"); } finally { setBusy(false); }
  };
  return <section className="space-y-4">
    {error && <p role="alert" className="rounded-lg bg-rose-50 p-3 text-[13px] text-rose-800">{error}</p>}
    {notice && <p role="status" className="rounded-lg bg-emerald-50 p-3 text-[13px] text-emerald-800">{notice}</p>}
    <div className="rounded-xl border border-slate-200 bg-white p-5">
      <h2 className="text-[16px] font-bold">创作者等级</h2>
      <p className="mt-1 text-[13px] leading-6 text-slate-500">满足全部条件自动成为“创作者”，主页显示标识；不满足或作品被下架时自动取消。修改后立即按新门槛判断。当前第 {record.version} 版{record.updated_at ? ` · ${formatDate(record.updated_at)}` : "（默认值）"}。</p>
      <div className="mt-3 grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
        {creator("minPublicWorks", "公开作品（已通过审核）", "件以上")}
        {creator("minAccountDays", "注册时长", "天以上")}
        {creator("violationLookbackDays", "违规回看期", "天内无作品被下架")}
        <div className="rounded-lg border border-slate-200 p-3"><p className="text-[13px] font-semibold">手机号已验证</p><p className="mt-1 text-[13px]">必须 <span className="text-[12px] text-slate-500">· 第二期提交提案时向登录系统核实</span></p></div>
        {creator("maxOpenProposals", "同时进行中的创意提案（第二期）", "个", true)}
        {creator("proposalClaimWants", "提案可被店铺认领（第二期）", "人“想要”", true)}
      </div>
    </div>
    <div className="rounded-xl border border-slate-200 bg-white p-5">
      <h2 className="text-[16px] font-bold">众筹规则</h2>
      <p className="mt-1 text-[13px] leading-6 text-slate-500">店铺提交时按这里的范围检查；已上线的众筹按上线时的规则执行，不受之后修改影响。</p>
      <div className="mt-3 grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
        <label className="flex items-center gap-3 rounded-lg border border-slate-200 p-3 text-[13px] font-semibold"><input type="checkbox" checked={draft.crowdfunding.reviewRequired} disabled={!canManage || busy}
          onChange={event => setDraft({ ...draft, crowdfunding: { ...draft.crowdfunding, reviewRequired: event.target.checked } })} />需要平台审核后才上线</label>
        {crowd("minDurationDays", "最短众筹时长", "天")}{crowd("maxDurationDays", "最长众筹时长", "天")}
        {crowd("minTargetQuantity", "最小目标件数", "件")}{crowd("maxTargetQuantity", "最大目标件数", "件")}
        {crowd("maxPriceSpread", "价格上限 / 下限 不超过", "倍", 0.01)}{crowd("maxPerUser", "每人最多预约", "件")}
        {crowd("maxLivePerStore", "每店同时进行中", "个")}{crowd("priorityHours", "预约用户优先购买", "小时")}
        {crowd("pricingDays", "达成后店铺定价期限", "天，逾期视为未达成")}
      </div>
      {canManage ? <div className="mt-5 flex flex-wrap items-end gap-3">
        <label className="min-w-[280px] flex-1"><span className="mb-1 block text-[13px] font-semibold">修改原因（记入操作日志）</span>
          <input className={input} maxLength={200} value={reason} onChange={event => setReason(event.target.value)} disabled={busy} /></label>
        <button type="button" disabled={busy || reason.trim().length < 2} onClick={() => void save()} className="h-10 rounded-lg bg-slate-900 px-5 text-[13px] font-bold text-white disabled:opacity-40">{busy ? "正在保存…" : "保存设置"}</button>
      </div> : <p className="mt-4 text-[13px] text-slate-500">当前角色只能查看设置。</p>}
    </div>
  </section>;
}

function Setting({ label, unit, value, onChange, disabled, locked = false, step = 1 }: { label: string; unit: string; value: number; onChange: (value: number) => void; disabled: boolean; locked?: boolean; step?: number }) {
  return <label className={`block rounded-lg border border-slate-200 p-3 ${locked ? "opacity-60" : ""}`}><span className="block text-[13px] font-semibold">{label}</span>
    <span className="mt-2 flex items-center gap-2 text-[13px]"><input type="number" step={step} className="h-9 w-24 rounded-lg border border-slate-200 px-2 font-bold" value={value} disabled={disabled}
      onChange={event => onChange(Number(event.target.value))} />{unit}</span></label>;
}
