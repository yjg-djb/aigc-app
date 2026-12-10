import { useEffect, useState } from "react";
import { Plus, X } from "lucide-react";
import { apiRequest } from "../../services/httpClient";
import * as merchantApi from "../merchant/api";
import { listManagedCategories, type ManagedCategory } from "../admin/categoryApi";
import { PolicyReviewList, type PolicyCollection, type PolicyRegistration } from "./PolicyReviewList";

export interface NamedOption { id: string; name: string }

/** Brand and IP licence registrations: the list first, a grouped new-registration panel beside it (V9). */
export function PolicyEditor({ canManage = true }: { canManage?: boolean }) {
  const [collection, setCollection] = useState<PolicyCollection>("brands");
  const [creating, setCreating] = useState(false), [revision, setRevision] = useState(0), [notice, setNotice] = useState("");
  const [stores, setStores] = useState<NamedOption[]>([]), [brands, setBrands] = useState<NamedOption[]>([]), [categories, setCategories] = useState<ManagedCategory[]>([]);
  // Stores, active brands and categories turn the former UUID fields into choices.
  useEffect(() => {
    let active = true;
    const loadStores = (() => {
      try {
        const fn = (merchantApi as Record<string, unknown>).listActiveStoreOptions;
        if (typeof fn === "function") return (fn as typeof merchantApi.listActiveStoreOptions)();
      } catch { /* mocked merchant api in unit tests may only export listStoreApplications */ }
      return merchantApi.listStoreApplications({ status: "active", limit: 50 });
    })();
    void loadStores.then(page => { if (active) setStores(page.items.map(item => ({ id: item.id, name: item.name }))); }).catch(() => undefined);
    void apiRequest<{ items: PolicyRegistration[] }>("/api/admin/policy-governance/brands?scope=all&limit=40").then(page => { if (active) setBrands(page.items.filter(item => item.status === "active").map(item => ({ id: item.id, name: item.name || item.id }))); }).catch(() => undefined);
    void listManagedCategories().then(items => { if (active) setCategories(items.filter(item => item.status === "active" && item.allows_products)); }).catch(() => undefined);
    return () => { active = false; };
  }, [revision]);
  const storeName = (id?: string) => stores.find(store => store.id === id)?.name;
  const categoryName = (id: string) => categories.find(category => category.id === id)?.name ?? id;
  return <section data-console-layout="flush" className="space-y-4">
    <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-slate-200 bg-white px-4 py-3">
      <p className="text-xs leading-5 text-slate-600">登记权利来源、授权店铺和有效期。商品绑定授权后，APP 的商品展示和交易仍由服务端按授权范围校验。</p>
      {canManage && <button type="button" onClick={() => { setCreating(true); setNotice(""); }} className="inline-flex h-9 items-center gap-1.5 rounded-lg bg-slate-900 px-3.5 text-[13px] font-semibold text-white hover:bg-slate-800"><Plus size={14} aria-hidden="true" />新增登记</button>}
    </div>
    {notice && <p role="status" className="rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm text-emerald-900">{notice}</p>}
    <div className={`grid gap-5 ${creating && canManage ? "lg:grid-cols-[minmax(0,1fr)_360px]" : ""}`}>
      <PolicyReviewList key={`${collection}:${revision}`} collection={collection} onCollectionChange={value => { setCollection(value); }} storeName={storeName} categoryName={categoryName} canManage={canManage} />
      {creating && canManage && <RegistrationPanel collection={collection} stores={stores} brands={brands} categories={categories} onClose={() => setCreating(false)}
        onSaved={() => { setCreating(false); setRevision(value => value + 1); setNotice("已保存为待审核，请在列表中审核通过后启用。"); }} />}
    </div>
  </section>;
}

const input = "mt-1.5 min-h-10 w-full rounded-lg border border-slate-300 bg-white px-3 text-[14px] font-normal";
function Group({ title, children }: { title: string; children: React.ReactNode }) {
  return <fieldset className="space-y-3"><legend className="text-sm font-semibold text-slate-900">{title}</legend>{children}</fieldset>;
}
function Field({ label, children }: { label: string; children: React.ReactNode }) {
  return <label className="block text-[13px] text-slate-600">{label}{children}</label>;
}

