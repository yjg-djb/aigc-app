import { useCallback, useEffect, useState, type ReactNode } from "react";
import { ImageOff, Target } from "lucide-react";
import { listMerchantProducts, uploadProductImage } from "../catalog/api";
import type { MarketApiProduct } from "../catalog/types";
import {
  campaignAction, campaignStatusLabel, createCampaign, formatDate, formatYuan, getStoreCampaign, listStoreCampaigns, priceCampaign, updateCampaign,
  type CampaignDraftInput, type CrowdfundingRules, type StoreCampaign,
} from "./api";

const empty = (): CampaignDraftInput => ({ title: "", description: "", category: "", cover_url: null, image_urls: [], target_quantity: 100, price_min: 0, price_max: 0,
  duration_days: 14, ship_days: 45, per_user_limit: 5, options: [{ name: "尺码", values: [] }] });
const toDraft = (item: StoreCampaign): CampaignDraftInput => ({ title: item.title, description: item.description, category: item.category, cover_url: item.cover_url,
  image_urls: [...item.image_urls], target_quantity: item.target_quantity, price_min: item.price_min, price_max: item.price_max, duration_days: item.duration_days,
  ship_days: item.ship_days, per_user_limit: item.per_user_limit, options: item.options.map(option => ({ name: option.name, values: [...option.values] })) });
const statusTone: Record<string, string> = { reviewing: "bg-amber-50 text-amber-800", live: "bg-blue-50 text-blue-700", succeeded: "bg-emerald-50 text-emerald-700",
  priced: "bg-emerald-50 text-emerald-700", rejected: "bg-rose-50 text-rose-700", failed: "bg-slate-100 text-slate-600" };
const input = "min-h-10 w-full rounded-lg border border-slate-200 bg-white px-3 text-[14px] outline-none focus:border-slate-400";

function CampaignCover({ url }: { url: string | null }) {
  const [broken, setBroken] = useState(false);
  if (!url || broken) {
    return (
      <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-lg border border-slate-200 bg-slate-50 text-slate-400" aria-hidden="true">
        {url ? <ImageOff size={16} /> : <Target size={16} />}
      </span>
    );
  }
  return <img src={url} alt="" className="h-11 w-11 shrink-0 rounded-lg border border-slate-200 object-cover" onError={() => setBroken(true)} />;
}

/** Store back office · 众筹: list, create/edit and submit, end early, and price a reached campaign
 * by linking one of the store's on-sale products at or under the announced cap. Every change rereads from the server. */
