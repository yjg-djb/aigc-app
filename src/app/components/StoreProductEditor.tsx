import { useId } from "react";
import { Image as ImageIcon, LockKeyhole, Package, Upload } from "lucide-react";
import type {
  BrandRegistryRecord,
  IpLicenseGrant,
  MarketApiProduct,
  ProductCategoryAttribute,
  ProductCategorySchema,
} from "../services/api";
import { OptimizedImage } from "./OptimizedImage";

export type ProductForm = {
  sku: string;
  name: string;
  category: string;
  categoryId: string;
  brandId: string;
  licenseId: string;
  catalogAttributes: Record<string, string | number | boolean>;
  customizable: boolean;
  status: "draft" | "pending_review";
  price: string;
  coverUrl: string;
  material: string;
  size: string;
  description: string;
};

const ATTRIBUTE_LAYER_META = {
  sales:{ label:"销售属性", note:"用于生成 SKU 与消费者选择", tone:"bg-blue-50 text-blue-700" },
  display:{ label:"展示属性", note:"用于商品详情与搜索展示", tone:"bg-emerald-50 text-emerald-700" },
  manufacturing:{ label:"制造属性", note:"用于生产、质检与审核", tone:"bg-amber-50 text-amber-700" },
  ai_editable:{ label:"AI 可编辑属性", note:"限定消费者可设计的范围", tone:"bg-violet-50 text-violet-700" },
} as const;

