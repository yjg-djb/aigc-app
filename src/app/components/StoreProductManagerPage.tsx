import { lazy,Suspense,useCallback, useEffect, useMemo, useRef, useState } from "react";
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
  generateMerchantProductVariants,
  importProducts,
  listMerchantProductVariants,
  listMerchantProducts,
  updateMerchantProductVariant,
  updateMerchantProduct,
  uploadProductImage,
} from "../features/catalog/api";
import type { MarketApiProduct, MerchantProductListStatus, ProductVariant, ProductVariantInput } from "../features/catalog/types";
import { merchantPolicySelectionIssue,type MerchantProductPolicySelection } from "../features/catalog/merchantProductPolicy";
import { useMerchantPolicyOptions } from "../features/catalog/useMerchantPolicyOptions";
import { useMutationIntent } from "../features/catalog/useMutationIntent";
import type { MerchantStore } from "../features/merchant/types";

const MerchantProductPolicySection=lazy(()=>import("../features/catalog/MerchantProductPolicySection").then(module=>({default:module.MerchantProductPolicySection})));
const MerchantManufacturingPanel=lazy(()=>import("../features/merchant/MerchantManufacturingPanel").then(module=>({default:module.MerchantManufacturingPanel})));
const MerchantInventoryCenter=lazy(()=>import("../features/merchant/MerchantInventoryCenter").then(module=>({default:module.MerchantInventoryCenter})));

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
  categoryId: string|null;
  policyMode: MerchantProductPolicySelection["mode"];
  brandId: string|null;
  licenseId: string|null;
};
type VariantForm = {
  name: string;
  sku: string;
  barcode: string;
  imageUrl: string;
  price: string;
  stock: string;
  lowStockThreshold: string;
  weightGrams: string;
  color: string;
  size: string;
  material: string;
  process: string;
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
  categoryId:null,
  policyMode:"none",
  brandId:null,
  licenseId:null,
};
const EMPTY_VARIANT_FORM: VariantForm = {
  name: "",
  sku: "",
  barcode: "",
  imageUrl: "",
  price: "",
  stock: "0",
  lowStockThreshold: "5",
  weightGrams: "",
  color: "",
  size: "",
  material: "",
  process: "",
};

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
    categoryId:product.category_id||null,
    policyMode:product.ip_license_id?"licensed":product.brand_id?"owned":"none",
    brandId:product.brand_id||null,
    licenseId:product.ip_license_id||null,
  };
}

function variantToForm(variant: ProductVariant): VariantForm {
  return {
    name: variant.name,
    sku: variant.sku || "",
    barcode:variant.barcode || "",
    imageUrl:variant.image_url || "",
    price: String(variant.price),
    stock: String(variant.stock),
    lowStockThreshold:String(variant.low_stock_threshold ?? 5),
    weightGrams:variant.weight_grams == null ? "" : String(variant.weight_grams),
    color: variant.attributes?.颜色 || "",
    size: variant.attributes?.尺寸 || "",
    material:String(variant.manufacturing_spec?.material || ""),
    process:String(variant.manufacturing_spec?.process || ""),
  };
}

