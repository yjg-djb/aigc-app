import { useCallback, useMemo, useState } from "react";
import { CheckCircle2, ChevronLeft, FolderTree, Loader2, Plus, Save } from "lucide-react";

import { useAsyncLoad } from "../hooks/useAsyncLoad";
import {
  createProductCategorySchema,
  listAdminProductCategorySchemas,
  type ProductAttributeLayer,
  type ProductAttributeValueType,
  type ProductCategoryAttribute,
  type ProductCategorySchema,
  updateProductCategorySchema,
} from "../services/api";
import { describeApiError, formatApiErrorMessage } from "../services/api/errors";

const LAYER_OPTIONS: Array<[ProductAttributeLayer, string]> = [
  ["sales", "销售属性"],
  ["display", "展示属性"],
  ["manufacturing", "制造属性"],
  ["ai_editable", "AI 可编辑属性"],
];
const VALUE_TYPE_OPTIONS: Array<[ProductAttributeValueType, string]> = [
  ["text", "文本"], ["select", "单选"], ["number", "数字"], ["boolean", "是/否"],
];

type CategoryDraft = Pick<ProductCategorySchema, "parent_id" | "name" | "slug" | "allows_products" | "status" | "sort_order" | "manufacturing_requirements"> & {
  attributes: ProductCategoryAttribute[];
};

const EMPTY_MANUFACTURING_REQUIREMENTS = {
  allowed_materials:[],
  allowed_processes:[],
  required_limitations:[],
  required_quality_checks:[],
};

function splitList(value: string) {
  return Array.from(new Set(value.split(/[\n、,，]/).map(item => item.trim()).filter(Boolean)));
}

function draftFromCategory(category?: ProductCategorySchema | null): CategoryDraft {
  return category ? {
    parent_id:category.parent_id || null,
    name:category.name,
    slug:category.slug,
    allows_products:category.allows_products,
    status:category.status,
    sort_order:category.sort_order,
    manufacturing_requirements:{
      ...EMPTY_MANUFACTURING_REQUIREMENTS,
      ...(category.manufacturing_requirements || {}),
      allowed_materials:[...(category.manufacturing_requirements?.allowed_materials || [])],
      allowed_processes:[...(category.manufacturing_requirements?.allowed_processes || [])],
      required_limitations:[...(category.manufacturing_requirements?.required_limitations || [])],
      required_quality_checks:[...(category.manufacturing_requirements?.required_quality_checks || [])],
    },
    attributes:category.attributes.map(attribute => ({ ...attribute, options:[...attribute.options] })),
  } : {
    parent_id:null,
    name:"",
    slug:"",
    allows_products:true,
    status:"active",
    sort_order:0,
    manufacturing_requirements:{ ...EMPTY_MANUFACTURING_REQUIREMENTS },
    attributes:[],
  };
}