export function StoreProductEditor({
  brandOptions,
  busy,
  categoryLoadError,
  categorySchemas,
  editing,
  form,
  licenseOptions,
  publishIssues,
  selectedCategorySchema,
  uploading,
  onBrandChange,
  onCatalogAttributeChange,
  onCategoryChange,
  onFieldChange,
  onSave,
  onUploadCover,
}: {
  brandOptions: BrandRegistryRecord[];
  busy: boolean;
  categoryLoadError: string;
  categorySchemas: ProductCategorySchema[];
  editing: MarketApiProduct | null;
  form: ProductForm;
  licenseOptions: IpLicenseGrant[];
  publishIssues: string[];
  selectedCategorySchema?: ProductCategorySchema;
  uploading: boolean;
  onBrandChange: (brandId: string) => void;
  onCatalogAttributeChange: (attribute: ProductCategoryAttribute, value: string | boolean) => void;
  onCategoryChange: (categoryId: string) => void;
  onFieldChange: <K extends keyof ProductForm>(key: K, value: ProductForm[K]) => void;
  onSave: (status: ProductForm["status"]) => void;
  onUploadCover: (file?: File) => void;
}) {
  const submitStateId = useId();
  const processing = busy || uploading;
  const visibleLicenses = licenseOptions.filter(item => (
    !form.brandId || !item.brand_id || item.brand_id === form.brandId
  ));

  return (
    <div className="space-y-4" data-testid="store-product-editor" aria-busy={processing}>
      {editing?.status === "pending_review" && (
        <section className="flex items-start gap-2 rounded-[18px] bg-amber-50 p-3 text-[10px] font-bold leading-5 text-amber-800 ring-1 ring-amber-100">
          <LockKeyhole size={15} aria-hidden="true" className="mt-0.5 flex-shrink-0" />
          <p>审核版本 V{editing.review_version?.version || "—"} 已封存。若要修改内容，请把状态改为“保存草稿”；本次保存会先撤回审核，再形成新的可编辑草稿。</p>
        </section>
      )}

      <section className="rounded-[22px] bg-white p-4 shadow-sm ring-1 ring-slate-100">
        <div className="mb-3 flex items-center gap-2">
          <ImageIcon size={17} aria-hidden="true" />
          <h2 className="text-[15px] font-extrabold">商品主图</h2>
        </div>
        {form.coverUrl ? (
          <div className="mb-3 overflow-hidden rounded-[18px] bg-slate-100 ring-1 ring-slate-200">
            <OptimizedImage
              src={form.coverUrl}
              alt="商品主图预览"
              referrerPolicy="no-referrer"
              className="h-44 w-full object-cover"
            />
          </div>
        ) : (
          <div className="mb-3 flex h-32 items-center justify-center rounded-[18px] bg-slate-50 text-[12px] font-bold text-slate-400 ring-1 ring-dashed ring-slate-300">
            暂无主图
          </div>
        )}
        <label className="flex h-11 cursor-pointer items-center justify-center gap-2 rounded-[15px] bg-slate-950 text-[12px] font-extrabold text-white">
          <Upload size={15} aria-hidden="true" />
          {uploading ? "正在上传..." : "选择 JPG / PNG / WebP（最大 6 MB）"}
          <input
            type="file"
            accept="image/jpeg,image/png,image/webp"
            disabled={uploading}
            className="sr-only"
            onChange={event => {
              onUploadCover(event.target.files?.[0]);
              event.currentTarget.value = "";
            }}
          />
        </label>
        <input
          aria-label="商品主图 URL"
          value={form.coverUrl}
          onChange={event => onFieldChange("coverUrl", event.target.value)}
          placeholder="也可以粘贴已有图片 URL"
          className="mt-2 h-10 w-full rounded-[13px] bg-slate-50 px-3 text-[11px] outline-none ring-1 ring-slate-200"
        />
      </section>

      <section className="rounded-[22px] bg-white p-4 shadow-sm ring-1 ring-slate-100">
        <div className="mb-3 flex items-center gap-2">
          <Package size={17} aria-hidden="true" />
          <h2 className="text-[15px] font-extrabold">{editing ? "编辑商品" : "新增商品"}</h2>
        </div>
        {categoryLoadError && (
          <div role="alert" className="mb-3 rounded-[14px] bg-amber-50 px-3 py-2.5 text-[10px] font-bold leading-4 text-amber-700">
            {categoryLoadError}；当前可以保存旧格式草稿，但不能提交平台审核。
          </div>
        )}
        <div className="grid grid-cols-2 gap-2">
          <input aria-label="商品名称" value={form.name} onChange={event => onFieldChange("name", event.target.value)} placeholder="商品名称 *" className="col-span-2 h-11 rounded-[14px] bg-slate-50 px-3 text-[13px] outline-none ring-1 ring-slate-200" />
          <input aria-label="商品 SKU" value={form.sku} onChange={event => onFieldChange("sku", event.target.value)} placeholder="SKU（可自动生成）" className="col-span-2 h-11 rounded-[14px] bg-slate-50 px-3 text-[13px] outline-none ring-1 ring-slate-200" />
          {categorySchemas.length ? (
            <select aria-label="平台商品类目" value={selectedCategorySchema?.id || ""} onChange={event => onCategoryChange(event.target.value)} className="h-11 rounded-[14px] bg-slate-50 px-3 text-[13px] outline-none ring-1 ring-slate-200">
              {categorySchemas.map(item => <option key={item.id} value={item.id}>{item.name}</option>)}
            </select>
          ) : (
            <select aria-label="商品分类" value={form.category} onChange={event => onFieldChange("category", event.target.value)} className="h-11 rounded-[14px] bg-slate-50 px-3 text-[13px] outline-none ring-1 ring-slate-200">
              {["戒指", "项链", "手链", "耳饰", "服装", "滑雪装备", "服装配饰", "汽车配饰", "电子饰品", "箱包", "礼物推荐"].map(item => <option key={item}>{item}</option>)}
            </select>
          )}
          <input aria-label="商品价格" value={form.price} onChange={event => onFieldChange("price", event.target.value)} inputMode="decimal" placeholder="价格 *" className="h-11 rounded-[14px] bg-slate-50 px-3 text-[13px] outline-none ring-1 ring-slate-200" />
          <select aria-label="核验品牌" value={form.brandId} onChange={event => onBrandChange(event.target.value)} className="h-11 rounded-[14px] bg-slate-50 px-3 text-[12px] outline-none ring-1 ring-slate-200">
            <option value="">无品牌绑定</option>
            {brandOptions.map(item => <option key={item.id} value={item.id}>{item.name}</option>)}
          </select>
          <select aria-label="IP 授权" value={form.licenseId} onChange={event => onFieldChange("licenseId", event.target.value)} className="h-11 rounded-[14px] bg-slate-50 px-3 text-[12px] outline-none ring-1 ring-slate-200">
            <option value="">无需额外授权</option>
            {visibleLicenses.map(item => <option key={item.id} value={item.id}>{item.ip_name} · 至 {new Date(item.expires_at).toLocaleDateString("zh-CN")}</option>)}
          </select>
          <select aria-label="商品销售方式" value={form.customizable ? "custom" : "direct"} onChange={event => onFieldChange("customizable", event.target.value === "custom")} className="col-span-2 h-11 rounded-[14px] bg-slate-50 px-3 text-[13px] outline-none ring-1 ring-slate-200">
            <option value="custom">支持定制</option>
            <option value="direct">仅直接购买</option>
          </select>
          {!selectedCategorySchema && (
            <>
              <input aria-label="商品材质" value={form.material} onChange={event => onFieldChange("material", event.target.value)} placeholder="材质" className="h-11 rounded-[14px] bg-slate-50 px-3 text-[13px] outline-none ring-1 ring-slate-200" />
              <input aria-label="商品尺寸或规格" value={form.size} onChange={event => onFieldChange("size", event.target.value)} placeholder="尺寸 / 规格" className="h-11 rounded-[14px] bg-slate-50 px-3 text-[13px] outline-none ring-1 ring-slate-200" />
            </>
          )}
          <textarea aria-label="商品描述" value={form.description} onChange={event => onFieldChange("description", event.target.value)} placeholder="商品描述" className="col-span-2 h-20 resize-none rounded-[14px] bg-slate-50 p-3 text-[12px] outline-none ring-1 ring-slate-200" />
        </div>

        {selectedCategorySchema && (
          <div className="mt-4 space-y-3" data-testid="layered-category-attributes">
            {(Object.keys(ATTRIBUTE_LAYER_META) as Array<keyof typeof ATTRIBUTE_LAYER_META>).map(layer => {
              const meta = ATTRIBUTE_LAYER_META[layer];
              const attributes = selectedCategorySchema.attributes.filter(attribute => attribute.layer === layer);
              if (!attributes.length) return null;
              return (
                <fieldset key={layer} className="rounded-[16px] bg-slate-50 p-3 ring-1 ring-slate-100">
                  <legend className="px-1 text-[11px] font-extrabold text-slate-800">
                    <span className={`mr-2 rounded-full px-2 py-1 text-[9px] ${meta.tone}`}>{meta.label}</span>{meta.note}
                  </legend>
                  <div className="mt-2 grid gap-2 sm:grid-cols-2">
                    {attributes.map(attribute => (
                      <label key={attribute.id} className="block text-[10px] font-extrabold text-slate-600">
                        {attribute.label}{attribute.required ? " *" : ""}{attribute.unit ? `（${attribute.unit}）` : ""}
                        {attribute.value_type === "select" ? (
                          <select aria-label={attribute.label} value={String(form.catalogAttributes[attribute.key] ?? "")} onChange={event => onCatalogAttributeChange(attribute, event.target.value)} className="mt-1.5 h-10 w-full rounded-[12px] bg-white px-3 text-[11px] outline-none ring-1 ring-slate-200">
                            <option value="">请选择</option>
                            {attribute.options.map(option => <option key={option} value={option}>{option}</option>)}
                          </select>
                        ) : attribute.value_type === "boolean" ? (
                          <select aria-label={attribute.label} value={String(form.catalogAttributes[attribute.key] ?? "")} onChange={event => onCatalogAttributeChange(attribute, event.target.value === "true")} className="mt-1.5 h-10 w-full rounded-[12px] bg-white px-3 text-[11px] outline-none ring-1 ring-slate-200">
                            <option value="">请选择</option><option value="true">是</option><option value="false">否</option>
                          </select>
                        ) : (
                          <input aria-label={attribute.label} value={String(form.catalogAttributes[attribute.key] ?? "")} onChange={event => onCatalogAttributeChange(attribute, event.target.value)} inputMode={attribute.value_type === "number" ? "decimal" : undefined} className="mt-1.5 h-10 w-full rounded-[12px] bg-white px-3 text-[11px] outline-none ring-1 ring-slate-200" />
                        )}
                      </label>
                    ))}
                  </div>
                </fieldset>
              );
            })}
          </div>
        )}

        <div id={submitStateId} className={`mt-3 rounded-[14px] px-3 py-2.5 text-[10px] font-bold leading-4 ${publishIssues.length ? "bg-amber-50 text-amber-700" : "bg-emerald-50 text-emerald-700"}`}>
          {publishIssues.length
            ? `提交审核前还需补充：${publishIssues.join("、")}。当前内容仍可保存为草稿。`
            : "提交检查已通过；平台审核通过后商品才会在市场上架。"}
        </div>
        {editing?.status === "rejected" && editing.review_reason && (
          <div className="mt-3 rounded-[14px] bg-rose-50 px-3 py-2.5 text-[10px] font-bold leading-4 text-rose-700">
            上次驳回原因：{editing.review_reason}
          </div>
        )}
        {editing?.status === "pending_review" && (
          <div className="mt-3 rounded-[14px] bg-indigo-50 px-3 py-2.5 text-[10px] font-bold leading-4 text-indigo-700">
            商品正在审核。若要修改内容，请先撤回为草稿；当前表单的修改会在点击“撤回并存草稿”时保存。
          </div>
        )}
        <div className="mt-3 grid grid-cols-2 gap-2">
          <button
            type="button"
            disabled={processing || !form.name.trim()}
            onClick={() => onSave("draft")}
            className="h-11 rounded-[15px] bg-white text-[12px] font-extrabold text-slate-700 ring-1 ring-slate-200 disabled:opacity-40"
          >
            {busy ? "正在保存..." : editing?.status === "active" ? "下架并存草稿" : editing?.status === "pending_review" ? "撤回并存草稿" : "保存草稿"}
          </button>
          <button
            type="button"
            disabled={processing || publishIssues.length > 0 || editing?.status === "pending_review"}
            onClick={() => onSave("pending_review")}
            aria-describedby={submitStateId}
            className="h-11 rounded-[15px] bg-slate-950 text-[12px] font-extrabold text-white disabled:cursor-not-allowed disabled:opacity-35"
          >
            {busy ? "正在提交..." : editing?.status === "active" ? "提交修改复审" : editing?.status === "pending_review" ? "审核中" : "提交平台审核"}
          </button>
        </div>
      </section>
    </div>
  );
}