export function StoreCrowdfundingPage() {
  const [data, setData] = useState<{ rules: CrowdfundingRules; items: StoreCampaign[] } | null>(null);
  const [editing, setEditing] = useState<{ id: string | null; version: number; draft: CampaignDraftInput; key: string } | null>(null);
  const [pricing, setPricing] = useState<StoreCampaign | null>(null);
  const [busy, setBusy] = useState(false), [error, setError] = useState(""), [notice, setNotice] = useState("");
  const load = useCallback(async () => {
    try { const result = await listStoreCampaigns(); setData({ rules: result.rules, items: result.items }); setError(""); }
    catch (e) { setError(e instanceof Error ? e.message : "众筹读取失败"); }
  }, []);
  useEffect(() => { void load(); }, [load]);
  const run = async (work: () => Promise<unknown>, done: string) => {
    setBusy(true); setError(""); setNotice("");
    try { await work(); setNotice(done); await load(); return true; } catch (e) { setError(e instanceof Error ? e.message : "操作失败，请重试"); return false; } finally { setBusy(false); }
  };
  const live = data?.items.filter(item => item.status === "live").length ?? 0;
  const waitingPrice = data?.items.filter(item => item.status === "succeeded").length ?? 0;
  const totalReserved = data?.items.reduce((sum, item) => sum + item.reserved_quantity, 0) ?? 0;
  const pricedCount = data?.items.filter(item => item.status === "priced").length ?? 0;

  return <section data-console-layout="flush" className="space-y-5">
    {data && <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
      <div className="rounded-xl border border-slate-200 bg-white p-4">
        <p className="text-xs font-medium text-slate-500">进行中众筹</p>
        <p className="mt-1.5 text-2xl font-bold tabular-nums text-slate-900">{live} <span className="text-sm font-normal text-slate-400">/ {data.rules.maxLivePerStore} 个</span></p>
      </div>
      <div className="rounded-xl border border-slate-200 bg-white p-4">
        <p className="text-xs font-medium text-slate-500">累计预约件数</p>
        <p className="mt-1.5 text-2xl font-bold tabular-nums text-slate-900">{totalReserved} <span className="text-sm font-normal text-slate-400">件</span></p>
      </div>
      <div className="rounded-xl border border-slate-200 bg-white p-4">
        <p className="text-xs font-medium text-slate-500">待公布最终价</p>
        <p className={`mt-1.5 text-2xl font-bold tabular-nums ${waitingPrice > 0 ? "text-emerald-600" : "text-slate-900"}`}>{waitingPrice} <span className="text-sm font-normal text-slate-400">个</span></p>
      </div>
      <div className="rounded-xl border border-slate-200 bg-white p-4">
        <p className="text-xs font-medium text-slate-500">已成团转正式款</p>
        <p className="mt-1.5 text-2xl font-bold tabular-nums text-slate-900">{pricedCount} <span className="text-sm font-normal text-slate-400">个</span></p>
      </div>
    </div>}

    <div className="rounded-xl border border-slate-200 bg-white p-5">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 className="text-[16px] font-bold text-slate-900">我的众筹</h2>
          <p className="mt-1 text-[13px] leading-6 text-slate-500">预约不收钱；满目标件数才开产，到期未满自动结束。{data ? `进行中的众筹最多 ${data.rules.maxLivePerStore} 个（当前 ${live} 个）；${data.rules.reviewRequired ? "提交后由平台审核，通过后才在 APP「市场 · 众筹」展示" : "提交后直接上线"}。` : ""}</p>
        </div>
        <button type="button" disabled={busy || !data} onClick={() => setEditing({ id: null, version: 0, draft: empty(), key: crypto.randomUUID() })}
          className="h-9 rounded-lg bg-slate-900 px-4 text-[13px] font-bold text-white transition hover:bg-slate-800 disabled:opacity-50">＋ 发起众筹</button>
      </div>
      {error && <p role="alert" className="mt-3 rounded-lg bg-rose-50 p-3 text-[13px] text-rose-800">{error}</p>}
      {notice && <p role="status" className="mt-3 rounded-lg bg-emerald-50 p-3 text-[13px] text-emerald-800">{notice}</p>}
      {!data ? <p role="status" className="mt-4 text-[13px] text-slate-500">正在读取众筹…</p> : data.items.length === 0 ? <p className="mt-4 rounded-lg bg-slate-50 p-6 text-center text-[13px] text-slate-500">还没有众筹项目，点击右上角「＋ 发起众筹」开启小批量定制预售。</p> :
        <div className="mt-4 overflow-x-auto"><table className="w-full min-w-[720px] text-left text-[13px]">
          <thead className="border-b border-slate-100 text-[12px] text-slate-500"><tr><th className="py-2.5 font-semibold">项目</th><th className="font-semibold">状态</th><th className="font-semibold">进度</th><th className="font-semibold">截止</th><th className="text-right font-semibold">操作</th></tr></thead>
          <tbody>{data.items.map(item => <tr key={item.id} className="border-t border-slate-100 hover:bg-slate-50/70">
            <td className="py-3.5"><div className="flex items-center gap-3"><CampaignCover url={item.cover_url} />
              <div><p className="font-semibold text-slate-900">{item.title}</p><p className="text-[12px] text-slate-500">{formatYuan(item.price_min)}–{formatYuan(item.price_max)} · 目标 {item.target_quantity} 件</p></div></div></td>
            <td><span className={`inline-block rounded-full px-2.5 py-0.5 text-[11px] font-semibold ${statusTone[item.status] ?? "bg-slate-100 text-slate-600"}`}>{campaignStatusLabel[item.status]}</span>
              {item.status === "rejected" && item.review_note && <p className="mt-1 max-w-[260px] text-[12px] text-rose-700">原因：{item.review_note}</p>}</td>
            <td>{["live", "succeeded", "priced", "failed", "cancelled"].includes(item.status) ? <span className="flex items-center gap-2"><span className="h-1.5 w-24 overflow-hidden rounded-full bg-slate-100"><span className={`block h-full ${item.reserved_quantity >= item.target_quantity ? "bg-emerald-600" : "bg-blue-600"}`} style={{ width: `${Math.min(100, item.reserved_quantity / item.target_quantity * 100)}%` }} /></span><span className="tabular-nums">{item.reserved_quantity} / {item.target_quantity} 件</span></span> : "—"}</td>
            <td className="tabular-nums text-slate-600">{item.status === "succeeded" ? `定价截止 ${formatDate(item.pricing_deadline)}` : formatDate(item.ends_at)}</td>
            <td className="text-right"><span className="inline-flex flex-wrap justify-end gap-2">
              {(item.status === "draft" || item.status === "rejected") && <>
                <button type="button" disabled={busy} className="rounded-md border border-slate-200 bg-white px-2.5 py-1 text-[12px] font-semibold text-slate-900 hover:bg-slate-50" onClick={() => setEditing({ id: item.id, version: item.version, draft: toDraft(item), key: "" })}>修改</button>
                <button type="button" disabled={busy} className="rounded-md bg-blue-600 px-2.5 py-1 text-[12px] font-semibold text-white hover:bg-blue-700" onClick={() => void run(() => campaignAction(item.id, "submit", item.version), data.rules.reviewRequired ? "已提交，等待平台审核" : "已上线")}>{item.status === "rejected" ? "重新提交" : "提交审核"}</button></>}
              {item.status === "reviewing" && <button type="button" disabled={busy} className="rounded-md border border-slate-200 px-2.5 py-1 text-[12px] font-semibold text-slate-700 hover:bg-slate-50" onClick={() => void run(() => campaignAction(item.id, "withdraw", item.version), "已撤回为草稿")}>撤回</button>}
              {item.status === "live" && <button type="button" disabled={busy} className="rounded-md border border-slate-200 px-2.5 py-1 text-[12px] font-semibold text-slate-700 hover:bg-slate-50" onClick={() => { if (window.confirm(item.reserved_quantity >= item.target_quantity ? "已达到目标件数，提前结束后进入定价。确定吗？" : "未达到目标件数，提前结束后这次众筹作废。确定吗？")) void run(() => campaignAction(item.id, "end", item.version), "众筹已结束"); }}>提前结束</button>}
              {item.status === "succeeded" && <button type="button" disabled={busy} className="rounded-md bg-emerald-600 px-3 py-1 text-[12px] font-bold text-white hover:bg-emerald-700" onClick={() => void getStoreCampaign(item.id).then(setPricing).catch(e => setError(e instanceof Error ? e.message : "读取失败"))}>公布最终价</button>}
            </span></td></tr>)}</tbody></table></div>}
    </div>
    {editing && data && <CampaignForm key={editing.id ?? editing.key} rules={data.rules} busy={busy} value={editing.draft} creating={!editing.id}
      onCancel={() => setEditing(null)}
      onSave={draft => void run(() => editing.id ? updateCampaign(editing.id, draft, editing.version) : createCampaign(draft, editing.key), editing.id ? "已保存修改" : "已保存为草稿，确认后点「提交审核」").then(ok => { if (ok) setEditing(null); })} />}
    {pricing && <PricingPanel campaign={pricing} busy={busy} onCancel={() => setPricing(null)}
      onPrice={productId => void run(() => priceCampaign(pricing.id, productId, pricing.version), "已公布最终价，预约用户可以优先购买").then(ok => { if (ok) setPricing(null); })} />}
  </section>;
}

