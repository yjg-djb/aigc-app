import { lazy, Suspense, useCallback, useEffect, useMemo, useState } from "react";
import {
  Archive,
  BellRing,
  Boxes,
  ChevronLeft,
  ClipboardCheck,
  Factory,
  Image as ImageIcon,
  Loader2,
  LockKeyhole,
  Package,
  Pencil,
  Plus,
  Sparkles,
  Store,
  Trash2,
  TriangleAlert,
  Upload,
  X,
} from "lucide-react";
import {
  createMerchantProductVariant,
  createProduct,
  deleteMerchantProductVariant,
  generateMerchantProductVariants,
  getMerchantManufacturingProfile,
  importProducts,
  listProductCategorySchemas,
  listMerchantProductVariants,
  listMerchantProducts,
  preflightProductImport,
  saveMerchantManufacturingProfile,
  updateMerchantProductVariant,
  updateMerchantProduct,
  uploadProductImage,
  type MarketApiProduct,
  type BrandRegistryRecord,
  type IpLicenseGrant,
  type MerchantCatalogTask,
  type MerchantManufacturingProfile,
  type MerchantStore,
  type ProductImportPreflight,
  type ProductCategoryAttribute,
  type ProductCategorySchema,
  type ProductVariant,
  type ProductVariantInput,
} from "../services/api";
import { getMerchantPolicyOptions } from "../services/api/policyGovernance";
import { submitProductGovernanceAppeal } from "../services/api/productGovernance";
import { useAsyncLoad } from "../hooks/useAsyncLoad";
import { describeApiError, formatApiErrorMessage } from "../services/api/errors";
import { createActionIdempotencyStore } from "../domain/actionIdempotency";
import {
  countVariantCombinations,
  normalizeVariantAxes,
  previewVariantCombinationNames,
  type ProductVariantAxisDraft,
} from "../utils/productVariantCombinations";
import { parseProductImportSource } from "../utils/productImport";
import { ProductTemplateEditor } from "./ProductTemplateEditor";
import { MerchantCatalogTaskCenter } from "./MerchantCatalogTaskCenter";
import { MerchantInventoryCenter } from "./MerchantInventoryCenter";
import type { VariantCombinationDefaults } from "./StoreVariantCombinationGenerator";
import type { ProductForm } from "./StoreProductEditor";
import { OptimizedImage } from "./OptimizedImage";

const PRODUCT_LIST_PAGE_SIZE = 20;

const StoreVariantCombinationGenerator = lazy(() => (
  import("./StoreVariantCombinationGenerator").then(module => ({
    default:module.StoreVariantCombinationGenerator,
  }))
));

const StoreProductImportCenter = lazy(() => (
  import("./StoreProductImportCenter").then(module => ({
    default:module.StoreProductImportCenter,
  }))
));

const StoreProductEditor = lazy(() => (
  import("./StoreProductEditor").then(module => ({
    default:module.StoreProductEditor,
  }))
));

type ProductDraft = Omit<MarketApiProduct, "id" | "store_id" | "created_at" | "updated_at">;
type VariantForm = {
  name: string;
  sku: string;
  barcode: string;
  imageUrl: string;
  price: string;
  stock: string;
  lowStockThreshold: string;
  weightGrams: string;
  attributes: Record<string, string>;
  manufacturingMaterials: string;
  manufacturingProcesses: string;
  manufacturingLimitations: string;
  qualityChecks: string;
};
type ManufacturingProfileForm = {
  equipment: string;
  materials: string;
  process: string;
  limitations: string;
  qualityChecks: string;
};

function apiFailureMessage(error: unknown, fallbackMessage: string) {
  return formatApiErrorMessage(describeApiError(error, fallbackMessage));
}

function LoadFailure({ message, onRetry }: { message: string; onRetry: () => void }) {
  return (
    <section role="alert" className="rounded-[22px] bg-rose-50 px-4 py-8 text-center ring-1 ring-rose-100">
      <p className="text-[12px] font-extrabold text-rose-700">{message}</p>
      <button onClick={onRetry} className="mt-3 h-9 rounded-full bg-white px-4 text-[11px] font-extrabold text-rose-700 ring-1 ring-rose-200">
        重新加载
      </button>
    </section>
  );
}

const EMPTY_FORM: ProductForm = {
  sku: "",
  name: "",
  category: "戒指",
  categoryId: "",
  brandId: "",
  licenseId: "",
  catalogAttributes: {},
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
  barcode: "",
  imageUrl: "",
  price: "",
  stock: "0",
  lowStockThreshold: "5",
  weightGrams: "0",
  attributes: {},
  manufacturingMaterials: "",
  manufacturingProcesses: "",
  manufacturingLimitations: "",
  qualityChecks: "",
};
const EMPTY_VARIANT_COMBINATION_DEFAULTS: VariantCombinationDefaults = {
  skuPrefix:"",
  price:"",
  stock:"0",
  lowStockThreshold:"5",
  weightGrams:"0",
  imageUrl:"",
  manufacturingMaterials:"",
  manufacturingProcesses:"",
  manufacturingLimitations:"",
  qualityChecks:"",
};
const EMPTY_MANUFACTURING_PROFILE_FORM: ManufacturingProfileForm = {
  equipment: "",
  materials: "",
  process: "",
  limitations: "",
  qualityChecks: "",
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
    qualityChecks: listText(profile.quality_checks),
  };
}

function productToForm(product: MarketApiProduct): ProductForm {
  return {
    sku: product.sku || "",
    name: product.name,
    category: product.category,
    categoryId: product.category_id || "",
    brandId: product.brand_id || "",
    licenseId: product.ip_license_id || "",
    catalogAttributes: product.catalog_attributes || {},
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
    barcode: variant.barcode || "",
    imageUrl: variant.image_url || "",
    price: String(variant.price),
    stock: String(variant.stock),
    lowStockThreshold: String(variant.low_stock_threshold ?? 5),
    weightGrams: String(variant.weight_grams || 0),
    attributes: variant.attributes || {},
    manufacturingMaterials:listText(variant.manufacturing_spec?.materials),
    manufacturingProcesses:listText(variant.manufacturing_spec?.processes),
    manufacturingLimitations:listText(variant.manufacturing_spec?.limitations),
    qualityChecks:listText(variant.manufacturing_spec?.quality_checks),
  };
}

function variantDraft(form: VariantForm): ProductVariantInput {
  return {
    name: form.name.trim(),
    sku: form.sku.trim() || null,
    barcode: form.barcode.trim() || null,
    image_url: form.imageUrl.trim() || null,
    price: Number(form.price || 0),
    stock: Number(form.stock || 0),
    low_stock_threshold: Number(form.lowStockThreshold || 0),
    weight_grams: Number(form.weightGrams || 0),
    attributes: Object.fromEntries(
      Object.entries(form.attributes)
        .map(([key, value]) => [key, value.trim()])
        .filter(([, value]) => Boolean(value)),
    ),
    manufacturing_spec:{
      materials:splitList(form.manufacturingMaterials),
      processes:splitList(form.manufacturingProcesses),
      limitations:splitList(form.manufacturingLimitations),
      quality_checks:splitList(form.qualityChecks),
    },
  };
}

function variantManufacturingReady(variant: ProductVariant) {
  const spec = variant.manufacturing_spec;
  return Boolean(
    spec?.materials?.length
    && spec.processes?.length
    && spec.limitations?.length
    && spec.quality_checks?.length,
  );
}

function productVariantAxes(
  product: MarketApiProduct,
  schemas: ProductCategorySchema[],
): ProductVariantAxisDraft[] {
  const schema = schemas.find(item => item.id === product.category_id)
    || schemas.find(item => item.name === product.category);
  const axes = (schema?.attributes || [])
    .filter(attribute => attribute.layer === "sales")
    .slice(0, 3)
    .map(attribute => ({
      key:attribute.key,
      label:attribute.label,
      valuesText:attribute.options.length
        ? attribute.options.join("\n")
        : String(product.catalog_attributes?.[attribute.key] || ""),
    }));
  return axes.length ? axes : [
    { key:"color", label:"颜色", valuesText:"" },
    { key:"size", label:"尺寸", valuesText:"" },
  ];
}