function RegistrationPanel({ collection, stores, brands, categories, onClose, onSaved }: { collection: PolicyCollection; stores: NamedOption[]; brands: NamedOption[]; categories: ManagedCategory[]; onClose: () => void; onSaved: () => void }) {
  const [kind, setKind] = useState<PolicyCollection>(collection), [busy, setBusy] = useState(false), [error, setError] = useState("");
  const [storeQuery, setStoreQuery] = useState(""), [storeId, setStoreId] = useState("");
  const [nationwide, setNationwide] = useState(true), [allCategories, setAllCategories] = useState(true), [categoryIds, setCategoryIds] = useState<string[]>([]);
  // One command per filled-in form: a retry after a network failure reuses it, a new registration gets a new one.
  const [command, setCommand] = useState(() => ({ resource_id: crypto.randomUUID(), idempotency_key: crypto.randomUUID() }));
  const matches = stores.filter(store => !storeQuery || store.name.includes(storeQuery.trim()));
  const submit = async (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault(); const fields = new FormData(event.currentTarget), text = (key: string) => String(fields.get(key) || "").trim();
    if (!storeId) { setError("请选择店铺"); return; }
    if (kind === "licenses" && !allCategories && categoryIds.length === 0) { setError("请至少选择一个分类，或选择全部分类"); return; }
    setBusy(true); setError("");
    try {
      const body = kind === "brands" ? { name: text("name"), owner_entity_name: text("owner_entity_name"), owner_store_id: storeId } : {
        ip_name: text("ip_name"), licensor_name: text("licensor_name"), licensee_store_id: storeId, brand_id: text("brand_id") || null,
        starts_at: new Date(`${text("starts_at")}T00:00:00`).toISOString(), expires_at: new Date(`${text("expires_at")}T23:59:59`).toISOString(),
        territories: nationwide ? ["全国"] : text("territories").split(/[,，、]/u).map(item => item.trim()).filter(Boolean),
        channels: fields.get("marketplace") ? ["marketplace"] : [], category_ids: allCategories ? [] : categoryIds,
        evidence_object_path: text("evidence_object_path"), license_reference: text("license_reference"),
      };
      await apiRequest(`/api/admin/policy-governance/${kind}`, { method: "POST", body: JSON.stringify({ ...body, ...command, reason: text("reason") }) });
      setCommand({ resource_id: crypto.randomUUID(), idempotency_key: crypto.randomUUID() }); onSaved();
    } catch (e) { setError(e instanceof Error ? e.message : "保存失败，请重试"); } finally { setBusy(false); }
  };
  return <aside aria-label="新增登记" className="self-start rounded-xl border bg-white p-5 lg:sticky lg:top-[96px]">
    <div className="mb-4 flex items-center justify-between"><h3 className="text-base font-bold">新增{kind === "brands" ? "品牌" : " IP 授权"}</h3>
      <button type="button" aria-label="关闭新增登记" onClick={onClose} className="flex h-9 w-9 items-center justify-center rounded-lg text-slate-500 hover:bg-slate-100"><X size={16} aria-hidden="true" /></button></div>
    <div role="group" aria-label="登记类型" className="mb-4 flex gap-2">{([["brands", "品牌"], ["licenses", "IP 授权"]] as const).map(([value, label]) => <button key={value} type="button" aria-pressed={kind === value} disabled={busy}
      onClick={() => { setKind(value); setError(""); setCommand({ resource_id: crypto.randomUUID(), idempotency_key: crypto.randomUUID() }); }}
      className={`h-9 rounded-full px-4 text-sm ${kind === value ? "bg-slate-900 font-semibold text-white" : "bg-white text-slate-700 ring-1 ring-slate-200"}`}>{label}</button>)}</div>
    <form key={kind} onSubmit={event => void submit(event)}><fieldset disabled={busy} className="space-y-4">
      <Group title="基本信息">{kind === "brands"
        ? <><Field label="品牌名称"><input name="name" required maxLength={200} className={input} placeholder="如：雪线户外" /></Field><Field label="权利主体"><input name="owner_entity_name" required maxLength={200} className={input} placeholder="如：雪线户外品牌有限公司" /></Field></>
        : <><Field label="IP 名称"><input name="ip_name" required maxLength={200} className={input} placeholder="如：极光" /></Field><Field label="授权主体"><input name="licensor_name" required maxLength={200} className={input} placeholder="如：极光文化有限公司" /></Field></>}</Group>
      <Group title={kind === "brands" ? "权利店铺" : "被授权店铺"}>
        <input aria-label="搜索店铺名" value={storeQuery} onChange={event => setStoreQuery(event.target.value)} placeholder="输入店铺名筛选" className={input} />
        <select aria-label="选择店铺" value={storeId} onChange={event => setStoreId(event.target.value)} className={input}><option value="">请选择店铺</option>{matches.map(store => <option key={store.id} value={store.id}>{store.name}</option>)}</select>
        {kind === "licenses" && <Field label="关联品牌（可选）"><select name="brand_id" className={input}><option value="">不关联品牌</option>{brands.map(brand => <option key={brand.id} value={brand.id}>{brand.name}</option>)}</select></Field>}
      </Group>
      {kind === "licenses" && <>
        <Group title="有效期"><div className="grid grid-cols-2 gap-3"><Field label="开始日期"><input name="starts_at" type="date" required className={input} /></Field><Field label="到期日期"><input name="expires_at" type="date" required className={input} /></Field></div></Group>
        <Group title="授权范围">
          <div className="flex flex-wrap gap-2">{([[true, "全国"], [false, "指定地区"]] as const).map(([value, label]) => <button key={label} type="button" aria-pressed={nationwide === value} onClick={() => setNationwide(value)} className={`h-8 rounded-full px-3 text-sm ${nationwide === value ? "bg-slate-900 text-white" : "ring-1 ring-slate-200"}`}>{label}</button>)}</div>
          {!nationwide && <Field label="地区（逗号分隔）"><input name="territories" required className={input} placeholder="如：上海，浙江" /></Field>}
          <label className="flex items-center gap-2 text-sm"><input type="checkbox" name="marketplace" defaultChecked />可在 APP 商城展示和销售</label>
          <div className="flex flex-wrap gap-2">{([[true, "全部分类"], [false, "指定分类"]] as const).map(([value, label]) => <button key={label} type="button" aria-pressed={allCategories === value} onClick={() => setAllCategories(value)} className={`h-8 rounded-full px-3 text-sm ${allCategories === value ? "bg-slate-900 text-white" : "ring-1 ring-slate-200"}`}>{label}</button>)}</div>
          {!allCategories && <div className="flex flex-wrap gap-2">{categories.map(category => { const on = categoryIds.includes(category.id); return <button key={category.id} type="button" aria-pressed={on} onClick={() => setCategoryIds(current => on ? current.filter(id => id !== category.id) : [...current, category.id])} className={`h-8 rounded-full px-3 text-sm ${on ? "bg-slate-900 text-white" : "ring-1 ring-slate-200"}`}>{category.name}</button>; })}</div>}
        </Group>
        <Group title="证明材料">
          <Field label="授权合同或证明编号"><input name="license_reference" required maxLength={200} className={input} placeholder="如：HT-2026-018" /></Field>
          <Field label="授权文件存放路径（平台私有存储中的相对路径）"><input name="evidence_object_path" required maxLength={500} className={input} placeholder="如：licenses/2026/aurora-contract.pdf" /></Field>
        </Group>
      </>}
      <Field label="登记原因（至少 4 个字）"><input name="reason" required minLength={4} maxLength={500} className={input} placeholder="如：签约后补登记" /></Field>
      {error && <p role="alert" className="text-sm text-rose-700">{error}</p>}
      <button className="min-h-11 w-full rounded-lg bg-slate-900 text-white disabled:opacity-50">{busy ? "正在保存…" : "保存为待审核"}</button>
    </fieldset></form>
  </aside>;
}