const OPTION_PRESETS = ["尺码：S、M、L、XL", "颜色：曜石黑、象牙白"] as const;

function CampaignForm({ value, rules, busy, creating, onCancel, onSave }: { value: CampaignDraftInput; rules: CrowdfundingRules; busy: boolean; creating: boolean; onCancel: () => void; onSave: (draft: CampaignDraftInput) => void }) {
  const [draft, setDraft] = useState(value), [uploading, setUploading] = useState(false), [error, setError] = useState("");
  const [optionText, setOptionText] = useState(value.options.map(option => `${option.name}：${option.values.join("、")}`).join("\n"));
  const set = <K extends keyof CampaignDraftInput>(key: K, next: CampaignDraftInput[K]) => setDraft(current => ({ ...current, [key]: next }));
  const upload = async (file: File | undefined) => {
    if (!file) return;
    setUploading(true); setError("");
    try { const { url } = await uploadProductImage(file); setDraft(current => current.cover_url ? { ...current, image_urls: [...current.image_urls, url].slice(0, 6) } : { ...current, cover_url: url }); }
    catch (e) { setError(e instanceof Error ? e.message : "图片上传失败"); } finally { setUploading(false); }
  };
  const save = () => {
    const options = optionText.split(/\n/u).map(line => line.trim()).filter(Boolean).map(line => {
      const [name, values = ""] = line.split(/[:：]/u);
      return { name: (name ?? "").trim(), values: values.split(/[、,，\s]+/u).map(item => item.trim()).filter(Boolean) };
    });
    onSave({ ...draft, options });
  };
  const appendPreset = (preset: string) => {
    setOptionText(cur => {
      const lines = cur.split(/\n/u).map(l => l.trim()).filter(Boolean);
      const key = preset.split("：")[0];
      const filtered = lines.filter(l => !l.startsWith(`${key}：`) && !l.startsWith(`${key}:`));
      return [...filtered, preset].slice(0, 2).join("\n");
    });
  };
  const field = (label: string, hint: string | null, control: ReactNode) => <label className="block"><span className="mb-1 block text-[13px] font-semibold text-slate-700">{label}</span>{control}{hint && <span className="mt-1 block text-[12px] text-slate-500">{hint}</span>}</label>;
  const number = (key: "target_quantity" | "price_min" | "price_max" | "duration_days" | "ship_days" | "per_user_limit") =>
    <input type="number" inputMode="decimal" className={input} value={draft[key] || ""} onChange={event => set(key, Number(event.target.value))} disabled={busy} />;
  return <form className="rounded-xl border border-slate-200 bg-white p-6" onSubmit={event => { event.preventDefault(); save(); }}>
    <h3 className="text-[16px] font-bold text-slate-900">{creating ? "发起众筹" : "修改众筹"}</h3>
    <p className="mt-1 text-[12px] text-slate-500">信息会原样展示在 APP 众筹详情页。保存后为草稿，提交时按平台当前规则检查。</p>
    {error && <p role="alert" className="mt-3 rounded-lg bg-rose-50 p-3 text-[13px] text-rose-800">{error}</p>}
    <div className="mt-4 grid gap-4 sm:grid-cols-2">
      {field("项目名称", "2–40 字", <input className={input} value={draft.title} onChange={event => set("title", event.target.value)} disabled={busy} />)}
      {field("品类", "需是平台已开放的商品品类，如“滑雪服”", <input className={input} value={draft.category} onChange={event => set("category", event.target.value)} disabled={busy} />)}
      <div className="sm:col-span-2">{field("项目介绍", "10–2000 字：为什么要众筹、做什么、何时发货", <textarea className={`${input} min-h-24 py-2`} value={draft.description} onChange={event => set("description", event.target.value)} disabled={busy} />)}</div>
      <div className="sm:col-span-2"><span className="mb-1 block text-[13px] font-semibold text-slate-700">封面与图片</span>
        <div className="flex flex-wrap items-center gap-2">{[draft.cover_url, ...draft.image_urls].filter((url): url is string => Boolean(url)).map((url, index) =>
          <span key={url} className="relative"><img src={url} alt={index === 0 ? "封面" : `图片 ${index}`} className="h-16 w-16 rounded-lg border border-slate-200 object-cover" />
            <button type="button" aria-label="移除图片" className="absolute -right-1 -top-1 h-5 w-5 rounded-full bg-slate-900 text-[11px] text-white" onClick={() => setDraft(current => index === 0
              ? { ...current, cover_url: current.image_urls[0] ?? null, image_urls: current.image_urls.slice(1) } : { ...current, image_urls: current.image_urls.filter(item => item !== url) })}>×</button></span>)}
          {(draft.image_urls.length < 6 || !draft.cover_url) && <label className="flex h-16 w-16 cursor-pointer items-center justify-center rounded-lg border border-dashed border-slate-300 text-[12px] text-slate-500 hover:bg-slate-50">
            {uploading ? "上传中" : "＋ 图片"}<input type="file" accept="image/jpeg,image/png,image/webp" className="hidden" disabled={busy || uploading} onChange={event => void upload(event.target.files?.[0])} /></label>}</div>
        <span className="mt-1 block text-[12px] text-slate-500">第 1 张为封面，最多再加 6 张。</span></div>
      {field("目标件数", `${rules.minTargetQuantity}–${rules.maxTargetQuantity} 件`, number("target_quantity"))}
      {field("众筹时长（天）", `${rules.minDurationDays}–${rules.maxDurationDays} 天，审核通过后开始计时`, number("duration_days"))}
      {field("预计最低价（元）", null, number("price_min"))}
      {field("预计最高价（元）", `不超过最低价的 ${rules.maxPriceSpread} 倍；最终价不能高于它`, number("price_max"))}
      {field("达成后发货（天内）", null, number("ship_days"))}
      {field("每人最多预约（件）", `平台上限 ${rules.maxPerUser} 件`, number("per_user_limit"))}
      <div className="sm:col-span-2">
        {field("可选规格", "每行一类，例如“尺码：S、M、L”“颜色：珊瑚橙”；最多两类，不需要可留空", <textarea className={`${input} min-h-16 py-2`} value={optionText} onChange={event => setOptionText(event.target.value)} disabled={busy} />)}
        <div className="mt-2 flex flex-wrap gap-2">
          {OPTION_PRESETS.map(preset => (
            <button key={preset} type="button" onClick={() => appendPreset(preset)} className="rounded-full border border-slate-200 bg-slate-50 px-2.5 py-0.5 text-[11px] font-medium text-slate-600 hover:bg-slate-100">
              ＋ 填入「{preset}」
            </button>
          ))}
        </div>
      </div>
    </div>
    <div className="mt-5 flex justify-end gap-2"><button type="button" onClick={onCancel} className="h-9 rounded-lg border border-slate-200 px-4 text-[13px] font-semibold">取消</button>
      <button type="submit" disabled={busy || uploading} className="h-9 rounded-lg bg-slate-900 px-4 text-[13px] font-bold text-white disabled:opacity-50">{busy ? "正在保存…" : "保存草稿"}</button></div>
  </form>;
}