function statusMeta(status?: MarketApiProduct["status"]) {
  if (status === "active") return { label: "已上架", className: "bg-emerald-50 text-emerald-700" };
  if (status === "pending_review") return { label: "待审核", className: "bg-indigo-50 text-indigo-700" };
  if (status === "rejected") return { label: "已驳回", className: "bg-rose-50 text-rose-700" };
  if (status === "suspended") return { label: "平台下架", className: "bg-rose-50 text-rose-700" };
  if (status === "archived") return { label: "已归档", className: "bg-slate-100 text-slate-500" };
  return { label: "草稿", className: "bg-amber-50 text-amber-700" };
}

function productFormPublishIssues(form: ProductForm, categorySchema?: ProductCategorySchema) {
  const issues: string[] = [];
  if (!form.name.trim()) issues.push("名称");
  if (!form.category.trim()) issues.push("分类");
  if (!(Number(form.price) > 0)) issues.push("价格");
  if (!form.coverUrl.trim()) issues.push("主图");
  for (const attribute of categorySchema?.attributes || []) {
    const value = form.catalogAttributes[attribute.key];
    if (attribute.required && (value === undefined || value === null || String(value).trim() === "")) {
      issues.push(attribute.label);
    }
  }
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

export function StoreProductManagerPage({
  store,
  onBack,
  onChanged,
  onDirtyChange,
}: {
  store: MerchantStore;
  onBack: () => void;
  onChanged: () => Promise<void>;
  onDirtyChange?: (dirty: boolean) => void;
}) {
  const [mode, setMode] = useState<"list" | "form" | "import" | "variants" | "capabilities" | "template" | "batch" | "inventory">("list");
  const [products, setProducts] = useState<MarketApiProduct[]>([]);
  const [filter, setFilter] = useState<"all" | "active" | "pending_review" | "rejected" | "draft" | "archived" | "suspended">("all");
  const [visibleProductCount, setVisibleProductCount] = useState(PRODUCT_LIST_PAGE_SIZE);
  const [editing, setEditing] = useState<MarketApiProduct | null>(null);
  const [form, setForm] = useState<ProductForm>(EMPTY_FORM);
  const [bulkText, setBulkText] = useState("");
  const [importPreflight, setImportPreflight] = useState<ProductImportPreflight | null>(null);
  const [importTask, setImportTask] = useState<MerchantCatalogTask | null>(null);
  const [loading, setLoading] = useState(true);
  const [productLoadError, setProductLoadError] = useState("");
  const [busy, setBusy] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [notice, setNotice] = useState("");
  const [variantProduct, setVariantProduct] = useState<MarketApiProduct | null>(null);
  const [variants, setVariants] = useState<ProductVariant[]>([]);
  const [variantLoading, setVariantLoading] = useState(false);
  const [variantLoadError, setVariantLoadError] = useState("");
  const [variantBusy, setVariantBusy] = useState(false);
  const [variantFormOpen, setVariantFormOpen] = useState(false);
  const [editingVariant, setEditingVariant] = useState<ProductVariant | null>(null);
  const [variantForm, setVariantForm] = useState<VariantForm>(EMPTY_VARIANT_FORM);
  const [combinationOpen, setCombinationOpen] = useState(false);
  const [combinationAxes, setCombinationAxes] = useState<ProductVariantAxisDraft[]>([]);
  const [combinationDefaults, setCombinationDefaults] = useState<VariantCombinationDefaults>(EMPTY_VARIANT_COMBINATION_DEFAULTS);
  const [manufacturingProfile, setManufacturingProfile] = useState<MerchantManufacturingProfile | null>(null);
  const [manufacturingProfileForm, setManufacturingProfileForm] = useState<ManufacturingProfileForm>(EMPTY_MANUFACTURING_PROFILE_FORM);
  const [manufacturingProfileLoading, setManufacturingProfileLoading] = useState(false);
  const [manufacturingProfileLoadError, setManufacturingProfileLoadError] = useState("");
  const [templateProduct, setTemplateProduct] = useState<MarketApiProduct | null>(null);
  const [categorySchemas, setCategorySchemas] = useState<ProductCategorySchema[]>([]);
  const [brandOptions, setBrandOptions] = useState<BrandRegistryRecord[]>([]);
  const [licenseOptions, setLicenseOptions] = useState<IpLicenseGrant[]>([]);
  const [categoryLoadError, setCategoryLoadError] = useState("");
  const [batchDirty, setBatchDirty] = useState(false);
  const [productAttempts] = useState(createActionIdempotencyStore);
  const [importAttempts] = useState(createActionIdempotencyStore);
  const [appealAttempts] = useState(createActionIdempotencyStore);
  const [appealProductId, setAppealProductId] = useState("");
  const [appealReason, setAppealReason] = useState("");

  const loadOwnProducts = useCallback(async (): Promise<boolean> => {
    setLoading(true);
    setProductLoadError("");
    try {
      setProducts(await listMerchantProducts());
      return true;
    } catch (error) {
      setProductLoadError(apiFailureMessage(error, "无法读取店铺商品"));
      return false;
    } finally {
      setLoading(false);
    }
  }, []);

  const initialProductLoad = useCallback(async () => {
    const [, schemas, policyOptions] = await Promise.all([
      loadOwnProducts(),
      listProductCategorySchemas().catch(error => {
        setCategoryLoadError(apiFailureMessage(error, "类目属性暂时无法读取"));
        return [];
      }),
      getMerchantPolicyOptions().catch(() => ({ brands:[],licenses:[] })),
    ]);
    setCategorySchemas(schemas);
    setBrandOptions(policyOptions.brands);
    setLicenseOptions(policyOptions.licenses);
    if (schemas[0]) {
      setForm(current => schemas.some(item => item.id === current.categoryId || item.name === current.category)
        ? current
        : { ...current, category:schemas[0].name, categoryId:schemas[0].id, catalogAttributes:{} });
    }
  }, [loadOwnProducts]);

  useAsyncLoad(initialProductLoad);

  const shownProducts = useMemo(
    () => filter === "all" ? products : products.filter(product => (product.status || "draft") === filter),
    [filter, products],
  );
  const visibleProducts = useMemo(
    () => shownProducts.slice(0, visibleProductCount),
    [shownProducts, visibleProductCount],
  );
  const totalVariantStock = useMemo(() => variants.reduce((sum, variant) => sum + Number(variant.stock || 0), 0), [variants]);
  const selectedCategorySchema = useMemo(
    () => categorySchemas.find(item => item.id === form.categoryId)
      || categorySchemas.find(item => item.name === form.category),
    [categorySchemas, form.category, form.categoryId],
  );
  const variantCategorySchema = useMemo(
    () => categorySchemas.find(item => item.id === variantProduct?.category_id)
      || categorySchemas.find(item => item.name === variantProduct?.category),
    [categorySchemas, variantProduct],
  );
  const variantSalesAttributes = useMemo(
    () => (variantCategorySchema?.attributes || []).filter(attribute => attribute.layer === "sales"),
    [variantCategorySchema],
  );
  const manualVariantAttributes = useMemo(() => {
    if (variantSalesAttributes.length) return variantSalesAttributes;
    const legacy = Object.keys(editingVariant?.attributes || {});
    return (legacy.length ? legacy : ["color", "size"]).map((key, index) => ({
      id:`legacy-${key}`,
      category_id:"",
      key,
      label:key === "color" || key === "颜色" ? "颜色" : key === "size" || key === "尺寸" ? "尺寸" : key,
      layer:"sales" as const,
      value_type:"text" as const,
      required:false,
      unit:null,
      options:[],
      applies_to_descendants:false,
      status:"active" as const,
      sort_order:index,
    }));
  }, [editingVariant, variantSalesAttributes]);
  const combinationCount = useMemo(() => countVariantCombinations(combinationAxes), [combinationAxes]);
  const combinationPreview = useMemo(() => previewVariantCombinationNames(combinationAxes), [combinationAxes]);
  const combinationReady = useMemo(() => (
    combinationCount >= 1
    && combinationCount <= 100
    && Boolean(combinationDefaults.skuPrefix.trim())
    && Number(combinationDefaults.price) >= 0
    && Number.isInteger(Number(combinationDefaults.stock))
    && Number(combinationDefaults.stock) >= 0
    && Number.isInteger(Number(combinationDefaults.lowStockThreshold))
    && Number(combinationDefaults.lowStockThreshold) >= 0
    && Number.isInteger(Number(combinationDefaults.weightGrams))
    && Number(combinationDefaults.weightGrams) >= 0
    && splitList(combinationDefaults.manufacturingMaterials).length > 0
    && splitList(combinationDefaults.manufacturingProcesses).length > 0
    && splitList(combinationDefaults.manufacturingLimitations).length > 0
    && splitList(combinationDefaults.qualityChecks).length > 0
  ), [combinationCount, combinationDefaults]);
  const publishIssues = useMemo(() => productFormPublishIssues(form, selectedCategorySchema), [form, selectedCategorySchema]);
  const manufacturingProfileIssues = useMemo(
    () => ([
      ["equipment", "设备"],
      ["materials", "材料"],
      ["process", "工艺"],
      ["limitations", "生产限制"],
      ["qualityChecks", "质检能力"],
    ] as const)
      .filter(([field]) => splitList(manufacturingProfileForm[field]).length === 0)
      .map(([, label]) => label),
    [manufacturingProfileForm],
  );
  const hasUnsavedChanges = useMemo(() => {
    if (mode === "form") {
      return JSON.stringify(form) !== JSON.stringify(editing ? productToForm(editing) : EMPTY_FORM);
    }
    if (mode === "import") return Boolean(bulkText.trim());
    if (mode === "batch") return batchDirty;
    if (mode === "variants" && variantFormOpen) {
      const initial = editingVariant
        ? variantToForm(editingVariant)
        : { ...EMPTY_VARIANT_FORM, price:variantProduct ? String(variantProduct.base_price) : "" };
      return JSON.stringify(variantForm) !== JSON.stringify(initial);
    }
    if (mode === "variants" && combinationOpen) return true;
    if (mode === "capabilities") {
      return JSON.stringify(manufacturingProfileForm) !== JSON.stringify(
        manufacturingProfile ? manufacturingProfileToForm(manufacturingProfile) : EMPTY_MANUFACTURING_PROFILE_FORM,
      );
    }
    return false;
  }, [batchDirty, bulkText, combinationOpen, editing, editingVariant, form, manufacturingProfile, manufacturingProfileForm, mode, variantForm, variantFormOpen, variantProduct]);

  useEffect(() => onDirtyChange?.(hasUnsavedChanges), [hasUnsavedChanges, onDirtyChange]);
  useEffect(() => () => onDirtyChange?.(false), [onDirtyChange]);

  const leaveCurrentView = () => {
    if (hasUnsavedChanges && !window.confirm("当前商品修改尚未保存，确认离开吗？")) return;
    if (mode === "list") onBack();
    else setMode("list");
  };

  const updateForm = <K extends keyof ProductForm>(key: K, value: ProductForm[K]) => {
    setForm(current => ({ ...current, [key]: value }));
  };

  const changeCategory = (categoryId: string) => {
    const schema = categorySchemas.find(item => item.id === categoryId);
    if (!schema) return;
    setForm(current => ({ ...current, category:schema.name, categoryId:schema.id, catalogAttributes:{} }));
  };

  const submitAppeal = async (product: MarketApiProduct) => {
    if (busy || appealReason.trim().length < 4) return;
    const attempt = appealAttempts.begin("product_governance_appeal", product.id, { reason:appealReason.trim() });
    setBusy(true); setNotice("");
    try {
      await submitProductGovernanceAppeal(product.id, appealReason.trim(), attempt.idempotencyKey);
      appealAttempts.complete(attempt);
      setAppealProductId(""); setAppealReason(""); setNotice("申诉已提交，平台会保留原下架状态直至复核完成");
      await loadOwnProducts();
    } catch (error) { setNotice(formatApiErrorMessage(describeApiError(error, "商品申诉提交失败"))); }
    finally { setBusy(false); }
  };

  const updateCatalogAttribute = (attribute: ProductCategoryAttribute, value: string | boolean) => {
    setForm(current => ({
      ...current,
      catalogAttributes:{ ...current.catalogAttributes, [attribute.key]:value },
    }));
  };

  const updateVariantForm = <K extends keyof VariantForm>(key: K, value: VariantForm[K]) => {
    setVariantForm(current => ({ ...current, [key]: value }));
  };

  const updateVariantAttribute = (key: string, value: string) => {
    setVariantForm(current => ({
      ...current,
      attributes:{ ...current.attributes, [key]:value },
    }));
  };

  const updateCombinationAxis = (
    index: number,
    patch: Partial<ProductVariantAxisDraft>,
  ) => {
    setCombinationAxes(current => current.map((axis, axisIndex) => axisIndex === index ? { ...axis, ...patch } : axis));
  };

  const updateCombinationDefaults = <
    K extends keyof VariantCombinationDefaults
  >(key: K, value: VariantCombinationDefaults[K]) => {
    setCombinationDefaults(current => ({ ...current, [key]:value }));
  };

  const updateManufacturingProfileForm = <
    K extends keyof ManufacturingProfileForm
  >(key: K, value: ManufacturingProfileForm[K]) => {
    setManufacturingProfileForm(current => ({ ...current, [key]: value }));
  };

  const loadVariants = useCallback(async (productId: string): Promise<boolean> => {
    setVariantLoading(true);
    setVariantLoadError("");
    try {
      setVariants(await listMerchantProductVariants(productId));
      return true;
    } catch (error) {
      setVariantLoadError(apiFailureMessage(error, "无法读取商品规格"));
      return false;
    } finally {
      setVariantLoading(false);
    }
  }, []);

  const draft = (status: ProductForm["status"]): ProductDraft => ({
    sku: form.sku.trim() || undefined,
    name: form.name.trim(),
    category: selectedCategorySchema?.name || form.category,
    category_id: selectedCategorySchema?.id || form.categoryId || undefined,
    brand_id:form.brandId || undefined,
    ip_license_id:form.licenseId || undefined,
    catalog_attributes: form.catalogAttributes,
    resource_type: "product",
    description: form.description.trim() || `${form.name.trim()}，支持继续完善个性化定制。`,
    cover_url: form.coverUrl.trim(),
    gallery: [],
    base_price: Number(form.price || 0),
    currency: "CNY",
    customizable: form.customizable,
    customization_schema: {
      attributes:(selectedCategorySchema?.attributes || [])
        .filter(attribute => attribute.layer === "ai_editable")
        .map(attribute => ({ key:attribute.key, label:attribute.label, value_type:attribute.value_type, options:attribute.options })),
    },
    status,
    metadata: {
      material:String(form.catalogAttributes.material || form.material).trim() || "可选材质",
      size:String(form.catalogAttributes.size || form.size).trim() || "多规格",
      label: status === "draft" ? "草稿" : "待审核",
    },
  });

  const run = async (
    action: () => Promise<unknown>,
    success: string,
    refreshMarket = false,
    onFailure?: (failure: ReturnType<typeof describeApiError>) => void,
  ) => {
    setBusy(true);
    setNotice("");
    try {
      await action();
    } catch (error) {
      const failure = describeApiError(error, "操作失败，请稍后重试");
      setNotice(formatApiErrorMessage(failure));
      onFailure?.(failure);
      if (failure.recoveryAction === "refresh") await loadOwnProducts();
      setBusy(false);
      return false;
    }

    let successMessage = success;
    if (!await loadOwnProducts()) {
      successMessage += "；店铺商品列表暂时无法刷新";
    }
    if (refreshMarket) {
      try {
        await onChanged();
      } catch (error) {
        successMessage += `；${apiFailureMessage(error, "市场列表暂时无法刷新")}`;
      }
    }
    setNotice(successMessage);
    setBusy(false);
    return true;
  };

  const startNew = () => {
    setEditing(null);
    setForm(categorySchemas[0]
      ? { ...EMPTY_FORM, category:categorySchemas[0].name, categoryId:categorySchemas[0].id, catalogAttributes:{} }
      : EMPTY_FORM);
    setNotice("");
    setMode("form");
  };

  const openManufacturingProfile = async () => {
    setMode("capabilities");
    setNotice("");
    setManufacturingProfileLoading(true);
    setManufacturingProfileLoadError("");
    try {
      const profile = await getMerchantManufacturingProfile();
      setManufacturingProfile(profile);
      setManufacturingProfileForm(manufacturingProfileToForm(profile));
    } catch (error) {
      setManufacturingProfileLoadError(apiFailureMessage(error, "无法读取制造能力档案"));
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
        quality_checks: splitList(manufacturingProfileForm.qualityChecks),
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
      const failure = describeApiError(error, "制造能力档案保存失败");
      setNotice(formatApiErrorMessage(failure));
      if (failure.recoveryAction === "refresh") await openManufacturingProfile();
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
    setCombinationOpen(false);
    setCombinationAxes([]);
    setCombinationDefaults(EMPTY_VARIANT_COMBINATION_DEFAULTS);
    setVariantLoadError("");
    setNotice("");
    setMode("variants");
    void loadVariants(product.id);
  };

  const startNewVariant = () => {
    setEditingVariant(null);
    setVariantForm({
      ...EMPTY_VARIANT_FORM,
      imageUrl:variantProduct?.cover_url || "",
      price:variantProduct ? String(variantProduct.base_price) : "",
      attributes:Object.fromEntries(
        variantSalesAttributes
          .map(attribute => [attribute.key, String(variantProduct?.catalog_attributes?.[attribute.key] || "")])
          .filter(([, value]) => Boolean(value)),
      ),
      manufacturingMaterials:String(variantProduct?.catalog_attributes?.material || variantProduct?.metadata?.material || ""),
      manufacturingProcesses:String(variantProduct?.catalog_attributes?.production_process || ""),
      manufacturingLimitations:"",
      qualityChecks:"",
    });
    setVariantFormOpen(true);
    setCombinationOpen(false);
    setNotice("");
  };

  const startEditVariant = (variant: ProductVariant) => {
    setEditingVariant(variant);
    setVariantForm(variantToForm(variant));
    setVariantFormOpen(true);
    setCombinationOpen(false);
    setNotice("");
  };

  const openCombinationGenerator = () => {
    if (!variantProduct) return;
    setEditingVariant(null);
    setVariantFormOpen(false);
    setCombinationAxes(productVariantAxes(variantProduct, categorySchemas));
    setCombinationDefaults({
      skuPrefix:variantProduct.sku || `SKU-${variantProduct.id.slice(0, 8)}`,
      price:String(variantProduct.base_price),
      stock:"0",
      lowStockThreshold:"5",
      weightGrams:"0",
      imageUrl:variantProduct.cover_url || "",
      manufacturingMaterials:String(variantProduct.catalog_attributes?.material || variantProduct.metadata?.material || ""),
      manufacturingProcesses:String(variantProduct.catalog_attributes?.production_process || ""),
      manufacturingLimitations:"",
      qualityChecks:"",
    });
    setCombinationOpen(true);
    setNotice("");
  };

  const generateVariants = async () => {
    if (!variantProduct || variantBusy || combinationCount < 1 || combinationCount > 100) return;
    setVariantBusy(true);
    setNotice("");
    try {
      const result = await generateMerchantProductVariants(variantProduct.id, {
        axes:normalizeVariantAxes(combinationAxes),
        sku_prefix:combinationDefaults.skuPrefix.trim(),
        price:Number(combinationDefaults.price || 0),
        stock:Number(combinationDefaults.stock || 0),
        low_stock_threshold:Number(combinationDefaults.lowStockThreshold || 0),
        image_url:combinationDefaults.imageUrl.trim() || null,
        weight_grams:Number(combinationDefaults.weightGrams || 0),
        manufacturing_spec:{
          materials:splitList(combinationDefaults.manufacturingMaterials),
          processes:splitList(combinationDefaults.manufacturingProcesses),
          limitations:splitList(combinationDefaults.manufacturingLimitations),
          quality_checks:splitList(combinationDefaults.qualityChecks),
        },
      });
      setCombinationOpen(false);
      let successMessage = `已生成 ${result.items.length} 个规格组合`;
      if (result.skipped) successMessage += `，跳过 ${result.skipped} 个已有组合`;
      if (!await loadVariants(variantProduct.id)) successMessage += "；规格列表暂时无法刷新";
      try {
        await onChanged();
      } catch (error) {
        successMessage += `；${apiFailureMessage(error, "市场库存暂时无法刷新")}`;
      }
      setNotice(successMessage);
    } catch (error) {
      setNotice(apiFailureMessage(error, "规格组合生成失败"));
    } finally {
      setVariantBusy(false);
    }
  };

  const saveVariant = async () => {
    if (!variantProduct || variantBusy) return;
    setVariantBusy(true);
    setNotice("");
    const wasEditing = Boolean(editingVariant);
    try {
      const input = variantDraft(variantForm);
      if (editingVariant) await updateMerchantProductVariant(variantProduct.id, editingVariant.id, input);
      else await createMerchantProductVariant(variantProduct.id, input);
    } catch (error) {
      const failure = describeApiError(error, "规格保存失败");
      setNotice(formatApiErrorMessage(failure));
      if (failure.recoveryAction === "refresh") await loadVariants(variantProduct.id);
      setVariantBusy(false);
      return;
    }

    setEditingVariant(null);
    setVariantForm(EMPTY_VARIANT_FORM);
    setVariantFormOpen(false);
    let successMessage = wasEditing ? "规格、库存与制造绑定已更新" : "新规格与制造绑定已添加";
    if (!await loadVariants(variantProduct.id)) {
      successMessage += "；规格列表暂时无法刷新";
    }
    try {
      await onChanged();
    } catch (error) {
      successMessage += `；${apiFailureMessage(error, "市场库存暂时无法刷新")}`;
    }
    setNotice(successMessage);
    setVariantBusy(false);
  };

  const uploadVariantImage = async (file?: File) => {
    if (!file || uploading) return;
    setUploading(true);
    setNotice("");
    try {
      const uploaded = await uploadProductImage(file);
      updateVariantForm("imageUrl", uploaded.url);
      setNotice("规格图片已上传到当前店铺目录");
    } catch (error) {
      setNotice(error instanceof Error ? error.message : "规格图片上传失败");
    } finally {
      setUploading(false);
    }
  };

  const removeVariant = async (variant: ProductVariant) => {
    if (!variantProduct || variantBusy || !window.confirm(`确认删除规格“${variant.name}”吗？`)) return;
    setVariantBusy(true);
    setNotice("");
    try {
      await deleteMerchantProductVariant(variantProduct.id, variant.id);
    } catch (error) {
      const failure = describeApiError(error, "规格删除失败");
      setNotice(formatApiErrorMessage(failure));
      if (failure.recoveryAction === "refresh") await loadVariants(variantProduct.id);
      setVariantBusy(false);
      return;
    }

    if (editingVariant?.id === variant.id) {
      setEditingVariant(null);
      setVariantFormOpen(false);
    }
    let successMessage = "规格已删除";
    if (!await loadVariants(variantProduct.id)) {
      successMessage += "；规格列表暂时无法刷新";
    }
    try {
      await onChanged();
    } catch (error) {
      successMessage += `；${apiFailureMessage(error, "市场库存暂时无法刷新")}`;
    }
    setNotice(successMessage);
    setVariantBusy(false);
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
    const attempt = productAttempts.begin(
      "merchant-product-save",
      editing?.id || "new",
      data,
    );
    const saved = await run(
      () => editing
        ? updateMerchantProduct(
            editing.id,
            data,
            attempt.idempotencyKey,
            String(editing.updated_at || editing.created_at || ""),
          )
        : createProduct(data, attempt.idempotencyKey),
      success,
      true,
      failure => {
        if (failure.recoveryAction === "retry") {
          setNotice(`${formatApiErrorMessage(failure)}；结果可能已经提交，保持当前内容并重试会核对原操作，不会重复创建或提审。`);
        } else {
          productAttempts.complete(attempt);
        }
      },
    );
    if (saved) {
      productAttempts.complete(attempt);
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
    const attempt = productAttempts.begin(
      "merchant-product-status",
      product.id,
      { status },
    );
    const saved = await run(
      () => updateMerchantProduct(
        product.id,
        { status },
        attempt.idempotencyKey,
        String(product.updated_at || product.created_at || ""),
      ),
      label,
      true,
      failure => {
        if (failure.recoveryAction === "retry") {
          setNotice(`${formatApiErrorMessage(failure)}；结果可能已经提交，保持当前操作并重试会核对原操作，不会重复提审。`);
        } else {
          productAttempts.complete(attempt);
        }
      },
    );
    if (saved) productAttempts.complete(attempt);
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

  const updateBulkText = (value: string) => {
    setBulkText(value);
    setImportPreflight(null);
    setImportTask(null);
    setNotice("");
  };

  const preflightImport = async () => {
    let parsed;
    try {
      parsed = parseProductImportSource(bulkText);
    } catch (error) {
      setNotice(error instanceof Error ? error.message : "导入文件格式不正确");
      return;
    }
    setBusy(true);
    setNotice("");
    try {
      const result = await preflightProductImport(parsed.rows, parsed.sourceFormat);
      setImportPreflight(result);
      setImportTask(null);
      setNotice(result.failed_items
        ? `预检完成：可导入 ${result.eligible_items} 行，需修正 ${result.failed_items} 行`
        : `预检通过：${result.eligible_items} 行商品可以导入`);
    } catch (error) {
      setNotice(apiFailureMessage(error, "商品导入预检失败"));
    } finally {
      setBusy(false);
    }
  };

  const doImport = async () => {
    if (!importPreflight?.eligible_items) return;
    let parsed;
    try {
      parsed = parseProductImportSource(bulkText);
    } catch (error) {
      setNotice(error instanceof Error ? error.message : "导入文件格式不正确");
      return;
    }
    setBusy(true);
    setNotice("");
    const attempt = importAttempts.begin("merchant_product_import", store.id, {
      rows:parsed.rows,
      sourceFormat:parsed.sourceFormat,
    });
    try {
      const task = await importProducts(parsed.rows, parsed.sourceFormat, attempt.idempotencyKey);
      importAttempts.complete(attempt);
      setImportTask(task);
      setImportPreflight(null);
      setBulkText("");
      setNotice(`导入任务已进入后台队列：共 ${task.total_items} 行，可到任务中心查看实时进度`);
    } catch (error) {
      setNotice(apiFailureMessage(error, "商品导入任务执行失败"));
    } finally {
      setBusy(false);
    }
  };

  const openImport = () => {
    setMode("import");
    setImportPreflight(null);
    setImportTask(null);
    setNotice("");
  };

  return (
    <div className="flex h-full flex-col overflow-hidden bg-[#F7F8FB]">
      <header className="app-safe-top flex flex-shrink-0 items-center justify-between px-5 pb-3">
        <button onClick={leaveCurrentView} className="flex h-10 w-10 items-center justify-center rounded-full bg-white ring-1 ring-slate-200" aria-label={mode === "list" ? "返回经营概览" : "返回商品列表"}><ChevronLeft size={18} /></button>
        <div className="min-w-0 px-3 text-center">
          <h1 className="truncate text-[18px] font-extrabold text-slate-950">
            {mode === "variants"
              ? "规格与库存"
              : mode === "inventory"
                ? "库存预警与流水"
              : mode === "import"
                ? "商品导入任务"
              : mode === "batch"
                ? "批量任务中心"
              : mode === "capabilities"
                ? "制造能力档案"
                : mode === "template"
                  ? "AI 商品模板"
                  : "店铺商品管理"}
          </h1>
          <p className="truncate text-[10px] font-semibold text-slate-600">
            {mode === "variants" && variantProduct
              ? `商家工作台 / 商品管理 / ${variantProduct.name}`
              : mode === "inventory"
                ? "商家工作台 / 商品管理 / 库存治理"
              : mode === "import"
                ? "商家工作台 / 商品管理 / 导入预检"
              : mode === "batch"
                ? "商家工作台 / 商品管理 / 批量任务"
              : mode === "capabilities"
                ? "商家工作台 / 商品管理 / 制造能力"
                : mode === "template" && templateProduct
                  ? `商家工作台 / 商品管理 / ${templateProduct.name}`
                  : `商家工作台 / 商品管理 · ${store.name}`}
          </p>
        </div>
        <div className="h-10 w-10" />
      </header>

      <main className="app-safe-scroll-bottom min-h-0 flex-1 space-y-4 overflow-y-auto px-5 scrollbar-hide">
        <section className="flex items-start gap-3 rounded-[20px] bg-emerald-50 p-3.5 text-emerald-800 ring-1 ring-emerald-100">
          <Store size={17} className="mt-0.5 flex-shrink-0" />
          <p className="text-[11px] font-bold leading-5">只有店铺审核通过的店主可以进入；商品提交后由平台审核，审核通过才会展示到市场。</p>
        </section>

        {mode === "list" && (
          <>
            <div className="grid grid-cols-2 gap-2">
              <button onClick={startNew} className="flex h-11 items-center justify-center gap-2 rounded-[15px] bg-slate-950 text-[12px] font-extrabold text-white"><Plus size={15} />新增商品</button>
              <button onClick={openImport} className="flex h-11 items-center justify-center gap-2 rounded-[15px] bg-white text-[12px] font-extrabold text-slate-800 ring-1 ring-slate-200"><Upload size={15} />批量导入</button>
              <button onClick={() => { setMode("batch"); setBatchDirty(false); setNotice(""); }} className="col-span-2 flex h-11 items-center justify-center gap-2 rounded-[15px] bg-indigo-50 text-[12px] font-extrabold text-indigo-800 ring-1 ring-indigo-100"><ClipboardCheck size={15} />批量改价、库存与上下架</button>
              <button onClick={() => { setMode("inventory"); setNotice(""); }} className="col-span-2 flex h-11 items-center justify-center gap-2 rounded-[15px] bg-amber-50 text-[12px] font-extrabold text-amber-800 ring-1 ring-amber-100"><BellRing size={15} />库存预警与不可变流水</button>
              <button onClick={() => void openManufacturingProfile()} className="col-span-2 flex h-11 items-center justify-center gap-2 rounded-[15px] bg-cyan-50 text-[12px] font-extrabold text-cyan-800 ring-1 ring-cyan-100"><Factory size={15} />维护制造能力与生产限制</button>
            </div>

            <div className="flex gap-2 overflow-x-auto pb-1 scrollbar-hide">
              {([['all', `全部 ${products.length}`], ['pending_review', '待审核'], ['suspended', '平台下架'], ['rejected', '已驳回'], ['active', '已上架'], ['draft', '草稿'], ['archived', '已归档']] as const).map(([value, label]) => (
                <button key={value} onClick={() => { setFilter(value); setVisibleProductCount(PRODUCT_LIST_PAGE_SIZE); }} className={`h-8 flex-shrink-0 rounded-full px-3 text-[11px] font-extrabold ${filter === value ? "bg-slate-950 text-white" : "bg-white text-slate-500 ring-1 ring-slate-200"}`}>{label}</button>
              ))}
            </div>

            {loading ? (
              <div className="flex items-center justify-center gap-2 py-16 text-[12px] font-bold text-slate-400"><Loader2 size={17} className="animate-spin" />正在读取店铺商品</div>
            ) : productLoadError ? (
              <LoadFailure message={productLoadError} onRetry={() => void loadOwnProducts()} />
            ) : shownProducts.length === 0 ? (
              <div className="rounded-[22px] bg-white py-14 text-center ring-1 ring-slate-100">
                <Package size={28} className="mx-auto mb-3 text-slate-300" />
                <p className="text-[13px] font-extrabold text-slate-700">当前分类还没有商品</p>
                <p className="mt-1 text-[11px] text-slate-400">新增商品后会显示在这里</p>
              </div>
            ) : (
              <div className="space-y-3">
                {visibleProducts.map(product => {
                  const state = statusMeta(product.status);
                  const readinessIssues = productPublishIssues(product);
                  return (
                    <article key={product.id} data-testid="merchant-product-card" className="deferred-render-card rounded-[20px] bg-white p-3 shadow-sm ring-1 ring-slate-100">
                      <div className="flex gap-3">
                        <div className="h-20 w-20 flex-shrink-0 overflow-hidden rounded-[15px] bg-slate-100">
                          {product.cover_url ? <OptimizedImage src={product.cover_url} alt={product.name} width={80} height={80} referrerPolicy="no-referrer" className="h-full w-full object-cover" /> : <div className="flex h-full items-center justify-center"><ImageIcon size={20} className="text-slate-300" /></div>}
                        </div>
                        <div className="min-w-0 flex-1">
                          <div className="flex items-start justify-between gap-2">
                            <h2 className="line-clamp-2 text-[13px] font-extrabold leading-5 text-slate-900">{product.name}</h2>
                            <span className={`flex-shrink-0 rounded-full px-2 py-1 text-[9px] font-extrabold ${state.className}`}>{state.label}</span>
                          </div>
                          <p className="mt-1 truncate text-[10px] text-slate-400">{product.sku || "无 SKU"} · {product.category}</p>
                          <p className="mt-2 text-[15px] font-extrabold text-slate-950">¥{Number(product.base_price).toLocaleString("zh-CN")}</p>
                          {product.review_version && <p className="mt-1 inline-flex items-center gap-1 text-[9px] font-extrabold text-indigo-600"><LockKeyhole size={10} />审核版本 V{product.review_version.version}{product.status === "pending_review" ? " · 商品/规格/模板已锁定" : product.status === "active" ? " · 已通过" : product.status === "rejected" ? " · 已退回" : ""}</p>}
                          {product.status !== "active" && readinessIssues.length > 0 && <p className="mt-1 truncate text-[9px] font-bold text-amber-600">待完善：{readinessIssues.join("、")}</p>}
                          {product.status === "rejected" && product.review_reason && <p className="mt-1 line-clamp-2 text-[9px] font-bold leading-4 text-rose-600">驳回原因：{product.review_reason}</p>}
                          {product.status === "suspended" && <p className="mt-1 line-clamp-2 text-[9px] font-bold leading-4 text-rose-600">平台下架原因：{product.governance_reason || "请联系平台核查"}</p>}
                        </div>
                      </div>
                      {product.status === "suspended" ? <div className="mt-3">
                        {product.governance_appeals?.some(item => item.status === "pending") ? <div className="rounded-[14px] bg-indigo-50 px-3 py-2.5 text-[10px] font-bold leading-5 text-indigo-700">申诉已提交，正在等待平台复核；处理完成前商品不会恢复展示。</div> : appealProductId === product.id ? <div className="rounded-[16px] bg-rose-50 p-3 ring-1 ring-rose-100"><textarea value={appealReason} onChange={event => setAppealReason(event.target.value)} placeholder="说明事实依据、整改情况或补充证明，至少 4 个字符" className="h-20 w-full resize-none rounded-[12px] bg-white p-3 text-[10px] leading-5 outline-none ring-1 ring-rose-100" /><div className="mt-2 grid grid-cols-2 gap-2"><button onClick={() => { setAppealProductId(""); setAppealReason(""); }} className="h-9 rounded-[12px] bg-white text-[10px] font-extrabold text-slate-600 ring-1 ring-slate-200">取消</button><button disabled={busy || appealReason.trim().length < 4} onClick={() => void submitAppeal(product)} className="h-9 rounded-[12px] bg-slate-950 text-[10px] font-extrabold text-white disabled:opacity-35">提交申诉</button></div></div> : <button onClick={() => { setAppealProductId(product.id); setAppealReason(""); }} className="flex h-10 w-full items-center justify-center gap-2 rounded-[14px] bg-rose-50 text-[11px] font-extrabold text-rose-700 ring-1 ring-rose-100"><TriangleAlert size={14} />对本次下架提交申诉</button>}
                      </div> : <div className="mt-3 grid grid-cols-5 gap-2">
                        <button onClick={() => startEdit(product)} className="flex h-9 items-center justify-center gap-1 rounded-[12px] bg-slate-50 text-[10px] font-extrabold text-slate-700 ring-1 ring-slate-100"><Pencil size={12} />编辑</button>
                        <button disabled={product.status === "pending_review"} onClick={() => startVariants(product)} className="flex h-9 items-center justify-center gap-1 rounded-[12px] bg-cyan-50 text-[10px] font-extrabold text-cyan-700 ring-1 ring-cyan-100 disabled:cursor-not-allowed disabled:opacity-35"><Boxes size={12} />规格</button>
                        <button disabled={product.status === "pending_review"} onClick={() => void openProductTemplate(product)} className="flex h-9 items-center justify-center gap-1 rounded-[12px] bg-violet-50 text-[10px] font-extrabold text-violet-700 ring-1 ring-violet-100 disabled:cursor-not-allowed disabled:opacity-35"><Sparkles size={12} />模板</button>
                        {product.status === "active" ? (
                          <button disabled={busy} onClick={() => void changeStatus(product, "draft")} className="h-9 rounded-[12px] bg-amber-50 text-[10px] font-extrabold text-amber-700 disabled:opacity-40">下架</button>
                        ) : product.status === "pending_review" ? (
                          <button disabled={busy} onClick={() => void changeStatus(product, "draft")} className="h-9 rounded-[12px] bg-indigo-50 text-[10px] font-extrabold text-indigo-700 disabled:opacity-40">撤回审核</button>
                        ) : (
                          <button disabled={busy || readinessIssues.length > 0} onClick={() => void changeStatus(product, "pending_review")} className="h-9 rounded-[12px] bg-emerald-50 text-[10px] font-extrabold text-emerald-700 disabled:cursor-not-allowed disabled:opacity-35">提交审核</button>
                        )}
                        <button disabled={busy || product.status === "archived"} onClick={() => void changeStatus(product, "archived")} className="flex h-9 items-center justify-center gap-1 rounded-[12px] bg-slate-50 text-[10px] font-extrabold text-slate-500 disabled:opacity-35"><Archive size={12} />归档</button>
                      </div>}
                    </article>
                  );
                })}
                {visibleProducts.length < shownProducts.length && (
                  <button
                    type="button"
                    onClick={() => setVisibleProductCount(count => count + PRODUCT_LIST_PAGE_SIZE)}
                    className="flex h-11 w-full items-center justify-center rounded-[15px] bg-white text-[11px] font-extrabold text-slate-700 ring-1 ring-slate-200"
                  >
                    加载更多（已显示 {visibleProducts.length}/{shownProducts.length}）
                  </button>
                )}
              </div>
            )}
          </>
        )}

        {mode === "form" && (
          <Suspense fallback={(
            <section role="status" aria-live="polite" className="rounded-[22px] bg-white px-4 py-8 text-center text-[11px] font-bold text-slate-500 ring-1 ring-slate-100">
              正在载入商品编辑器
            </section>
          )}>
            <StoreProductEditor
              brandOptions={brandOptions}
              busy={busy}
              categoryLoadError={categoryLoadError}
              categorySchemas={categorySchemas}
              editing={editing}
              form={form}
              licenseOptions={licenseOptions}
              publishIssues={publishIssues}
              selectedCategorySchema={selectedCategorySchema}
              uploading={uploading}
              onBrandChange={brandId => setForm(current => ({ ...current,brandId,licenseId:"" }))}
              onCatalogAttributeChange={updateCatalogAttribute}
              onCategoryChange={changeCategory}
              onFieldChange={updateForm}
              onSave={status => void saveProduct(status)}
              onUploadCover={file => void uploadCover(file)}
            />
          </Suspense>
        )}

        {mode === "capabilities" && (
          manufacturingProfileLoading ? (
            <div className="flex items-center justify-center gap-2 py-16 text-[12px] font-bold text-slate-400"><Loader2 size={17} className="animate-spin" />正在读取制造能力档案</div>
          ) : manufacturingProfileLoadError ? (
            <LoadFailure message={manufacturingProfileLoadError} onRetry={() => void openManufacturingProfile()} />
          ) : (
            <>
              <section className={`rounded-[20px] p-3.5 ring-1 ${manufacturingProfile?.status === "active" ? "bg-emerald-50 text-emerald-800 ring-emerald-100" : "bg-amber-50 text-amber-800 ring-amber-100"}`}>
                <div className="flex items-start gap-3">
                  <Factory size={17} className="mt-0.5 flex-shrink-0" />
                  <div>
                    <p className="text-[12px] font-extrabold">{manufacturingProfile?.status === "active" ? "档案已启用" : "档案尚未启用"}</p>
                    <p className="mt-1 text-[10px] font-bold leading-4 opacity-75">
                      {manufacturingProfile?.status === "active"
                        ? "AI 设计会把下方设备、材料、工艺、限制与质检能力作为硬约束。"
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
                    ["qualityChecks", "质检能力", "例如：图案避开压胶线、装饰不遮挡安全结构"],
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
                    : "五类信息已完整，可启用为 AI 产品设计与质量验收的店铺制造约束。"}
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

        {mode === "batch" && (
          <MerchantCatalogTaskCenter
            products={products}
            onDirtyChange={setBatchDirty}
            onChanged={async () => {
              await loadOwnProducts();
              await onChanged();
            }}
          />
        )}

        {mode === "inventory" && (
          <MerchantInventoryCenter
            onOpenProduct={productId => {
              const product = products.find(item => item.id === productId);
              if (product) startVariants(product);
              else setNotice("该商品已不在当前店铺商品列表中");
            }}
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
              <div className="mt-4 grid grid-cols-2 gap-2">
                <button disabled={variantProduct.status === "pending_review"} onClick={openCombinationGenerator} className="flex h-10 items-center justify-center gap-2 rounded-[14px] bg-white text-[11px] font-extrabold text-slate-950 disabled:opacity-35"><Sparkles size={14} />批量生成组合</button>
                <button disabled={variantProduct.status === "pending_review"} onClick={startNewVariant} className="flex h-10 items-center justify-center gap-2 rounded-[14px] bg-white/10 text-[11px] font-extrabold text-white ring-1 ring-white/15 disabled:opacity-35"><Plus size={14} />新增单个规格</button>
              </div>
            </section>

            {variantProduct.status === "pending_review" && <section className="flex items-start gap-2 rounded-[18px] bg-amber-50 p-3 text-[10px] font-bold leading-5 text-amber-800 ring-1 ring-amber-100"><LockKeyhole size={15} className="mt-0.5 flex-shrink-0" /><p>审核版本 V{variantProduct.review_version?.version || "—"} 已锁定销售规格与 AI 模板；库存流水仍可由订单和库存任务正常更新。</p></section>}

            {combinationOpen && (
              <Suspense fallback={(
                <section role="status" aria-live="polite" className="rounded-[22px] bg-white px-4 py-8 text-center text-[11px] font-bold text-slate-500 ring-1 ring-cyan-100">
                  正在载入规格组合生成器
                </section>
              )}>
                <StoreVariantCombinationGenerator
                  axes={combinationAxes}
                  busy={variantBusy}
                  combinationCount={combinationCount}
                  combinationPreview={combinationPreview}
                  defaults={combinationDefaults}
                  onAddAxis={() => setCombinationAxes(current => [...current, {
                    key:`custom_${current.length + 1}`,
                    label:`销售属性 ${current.length + 1}`,
                    valuesText:"",
                  }])}
                  onAxisChange={updateCombinationAxis}
                  onClose={() => setCombinationOpen(false)}
                  onDefaultsChange={updateCombinationDefaults}
                  onGenerate={() => void generateVariants()}
                  onRemoveAxis={index => setCombinationAxes(current => current.filter((_, axisIndex) => axisIndex !== index))}
                  ready={combinationReady}
                />
              </Suspense>
            )}

            {variantFormOpen && (
              <section className="rounded-[22px] bg-white p-4 shadow-sm ring-1 ring-slate-100">
                <div className="mb-3 flex items-center justify-between">
                  <div className="flex items-center gap-2"><Boxes size={17} /><h2 className="text-[15px] font-extrabold">{editingVariant ? "编辑规格" : "新增规格"}</h2></div>
                  <button onClick={() => setVariantFormOpen(false)} className="flex h-8 w-8 items-center justify-center rounded-full bg-slate-100 text-slate-500" aria-label="关闭规格表单"><X size={15} /></button>
                </div>
                <div className="grid grid-cols-2 gap-2">
                  <input value={variantForm.name} onChange={event => updateVariantForm("name", event.target.value)} placeholder="规格名称 *（如 黑色 / M）" className="col-span-2 h-11 rounded-[14px] bg-slate-50 px-3 text-[12px] outline-none ring-1 ring-slate-200" />
                  <input value={variantForm.sku} onChange={event => updateVariantForm("sku", event.target.value)} placeholder="商家 SKU（可选）" className="h-11 rounded-[14px] bg-slate-50 px-3 text-[12px] outline-none ring-1 ring-slate-200" />
                  <input value={variantForm.barcode} onChange={event => updateVariantForm("barcode", event.target.value)} placeholder="条码（可选）" className="h-11 rounded-[14px] bg-slate-50 px-3 text-[12px] outline-none ring-1 ring-slate-200" />
                  {manualVariantAttributes.map(attribute => (
                    attribute.value_type === "select" ? (
                      <select
                        key={attribute.id}
                        aria-label={attribute.label}
                        value={variantForm.attributes[attribute.key] || ""}
                        onChange={event => updateVariantAttribute(attribute.key, event.target.value)}
                        className="h-11 rounded-[14px] bg-slate-50 px-3 text-[12px] outline-none ring-1 ring-slate-200"
                      >
                        <option value="">{attribute.label}{attribute.required ? " *" : ""}</option>
                        {attribute.options.map(option => <option key={option} value={option}>{option}</option>)}
                      </select>
                    ) : (
                      <input
                        key={attribute.id}
                        aria-label={attribute.label}
                        value={variantForm.attributes[attribute.key] || ""}
                        onChange={event => updateVariantAttribute(attribute.key, event.target.value)}
                        placeholder={`${attribute.label}${attribute.required ? " *" : ""}`}
                        className="h-11 rounded-[14px] bg-slate-50 px-3 text-[12px] outline-none ring-1 ring-slate-200"
                      />
                    )
                  ))}
                  <input value={variantForm.price} onChange={event => updateVariantForm("price", event.target.value)} inputMode="decimal" placeholder="销售价格 *" className="h-11 rounded-[14px] bg-slate-50 px-3 text-[12px] outline-none ring-1 ring-slate-200" />
                  <input value={variantForm.stock} onChange={event => updateVariantForm("stock", event.target.value)} inputMode="numeric" placeholder="库存数量 *" className="h-11 rounded-[14px] bg-slate-50 px-3 text-[12px] outline-none ring-1 ring-slate-200" />
                  <input value={variantForm.lowStockThreshold} onChange={event => updateVariantForm("lowStockThreshold", event.target.value)} inputMode="numeric" placeholder="低库存预警阈值 *" className="h-11 rounded-[14px] bg-slate-50 px-3 text-[12px] outline-none ring-1 ring-slate-200" />
                  <input value={variantForm.weightGrams} onChange={event => updateVariantForm("weightGrams", event.target.value)} inputMode="numeric" placeholder="重量（克）" className="h-11 rounded-[14px] bg-slate-50 px-3 text-[12px] outline-none ring-1 ring-slate-200" />
                  <input value={variantForm.imageUrl} onChange={event => updateVariantForm("imageUrl", event.target.value)} placeholder="规格图片 URL" className="h-11 rounded-[14px] bg-slate-50 px-3 text-[12px] outline-none ring-1 ring-slate-200" />
                </div>
                <label className="mt-2 flex h-10 cursor-pointer items-center justify-center gap-2 rounded-[13px] bg-cyan-50 text-[10px] font-extrabold text-cyan-700 ring-1 ring-cyan-100">
                  <Upload size={13} />{uploading ? "正在上传规格图片..." : "上传规格图片"}
                  <input type="file" accept="image/jpeg,image/png,image/webp" disabled={uploading} className="hidden" onChange={event => { void uploadVariantImage(event.target.files?.[0]); event.currentTarget.value = ""; }} />
                </label>
                <div className="mt-3 rounded-[16px] bg-cyan-50/70 p-3 ring-1 ring-cyan-100">
                  <div className="flex items-center gap-2"><Factory size={14} className="text-cyan-700" /><h3 className="text-[11px] font-extrabold text-cyan-900">SKU 制造绑定</h3></div>
                  <p className="mt-1 text-[9px] leading-4 text-cyan-700/70">填写这个具体规格实际使用的材料、工艺、限制和质检要求；AI 模板启用前会逐项校验。</p>
                  <div className="mt-3 grid grid-cols-2 gap-2">
                    {([
                      ["manufacturingMaterials", "制造材料"],
                      ["manufacturingProcesses", "制造工艺"],
                      ["manufacturingLimitations", "生产限制"],
                      ["qualityChecks", "质检要求"],
                    ] as const).map(([field, label]) => (
                      <textarea key={field} aria-label={label} value={variantForm[field]} onChange={event => updateVariantForm(field, event.target.value)} placeholder={`${label}\n每行一项`} className="h-20 resize-none rounded-[12px] bg-white p-2.5 text-[10px] leading-4 outline-none ring-1 ring-cyan-100" />
                    ))}
                  </div>
                </div>
                <p className="mt-2 text-[10px] leading-4 text-slate-400">SKU、条码和销售属性组合必须唯一；库存、重量必须为非负整数。制造资料未完整时可保存，但 AI 商品模板不能启用。</p>
                <button
                  disabled={
                    variantBusy
                    || uploading
                    || !variantForm.name.trim()
                    || !(Number(variantForm.price) >= 0)
                    || !Number.isInteger(Number(variantForm.stock))
                    || Number(variantForm.stock) < 0
                    || !Number.isInteger(Number(variantForm.lowStockThreshold))
                    || Number(variantForm.lowStockThreshold) < 0
                    || !Number.isInteger(Number(variantForm.weightGrams))
                    || Number(variantForm.weightGrams) < 0
                    || manualVariantAttributes.some(attribute => attribute.required && !variantForm.attributes[attribute.key]?.trim())
                  }
                  onClick={() => void saveVariant()}
                  className="mt-3 h-11 w-full rounded-[15px] bg-slate-950 text-[13px] font-extrabold text-white disabled:opacity-40"
                >
                  {variantBusy ? "正在保存..." : editingVariant ? "保存规格与制造绑定" : "添加规格"}
                </button>
              </section>
            )}

            {variantLoading ? (
              <div className="flex items-center justify-center gap-2 py-12 text-[12px] font-bold text-slate-400"><Loader2 size={17} className="animate-spin" />正在读取规格库存</div>
            ) : variantLoadError ? (
              <LoadFailure message={variantLoadError} onRetry={() => void loadVariants(variantProduct.id)} />
            ) : variants.length === 0 ? (
              <section className="rounded-[22px] bg-white py-12 text-center ring-1 ring-slate-100">
                <Boxes size={27} className="mx-auto mb-3 text-slate-300" />
                <p className="text-[13px] font-extrabold text-slate-700">还没有商品规格</p>
                <p className="mt-1 text-[11px] text-slate-400">可先添加颜色、尺寸、价格和库存</p>
              </section>
            ) : (
              <div className="space-y-3">
                {variants.map(variant => {
                  const attributeText = Object.entries(variant.attributes || {}).map(([key, value]) => {
                    const label = variantSalesAttributes.find(attribute => attribute.key === key)?.label || key;
                    return `${label}：${value}`;
                  }).join(" · ");
                  return (
                    <article key={variant.id} className="rounded-[20px] bg-white p-3.5 shadow-sm ring-1 ring-slate-100">
                      <div className="flex items-start gap-3">
                        <div className="flex h-14 w-14 flex-shrink-0 items-center justify-center overflow-hidden rounded-[13px] bg-slate-100">
                          {variant.image_url
                            ? <img src={variant.image_url} alt="" className="h-full w-full object-cover" />
                            : <ImageIcon size={17} className="text-slate-300" />}
                        </div>
                        <div className="min-w-0">
                          <div className="flex items-center gap-2">
                            <h3 className="truncate text-[13px] font-extrabold text-slate-900">{variant.name}</h3>
                            <span className={`flex-shrink-0 rounded-full px-2 py-1 text-[9px] font-extrabold ${variant.stock > 0 ? "bg-emerald-50 text-emerald-700" : "bg-rose-50 text-rose-600"}`}>{variant.stock > 0 ? "有货" : "缺货"}</span>
                            <span className={`flex-shrink-0 rounded-full px-2 py-1 text-[9px] font-extrabold ${variantManufacturingReady(variant) ? "bg-cyan-50 text-cyan-700" : "bg-amber-50 text-amber-700"}`}>{variantManufacturingReady(variant) ? "制造已绑定" : "制造待完善"}</span>
                          </div>
                          <p className="mt-1 truncate text-[10px] text-slate-400">{variant.sku || "未设置 SKU"}</p>
                          {attributeText && <p className="mt-1 text-[10px] text-slate-500">{attributeText}</p>}
                          {(variant.barcode || variant.weight_grams) && <p className="mt-1 text-[9px] text-slate-400">{variant.barcode ? `条码 ${variant.barcode}` : "无条码"} · {Number(variant.weight_grams || 0)} 克</p>}
                          {variantManufacturingReady(variant) && <p className="mt-1 text-[9px] text-cyan-700">{variant.manufacturing_spec?.materials.join("、")} · {variant.manufacturing_spec?.processes.join("、")}</p>}
                        </div>
                        <div className="ml-auto flex-shrink-0 text-right">
                          <p className="text-[14px] font-extrabold text-slate-950">¥{Number(variant.price).toLocaleString("zh-CN")}</p>
                          <p className="mt-1 text-[10px] font-bold text-slate-500">库存 {variant.stock} / 阈值 {variant.low_stock_threshold ?? 5}</p>
                        </div>
                      </div>
                      <div className="mt-3 grid grid-cols-2 gap-2">
                        <button disabled={variantProduct.status === "pending_review"} onClick={() => startEditVariant(variant)} className="flex h-9 items-center justify-center gap-1 rounded-[12px] bg-slate-50 text-[10px] font-extrabold text-slate-700 ring-1 ring-slate-100 disabled:opacity-35"><Pencil size={12} />编辑规格</button>
                        <button disabled={variantBusy || variantProduct.status === "pending_review"} onClick={() => void removeVariant(variant)} className="flex h-9 items-center justify-center gap-1 rounded-[12px] bg-rose-50 text-[10px] font-extrabold text-rose-600 disabled:opacity-40"><Trash2 size={12} />删除</button>
                      </div>
                    </article>
                  );
                })}
              </div>
            )}
          </>
        )}

        {mode === "import" && (
          <Suspense fallback={(
            <section role="status" aria-live="polite" className="rounded-[22px] bg-white px-4 py-8 text-center text-[11px] font-bold text-slate-500 ring-1 ring-slate-100">
              正在载入商品导入中心
            </section>
          )}>
            <StoreProductImportCenter
              busy={busy}
              bulkText={bulkText}
              preflight={importPreflight}
              storeName={store.name}
              task={importTask}
              onFileReadError={message => {
                setNotice(message);
                setImportPreflight(null);
                setImportTask(null);
              }}
              onImport={() => void doImport()}
              onOpenTaskCenter={() => {
                setMode("batch");
                setBatchDirty(false);
                setNotice("");
              }}
              onPreflight={() => void preflightImport()}
              onTextChange={updateBulkText}
            />
          </Suspense>
        )}

        {notice && <p role="status" className="rounded-[14px] bg-slate-900 px-3 py-2.5 text-center text-[11px] font-bold text-white">{notice}</p>}
      </main>
    </div>
  );
}
