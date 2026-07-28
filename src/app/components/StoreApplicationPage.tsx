import { useCallback, useEffect, useState } from "react";
import { AlertCircle, CheckCircle2, ChevronLeft, Clock3, Loader2, Store, XCircle } from "lucide-react";
import {
  getStoreApplication,
  submitStoreApplication,
} from "../features/merchant/api";
import type {
  StoreApplication,
  StoreApplicationInput,
} from "../features/merchant/types";

const CATEGORIES = ["珠宝饰品", "服装鞋帽", "户外运动", "汽车用品", "电子配件", "箱包皮具", "礼物定制", "家居生活"];
const EMPTY_FORM: StoreApplicationInput = {
  name: "",
  store_type: "merchant",
  logo_url: "",
  description: "",
  entity_type: "individual",
  entity_name: "",
  contact_name: "",
  contact_phone: "",
  product_categories: [],
  accept_agreement: false,
};

function formFromApplication(store: StoreApplication): StoreApplicationInput {
  return {
    name: store.name || "",
    store_type: store.store_type || "merchant",
    logo_url: store.logo_url || "",
    description: store.description || "",
    entity_type: store.application?.entity_type || "individual",
    entity_name: store.application?.entity_name || "",
    contact_name: store.application?.contact_name || "",
    contact_phone: store.application?.contact_phone || "",
    product_categories: store.application?.product_categories || [],
    accept_agreement: false,
  };
}

function formatDate(value?: string | null) {
  if (!value) return "--";
  return new Intl.DateTimeFormat("zh-CN", { month: "short", day: "numeric", hour: "2-digit", minute: "2-digit" }).format(new Date(value));
}