function PricingPanel({ campaign, busy, onCancel, onPrice }: { campaign: StoreCampaign; busy: boolean; onCancel: () => void; onPrice: (productId: string) => void }) {
  const [products, setProducts] = useState<MarketApiProduct[] | null>(null), [selected, setSelected] = useState(""), [error, setError] = useState("");
  useEffect(() => { void listMerchantProducts({ status: "active", limit: 50 }).then(page => setProducts(page.items)).catch(e => setError(e instanceof Error ? e.message : "商品读取失败")); }, []);
  const eligible = (products ?? []).filter(product => Number(product.base_price) <= campaign.price_max);
  const maxSelection = Math.max(1, ...campaign.selection_counts.map(row => row.quantity));
  return <div className="rounded-xl border border-emerald-200 bg-white p-6">
    <h3 className="text-[16px] font-bold text-slate-900">已达成 · 公布最终价</h3>
    <p className="mt-1 text-[13px] leading-6 text-slate-500">{campaign.title} · {campaign.reserved_quantity} / {campaign.target_quantity} 件。请先在「商品」页上架正式款，再在这里选中它：它的售价就是最终价，不能高于预计上限 {formatYuan(campaign.price_max)}。公布后预约用户先享 {campaign.rules?.priorityHours ?? 48} 小时优先购买。定价截止 {formatDate(campaign.pricing_deadline)}，逾期按未达成处理。</p>
    {campaign.selection_counts.length > 0 && <div className="mt-4 max-w-lg rounded-lg border border-slate-100 bg-slate-50 p-4">
      <p className="text-[12px] font-semibold text-slate-600">预约规格分布（供排产与备货参考）</p>
      <div className="mt-2.5 space-y-2">
        {campaign.selection_counts.map(row => {
          const pct = Math.round((row.quantity / maxSelection) * 100);
          return <div key={JSON.stringify(row.selection)} className="grid grid-cols-[120px_minmax(0,1fr)_56px] items-center gap-3 text-[13px]">
            <span className="truncate font-medium text-slate-700">{Object.values(row.selection).join(" · ") || "默认"}</span>
            <span className="h-2 overflow-hidden rounded-full bg-slate-200"><span className="block h-full rounded-full bg-emerald-600" style={{ width: `${pct}%` }} /></span>
            <span className="text-right font-semibold tabular-nums text-slate-900">{row.quantity} 件</span>
          </div>;
        })}
      </div>
    </div>}
    {error && <p role="alert" className="mt-3 text-[13px] text-rose-700">{error}</p>}
    <label className="mt-4 block max-w-md"><span className="mb-1 block text-[13px] font-semibold text-slate-700">正式商品</span>
      <select className={input} value={selected} onChange={event => setSelected(event.target.value)} disabled={busy || !products}>
        <option value="">{products ? eligible.length ? "选择本店已上架、价格不高于上限的商品" : "暂无符合条件的商品，请先到「商品」页上架" : "正在读取商品…"}</option>
        {eligible.map(product => <option key={product.id} value={product.id}>{product.name} · {formatYuan(Number(product.base_price))}</option>)}
      </select></label>
    <div className="mt-5 flex gap-2"><button type="button" onClick={onCancel} className="h-9 rounded-lg border border-slate-200 px-4 text-[13px] font-semibold">稍后</button>
      <button type="button" disabled={busy || !selected} onClick={() => onPrice(selected)} className="h-9 rounded-lg bg-slate-900 px-4 text-[13px] font-bold text-white disabled:opacity-50">公布并上架</button></div>
  </div>;
}
