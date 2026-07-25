import { useCallback, useMemo, useState } from "react";
import {
  Archive,
  Boxes,
  ChevronLeft,
  Factory,
  Image as ImageIcon,
  Loader2,
  Package,
  Pencil,
  Plus,
  Sparkles,
  Store,
  Trash2,
  Upload,
  X,
} from "lucide-react";
import {
  createMerchantProductVariant,
  createProduct,
  deleteMerchantProductVariant,
  getMerchantManufacturingProfile,
  importProducts,
  listMerchantProductVariants,
  listMerchantProducts,
  saveMerchantManufacturingProfile,
  updateMerchantProductVariant,
  updateMerchantProduct,
  uploadProductImage,
  type MarketApiProduct,
  type MerchantManufacturingProfile,
  type MerchantStore,
  type ProductVariant,
  type ProductVariantInput,
} from "../services/api";
import { useAsyncLoad } from "../hooks/useAsyncLoad";
import { ProductTemplateEditor } from "./ProductTemplateEditor";

type ProductDraft = Omit<MarketApiProduct, "id" | "store_id" | "created_at" | "updated_at">;
type ProductForm = {
  sku: string;
  name: string;
  category: string;
  customizable: boolean;
  status: "draft" | "pending_review";
  price: string;
  coverUrl: string;
  material: string;
  size: string;
  description: string;
};
type VariantForm = {
  name: string;
  sku: string;
  price: string;
  stock: string;
  color: string;
  size: string;
};
type ManufacturingProfileForm = {
  equipment: string;
  materials: string;
  process: string;
  limitations: string;
};

const PRODUCT_CATEGORIES = ["戒指", "项链", "手链", "耳饰", "服装", "滑雪装备", "服装配饰", "汽车配饰", "电子饰品", "箱包", "礼物推荐"];
const EMPTY_FORM: ProductForm = {
  sku: "",
  name: "",
  category: "戒指",
  customizable: true,
  status: "draft",
  price: "",
  coverUrl: "",
  material: "",
  size: "",
  description: "",
};
const EMPTY_VARIANT_FORM: VariantForm = {
  name: "",
  sku: "",
  price: "",
  stock: "0",
  color: "",
  size: "",
};
const EMPTY_MANUFACTURING_PROFILE_FORM: ManufacturingProfileForm = {
  equipment: "",
  materials: "",
  process: "",
  limitations: "",
};

function listText(value?: string[]) {
  return Array.isArray(value) ? value.join("\n") : "";
}

function splitList(value: string) {
  return Array.from(new Set(
    value
      .split(/[\n,，、]/)
      .map(item => item.trim())
      .filter(Boolean),
  ));
}

function manufacturingProfileToForm(
  profile: MerchantManufacturingProfile | null,
): ManufacturingProfileForm {
  if (!profile) return EMPTY_MANUFACTURING_PROFILE_FORM;
  return {
    equipment: listText(profile.equipment),
    materials: listText(profile.materials),
    process: listText(profile.process),
    limitations: listText(profile.limitations),
  };
}

function parseCatalogImport(text: string): ProductDraft[] {
  const trimmed = text.trim();
  if (!trimmed) return [];
  if (trimmed.startsWith("[") || trimmed.startsWith("{")) {
    const parsed = JSON.parse(trimmed);
    const rows = Array.isArray(parsed) ? parsed : parsed.items;
    if (!Array.isArray(rows)) throw new Error("JSON 需要是商品数组，或包含 items 数组");
    return rows;
  }
  const lines = trimmed.split(/\r?\n/).filter(Boolean);
  if (lines.length < 2) throw new Error("CSV 至少需要表头和一行商品");
  const headers = lines[0].split(",").map(item => item.trim());
  return lines.slice(1).map(line => {
    const values = line.split(",").map(item => item.trim());
    const row = Object.fromEntries(headers.map((header, index) => [header, values[index] ?? ""]));
    return {
      sku: row.sku || undefined,
      name: row.name,
      category: row.category,
      resource_type: "product",
      description: row.description || "",
      cover_url: row.cover_url || "",
      gallery: [],
      base_price: Number(row.base_price || 0),
      currency: "CNY",
      customizable: row.customizable !== "false",
      customization_schema: {},
      status: row.status === "pending_review" ? "pending_review" : "draft",
      metadata: {
        material: row.material || "可选材质",
        size: row.size || "多规格",
        label: row.label || (row.status === "pending_review" ? "待审核" : "草稿"),
      },
    };
  });
}

function productToForm(product: MarketApiProduct): ProductForm {
  return {
    sku: product.sku || "",
    name: product.name,
    category: product.category,
    customizable: product.customizable !== false,
    status: product.status === "pending_review" ? "pending_review" : "draft",
    price: String(product.base_price),
    coverUrl: product.cover_url || "",
    material: String(product.metadata?.material || ""),
    size: String(product.metadata?.size || ""),
    description: product.description || "",
  };
}

function variantToForm(variant: ProductVariant): VariantForm {
  return {
    name: variant.name,
    sku: variant.sku || "",
    price: String(variant.price),
    stock: String(variant.stock),
    color: variant.attributes?.颜色 || "",
    size: variant.attributes?.尺寸 || "",
  };
}

function variantDraft(form: VariantForm): ProductVariantInput {
  return {
    name: form.name.trim(),
    sku: form.sku.trim() || null,
    price: Number(form.price || 0),
    stock: Number(form.stock || 0),
    attributes: Object.fromEntries([
      ["颜色", form.color.trim()],
      ["尺寸", form.size.trim()],
    ].filter(([, value]) => Boolean(value))),
  };
}