export function StoreApplicationPage({ onBack, onStoreChanged }: { onBack: () => void; onStoreChanged: () => Promise<void> }) {
  const [application, setApplication] = useState<StoreApplication | null>(null);
  const [form, setForm] = useState<StoreApplicationInput>(EMPTY_FORM);
  const [editing, setEditing] = useState(false);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState("");

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const current = await getStoreApplication();
      setApplication(current);
      if (current) setForm(formFromApplication(current));
      if (current?.status === "active") await onStoreChanged();
    } catch (error) {
      setNotice(error instanceof Error ? error.message : "暂时无法读取店铺申请");
    } finally {
      setLoading(false);
    }
  }, [onStoreChanged]);

  useEffect(() => { void load(); }, [load]);

  const update = <K extends keyof StoreApplicationInput>(key: K, value: StoreApplicationInput[K]) => {
    setForm(current => ({ ...current, [key]: value }));
  };

  const toggleCategory = (category: string) => {
    setForm(current => ({
      ...current,
      product_categories: current.product_categories.includes(category)
        ? current.product_categories.filter(item => item !== category)
        : [...current.product_categories, category],
    }));
  };

  const submit = async () => {
    setBusy(true);
    setNotice("");
    try {
      const created = await submitStoreApplication(form);
      setApplication(created);
      setEditing(false);
      setNotice("店铺申请已提交，平台审核结果会通过站内通知发送");
    } catch (error) {
      setNotice(error instanceof Error ? error.message : "店铺申请提交失败");
    } finally {
      setBusy(false);
    }
  };

  const showForm = !application || editing || application.status === "draft" || application.status === "rejected";
  const valid = form.name.trim().length >= 2
    && form.entity_name.trim().length >= 2
    && form.contact_name.trim().length >= 2
    && form.contact_phone.trim().length >= 6
    && form.product_categories.length > 0
    && form.description.trim().length >= 20
    && form.accept_agreement;

  return (
    <div className="flex h-full flex-col overflow-hidden bg-[#F7F8FB]">
      <header className="flex flex-shrink-0 items-center justify-between px-5 pb-3 pt-11">
        <button onClick={onBack} className="flex h-10 w-10 items-center justify-center rounded-full bg-white ring-1 ring-slate-200" aria-label="返回市场"><ChevronLeft size={18} /></button>
        <div className="text-center"><h1 className="text-[18px] font-extrabold text-slate-950">开通店铺</h1><p className="text-[10px] text-slate-400">提交资料 · 平台审核 · 开始经营</p></div>
        <div className="h-10 w-10" />
      </header>

      <main className="min-h-0 flex-1 space-y-4 overflow-y-auto px-5 pb-8 scrollbar-hide">
        {loading ? (
          <div className="flex items-center justify-center gap-2 py-24 text-[12px] font-bold text-slate-400"><Loader2 size={17} className="animate-spin" />正在读取申请状态</div>
        ) : (
          <>
            {application?.status === "pending" && !editing && (
              <section className="rounded-[24px] bg-white p-5 text-center shadow-sm ring-1 ring-slate-100">
                <div className="mx-auto flex h-14 w-14 items-center justify-center rounded-full bg-amber-50 text-amber-600"><Clock3 size={25} /></div>
                <h2 className="mt-4 text-[18px] font-extrabold text-slate-950">店铺正在审核</h2>
                <p className="mt-2 text-[12px] leading-5 text-slate-500">平台会核对经营主体、主营品类和店铺介绍。审核完成后会发送站内通知。</p>
                <div className="mt-4 rounded-[16px] bg-slate-50 p-3 text-left text-[11px] leading-5 text-slate-600">
                  <p><strong>申请店铺：</strong>{application.name}</p>
                  <p><strong>提交时间：</strong>{formatDate(application.submitted_at)}</p>
                  <p><strong>当前阶段：</strong>资料审核中</p>
                </div>
              </section>
            )}

            {application?.status === "active" && !editing && (
              <section className="rounded-[24px] bg-white p-5 text-center shadow-sm ring-1 ring-slate-100">
                <div className="mx-auto flex h-14 w-14 items-center justify-center rounded-full bg-emerald-50 text-emerald-600"><CheckCircle2 size={26} /></div>
                <h2 className="mt-4 text-[18px] font-extrabold text-slate-950">店铺已开通</h2>
                <p className="mt-2 text-[12px] leading-5 text-slate-500">{application.name} 已通过平台审核。返回市场后可进入“店铺商品管理”。</p>
                <button onClick={onBack} className="mt-5 h-11 w-full rounded-[15px] bg-slate-950 text-[13px] font-extrabold text-white">返回市场管理商品</button>
              </section>
            )}

            {application?.status === "disabled" && !editing && (
              <section className="rounded-[24px] bg-white p-5 text-center shadow-sm ring-1 ring-slate-100">
                <div className="mx-auto flex h-14 w-14 items-center justify-center rounded-full bg-red-50 text-red-600"><XCircle size={26} /></div>
                <h2 className="mt-4 text-[18px] font-extrabold text-slate-950">店铺暂时停用</h2>
                <p className="mt-2 text-[12px] leading-5 text-slate-500">该状态不能直接重新申请，请联系平台客服核实停用原因和恢复条件。</p>
              </section>
            )}

            {application?.status === "rejected" && showForm && (
              <section className="flex gap-3 rounded-[20px] bg-red-50 p-4 text-red-800 ring-1 ring-red-100">
                <AlertCircle size={18} className="mt-0.5 flex-shrink-0" />
                <div><p className="text-[12px] font-extrabold">申请需要修改</p><p className="mt-1 text-[11px] leading-5">{application.rejection_reason || "请完善店铺资料后重新提交。"}</p></div>
              </section>
            )}

            {showForm && (
              <>
                <section className="rounded-[22px] bg-white p-4 shadow-sm ring-1 ring-slate-100">
                  <div className="mb-3 flex items-center gap-2"><Store size={17} /><h2 className="text-[15px] font-extrabold">店铺基本信息</h2></div>
                  <div className="space-y-2">
                    <input value={form.name} onChange={event => update("name", event.target.value)} placeholder="店铺名称 *" className="h-11 w-full rounded-[14px] bg-slate-50 px-3 text-[13px] outline-none ring-1 ring-slate-200" />
                    <select value={form.store_type} onChange={event => update("store_type", event.target.value as StoreApplicationInput["store_type"])} className="h-11 w-full rounded-[14px] bg-slate-50 px-3 text-[13px] outline-none ring-1 ring-slate-200"><option value="merchant">综合店铺</option><option value="brand">品牌店铺</option><option value="creator">设计师店铺</option></select>
                    <input value={form.logo_url || ""} onChange={event => update("logo_url", event.target.value)} placeholder="店铺 Logo URL（可选）" className="h-11 w-full rounded-[14px] bg-slate-50 px-3 text-[13px] outline-none ring-1 ring-slate-200" />
                    <textarea value={form.description} onChange={event => update("description", event.target.value)} maxLength={500} placeholder="介绍经营方向、产品特色和服务能力，至少 20 字 *" className="h-28 w-full resize-none rounded-[14px] bg-slate-50 p-3 text-[12px] leading-5 outline-none ring-1 ring-slate-200" />
                    <p className="text-right text-[9px] text-slate-400">{form.description.length}/500</p>
                  </div>
                </section>

                <section className="rounded-[22px] bg-white p-4 shadow-sm ring-1 ring-slate-100">
                  <h2 className="mb-3 text-[15px] font-extrabold">经营主体与联系人</h2>
                  <div className="grid grid-cols-2 gap-2">
                    <select value={form.entity_type} onChange={event => update("entity_type", event.target.value as StoreApplicationInput["entity_type"])} className="h-11 rounded-[14px] bg-slate-50 px-3 text-[13px] outline-none ring-1 ring-slate-200"><option value="individual">个人经营</option><option value="company">企业经营</option></select>
                    <input value={form.entity_name} onChange={event => update("entity_name", event.target.value)} placeholder={form.entity_type === "company" ? "企业全称 *" : "经营者姓名 *"} className="h-11 rounded-[14px] bg-slate-50 px-3 text-[13px] outline-none ring-1 ring-slate-200" />
                    <input value={form.contact_name} onChange={event => update("contact_name", event.target.value)} placeholder="联系人 *" className="h-11 rounded-[14px] bg-slate-50 px-3 text-[13px] outline-none ring-1 ring-slate-200" />
                    <input value={form.contact_phone} onChange={event => update("contact_phone", event.target.value)} inputMode="tel" placeholder="联系电话 *" className="h-11 rounded-[14px] bg-slate-50 px-3 text-[13px] outline-none ring-1 ring-slate-200" />
                  </div>
                </section>

                <section className="rounded-[22px] bg-white p-4 shadow-sm ring-1 ring-slate-100">
                  <h2 className="mb-1 text-[15px] font-extrabold">主营品类</h2>
                  <p className="mb-3 text-[10px] text-slate-400">至少选择一项，可多选</p>
                  <div className="flex flex-wrap gap-2">
                    {CATEGORIES.map(category => <button key={category} type="button" onClick={() => toggleCategory(category)} className={`h-8 rounded-full px-3 text-[10px] font-extrabold ${form.product_categories.includes(category) ? "bg-slate-950 text-white" : "bg-slate-50 text-slate-600 ring-1 ring-slate-200"}`}>{category}</button>)}
                  </div>
                </section>

                <label className="flex cursor-pointer items-start gap-3 rounded-[18px] bg-white p-4 text-[11px] leading-5 text-slate-600 ring-1 ring-slate-100">
                  <input type="checkbox" checked={form.accept_agreement} onChange={event => update("accept_agreement", event.target.checked)} className="mt-1 h-4 w-4 accent-slate-950" />
                  <span>我确认资料真实有效，并同意平台商家规范、商品发布规范及售后服务要求。</span>
                </label>

                <button disabled={busy || !valid} onClick={() => void submit()} className="h-12 w-full rounded-[16px] bg-slate-950 text-[13px] font-extrabold text-white disabled:opacity-40">{busy ? "正在提交..." : application?.status === "rejected" ? "修改后重新提交" : "提交开店申请"}</button>
              </>
            )}
          </>
        )}

        {notice && <p className="rounded-[14px] bg-slate-900 px-3 py-2.5 text-center text-[11px] font-bold text-white">{notice}</p>}
      </main>
    </div>
  );
}