export function PlatformCategoryManagementPage({ onBack }: { onBack: () => void }) {
  const [categories, setCategories] = useState<ProductCategorySchema[]>([]);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [draft, setDraft] = useState<CategoryDraft>(() => draftFromCategory());
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const selected = categories.find(item => item.id === selectedId) || null;

  const load = useCallback(async () => {
    setLoading(true);
    setError("");
    try {
      const items = await listAdminProductCategorySchemas();
      setCategories(items);
      setSelectedId(items[0]?.id || null);
      setDraft(draftFromCategory(items[0]));
    } catch (loadError) {
      setError(formatApiErrorMessage(describeApiError(loadError, "无法读取平台类目")));
    } finally {
      setLoading(false);
    }
  }, []);
  useAsyncLoad(load);

  const childrenByParent = useMemo(() => {
    const map = new Map<string | null, ProductCategorySchema[]>();
    categories.forEach(category => {
      const parent = category.parent_id || null;
      map.set(parent, [...(map.get(parent) || []), category]);
    });
    return map;
  }, [categories]);

  const choose = (category: ProductCategorySchema) => {
    setSelectedId(category.id);
    setDraft(draftFromCategory(category));
    setNotice("");
  };

  const startNew = () => {
    setSelectedId(null);
    setDraft(draftFromCategory());
    setNotice("");
  };

  const updateAttribute = (index: number, patch: Partial<ProductCategoryAttribute>) => {
    setDraft(current => ({ ...current, attributes:current.attributes.map((attribute, attributeIndex) => attributeIndex === index ? { ...attribute, ...patch } : attribute) }));
  };

  const addAttribute = () => {
    setDraft(current => ({ ...current, attributes:[...current.attributes, {
      id:`draft-${Date.now()}`,
      category_id:selectedId || "",
      key:"",
      label:"",
      layer:"display",
      value_type:"text",
      required:false,
      options:[],
      applies_to_descendants:true,
      status:"active",
      sort_order:(current.attributes.length + 1) * 10,
    }] }));
  };

  const save = async () => {
    if (busy) return;
    setBusy(true);
    setError("");
    setNotice("");
    const payload = {
      ...draft,
      manufacturing_requirements:Object.fromEntries(
        Object.entries(draft.manufacturing_requirements).map(([key, values]) => [key, splitList(values.join("\n"))]),
      ) as ProductCategorySchema["manufacturing_requirements"],
      attributes:draft.attributes.map(attribute => ({
        ...attribute,
        id:attribute.id.startsWith("draft-") ? undefined : attribute.id,
      })),
    };
    try {
      const saved = selected
        ? await updateProductCategorySchema(selected.id, payload)
        : await createProductCategorySchema(payload);
      setNotice(selected ? "类目与属性模板已更新。" : "新类目与属性模板已创建。");
      const items = await listAdminProductCategorySchemas();
      setCategories(items);
      const refreshed = items.find(item => item.id === saved.id) || saved;
      setSelectedId(refreshed.id);
      setDraft(draftFromCategory(refreshed));
    } catch (saveError) {
      setError(formatApiErrorMessage(describeApiError(saveError, "类目保存失败")));
    } finally {
      setBusy(false);
    }
  };

  const renderNode = (category: ProductCategorySchema, depth = 0) => (
    <div key={category.id}>
      <button onClick={() => choose(category)} className={`flex min-h-10 w-full items-center justify-between rounded-[12px] px-3 text-left text-[11px] font-bold ${selectedId === category.id ? "bg-slate-950 text-white" : "text-slate-600 hover:bg-slate-100"}`} style={{ paddingLeft:12 + depth * 14 }}>
        <span className="truncate">{category.name}</span><span className="text-[9px] opacity-60">{category.allows_products ? "末级" : "分组"}</span>
      </button>
      {(childrenByParent.get(category.id) || []).map(child => renderNode(child, depth + 1))}
    </div>
  );

  return (
    <div className="flex h-full flex-col overflow-hidden bg-[#F7F8FB]">
      <header className="flex flex-shrink-0 items-center justify-between px-5 pb-3 pt-11">
        <button onClick={onBack} aria-label="返回市场" className="flex h-10 w-10 items-center justify-center rounded-full bg-white ring-1 ring-slate-200"><ChevronLeft size={18} /></button>
        <div className="text-center"><h1 className="text-[18px] font-extrabold text-slate-950">类目与属性中心</h1><p className="text-[10px] text-slate-400">平台管理 / 商品基础数据</p></div>
        <div className="flex h-10 w-10 items-center justify-center rounded-full bg-violet-50 text-violet-700"><FolderTree size={17} /></div>
      </header>
      <main className="min-h-0 flex-1 overflow-y-auto px-5 pb-8">
        {loading ? <div className="flex items-center justify-center gap-2 py-20 text-[12px] font-bold text-slate-400"><Loader2 size={17} className="animate-spin" />正在读取类目树</div> : error && !categories.length ? <div role="alert" className="rounded-[20px] bg-rose-50 p-5 text-center text-[11px] font-bold text-rose-700">{error}<button onClick={() => void load()} className="mt-3 block h-10 w-full rounded-[12px] bg-white ring-1 ring-rose-200">重新加载</button></div> : (
          <div className="grid gap-4 md:grid-cols-[220px_1fr]">
            <aside className="rounded-[20px] bg-white p-3 ring-1 ring-slate-200">
              <div className="mb-3 flex items-center justify-between"><h2 className="text-[12px] font-extrabold">平台类目树</h2><button onClick={startNew} className="flex h-8 items-center gap-1 rounded-full bg-slate-100 px-2.5 text-[9px] font-extrabold"><Plus size={11} />新增</button></div>
              <div className="space-y-1">{(childrenByParent.get(null) || []).map(category => renderNode(category))}</div>
            </aside>
            <section className="rounded-[22px] bg-white p-4 ring-1 ring-slate-200 sm:p-5">
              <h2 className="text-[15px] font-extrabold">{selected ? `编辑：${selected.name}` : "新增类目"}</h2>
              <div className="mt-4 grid gap-3 sm:grid-cols-2">
                <label className="text-[10px] font-bold text-slate-600">类目名称<input value={draft.name} onChange={event => setDraft(current => ({ ...current, name:event.target.value }))} className="mt-1.5 h-10 w-full rounded-[12px] bg-slate-50 px-3 text-[11px] ring-1 ring-slate-200" /></label>
                <label className="text-[10px] font-bold text-slate-600">稳定标识<input value={draft.slug} onChange={event => setDraft(current => ({ ...current, slug:event.target.value }))} className="mt-1.5 h-10 w-full rounded-[12px] bg-slate-50 px-3 text-[11px] ring-1 ring-slate-200" /></label>
                <label className="text-[10px] font-bold text-slate-600">上级类目<select value={draft.parent_id || ""} onChange={event => setDraft(current => ({ ...current, parent_id:event.target.value || null }))} className="mt-1.5 h-10 w-full rounded-[12px] bg-slate-50 px-3 text-[11px] ring-1 ring-slate-200"><option value="">无（根类目）</option>{categories.filter(item => item.id !== selectedId).map(item => <option key={item.id} value={item.id}>{item.name}</option>)}</select></label>
                <label className="text-[10px] font-bold text-slate-600">类目用途<select value={draft.allows_products ? "leaf" : "group"} onChange={event => setDraft(current => ({ ...current, allows_products:event.target.value === "leaf" }))} className="mt-1.5 h-10 w-full rounded-[12px] bg-slate-50 px-3 text-[11px] ring-1 ring-slate-200"><option value="leaf">末级商品类目</option><option value="group">仅作为分组</option></select></label>
              </div>
              <section className="mt-5 rounded-[18px] bg-cyan-50/60 p-4 ring-1 ring-cyan-100" data-testid="category-manufacturing-requirements">
                <div className="flex items-start justify-between gap-3">
                  <div><h3 className="text-[13px] font-extrabold text-cyan-950">类目制造要求</h3><p className="mt-1 text-[9px] leading-4 text-cyan-700/70">允许项会限制 SKU 材料与工艺；限制和质检项会由子类继承并要求店铺与 AI 模板同时覆盖。</p></div>
                  <span className="rounded-full bg-white px-2 py-1 text-[8px] font-extrabold text-cyan-700 ring-1 ring-cyan-100">平台约束</span>
                </div>
                <div className="mt-3 grid grid-cols-2 gap-2">
                  {([
                    ["allowed_materials", "允许材料", "例如：三层防水面料、再生聚酯"],
                    ["allowed_processes", "允许工艺", "例如：数码印花、压胶、车缝"],
                    ["required_limitations", "强制生产限制", "例如：不可改变整体版型"],
                    ["required_quality_checks", "强制质检要求", "例如：图案避开压胶线"],
                  ] as const).map(([field, label, placeholder]) => (
                    <label key={field} className="text-[10px] font-bold text-cyan-900">{label}
                      <textarea
                        aria-label={label}
                        value={draft.manufacturing_requirements[field].join("\n")}
                        onChange={event => setDraft(current => ({ ...current, manufacturing_requirements:{ ...current.manufacturing_requirements, [field]:event.target.value.split(/\r?\n/) } }))}
                        placeholder={`${placeholder}\n每行一项`}
                        className="mt-1.5 h-24 w-full resize-none rounded-[12px] bg-white p-3 text-[10px] font-normal leading-4 outline-none ring-1 ring-cyan-100 focus:ring-cyan-300"
                      />
                    </label>
                  ))}
                </div>
              </section>
              <div className="mt-5 flex items-center justify-between"><div><h3 className="text-[13px] font-extrabold">属性模板</h3><p className="mt-1 text-[9px] text-slate-400">父类属性可向全部子类继承</p></div><button onClick={addAttribute} className="flex h-9 items-center gap-1 rounded-full bg-violet-50 px-3 text-[10px] font-extrabold text-violet-700"><Plus size={12} />添加属性</button></div>
              <div className="mt-3 space-y-3">
                {draft.attributes.length === 0 ? <p className="rounded-[14px] bg-slate-50 p-4 text-center text-[10px] text-slate-400">当前类目还没有直接定义属性；子类仍会继承上级模板。</p> : draft.attributes.map((attribute, index) => (
                  <article key={attribute.id} className="rounded-[16px] bg-slate-50 p-3 ring-1 ring-slate-100">
                    <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
                      <input aria-label={`属性 ${index + 1} 名称`} value={attribute.label} onChange={event => updateAttribute(index, { label:event.target.value })} placeholder="属性名称" className="h-9 rounded-[10px] bg-white px-2 text-[10px] ring-1 ring-slate-200" />
                      <input aria-label={`属性 ${index + 1} 键`} value={attribute.key} onChange={event => updateAttribute(index, { key:event.target.value })} placeholder="attribute_key" className="h-9 rounded-[10px] bg-white px-2 text-[10px] ring-1 ring-slate-200" />
                      <select aria-label={`属性 ${index + 1} 层级`} value={attribute.layer} onChange={event => updateAttribute(index, { layer:event.target.value as ProductAttributeLayer })} className="h-9 rounded-[10px] bg-white px-2 text-[10px] ring-1 ring-slate-200">{LAYER_OPTIONS.map(([value, label]) => <option key={value} value={value}>{label}</option>)}</select>
                      <select aria-label={`属性 ${index + 1} 类型`} value={attribute.value_type} onChange={event => updateAttribute(index, { value_type:event.target.value as ProductAttributeValueType })} className="h-9 rounded-[10px] bg-white px-2 text-[10px] ring-1 ring-slate-200">{VALUE_TYPE_OPTIONS.map(([value, label]) => <option key={value} value={value}>{label}</option>)}</select>
                    </div>
                    <div className="mt-2 grid gap-2 sm:grid-cols-[1fr_auto_auto]">
                      <input aria-label={`属性 ${index + 1} 选项`} value={attribute.options.join("、")} onChange={event => updateAttribute(index, { options:event.target.value.split(/[、,，]/).map(item => item.trim()).filter(Boolean) })} disabled={attribute.value_type !== "select"} placeholder="单选项，用顿号分隔" className="h-9 rounded-[10px] bg-white px-2 text-[10px] ring-1 ring-slate-200 disabled:opacity-40" />
                      <label className="flex h-9 items-center gap-1.5 rounded-[10px] bg-white px-3 text-[9px] font-bold ring-1 ring-slate-200"><input type="checkbox" checked={attribute.required} onChange={event => updateAttribute(index, { required:event.target.checked })} />必填</label>
                      <label className="flex h-9 items-center gap-1.5 rounded-[10px] bg-white px-3 text-[9px] font-bold ring-1 ring-slate-200"><input type="checkbox" checked={attribute.applies_to_descendants} onChange={event => updateAttribute(index, { applies_to_descendants:event.target.checked })} />子类继承</label>
                    </div>
                  </article>
                ))}
              </div>
              {error && <p role="alert" className="mt-4 rounded-[12px] bg-rose-50 p-3 text-[10px] font-bold text-rose-700">{error}</p>}
              {notice && <p role="status" className="mt-4 flex items-center gap-2 rounded-[12px] bg-emerald-50 p-3 text-[10px] font-bold text-emerald-700"><CheckCircle2 size={13} />{notice}</p>}
              <button onClick={() => void save()} disabled={busy || !draft.name.trim() || !draft.slug.trim()} className="mt-4 flex h-11 w-full items-center justify-center gap-2 rounded-[14px] bg-slate-950 text-[11px] font-extrabold text-white disabled:opacity-40"><Save size={14} />{busy ? "正在保存" : "保存类目、制造要求与属性"}</button>
            </section>
          </div>
        )}
      </main>
    </div>
  );
}
