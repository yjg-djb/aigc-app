import { useEffect, useMemo, useState } from "react";
import { AlertCircle, CheckCircle2, RotateCcw, Save, ShieldCheck, Store } from "lucide-react";

import {
  type MerchantStore,
  type MerchantStoreProfileInput,
  updateMerchantStoreProfile,
} from "../services/api";
import { describeApiError, formatApiErrorMessage } from "../services/api/errors";
import { ACTION_GRADIENT } from "../styles/tokens";

const CATEGORIES = ["珠宝饰品", "服装鞋帽", "户外运动", "汽车用品", "电子配件", "箱包皮具", "礼物定制", "家居生活"];

function formFromStore(store: MerchantStore): MerchantStoreProfileInput {
  return {
    name: store.name || "",
    logo_url: store.logo_url || "",
    description: store.description || "",
    contact_name: store.application?.contact_name || "",
    contact_phone: store.application?.contact_phone || "",
    product_categories: store.application?.product_categories || [],
    qualification_url: store.application?.qualification_url || "",
    fulfillment_note: store.application?.fulfillment_note || "",
  };
}

function stableForm(form: MerchantStoreProfileInput) {
  return JSON.stringify({
    ...form,
    product_categories: [...form.product_categories].sort(),
  });
}

export function MerchantStoreProfileEditor({
  store,
  presentationDemo = false,
  onDirtyChange,
  onStoreChanged,
}: {
  store: MerchantStore;
  presentationDemo?: boolean;
  onDirtyChange?: (dirty: boolean) => void;
  onStoreChanged: () => Promise<void>;
}) {
  const [savedForm, setSavedForm] = useState(() => formFromStore(store));
  const [form, setForm] = useState(() => formFromStore(store));
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState("");
  const [failed, setFailed] = useState(false);
  const dirty = useMemo(() => stableForm(form) !== stableForm(savedForm), [form, savedForm]);

  useEffect(() => onDirtyChange?.(dirty), [dirty, onDirtyChange]);
  useEffect(() => () => onDirtyChange?.(false), [onDirtyChange]);

  const setField = <K extends keyof MerchantStoreProfileInput>(
    key: K,
    value: MerchantStoreProfileInput[K],
  ) => setForm(current => ({ ...current, [key]: value }));

  const toggleCategory = (category: string) => {
    setField(
      "product_categories",
      form.product_categories.includes(category)
        ? form.product_categories.filter(item => item !== category)
        : [...form.product_categories, category],
    );
  };

  const save = async () => {
    if (busy || !dirty) return;
    setBusy(true);
    setNotice("");
    setFailed(false);
    try {
      if (presentationDemo) {
        await Promise.resolve();
        setSavedForm(form);
        setNotice("演示资料已保存到当前预览，不会写入线上数据。");
        return;
      }
      const updated = await updateMerchantStoreProfile(form);
      const next = formFromStore(updated);
      setSavedForm(next);
      setForm(next);
      setNotice("店铺资料已保存。");
      await onStoreChanged();
    } catch (error) {
      setFailed(true);
      setNotice(formatApiErrorMessage(describeApiError(error, "店铺资料保存失败，请稍后重试")));
    } finally {
      setBusy(false);
    }
  };

  const reset = () => {
    setForm(savedForm);
    setNotice("已撤销本次未保存修改。");
    setFailed(false);
  };

  return (
    <div className="h-full overflow-y-auto bg-[#F7F8FB] p-4 sm:p-6 lg:p-8">
      <div className="mx-auto max-w-4xl">
        <p className="text-[10px] font-bold text-slate-400">商家工作台 / 店铺管理</p>
        <div className="mt-2 flex flex-wrap items-start justify-between gap-3">
          <div>
            <h1 className="text-[22px] font-extrabold text-slate-950">店铺资料与经营信息</h1>
            <p className="mt-1 text-[11px] leading-5 text-slate-500">维护消费者可见资料、主营类目、资质证明和履约联系人。</p>
          </div>
          <span className="inline-flex items-center gap-1.5 rounded-full bg-emerald-50 px-3 py-2 text-[10px] font-extrabold text-emerald-700 ring-1 ring-emerald-100">
            <ShieldCheck size={13} />正常营业
          </span>
        </div>

        <section className="mt-5 rounded-[24px] bg-white p-5 shadow-sm ring-1 ring-slate-200/70 sm:p-6">
          <div className="flex items-center gap-3 border-b border-slate-100 pb-5">
            <div className="flex h-12 w-12 items-center justify-center overflow-hidden rounded-[16px] bg-indigo-50 text-indigo-700">
              {form.logo_url ? <img src={form.logo_url} alt="" className="h-full w-full object-cover" /> : <Store size={22} />}
            </div>
            <div className="min-w-0">
              <h2 className="truncate text-[16px] font-extrabold text-slate-900">{form.name || "未命名店铺"}</h2>
              <p className="mt-1 text-[10px] text-slate-400">{store.slug} · {store.store_type} · 仅管理本店数据</p>
            </div>
          </div>

          <div className="mt-5 grid gap-4 sm:grid-cols-2">
            <label className="text-[11px] font-bold text-slate-700">
              店铺名称
              <input value={form.name} onChange={event => setField("name", event.target.value)} maxLength={50} className="mt-2 h-11 w-full rounded-[14px] border border-slate-200 bg-slate-50 px-3 text-[12px] font-medium outline-none focus:border-indigo-400 focus:bg-white" />
            </label>
            <label className="text-[11px] font-bold text-slate-700">
              Logo 图片地址
              <input value={form.logo_url} onChange={event => setField("logo_url", event.target.value)} placeholder="https://..." className="mt-2 h-11 w-full rounded-[14px] border border-slate-200 bg-slate-50 px-3 text-[12px] font-medium outline-none focus:border-indigo-400 focus:bg-white" />
            </label>
            <label className="text-[11px] font-bold text-slate-700">
              联系人
              <input value={form.contact_name} onChange={event => setField("contact_name", event.target.value)} maxLength={30} className="mt-2 h-11 w-full rounded-[14px] border border-slate-200 bg-slate-50 px-3 text-[12px] font-medium outline-none focus:border-indigo-400 focus:bg-white" />
            </label>
            <label className="text-[11px] font-bold text-slate-700">
              联系电话
              <input value={form.contact_phone} onChange={event => setField("contact_phone", event.target.value)} inputMode="tel" className="mt-2 h-11 w-full rounded-[14px] border border-slate-200 bg-slate-50 px-3 text-[12px] font-medium outline-none focus:border-indigo-400 focus:bg-white" />
            </label>
          </div>

          <label className="mt-4 block text-[11px] font-bold text-slate-700">
            店铺介绍
            <textarea value={form.description} onChange={event => setField("description", event.target.value)} rows={4} maxLength={500} className="mt-2 w-full resize-none rounded-[14px] border border-slate-200 bg-slate-50 p-3 text-[12px] leading-5 outline-none focus:border-indigo-400 focus:bg-white" />
            <span className="mt-1 block text-right text-[9px] font-medium text-slate-400">{form.description.length}/500</span>
          </label>

          <fieldset className="mt-4">
            <legend className="text-[11px] font-bold text-slate-700">主营类目</legend>
            <div className="mt-2 flex flex-wrap gap-2">
              {CATEGORIES.map(category => (
                <button key={category} type="button" onClick={() => toggleCategory(category)} aria-pressed={form.product_categories.includes(category)} className={`rounded-full px-3 py-2 text-[10px] font-bold ring-1 ${form.product_categories.includes(category) ? "bg-slate-950 text-white ring-slate-950" : "bg-white text-slate-600 ring-slate-200"}`}>{category}</button>
              ))}
            </div>
          </fieldset>

          <div className="mt-4 grid gap-4 sm:grid-cols-2">
            <label className="text-[11px] font-bold text-slate-700">
              资质证明地址
              <input value={form.qualification_url} onChange={event => setField("qualification_url", event.target.value)} placeholder="https://..." className="mt-2 h-11 w-full rounded-[14px] border border-slate-200 bg-slate-50 px-3 text-[12px] font-medium outline-none focus:border-indigo-400 focus:bg-white" />
            </label>
            <label className="text-[11px] font-bold text-slate-700">
              经营主体
              <input value={store.application?.entity_name || "审核资料已锁定"} disabled className="mt-2 h-11 w-full rounded-[14px] border border-slate-100 bg-slate-100 px-3 text-[12px] font-medium text-slate-400" />
            </label>
          </div>

          <label className="mt-4 block text-[11px] font-bold text-slate-700">
            履约说明
            <textarea value={form.fulfillment_note} onChange={event => setField("fulfillment_note", event.target.value)} rows={3} maxLength={500} placeholder="例如：生产周期、质检方式、发货时效与售后联系人。" className="mt-2 w-full resize-none rounded-[14px] border border-slate-200 bg-slate-50 p-3 text-[12px] leading-5 outline-none focus:border-indigo-400 focus:bg-white" />
          </label>

          {notice && (
            <div role={failed ? "alert" : "status"} className={`mt-5 flex items-start gap-2 rounded-[14px] p-3 text-[10px] font-bold ${failed ? "bg-rose-50 text-rose-700" : "bg-emerald-50 text-emerald-700"}`}>
              {failed ? <AlertCircle size={14} /> : <CheckCircle2 size={14} />}{notice}
            </div>
          )}

          <div className="mt-5 flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
            <button type="button" onClick={reset} disabled={!dirty || busy} className="inline-flex h-11 items-center justify-center gap-2 rounded-[14px] bg-slate-100 px-4 text-[11px] font-extrabold text-slate-600 disabled:opacity-40"><RotateCcw size={14} />撤销修改</button>
            <button type="button" onClick={() => void save()} disabled={!dirty || busy} className="inline-flex h-11 items-center justify-center gap-2 rounded-[14px] px-5 text-[11px] font-extrabold text-white shadow-sm disabled:opacity-40" style={{ background:ACTION_GRADIENT }}><Save size={14} />{busy ? "正在保存" : dirty ? "保存店铺资料" : "资料已保存"}</button>
          </div>
        </section>
      </div>
    </div>
  );
}