function statusMeta(status?: MarketApiProduct["status"]) {
  if (status === "active") return { label: "已上架", className: "bg-emerald-50 text-emerald-700" };
  if (status === "pending_review") return { label: "待审核", className: "bg-indigo-50 text-indigo-700" };
  if (status === "rejected") return { label: "已驳回", className: "bg-rose-50 text-rose-700" };
  if (status === "archived") return { label: "已归档", className: "bg-slate-100 text-slate-500" };
  return { label: "草稿", className: "bg-amber-50 text-amber-700" };
}

function productFormPublishIssues(form: ProductForm) {
  const issues: string[] = [];
  if (!form.name.trim()) issues.push("名称");
  if (!form.category.trim()) issues.push("分类");
  if (!(Number(form.price) > 0)) issues.push("价格");
  if (!form.coverUrl.trim()) issues.push("主图");
  return issues;
}

function productPublishIssues(product: MarketApiProduct) {
  const issues: string[] = [];
  if (!String(product.name || "").trim()) issues.push("名称");
  if (!String(product.category || "").trim()) issues.push("分类");
  if (!(Number(product.base_price) > 0)) issues.push("价格");
  if (!String(product.cover_url || "").trim()) issues.push("主图");
  return issues;
}

export function StoreProductManagerPage({ store, onBack, onChanged }: { store: MerchantStore; onBack: () => void; onChanged: () => Promise<void> }) {
  const [mode, setMode] = useState<"list" | "form" | "import" | "variants" | "capabilities" | "template">("list");
  const [products, setProducts] = useState<MarketApiProduct[]>([]);
  const [filter, setFilter] = useState<"all" | "active" | "pending_review" | "rejected" | "draft" | "archived">("all");
  const [editing, setEditing] = useState<MarketApiProduct | null>(null);
  const [form, setForm] = useState<ProductForm>(EMPTY_FORM);
  const [bulkText, setBulkText] = useState("");
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [notice, setNotice] = useState("");
  const [variantProduct, setVariantProduct] = useState<MarketApiProduct | null>(null);
  const [variants, setVariants] = useState<ProductVariant[]>([]);
  const [variantLoading, setVariantLoading] = useState(false);
  const [variantBusy, setVariantBusy] = useState(false);
  const [variantFormOpen, setVariantFormOpen] = useState(false);
  const [editingVariant, setEditingVariant] = useState<ProductVariant | null>(null);
  const [variantForm, setVariantForm] = useState<VariantForm>(EMPTY_VARIANT_FORM);
  const [manufacturingProfile, setManufacturingProfile] = useState<MerchantManufacturingProfile | null>(null);
  const [manufacturingProfileForm, setManufacturingProfileForm] = useState<ManufacturingProfileForm>(EMPTY_MANUFACTURING_PROFILE_FORM);
  const [manufacturingProfileLoading, setManufacturingProfileLoading] = useState(false);
  const [templateProduct, setTemplateProduct] = useState<MarketApiProduct | null>(null);

  const loadOwnProducts = useCallback(async () => {
    setLoading(true);
    try {
      setProducts(await listMerchantProducts());
    } catch (error) {
      setNotice(error instanceof Error ? error.message : "无法读取店铺商品");
    } finally {
      setLoading(false);
    }
  }, []);

  useAsyncLoad(loadOwnProducts);

  const shownProducts = useMemo(
    () => filter === "all" ? products : products.filter(product => (product.status || "draft") === filter),
    [filter, products],
  );
  const totalVariantStock = useMemo(() => variants.reduce((sum, variant) => sum + Number(variant.stock || 0), 0), [variants]);
  const publishIssues = useMemo(() => productFormPublishIssues(form), [form]);
  const manufacturingProfileIssues = useMemo(
    () => ([
      ["equipment", "设备"],
      ["materials", "材料"],
      ["process", "工艺"],
      ["limitations", "生产限制"],
    ] as const)
      .filter(([field]) => splitList(manufacturingProfileForm[field]).length === 0)
      .map(([, label]) => label),
    [manufacturingProfileForm],
  );

  const updateForm = <K extends keyof ProductForm>(key: K, value: ProductForm[K]) => {
    setForm(current => ({ ...current, [key]: value }));
  };

  const updateVariantForm = <K extends keyof VariantForm>(key: K, value: VariantForm[K]) => {
    setVariantForm(current => ({ ...current, [key]: value }));
  };

  const updateManufacturingProfileForm = <
    K extends keyof ManufacturingProfileForm
  >(key: K, value: ManufacturingProfileForm[K]) => {
    setManufacturingProfileForm(current => ({ ...current, [key]: value }));
  };

  const loadVariants = useCallback(async (productId: string) => {
    setVariantLoading(true);
    try {
      setVariants(await listMerchantProductVariants(productId));
    } catch (error) {
      setNotice(error instanceof Error ? error.message : "无法读取商品规格");
    } finally {
      setVariantLoading(false);
    }
  }, []);

  const draft = (status: ProductForm["status"]): ProductDraft => ({
    sku: form.sku.trim() || undefined,
    name: form.name.trim(),
    category: form.category,
    resource_type: "product",
    description: form.description.trim() || `${form.name.trim()}，支持继续完善个性化定制。`,
    cover_url: form.coverUrl.trim(),
    gallery: [],
    base_price: Number(form.price || 0),
    currency: "CNY",
    customizable: form.customizable,
    customization_schema: {},
    status,
    metadata: {
      material: form.material.trim() || "可选材质",
      size: form.size.trim() || "多规格",
      label: status === "draft" ? "草稿" : "待审核",
    },
  });

  const run = async (action: () => Promise<unknown>, success: string, refreshMarket = false) => {
    setBusy(true);
    setNotice("");
    try {
      await action();
      await loadOwnProducts();
      if (refreshMarket) await onChanged();
      setNotice(success);
      return true;
    } catch (error) {
      setNotice(error instanceof Error ? error.message : "操作失败，请稍后重试");
      return false;
    } finally {
      setBusy(false);
    }
  };

  const startNew = () => {
    setEditing(null);
    setForm(EMPTY_FORM);
    setNotice("");
    setMode("form");
  };

  const openManufacturingProfile = async () => {
    setMode("capabilities");
    setNotice("");
    setManufacturingProfileLoading(true);
    try {
      const profile = await getMerchantManufacturingProfile();
      setManufacturingProfile(profile);
      setManufacturingProfileForm(manufacturingProfileToForm(profile));
    } catch (error) {
      setNotice(error instanceof Error ? error.message : "无法读取制造能力档案");
    } finally {
      setManufacturingProfileLoading(false);
    }
  };

  const saveManufacturingCapability = async (status: "draft" | "active") => {
    setBusy(true);
    setNotice("");
    try {
      const result = await saveMerchantManufacturingProfile({
        equipment: splitList(manufacturingProfileForm.equipment),
        materials: splitList(manufacturingProfileForm.materials),
        process: splitList(manufacturingProfileForm.process),
        limitations: splitList(manufacturingProfileForm.limitations),
        status,
      });
      const { profile } = result;
      setManufacturingProfile(profile);
      setManufacturingProfileForm(manufacturingProfileToForm(profile));
      const deactivationNotice = result.templatesDeactivated
        ? `；${result.templatesDeactivated} 个不再匹配的商品模板已退回草稿`
        : "";
      setNotice((status === "active"
        ? "制造能力档案已启用，AI 创作会读取这套真实约束"
        : "制造能力档案已保存为草稿，不会用于生产判断") + deactivationNotice);
    } catch (error) {
      setNotice(error instanceof Error ? error.message : "制造能力档案保存失败");
    } finally {
      setBusy(false);
    }
  };

  const openProductTemplate = (product: MarketApiProduct) => {
    setTemplateProduct(product);
    setMode("template");
    setNotice("");
  };

  const startEdit = (product: MarketApiProduct) => {
    setEditing(product);
    setForm(productToForm(product));
    setNotice("");
    setMode("form");
  };

  const startVariants = (product: MarketApiProduct) => {
    setVariantProduct(product);
    setVariants([]);
    setEditingVariant(null);
    setVariantForm(EMPTY_VARIANT_FORM);
    setVariantFormOpen(false);
    setNotice("");
    setMode("variants");
    void loadVariants(product.id);
  };

  const startNewVariant = () => {
    setEditingVariant(null);
    setVariantForm({ ...EMPTY_VARIANT_FORM, price: variantProduct ? String(variantProduct.base_price) : "" });
    setVariantFormOpen(true);
    setNotice("");
  };

  const startEditVariant = (variant: ProductVariant) => {
    setEditingVariant(variant);
    setVariantForm(variantToForm(variant));
    setVariantFormOpen(true);
    setNotice("");
  };

  const saveVariant = async () => {
    if (!variantProduct || variantBusy) return;
    setVariantBusy(true);
    setNotice("");
    try {
      const input = variantDraft(variantForm);
      if (editingVariant) await updateMerchantProductVariant(variantProduct.id, editingVariant.id, input);
      else await createMerchantProductVariant(variantProduct.id, input);
      await loadVariants(variantProduct.id);
      await onChanged();
      setEditingVariant(null);
      setVariantForm(EMPTY_VARIANT_FORM);
      setVariantFormOpen(false);
      setNotice(editingVariant ? "规格与库存已更新" : "新规格已添加");
    } catch (error) {
      setNotice(error instanceof Error ? error.message : "规格保存失败");
    } finally {
      setVariantBusy(false);
    }
  };

  const removeVariant = async (variant: ProductVariant) => {
    if (!variantProduct || variantBusy || !window.confirm(`确认删除规格“${variant.name}”吗？`)) return;
    setVariantBusy(true);
    setNotice("");
    try {
      await deleteMerchantProductVariant(variantProduct.id, variant.id);
      await loadVariants(variantProduct.id);
      await onChanged();
      if (editingVariant?.id === variant.id) {
        setEditingVariant(null);
        setVariantFormOpen(false);
      }
      setNotice("规格已删除");
    } catch (error) {
      setNotice(error instanceof Error ? error.message : "规格删除失败");
    } finally {
      setVariantBusy(false);
    }
  };

  const saveProduct = async (status: ProductForm["status"]) => {
    if (status === "pending_review" && publishIssues.length) {
      setNotice(`暂不能提交审核，请补充：${publishIssues.join("、")}`);
      return;
    }
    const data = draft(status);
    const success = status === "pending_review"
      ? editing?.status === "active" ? "商品修改已提交复审，审核期间暂不展示" : "商品已提交平台审核"
      : editing?.status === "active" ? "商品已下架并保存为草稿" : editing?.status === "pending_review" ? "商品已撤回并保存为草稿" : "商品草稿已保存";
    const saved = await run(
      () => editing ? updateMerchantProduct(editing.id, data) : createProduct(data),
      success,
      true,
    );
    if (saved) {
      setEditing(null);
      setForm(EMPTY_FORM);
      setMode("list");
    }
  };

  const changeStatus = async (product: MarketApiProduct, status: "draft" | "pending_review" | "archived") => {
    if (status === "pending_review") {
      const issues = productPublishIssues(product);
      if (issues.length) {
        setNotice(`“${product.name}”暂不能提交审核，请先补充：${issues.join("、")}`);
        return;
      }
    }
    const label = status === "pending_review" ? "商品已提交平台审核" : status === "archived" ? "商品已归档" : product.status === "pending_review" ? "商品已撤回为草稿" : "商品已下架并转为草稿";
    await run(() => updateMerchantProduct(product.id, { status }), label, true);
  };

  const uploadCover = async (file?: File) => {
    if (!file || uploading) return;
    setUploading(true);
    setNotice("");
    try {
      const uploaded = await uploadProductImage(file);
      updateForm("coverUrl", uploaded.url);
      setNotice("商品图片已上传到当前店铺目录");
    } catch (error) {
      setNotice(error instanceof Error ? error.message : "图片上传失败");
    } finally {
      setUploading(false);
    }
  };

  const doImport = async () => {
    let rows: ProductDraft[];
    try {
      rows = parseCatalogImport(bulkText);
    } catch (error) {
      setNotice(error instanceof Error ? error.message : "导入文件格式不正确");
      return;
    }
    const imported = await run(() => importProducts(rows), `已导入 ${rows.length} 个商品到 ${store.name}`, true);
    if (imported) {
      setBulkText("");
      setMode("list");
    }
  };

  return (
    <div className="flex h-full flex-col overflow-hidden bg-[#F7F8FB]">
      <header className="flex flex-shrink-0 items-center justify-between px-5 pb-3 pt-11">
        <button onClick={mode === "list" ? onBack : () => setMode("list")} className="flex h-10 w-10 items-center justify-center rounded-full bg-white ring-1 ring-slate-200" aria-label={mode === "list" ? "返回市场" : "返回商品列表"}><ChevronLeft size={18} /></button>
        <div className="min-w-0 px-3 text-center">
          <h1 className="truncate text-[18px] font-extrabold text-slate-950">
            {mode === "variants"
              ? "规格与库存"
              : mode === "capabilities"
                ? "制造能力档案"
                : mode === "template"
                  ? "AI 商品模板"
                  : "店铺商品管理"}
          </h1>
          <p className="truncate text-[10px] text-slate-400">
            {mode === "variants" && variantProduct
              ? variantProduct.name
              : mode === "capabilities"
                ? "AI 只会使用已确认并启用的生产约束"
                : mode === "template" && templateProduct
                  ? `${templateProduct.name} · 产品设计边界`
                  : `${store.name} · 已开通店铺`}
          </p>
        </div>
        <div className="h-10 w-10" />
      </header>

      <main className="min-h-0 flex-1 space-y-4 overflow-y-auto px-5 pb-8 scrollbar-hide">
        <section className="flex items-start gap-3 rounded-[20px] bg-emerald-50 p-3.5 text-emerald-800 ring-1 ring-emerald-100">
          <Store size={17} className="mt-0.5 flex-shrink-0" />
          <p className="text-[11px] font-bold leading-5">只有店铺审核通过的店主可以进入；商品提交后由平台审核，审核通过才会展示到市场。</p>
        </section>

        {mode === "list" && (
          <>
            <div className="grid grid-cols-2 gap-2">
              <button onClick={startNew} className="flex h-11 items-center justify-center gap-2 rounded-[15px] bg-slate-950 text-[12px] font-extrabold text-white"><Plus size={15} />新增商品</button>
              <button onClick={() => { setMode("import"); setNotice(""); }} className="flex h-11 items-center justify-center gap-2 rounded-[15px] bg-white text-[12px] font-extrabold text-slate-800 ring-1 ring-slate-200"><Upload size={15} />批量导入</button>
              <button onClick={() => void openManufacturingProfile()} className="col-span-2 flex h-11 items-center justify-center gap-2 rounded-[15px] bg-cyan-50 text-[12px] font-extrabold text-cyan-800 ring-1 ring-cyan-100"><Factory size={15} />维护制造能力与生产限制</button>
            </div>

            <div className="flex gap-2 overflow-x-auto pb-1 scrollbar-hide">
              {([['all', `全部 ${products.length}`], ['pending_review', '待审核'], ['rejected', '已驳回'], ['active', '已上架'], ['draft', '草稿'], ['archived', '已归档']] as const).map(([value, label]) => (
                <button key={value} onClick={() => setFilter(value)} className={`h-8 flex-shrink-0 rounded-full px-3 text-[11px] font-extrabold ${filter === value ? "bg-slate-950 text-white" : "bg-white text-slate-500 ring-1 ring-slate-200"}`}>{label}</button>
              ))}
            </div>

            {loading ? (
              <div className="flex items-center justify-center gap-2 py-16 text-[12px] font-bold text-slate-400"><Loader2 size={17} className="animate-spin" />正在读取店铺商品</div>
            ) : shownProducts.length === 0 ? (
              <div className="rounded-[22px] bg-white py-14 text-center ring-1 ring-slate-100">
                <Package size={28} className="mx-auto mb-3 text-slate-300" />
                <p className="text-[13px] font-extrabold text-slate-700">当前分类还没有商品</p>
                <p className="mt-1 text-[11px] text-slate-400">新增商品后会显示在这里</p>
              </div>
            ) : (
              <div className="space-y-3">
                {shownProducts.map(product => {
                  const state = statusMeta(product.status);
                  const readinessIssues = productPublishIssues(product);
                  return (
                    <article key={product.id} className="rounded-[20px] bg-white p-3 shadow-sm ring-1 ring-slate-100">
                      <div className="flex gap-3">
                        <div className="h-20 w-20 flex-shrink-0 overflow-hidden rounded-[15px] bg-slate-100">
                          {product.cover_url ? <img src={product.cover_url} alt={product.name} className="h-full w-full object-cover" /> : <div className="flex h-full items-center justify-center"><ImageIcon size={20} className="text-slate-300" /></div>}
                        </div>
                        <div className="min-w-0 flex-1">
                          <div className="flex items-start justify-between gap-2">
                            <h2 className="line-clamp-2 text-[13px] font-extrabold leading-5 text-slate-900">{product.name}</h2>
                            <span className={`flex-shrink-0 rounded-full px-2 py-1 text-[9px] font-extrabold ${state.className}`}>{state.label}</span>
                          </div>
                          <p className="mt-1 truncate text-[10px] text-slate-400">{product.sku || "无 SKU"} · {product.category}</p>
                          <p className="mt-2 text-[15px] font-extrabold text-slate-950">¥{Number(product.base_price).toLocaleString("zh-CN")}</p>
                          {product.status !== "active" && readinessIssues.length > 0 && <p className="mt-1 truncate text-[9px] font-bold text-amber-600">待完善：{readinessIssues.join("、")}</p>}
                          {product.status === "rejected" && product.review_reason && <p className="mt-1 line-clamp-2 text-[9px] font-bold leading-4 text-rose-600">驳回原因：{product.review_reason}</p>}
                        </div>
                      </div>
                      <div className="mt-3 grid grid-cols-5 gap-2">
                        <button onClick={() => startEdit(product)} className="flex h-9 items-center justify-center gap-1 rounded-[12px] bg-slate-50 text-[10px] font-extrabold text-slate-700 ring-1 ring-slate-100"><Pencil size={12} />编辑</button>
                        <button onClick={() => startVariants(product)} className="flex h-9 items-center justify-center gap-1 rounded-[12px] bg-cyan-50 text-[10px] font-extrabold text-cyan-700 ring-1 ring-cyan-100"><Boxes size={12} />规格</button>
                        <button onClick={() => void openProductTemplate(product)} className="flex h-9 items-center justify-center gap-1 rounded-[12px] bg-violet-50 text-[10px] font-extrabold text-violet-700 ring-1 ring-violet-100"><Sparkles size={12} />模板</button>
                        {product.status === "active" ? (
                          <button disabled={busy} onClick={() => void changeStatus(product, "draft")} className="h-9 rounded-[12px] bg-amber-50 text-[10px] font-extrabold text-amber-700 disabled:opacity-40">下架</button>
                        ) : product.status === "pending_review" ? (
                          <button disabled={busy} onClick={() => void changeStatus(product, "draft")} className="h-9 rounded-[12px] bg-indigo-50 text-[10px] font-extrabold text-indigo-700 disabled:opacity-40">撤回审核</button>
                        ) : (
                          <button disabled={busy || readinessIssues.length > 0} onClick={() => void changeStatus(product, "pending_review")} className="h-9 rounded-[12px] bg-emerald-50 text-[10px] font-extrabold text-emerald-700 disabled:cursor-not-allowed disabled:opacity-35">提交审核</button>
                        )}
                        <button disabled={busy || product.status === "archived"} onClick={() => void changeStatus(product, "archived")} className="flex h-9 items-center justify-center gap-1 rounded-[12px] bg-slate-50 text-[10px] font-extrabold text-slate-500 disabled:opacity-35"><Archive size={12} />归档</button>
                      </div>
                    </article>
                  );
                })}
              </div>
            )}
          </>
        )}

        {mode === "form" && (
          <>
            <section className="rounded-[22px] bg-white p-4 shadow-sm ring-1 ring-slate-100">
              <div className="mb-3 flex items-center gap-2"><ImageIcon size={17} /><h2 className="text-[15px] font-extrabold">商品主图</h2></div>
              {form.coverUrl ? <div className="mb-3 overflow-hidden rounded-[18px] bg-slate-100 ring-1 ring-slate-200"><img src={form.coverUrl} alt="商品主图预览" className="h-44 w-full object-cover" /></div> : <div className="mb-3 flex h-32 items-center justify-center rounded-[18px] bg-slate-50 text-[12px] font-bold text-slate-400 ring-1 ring-dashed ring-slate-300">暂无主图</div>}
              <label className="flex h-11 cursor-pointer items-center justify-center gap-2 rounded-[15px] bg-slate-950 text-[12px] font-extrabold text-white">
                <Upload size={15} />{uploading ? "正在上传..." : "选择 JPG / PNG / WebP（最大 6 MB）"}
                <input type="file" accept="image/jpeg,image/png,image/webp" disabled={uploading} className="hidden" onChange={event => { void uploadCover(event.target.files?.[0]); event.currentTarget.value = ""; }} />
              </label>
              <input value={form.coverUrl} onChange={event => updateForm("coverUrl", event.target.value)} placeholder="也可以粘贴已有图片 URL" className="mt-2 h-10 w-full rounded-[13px] bg-slate-50 px-3 text-[11px] outline-none ring-1 ring-slate-200" />
            </section>

            <section className="rounded-[22px] bg-white p-4 shadow-sm ring-1 ring-slate-100">
              <div className="mb-3 flex items-center gap-2"><Package size={17} /><h2 className="text-[15px] font-extrabold">{editing ? "编辑商品" : "新增商品"}</h2></div>
              <div className="grid grid-cols-2 gap-2">
                <input value={form.name} onChange={event => updateForm("name", event.target.value)} placeholder="商品名称 *" className="col-span-2 h-11 rounded-[14px] bg-slate-50 px-3 text-[13px] outline-none ring-1 ring-slate-200" />
                <input value={form.sku} onChange={event => updateForm("sku", event.target.value)} placeholder="SKU（可自动生成）" className="col-span-2 h-11 rounded-[14px] bg-slate-50 px-3 text-[13px] outline-none ring-1 ring-slate-200" />
                <select value={form.category} onChange={event => updateForm("category", event.target.value)} className="h-11 rounded-[14px] bg-slate-50 px-3 text-[13px] outline-none ring-1 ring-slate-200">{PRODUCT_CATEGORIES.map(item => <option key={item}>{item}</option>)}</select>
                <input value={form.price} onChange={event => updateForm("price", event.target.value)} inputMode="decimal" placeholder="价格 *" className="h-11 rounded-[14px] bg-slate-50 px-3 text-[13px] outline-none ring-1 ring-slate-200" />
                <select value={form.customizable ? "custom" : "direct"} onChange={event => updateForm("customizable", event.target.value === "custom")} className="col-span-2 h-11 rounded-[14px] bg-slate-50 px-3 text-[13px] outline-none ring-1 ring-slate-200"><option value="custom">支持定制</option><option value="direct">仅直接购买</option></select>
                <input value={form.material} onChange={event => updateForm("material", event.target.value)} placeholder="材质" className="h-11 rounded-[14px] bg-slate-50 px-3 text-[13px] outline-none ring-1 ring-slate-200" />
                <input value={form.size} onChange={event => updateForm("size", event.target.value)} placeholder="尺寸 / 规格" className="h-11 rounded-[14px] bg-slate-50 px-3 text-[13px] outline-none ring-1 ring-slate-200" />
                <textarea value={form.description} onChange={event => updateForm("description", event.target.value)} placeholder="商品描述" className="col-span-2 h-20 resize-none rounded-[14px] bg-slate-50 p-3 text-[12px] outline-none ring-1 ring-slate-200" />
              </div>
              <div className={`mt-3 rounded-[14px] px-3 py-2.5 text-[10px] font-bold leading-4 ${publishIssues.length ? "bg-amber-50 text-amber-700" : "bg-emerald-50 text-emerald-700"}`}>
                {publishIssues.length ? `提交审核前还需补充：${publishIssues.join("、")}。当前内容仍可保存为草稿。` : "提交检查已通过；平台审核通过后商品才会在市场上架。"}
              </div>
              {editing?.status === "rejected" && editing.review_reason && <div className="mt-3 rounded-[14px] bg-rose-50 px-3 py-2.5 text-[10px] font-bold leading-4 text-rose-700">上次驳回原因：{editing.review_reason}</div>}
              {editing?.status === "pending_review" && <div className="mt-3 rounded-[14px] bg-indigo-50 px-3 py-2.5 text-[10px] font-bold leading-4 text-indigo-700">商品正在审核。若要修改内容，请先撤回为草稿；当前表单的修改会在点击“撤回并存草稿”时保存。</div>}
              <div className="mt-3 grid grid-cols-2 gap-2">
                <button disabled={busy || uploading || !form.name.trim()} onClick={() => void saveProduct("draft")} className="h-11 rounded-[15px] bg-white text-[12px] font-extrabold text-slate-700 ring-1 ring-slate-200 disabled:opacity-40">{busy ? "正在保存..." : editing?.status === "active" ? "下架并存草稿" : editing?.status === "pending_review" ? "撤回并存草稿" : "保存草稿"}</button>
                <button disabled={busy || uploading || publishIssues.length > 0 || editing?.status === "pending_review"} onClick={() => void saveProduct("pending_review")} className="h-11 rounded-[15px] bg-slate-950 text-[12px] font-extrabold text-white disabled:cursor-not-allowed disabled:opacity-35">{busy ? "正在提交..." : editing?.status === "active" ? "提交修改复审" : editing?.status === "pending_review" ? "审核中" : "提交平台审核"}</button>
              </div>
            </section>
          </>
        )}

        {mode === "capabilities" && (
          manufacturingProfileLoading ? (
            <div className="flex items-center justify-center gap-2 py-16 text-[12px] font-bold text-slate-400"><Loader2 size={17} className="animate-spin" />正在读取制造能力档案</div>
          ) : (
            <>
              <section className={`rounded-[20px] p-3.5 ring-1 ${manufacturingProfile?.status === "active" ? "bg-emerald-50 text-emerald-800 ring-emerald-100" : "bg-amber-50 text-amber-800 ring-amber-100"}`}>
                <div className="flex items-start gap-3">
                  <Factory size={17} className="mt-0.5 flex-shrink-0" />
                  <div>
                    <p className="text-[12px] font-extrabold">{manufacturingProfile?.status === "active" ? "档案已启用" : "档案尚未启用"}</p>
                    <p className="mt-1 text-[10px] font-bold leading-4 opacity-75">
                      {manufacturingProfile?.status === "active"
                        ? "AI 设计会把下方设备、材料、工艺和限制作为硬约束。"
                        : "草稿不会被 AI 当作真实制造能力；完整确认后再启用。"}
                    </p>
                  </div>
                </div>
              </section>

              <section className="rounded-[22px] bg-white p-4 shadow-sm ring-1 ring-slate-100">
                <div className="mb-3 flex items-center gap-2"><Factory size={17} /><h2 className="text-[15px] font-extrabold">店铺生产边界</h2></div>
                <div className="space-y-3">
                  {([
                    ["equipment", "设备", "例如：数码印花机、工业绣花机、激光切割机"],
                    ["materials", "可用材料", "例如：三层防水弹力面料、轻量保暖棉、反光膜"],
                    ["process", "可用工艺", "例如：数码印花、刺绣、激光切割、反光热贴"],
                    ["limitations", "明确限制", "例如：不可改变整体版型、不可破坏压胶防水结构"],
                  ] as const).map(([field, label, placeholder]) => (
                    <label key={field} className="block">
                      <span className="text-[11px] font-extrabold text-slate-700">{label}</span>
                      <textarea
                        value={manufacturingProfileForm[field]}
                        onChange={event => updateManufacturingProfileForm(field, event.target.value)}
                        placeholder={`${placeholder}\n每行一项`}
                        className="mt-1.5 h-24 w-full resize-none rounded-[15px] bg-slate-50 p-3 text-[11px] leading-5 outline-none ring-1 ring-slate-200 focus:ring-cyan-300"
                      />
                    </label>
                  ))}
                </div>
                <div className={`mt-3 rounded-[14px] px-3 py-2.5 text-[10px] font-bold leading-4 ${manufacturingProfileIssues.length ? "bg-amber-50 text-amber-700" : "bg-emerald-50 text-emerald-700"}`}>
                  {manufacturingProfileIssues.length
                    ? `启用前还需填写：${manufacturingProfileIssues.join("、")}。可以先保存草稿。`
                    : "四类信息已完整，可启用为 AI 产品设计的店铺制造约束。"}
                </div>
                <div className="mt-3 grid grid-cols-2 gap-2">
                  <button disabled={busy} onClick={() => void saveManufacturingCapability("draft")} className="h-11 rounded-[15px] bg-white text-[12px] font-extrabold text-slate-700 ring-1 ring-slate-200 disabled:opacity-40">{busy ? "正在保存..." : "保存草稿"}</button>
                  <button disabled={busy || manufacturingProfileIssues.length > 0} onClick={() => void saveManufacturingCapability("active")} className="h-11 rounded-[15px] bg-slate-950 text-[12px] font-extrabold text-white disabled:cursor-not-allowed disabled:opacity-35">{busy ? "正在启用..." : "确认并启用"}</button>
                </div>
              </section>
            </>
          )
        )}

        {mode === "template" && templateProduct && (
          <ProductTemplateEditor
            product={templateProduct}
            onOpenManufacturingProfile={() => void openManufacturingProfile()}
          />
        )}

        {mode === "variants" && variantProduct && (
          <>
            <section className="rounded-[22px] bg-slate-950 p-4 text-white shadow-sm">
              <div className="flex items-start justify-between gap-3">
                <div className="min-w-0">
                  <p className="text-[10px] font-bold text-white/55">当前商品</p>
                  <h2 className="mt-1 truncate text-[15px] font-extrabold">{variantProduct.name}</h2>
                  <p className="mt-1 text-[10px] text-white/60">基础售价 ¥{Number(variantProduct.base_price).toLocaleString("zh-CN")}</p>
                </div>
                <div className="flex flex-shrink-0 gap-2 text-center">
                  <div className="rounded-[14px] bg-white/10 px-3 py-2">
                    <p className="text-[15px] font-extrabold">{variants.length}</p>
                    <p className="text-[9px] text-white/55">规格</p>
                  </div>
                  <div className="rounded-[14px] bg-white/10 px-3 py-2">
                    <p className="text-[15px] font-extrabold">{totalVariantStock}</p>
                    <p className="text-[9px] text-white/55">总库存</p>
                  </div>
                </div>
              </div>
              <button onClick={startNewVariant} className="mt-4 flex h-10 w-full items-center justify-center gap-2 rounded-[14px] bg-white text-[11px] font-extrabold text-slate-950"><Plus size={14} />新增商品规格</button>
            </section>

            {variantFormOpen && (
              <section className="rounded-[22px] bg-white p-4 shadow-sm ring-1 ring-slate-100">
                <div className="mb-3 flex items-center justify-between">
                  <div className="flex items-center gap-2"><Boxes size={17} /><h2 className="text-[15px] font-extrabold">{editingVariant ? "编辑规格" : "新增规格"}</h2></div>
                  <button onClick={() => setVariantFormOpen(false)} className="flex h-8 w-8 items-center justify-center rounded-full bg-slate-100 text-slate-500" aria-label="关闭规格表单"><X size={15} /></button>
                </div>
                <div className="grid grid-cols-2 gap-2">
                  <input value={variantForm.name} onChange={event => updateVariantForm("name", event.target.value)} placeholder="规格名称 *（如 黑色 / M）" className="col-span-2 h-11 rounded-[14px] bg-slate-50 px-3 text-[12px] outline-none ring-1 ring-slate-200" />
                  <input value={variantForm.sku} onChange={event => updateVariantForm("sku", event.target.value)} placeholder="规格 SKU（可选）" className="col-span-2 h-11 rounded-[14px] bg-slate-50 px-3 text-[12px] outline-none ring-1 ring-slate-200" />
                  <input value={variantForm.color} onChange={event => updateVariantForm("color", event.target.value)} placeholder="颜色" className="h-11 rounded-[14px] bg-slate-50 px-3 text-[12px] outline-none ring-1 ring-slate-200" />
                  <input value={variantForm.size} onChange={event => updateVariantForm("size", event.target.value)} placeholder="尺寸" className="h-11 rounded-[14px] bg-slate-50 px-3 text-[12px] outline-none ring-1 ring-slate-200" />
                  <input value={variantForm.price} onChange={event => updateVariantForm("price", event.target.value)} inputMode="decimal" placeholder="销售价格 *" className="h-11 rounded-[14px] bg-slate-50 px-3 text-[12px] outline-none ring-1 ring-slate-200" />
                  <input value={variantForm.stock} onChange={event => updateVariantForm("stock", event.target.value)} inputMode="numeric" placeholder="库存数量 *" className="h-11 rounded-[14px] bg-slate-50 px-3 text-[12px] outline-none ring-1 ring-slate-200" />
                </div>
                <p className="mt-2 text-[10px] leading-4 text-slate-400">库存必须是非负整数；库存为 0 时，前台应显示缺货并禁止购买该规格。</p>
                <button
                  disabled={variantBusy || !variantForm.name.trim() || !(Number(variantForm.price) >= 0) || !Number.isInteger(Number(variantForm.stock)) || Number(variantForm.stock) < 0}
                  onClick={() => void saveVariant()}
                  className="mt-3 h-11 w-full rounded-[15px] bg-slate-950 text-[13px] font-extrabold text-white disabled:opacity-40"
                >
                  {variantBusy ? "正在保存..." : editingVariant ? "保存规格与库存" : "添加规格"}
                </button>
              </section>
            )}

            {variantLoading ? (
              <div className="flex items-center justify-center gap-2 py-12 text-[12px] font-bold text-slate-400"><Loader2 size={17} className="animate-spin" />正在读取规格库存</div>
            ) : variants.length === 0 ? (
              <section className="rounded-[22px] bg-white py-12 text-center ring-1 ring-slate-100">
                <Boxes size={27} className="mx-auto mb-3 text-slate-300" />
                <p className="text-[13px] font-extrabold text-slate-700">还没有商品规格</p>
                <p className="mt-1 text-[11px] text-slate-400">可先添加颜色、尺寸、价格和库存</p>
              </section>
            ) : (
              <div className="space-y-3">
                {variants.map(variant => {
                  const attributeText = Object.entries(variant.attributes || {}).map(([key, value]) => `${key}：${value}`).join(" · ");
                  return (
                    <article key={variant.id} className="rounded-[20px] bg-white p-3.5 shadow-sm ring-1 ring-slate-100">
                      <div className="flex items-start justify-between gap-3">
                        <div className="min-w-0">
                          <div className="flex items-center gap-2">
                            <h3 className="truncate text-[13px] font-extrabold text-slate-900">{variant.name}</h3>
                            <span className={`flex-shrink-0 rounded-full px-2 py-1 text-[9px] font-extrabold ${variant.stock > 0 ? "bg-emerald-50 text-emerald-700" : "bg-rose-50 text-rose-600"}`}>{variant.stock > 0 ? "有货" : "缺货"}</span>
                          </div>
                          <p className="mt-1 truncate text-[10px] text-slate-400">{variant.sku || "未设置 SKU"}</p>
                          {attributeText && <p className="mt-1 text-[10px] text-slate-500">{attributeText}</p>}
                        </div>
                        <div className="text-right">
                          <p className="text-[14px] font-extrabold text-slate-950">¥{Number(variant.price).toLocaleString("zh-CN")}</p>
                          <p className="mt-1 text-[10px] font-bold text-slate-500">库存 {variant.stock}</p>
                        </div>
                      </div>
                      <div className="mt-3 grid grid-cols-2 gap-2">
                        <button onClick={() => startEditVariant(variant)} className="flex h-9 items-center justify-center gap-1 rounded-[12px] bg-slate-50 text-[10px] font-extrabold text-slate-700 ring-1 ring-slate-100"><Pencil size={12} />编辑规格</button>
                        <button disabled={variantBusy} onClick={() => void removeVariant(variant)} className="flex h-9 items-center justify-center gap-1 rounded-[12px] bg-rose-50 text-[10px] font-extrabold text-rose-600 disabled:opacity-40"><Trash2 size={12} />删除</button>
                      </div>
                    </article>
                  );
                })}
              </div>
            )}
          </>
        )}

        {mode === "import" && (
          <section className="rounded-[22px] bg-white p-4 shadow-sm ring-1 ring-slate-100">
            <div className="mb-3 flex items-center justify-between">
              <div className="flex items-center gap-2"><Upload size={17} /><h2 className="text-[15px] font-extrabold">批量导入到本店</h2></div>
              <label className="cursor-pointer text-[11px] font-bold text-slate-500"><input type="file" accept=".json,.csv" className="hidden" onChange={event => { const file = event.target.files?.[0]; if (file) void file.text().then(setBulkText); }} />选择文件</label>
            </div>
            <p className="mb-3 rounded-[13px] bg-slate-50 px-3 py-2 text-[10px] font-bold leading-4 text-slate-500">导入商品会绑定到 {store.name}。状态仅支持 draft 或 pending_review；待审核商品仍需平台审核通过后上架。</p>
            <textarea value={bulkText} onChange={event => setBulkText(event.target.value)} placeholder={'粘贴 JSON 数组，或 CSV：\nsku,name,category,base_price,cover_url,material,customizable,status'} className="h-44 w-full resize-none rounded-[16px] bg-slate-50 p-3 text-[11px] leading-5 outline-none ring-1 ring-slate-200" />
            <button disabled={busy || !bulkText.trim()} onClick={() => void doImport()} className="mt-3 h-11 w-full rounded-[15px] bg-slate-950 text-[13px] font-extrabold text-white disabled:opacity-40">{busy ? "正在导入..." : "导入本店商品"}</button>
          </section>
        )}

        {notice && <p className="rounded-[14px] bg-slate-900 px-3 py-2.5 text-center text-[11px] font-bold text-white">{notice}</p>}
      </main>
    </div>
  );
}