function variantDraft(form: VariantForm): ProductVariantInput {
  return {
    name: form.name.trim(),
    sku: form.sku.trim() || null,
    barcode:form.barcode.trim() || null,
    image_url:form.imageUrl.trim() || null,
    price: Number(form.price || 0),
    stock: Number(form.stock || 0),
    low_stock_threshold:Number(form.lowStockThreshold || 0),
    weight_grams:form.weightGrams ? Number(form.weightGrams) : null,
    manufacturing_spec:{ material:form.material.trim(),process:form.process.trim() },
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
  if (status === "suspended") return { label: "平台下架", className: "bg-rose-100 text-rose-800" };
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
  const [mode, setMode] = useState<"list" | "form" | "import" | "variants" | "manufacturing" | "inventory">("list");
  const [products, setProducts] = useState<MarketApiProduct[]>([]);
  const [filter, setFilter] = useState<MerchantProductListStatus>("all");
  const [editing, setEditing] = useState<MarketApiProduct | null>(null);
  const [form, setForm] = useState<ProductForm>(EMPTY_FORM);
  const [bulkText, setBulkText] = useState("");
  const [loading, setLoading] = useState(true);
  const [loadingMore,setLoadingMore]=useState(false);
  const [nextCursor,setNextCursor]=useState<string|null>(null);
  const [hasMore,setHasMore]=useState(false);
  const [listError,setListError]=useState("");
  const [continuationError,setContinuationError]=useState("");
  const [busy, setBusy] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [notice, setNotice] = useState("");
  const [variantProduct, setVariantProduct] = useState<MarketApiProduct | null>(null);
  const [variants, setVariants] = useState<ProductVariant[]>([]);
  const [variantLoading, setVariantLoading] = useState(false);
  const [variantBusy, setVariantBusy] = useState(false);
  const [variantFormOpen, setVariantFormOpen] = useState(false);
  const [variantGenerationOpen,setVariantGenerationOpen]=useState(false);
  const [variantGeneration,setVariantGeneration]=useState({axes:"color|颜色|\nsize|尺寸|",skuPrefix:"",price:"",stock:"0",lowStockThreshold:"5"});
  const [editingVariant, setEditingVariant] = useState<ProductVariant | null>(null);
  const [variantForm, setVariantForm] = useState<VariantForm>(EMPTY_VARIANT_FORM);
  const productRequestRevision=useRef(0);
  const productReadFailure=useRef("");
  const policyOptions=useMerchantPolicyOptions(store.id,mode==="form");
  const productIntent=useMutationIntent();

  const loadOwnProducts = useCallback(async ({status,cursor=null,append=false}:{status:MerchantProductListStatus;cursor?:string|null;append?:boolean}) => {
    const revision=++productRequestRevision.current;
    productReadFailure.current="";
    if(append)setLoadingMore(true);else setLoading(true);
    if(append)setContinuationError("");else{setListError("");setContinuationError("");}
    try {
      const page=await listMerchantProducts({status,cursor:cursor||undefined,limit:20});if(revision!==productRequestRevision.current)return false;
      setProducts(current=>append?[...new Map([...current,...page.items].map(item=>[item.id,item])).values()]:page.items);
      setNextCursor(page.next_cursor);setHasMore(page.has_more);return true;
    } catch (error) {
      if(revision!==productRequestRevision.current)return false;const message=error instanceof Error ? error.message : "无法读取店铺商品";
      productReadFailure.current=message;
      if(append)setContinuationError(message);else{setProducts([]);setNextCursor(null);setHasMore(false);setListError(message);}return false;
    } finally {
      if(revision===productRequestRevision.current){if(append)setLoadingMore(false);else setLoading(false);}
    }
  }, []);

  useEffect(() => { let active=true;queueMicrotask(()=>{if(active)void loadOwnProducts({status:filter});});return()=>{active=false;productRequestRevision.current+=1;}; }, [filter,loadOwnProducts]);
  const loadMoreProducts=useCallback(()=>{if(nextCursor&&!loadingMore)void loadOwnProducts({status:filter,cursor:nextCursor,append:true});},[filter,loadOwnProducts,loadingMore,nextCursor]);
  const totalVariantStock = useMemo(() => variants.reduce((sum, variant) => sum + Number(variant.stock || 0), 0), [variants]);
  const policySelection=useMemo<MerchantProductPolicySelection>(()=>({mode:form.policyMode,brandId:form.brandId,licenseId:form.licenseId,categoryId:form.categoryId}),[form.brandId,form.categoryId,form.licenseId,form.policyMode]);
  const policyIssue=useMemo(()=>merchantPolicySelectionIssue(policySelection,policyOptions),[policyOptions,policySelection]);
  const publishIssues = useMemo(() => [...productFormPublishIssues(form),...(policyIssue?[`授权：${policyIssue}`]:[])], [form,policyIssue]);

  const updateForm = <K extends keyof ProductForm>(key: K, value: ProductForm[K]) => {
    setForm(current => ({ ...current, [key]: value }));
  };

  const updateVariantForm = <K extends keyof VariantForm>(key: K, value: VariantForm[K]) => {
    setVariantForm(current => ({ ...current, [key]: value }));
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
    category_id:form.categoryId,
    brand_id:form.policyMode==="none"?null:form.brandId,
    ip_license_id:form.policyMode==="licensed"?form.licenseId:null,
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
      if(!await loadOwnProducts({status:filter}))throw new Error(`操作回执已收到，但权威商品列表重读失败；请保持当前内容并重试${productReadFailure.current?`：${productReadFailure.current}`:""}`);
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
    setVariantGenerationOpen(false);
    setNotice("");
    setMode("variants");
    void loadVariants(product.id);
  };

  const startNewVariant = () => {
    setEditingVariant(null);
    setVariantForm({ ...EMPTY_VARIANT_FORM, price: variantProduct ? String(variantProduct.base_price) : "" });
    setVariantFormOpen(true);
    setVariantGenerationOpen(false);
    setNotice("");
  };

  const startEditVariant = (variant: ProductVariant) => {
    setEditingVariant(variant);
    setVariantForm(variantToForm(variant));
    setVariantFormOpen(true);
    setVariantGenerationOpen(false);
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

  const openVariantGeneration=()=>{
    if(!variantProduct)return;
    setVariantFormOpen(false);setVariantGenerationOpen(true);setNotice("");
    setVariantGeneration({axes:"color|颜色|\nsize|尺寸|",skuPrefix:variantProduct.sku||`SKU-${variantProduct.id.slice(0,8)}`,price:String(variantProduct.base_price),stock:"0",lowStockThreshold:"5"});
  };

  const generateVariants=async()=>{
    if(!variantProduct||variantBusy)return;
    const axes=variantGeneration.axes.split(/\r?\n/u).map(line=>{const [key,label,rawValues=""]=line.split("|");return{key:(key||"").trim(),label:(label||"").trim(),values:[...new Set(rawValues.split(/[,，]/u).map(value=>value.trim()).filter(Boolean))]};}).filter(axis=>axis.key&&axis.label&&axis.values.length);
    if(!axes.length){setNotice("请至少填写一行“key|显示名|选项1,选项2”");return;}
    setVariantBusy(true);setNotice("");
    try{const result=await generateMerchantProductVariants(variantProduct.id,{axes,sku_prefix:variantGeneration.skuPrefix.trim(),price:Number(variantGeneration.price),stock:Number(variantGeneration.stock),low_stock_threshold:Number(variantGeneration.lowStockThreshold)});await loadVariants(variantProduct.id);await onChanged();setVariantGenerationOpen(false);setNotice(`已生成 ${result.items.length} 个规格组合${result.skipped?`，跳过 ${result.skipped} 个已有组合`:""}`);}catch(error){setNotice(error instanceof Error?error.message:"规格组合生成失败");}finally{setVariantBusy(false);}
  };

  const saveProduct = async (status: ProductForm["status"]) => {
    if (status === "pending_review" && publishIssues.length) {
      setNotice(`暂不能提交审核，请补充：${publishIssues.join("、")}`);
      return;
    }
    const data = draft(status);
    const signature=JSON.stringify({operation:editing?"update":"create",productId:editing?.id||null,expectedUpdatedAt:editing?.updated_at||null,data});
    const key=productIntent.keyFor(signature);
    const success = status === "pending_review"
      ? editing?.status === "active" ? "商品修改已提交复审，审核期间暂不展示" : "商品已提交平台审核"
      : editing?.status === "active" ? "商品已下架并保存为草稿" : editing?.status === "pending_review" ? "商品已撤回并保存为草稿" : "商品草稿已保存";
    const saved = await run(
      () => editing ? updateMerchantProduct(editing.id, data,editing.updated_at,key) : createProduct(data,key),
      success,
      true,
    );
    if (saved) {
      productIntent.clear(signature);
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
    const signature=JSON.stringify({operation:"status",productId:product.id,expectedUpdatedAt:product.updated_at,status}),key=productIntent.keyFor(signature);
    if(await run(() => updateMerchantProduct(product.id, { status },product.updated_at,key), label, true))productIntent.clear(signature);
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
          <h1 className="truncate text-[18px] font-extrabold text-slate-950">{mode === "variants" ? "规格与库存" : mode === "manufacturing" ? "制造能力与模板" : mode === "inventory" ? "库存中心" : "店铺商品管理"}</h1>
          <p className="truncate text-[10px] text-slate-400">{mode === "variants" && variantProduct ? variantProduct.name : `${store.name} · 已开通店铺`}</p>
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
              <button onClick={() => { setFilter("all");setMode("manufacturing"); setNotice(""); }} className="flex h-11 items-center justify-center gap-1 rounded-[15px] bg-indigo-50 text-[11px] font-extrabold text-indigo-700 ring-1 ring-indigo-100"><Factory size={14} />制造配置</button>
              <button onClick={() => { setMode("inventory"); setNotice(""); }} className="flex h-11 items-center justify-center gap-1 rounded-[15px] bg-cyan-50 text-[11px] font-extrabold text-cyan-700 ring-1 ring-cyan-100"><Boxes size={14} />库存中心</button>
            </div>

            <div className="flex gap-2 overflow-x-auto pb-1 scrollbar-hide">
              {([['all', '全部'], ['pending_review', '待审核'], ['rejected', '已驳回'], ['active', '已上架'], ['draft', '草稿'], ['archived', '已归档'],['suspended','平台下架']] as const).map(([value, label]) => (
                <button key={value} aria-pressed={filter===value} onClick={() => setFilter(value)} className={`h-11 flex-shrink-0 rounded-full px-3 text-[11px] font-extrabold ${filter === value ? "bg-slate-950 text-white" : "bg-white text-slate-500 ring-1 ring-slate-200"}`}>{label}</button>
              ))}
            </div>

            <section aria-label="店铺商品列表" aria-busy={loading||loadingMore}>
            {loading ? (
              <div role="status" aria-live="polite" className="flex items-center justify-center gap-2 py-16 text-[12px] font-bold text-slate-400"><Loader2 size={17} className="animate-spin" />正在读取店铺商品</div>
            ) : listError ? (
              <div role="alert" className="rounded-[22px] bg-white px-4 py-10 text-center ring-1 ring-rose-100">
                <p className="text-[12px] font-bold text-rose-700">{listError}</p>
                <button onClick={()=>void loadOwnProducts({status:filter})} className="mt-4 h-11 rounded-[14px] bg-slate-950 px-5 text-[12px] font-extrabold text-white">重试读取商品</button>
              </div>
            ) : products.length === 0 ? (
              <div className="rounded-[22px] bg-white py-14 text-center ring-1 ring-slate-100">
                <Package size={28} className="mx-auto mb-3 text-slate-300" />
                <p className="text-[13px] font-extrabold text-slate-700">当前分类还没有商品</p>
                <p className="mt-1 text-[11px] text-slate-400">新增商品后会显示在这里</p>
              </div>
            ) : (
              <div className="space-y-3">
                {products.map(product => {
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
                      <div className="mt-3 grid grid-cols-4 gap-2">
                        <button disabled={product.status==="suspended"} onClick={() => startEdit(product)} className="flex h-9 items-center justify-center gap-1 rounded-[12px] bg-slate-50 text-[10px] font-extrabold text-slate-700 ring-1 ring-slate-100 disabled:opacity-35"><Pencil size={12} />编辑</button>
                        <button onClick={() => startVariants(product)} className="flex h-9 items-center justify-center gap-1 rounded-[12px] bg-cyan-50 text-[10px] font-extrabold text-cyan-700 ring-1 ring-cyan-100"><Boxes size={12} />规格</button>
                        {product.status === "suspended" ? (
                          <button disabled className="h-9 rounded-[12px] bg-rose-50 text-[10px] font-extrabold text-rose-700 opacity-60">平台锁定</button>
                        ) : product.status === "active" ? (
                          <button disabled={busy} onClick={() => void changeStatus(product, "draft")} className="h-9 rounded-[12px] bg-amber-50 text-[10px] font-extrabold text-amber-700 disabled:opacity-40">下架</button>
                        ) : product.status === "pending_review" ? (
                          <button disabled={busy} onClick={() => void changeStatus(product, "draft")} className="h-9 rounded-[12px] bg-indigo-50 text-[10px] font-extrabold text-indigo-700 disabled:opacity-40">撤回审核</button>
                        ) : (
                          <button disabled={busy || readinessIssues.length > 0} onClick={() => void changeStatus(product, "pending_review")} className="h-9 rounded-[12px] bg-emerald-50 text-[10px] font-extrabold text-emerald-700 disabled:cursor-not-allowed disabled:opacity-35">提交审核</button>
                        )}
                        <button disabled={busy || product.status === "archived" || product.status==="suspended"} onClick={() => void changeStatus(product, "archived")} className="flex h-9 items-center justify-center gap-1 rounded-[12px] bg-slate-50 text-[10px] font-extrabold text-slate-500 disabled:opacity-35"><Archive size={12} />归档</button>
                      </div>
                    </article>
                  );
                })}
              </div>
            )}
            {!loading&&!listError&&products.length>0&&<div className="mt-4 space-y-2 text-center">
              {continuationError?<div role="alert" className="rounded-[14px] bg-rose-50 px-3 py-3 text-[11px] font-bold text-rose-700"><p>{continuationError}</p><button onClick={loadMoreProducts} className="mt-2 h-11 rounded-[13px] bg-white px-5 text-[11px] font-extrabold text-rose-700 ring-1 ring-rose-200">重试加载下一页</button></div>:hasMore&&<button disabled={loadingMore} onClick={loadMoreProducts} className="h-11 w-full rounded-[14px] bg-white text-[12px] font-extrabold text-slate-700 ring-1 ring-slate-200 disabled:opacity-50">{loadingMore?"正在加载更多商品...":"加载更多商品"}</button>}
              <p role="status" aria-live="polite" aria-atomic="true" className="text-[10px] font-bold text-slate-400">{loadingMore?"正在加载下一页":hasMore?`已加载 ${products.length} 件商品，可继续加载`:`已加载全部 ${products.length} 件商品`}</p>
            </div>}
            </section>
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

            <Suspense fallback={<section role="status" aria-live="polite" className="rounded-[22px] bg-white p-4 text-[11px] font-bold text-slate-500 ring-1 ring-slate-100">正在准备品牌与授权表单</section>}><MerchantProductPolicySection selection={policySelection} options={policyOptions} onChange={selection=>setForm(current=>({...current,policyMode:selection.mode,brandId:selection.brandId,licenseId:selection.licenseId}))}/></Suspense>

            <section className="rounded-[22px] bg-white p-4 shadow-sm ring-1 ring-slate-100">
              <div className="mb-3 flex items-center gap-2"><Package size={17} /><h2 className="text-[15px] font-extrabold">{editing ? "编辑商品" : "新增商品"}</h2></div>
              <div className="grid grid-cols-2 gap-2">
                <input value={form.name} onChange={event => updateForm("name", event.target.value)} placeholder="商品名称 *" className="col-span-2 h-11 rounded-[14px] bg-slate-50 px-3 text-[13px] outline-none ring-1 ring-slate-200" />
                <input value={form.sku} onChange={event => updateForm("sku", event.target.value)} placeholder="SKU（可自动生成）" className="col-span-2 h-11 rounded-[14px] bg-slate-50 px-3 text-[13px] outline-none ring-1 ring-slate-200" />
                <select value={form.category} aria-label="商品分类" onChange={event => setForm(current=>({...current,category:event.target.value,categoryId:null}))} className="h-11 rounded-[14px] bg-slate-50 px-3 text-[13px] outline-none ring-1 ring-slate-200">{PRODUCT_CATEGORIES.map(item => <option key={item}>{item}</option>)}</select>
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
              <div className="mt-4 grid grid-cols-2 gap-2">
                <button disabled={variantProduct.status === "pending_review"||variantProduct.status==="suspended"} onClick={openVariantGeneration} className="flex h-10 items-center justify-center gap-2 rounded-[14px] bg-white text-[11px] font-extrabold text-slate-950 disabled:opacity-35"><Sparkles size={14} />批量生成组合</button>
                <button disabled={variantProduct.status === "pending_review"||variantProduct.status==="suspended"} onClick={startNewVariant} className="flex h-10 items-center justify-center gap-2 rounded-[14px] bg-white/10 text-[11px] font-extrabold text-white ring-1 ring-white/15 disabled:opacity-35"><Plus size={14} />新增单个规格</button>
              </div>
            </section>

            {variantGenerationOpen && (
              <section className="rounded-[22px] bg-white p-4 shadow-sm ring-1 ring-cyan-100">
                <div className="mb-3 flex items-center justify-between"><div className="flex items-center gap-2"><Sparkles size={17} className="text-cyan-600" /><h2 className="text-[15px] font-extrabold">批量生成规格组合</h2></div><button onClick={()=>setVariantGenerationOpen(false)} className="flex h-8 w-8 items-center justify-center rounded-full bg-slate-100 text-slate-500" aria-label="关闭规格组合生成器"><X size={15}/></button></div>
                <p className="mb-2 text-[10px] leading-5 text-slate-500">每行格式：属性 key | 显示名 | 选项1,选项2；支持 1–3 行，单次最多 100 个组合。</p>
                <textarea value={variantGeneration.axes} onChange={event=>setVariantGeneration(current=>({...current,axes:event.target.value}))} className="h-24 w-full resize-none rounded-[14px] bg-slate-50 p-3 font-mono text-[11px] leading-5 outline-none ring-1 ring-slate-200" placeholder={'color|颜色|黑色,白色\nsize|尺寸|S,M,L'} />
                <div className="mt-2 grid grid-cols-2 gap-2">
                  <input value={variantGeneration.skuPrefix} onChange={event=>setVariantGeneration(current=>({...current,skuPrefix:event.target.value}))} placeholder="SKU 前缀" className="col-span-2 h-10 rounded-[13px] bg-slate-50 px-3 text-[11px] outline-none ring-1 ring-slate-200" />
                  <input value={variantGeneration.price} onChange={event=>setVariantGeneration(current=>({...current,price:event.target.value}))} inputMode="decimal" placeholder="统一售价" className="h-10 rounded-[13px] bg-slate-50 px-3 text-[11px] outline-none ring-1 ring-slate-200" />
                  <input value={variantGeneration.stock} onChange={event=>setVariantGeneration(current=>({...current,stock:event.target.value}))} inputMode="numeric" placeholder="初始库存" className="h-10 rounded-[13px] bg-slate-50 px-3 text-[11px] outline-none ring-1 ring-slate-200" />
                  <input value={variantGeneration.lowStockThreshold} onChange={event=>setVariantGeneration(current=>({...current,lowStockThreshold:event.target.value}))} inputMode="numeric" placeholder="低库存阈值" className="col-span-2 h-10 rounded-[13px] bg-slate-50 px-3 text-[11px] outline-none ring-1 ring-slate-200" />
                </div>
                <button disabled={variantBusy} onClick={()=>void generateVariants()} className="mt-3 h-11 w-full rounded-[14px] bg-cyan-600 text-[12px] font-extrabold text-white disabled:opacity-40">{variantBusy?"正在生成...":"生成全部规格组合"}</button>
              </section>
            )}

            {variantFormOpen && (
              <section className="rounded-[22px] bg-white p-4 shadow-sm ring-1 ring-slate-100">
                <div className="mb-3 flex items-center justify-between">
                  <div className="flex items-center gap-2"><Boxes size={17} /><h2 className="text-[15px] font-extrabold">{editingVariant ? "编辑规格" : "新增规格"}</h2></div>
                  <button onClick={() => setVariantFormOpen(false)} className="flex h-8 w-8 items-center justify-center rounded-full bg-slate-100 text-slate-500" aria-label="关闭规格表单"><X size={15} /></button>
                </div>
                <div className="grid grid-cols-2 gap-2">
                  <input value={variantForm.name} onChange={event => updateVariantForm("name", event.target.value)} placeholder="规格名称 *（如 黑色 / M）" className="col-span-2 h-11 rounded-[14px] bg-slate-50 px-3 text-[12px] outline-none ring-1 ring-slate-200" />
                  <input value={variantForm.sku} onChange={event => updateVariantForm("sku", event.target.value)} placeholder="规格 SKU（可选）" className="col-span-2 h-11 rounded-[14px] bg-slate-50 px-3 text-[12px] outline-none ring-1 ring-slate-200" />
                  <input value={variantForm.barcode} onChange={event => updateVariantForm("barcode", event.target.value)} placeholder="条码（可选）" className="h-11 rounded-[14px] bg-slate-50 px-3 text-[12px] outline-none ring-1 ring-slate-200" />
                  <input value={variantForm.imageUrl} onChange={event => updateVariantForm("imageUrl", event.target.value)} placeholder="规格图片 HTTPS URL" className="h-11 rounded-[14px] bg-slate-50 px-3 text-[12px] outline-none ring-1 ring-slate-200" />
                  <input value={variantForm.color} onChange={event => updateVariantForm("color", event.target.value)} placeholder="颜色" className="h-11 rounded-[14px] bg-slate-50 px-3 text-[12px] outline-none ring-1 ring-slate-200" />
                  <input value={variantForm.size} onChange={event => updateVariantForm("size", event.target.value)} placeholder="尺寸" className="h-11 rounded-[14px] bg-slate-50 px-3 text-[12px] outline-none ring-1 ring-slate-200" />
                  <input value={variantForm.price} onChange={event => updateVariantForm("price", event.target.value)} inputMode="decimal" placeholder="销售价格 *" className="h-11 rounded-[14px] bg-slate-50 px-3 text-[12px] outline-none ring-1 ring-slate-200" />
                  <input value={variantForm.stock} onChange={event => updateVariantForm("stock", event.target.value)} inputMode="numeric" placeholder="库存数量 *" className="h-11 rounded-[14px] bg-slate-50 px-3 text-[12px] outline-none ring-1 ring-slate-200" />
                  <input value={variantForm.lowStockThreshold} onChange={event => updateVariantForm("lowStockThreshold", event.target.value)} inputMode="numeric" placeholder="低库存阈值" className="h-11 rounded-[14px] bg-slate-50 px-3 text-[12px] outline-none ring-1 ring-slate-200" />
                  <input value={variantForm.weightGrams} onChange={event => updateVariantForm("weightGrams", event.target.value)} inputMode="numeric" placeholder="重量（克）" className="h-11 rounded-[14px] bg-slate-50 px-3 text-[12px] outline-none ring-1 ring-slate-200" />
                  <input value={variantForm.material} onChange={event => updateVariantForm("material", event.target.value)} placeholder="制造材料" className="h-11 rounded-[14px] bg-slate-50 px-3 text-[12px] outline-none ring-1 ring-slate-200" />
                  <input value={variantForm.process} onChange={event => updateVariantForm("process", event.target.value)} placeholder="制造工艺" className="h-11 rounded-[14px] bg-slate-50 px-3 text-[12px] outline-none ring-1 ring-slate-200" />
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

        {mode === "manufacturing" && <Suspense fallback={<p role="status" className="py-12 text-center text-[11px] font-bold text-slate-500">正在准备制造配置</p>}><MerchantManufacturingPanel products={products} hasMoreProducts={hasMore} productsBusy={loading||loadingMore} productsError={listError||continuationError} onLoadMoreProducts={loadMoreProducts} onRetryProducts={()=>void loadOwnProducts({status:"all",cursor:nextCursor,append:Boolean(nextCursor)})} /></Suspense>}

        {mode === "inventory" && <Suspense fallback={<p role="status" className="py-12 text-center text-[11px] font-bold text-slate-500">正在准备库存中心</p>}><MerchantInventoryCenter /></Suspense>}

        {notice && <p className="rounded-[14px] bg-slate-900 px-3 py-2.5 text-center text-[11px] font-bold text-white">{notice}</p>}
      </main>
    </div>
  );
}
