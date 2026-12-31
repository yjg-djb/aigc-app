import { CatalogImage } from "./CatalogImage";
import { lazy,Suspense,useCallback, useEffect, useMemo, useRef, useState } from "react";
import { GALLERY_LIMIT, ProductGalleryField } from "../features/merchant/ProductGalleryField";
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
  Store,
  Upload,
} from "lucide-react";
import {
  createProduct,
  listMerchantProducts,
  updateMerchantProduct,
  uploadProductImage,
} from "../features/catalog/api";
import type { MarketApiProduct, MerchantProductListStatus, MerchantProductPage } from "../features/catalog/types";
import { merchantPolicySelectionIssue,type MerchantProductPolicySelection } from "../features/catalog/merchantProductPolicy";
import { useMerchantPolicyOptions } from "../features/catalog/useMerchantPolicyOptions";
import { useMutationIntent } from "../features/catalog/useMutationIntent";
import type { MerchantStore } from "../features/merchant/types";
// Desktop console view: its own chunk, so the in-app panel does not carry it.
const StoreProductConsoleView = lazy(() => import("./StoreProductConsoleView").then(m => ({ default: m.StoreProductConsoleView })));

const MerchantProductPolicySection=lazy(()=>import("../features/catalog/MerchantProductPolicySection").then(module=>({default:module.MerchantProductPolicySection})));
const MerchantProductCategoryField=lazy(()=>import("../features/catalog/MerchantProductCategoryField").then(module=>({default:module.MerchantProductCategoryField})));
const MerchantManufacturingPanel=lazy(()=>import("../features/merchant/MerchantManufacturingPanel").then(module=>({default:module.MerchantManufacturingPanel})));
const MerchantInventoryCenter=lazy(()=>import("../features/merchant/MerchantInventoryCenter").then(module=>({default:module.MerchantInventoryCenter})));
const MerchantProductVariantManager=lazy(()=>import("../features/catalog/MerchantProductVariantManager").then(module=>({default:module.MerchantProductVariantManager})));
const MerchantProductImportPanel=lazy(()=>import("../features/catalog/MerchantProductImportPanel").then(module=>({default:module.MerchantProductImportPanel})));

import { MerchantCommerceRulesFields } from "../features/catalog/MerchantCommerceRulesFields";
import { NEW_COMMERCE_RULE_FORM, commerceRuleUiIssue, commerceRulePatch, readCommerceRuleForm, type CommerceRuleForm } from "../features/catalog/merchantCommerceRules";
import {
  PRODUCT_NAME_MAX_WIDTH,
  applyProductDisplayMode,
  readProductDisplayMode,
  validateProductNameVisualWidth,
  visualCharCount,
  type ProductDisplayMode,
} from "../features/merchant/appInputLimits";
import { ProductDisplayModeField } from "../features/merchant/ProductDisplayModeField";

type ProductDraft = Omit<MarketApiProduct, "id" | "store_id" | "created_at" | "updated_at">;
export type ProductForm = {
  sku: string;
  name: string;
  category: string;
  customizable: boolean;
  status: "draft" | "pending_review" | "active";
  price: string;
  shippingFee: string;
  deliveryMinDays: string;
  deliveryMaxDays: string;
  afterSalesSummary: string;
  coverUrl: string;
  gallery: string[];
  material: string;
  size: string;
  description: string;
  displayMode: ProductDisplayMode;
  displayModeDirty: boolean;
  categoryId: string|null;
  policyMode: MerchantProductPolicySelection["mode"];
  brandId: string|null;
  licenseId: string|null;
};

export interface LiveProductEditTier {
  readonly tier: "exempt" | "review_required";
  readonly changed: boolean;
  readonly reasons: readonly string[];
}

export function evaluateLiveProductEditTier(
  editing: MarketApiProduct | null,
  form: Omit<ProductForm, "displayMode" | "displayModeDirty"> & Partial<Pick<ProductForm, "displayMode" | "displayModeDirty">>,
  commerceRulesDirty: boolean,
): LiveProductEditTier | null {
  if (!editing || editing.status !== "active") return null;
  const reasons: string[] = [];
  if ((form.sku.trim() || null) !== (editing.sku || null)) reasons.push("SKU");
  if (form.name.trim() !== editing.name) reasons.push("商品名称");
  if ((form.categoryId || null) !== (editing.category_id || null)) reasons.push("商品分类");
  if ((form.policyMode === "none" ? null : form.brandId) !== (editing.brand_id || null)) reasons.push("品牌授权");
  if ((form.policyMode === "licensed" ? form.licenseId : null) !== (editing.ip_license_id || null)) reasons.push("IP 授权");
  if (form.description.trim() !== (editing.description || "").trim()) reasons.push("商品描述");
  if (form.coverUrl.trim() !== (editing.cover_url || "").trim()) reasons.push("商品主图");
  const curGallery = (editing.gallery || []).map(u => u.trim()).filter(Boolean);
  const nextGallery = form.gallery.map(u => u.trim()).filter(Boolean);
  if (JSON.stringify(curGallery) !== JSON.stringify(nextGallery)) reasons.push("商品图集");
  if (form.customizable !== (editing.customizable !== false)) reasons.push("购买方式");
  if (commerceRulesDirty) reasons.push("定制计价规则");
  if (form.material.trim() !== String(editing.metadata?.material || "").trim()) reasons.push("材质信息");
  if (form.size.trim() !== String(editing.metadata?.size || "").trim()) reasons.push("尺寸信息");
  if (form.displayModeDirty && form.displayMode) {
    const prevAttrs = editing.catalog_attributes || {};
    const nextAttrs = applyProductDisplayMode(form.displayMode, editing.catalog_attributes);
    if (JSON.stringify(Object.entries(prevAttrs).sort()) !== JSON.stringify(Object.entries(nextAttrs).sort())) {
      reasons.push("APP 展示方式");
    }
  }

  const curPrice = Number(editing.base_price || 0);
  const nextPrice = Number(form.price || 0);
  const priceChanged = nextPrice !== curPrice;
  if (priceChanged) {
    if (curPrice <= 0 || nextPrice <= 0 || Math.abs(nextPrice - curPrice) / curPrice > 0.200000001) {
      reasons.push("调价幅度超过 ±20%");
    }
  }
  const opChanged =
    priceChanged ||
    Number(form.shippingFee || 0) !== Number(editing.shipping_fee ?? 0) ||
    Number(form.deliveryMinDays || 7) !== Number(editing.delivery_min_days ?? 7) ||
    Number(form.deliveryMaxDays || 14) !== Number(editing.delivery_max_days ?? 14) ||
    form.afterSalesSummary.trim() !== String(editing.after_sales_summary || "质量问题可申请售后复核").trim();

  return {
    tier: reasons.length > 0 ? "review_required" : "exempt",
    changed: reasons.length > 0 || opChanged,
    reasons,
  };
}

export type ProductMode = "list" | "form" | "import" | "variants" | "manufacturing" | "inventory";
export const PRODUCT_FILTERS = [['all', '全部'], ['pending_review', '待审核'], ['rejected', '已驳回'], ['active', '已上架'], ['draft', '草稿'], ['archived', '已归档'],['suspended','平台下架']] as const satisfies readonly (readonly [MerchantProductListStatus, string])[];

const EMPTY_FORM: ProductForm = {
  sku: "",
  name: "",
  category: "",
  customizable: true,
  status: "draft",
  price: "",
  shippingFee: "0",
  deliveryMinDays: "7",
  deliveryMaxDays: "14",
  afterSalesSummary: "质量问题可申请售后复核",
  coverUrl: "",
  gallery: [],
  material: "",
  size: "",
  description: "",
  displayMode: "none",
  displayModeDirty: false,
  categoryId:null,
  policyMode:"none",
  brandId:null,
  licenseId:null,
};

function productToForm(product: MarketApiProduct): ProductForm {
  return {
    sku: product.sku || "",
    name: product.name,
    category: product.category,
    customizable: product.customizable !== false,
    status: product.status === "pending_review" ? "pending_review" : "draft",
    price: String(product.base_price),
    shippingFee: String(product.shipping_fee ?? 0),
    deliveryMinDays: String(product.delivery_min_days ?? 7),
    deliveryMaxDays: String(product.delivery_max_days ?? 14),
    afterSalesSummary: String(product.after_sales_summary || "质量问题可申请售后复核"),
    coverUrl: product.cover_url || "",
    gallery: [...(product.gallery || [])],
    material: String(product.metadata?.material || ""),
    size: String(product.metadata?.size || ""),
    description: product.description || "",
    displayMode: readProductDisplayMode(product.catalog_attributes),
    displayModeDirty: false,
    categoryId:product.category_id||null,
    policyMode:product.ip_license_id?"licensed":product.brand_id?"owned":"none",
    brandId:product.brand_id||null,
    licenseId:product.ip_license_id||null,
  };
}


/** A live product whose edit is under review: the approved version keeps selling until the platform decides. */
export function hasPendingChange(product: MarketApiProduct): boolean {
  return product.status === "active" && Boolean(product.current_review_version_id) && product.current_review_version_id !== product.approved_review_version_id;
}

/** List badge: like statusMeta, plus the pending-change state of a live product. */
export function productStateMeta(product: MarketApiProduct) {
  return hasPendingChange(product) ? { label: "修改审核中", className: "bg-indigo-50 text-indigo-700" } : statusMeta(product.status);
}

/** Why the last change to a live product was not accepted (the approved version kept selling). */
export function rejectedChangeReason(product: MarketApiProduct): string | null {
  if (product.status !== "active" || hasPendingChange(product) || !product.review_reason) return null;
  // Never mislabel an initial approval note as a rejected change.
  if (product.latest_review_status === "approved") return null;
  return product.review_reason;
}

export function approvedReviewNote(product: MarketApiProduct): string | null {
  if (product.status !== "active" || hasPendingChange(product) || !product.review_reason) return null;
  return product.latest_review_status === "approved" ? product.review_reason : null;
}

export function statusMeta(status?: MarketApiProduct["status"]) {
  if (status === "active") return { label: "已上架", className: "bg-emerald-50 text-emerald-700" };
  if (status === "pending_review") return { label: "待审核", className: "bg-indigo-50 text-indigo-700" };
  if (status === "rejected") return { label: "已驳回", className: "bg-rose-50 text-rose-700" };
  if (status === "archived") return { label: "已归档", className: "bg-slate-100 text-slate-500" };
  if (status === "suspended") return { label: "平台下架", className: "bg-rose-100 text-rose-800" };
  return { label: "草稿", className: "bg-amber-50 text-amber-700" };
}

function productFormPublishIssues(form: ProductForm,categoryAuthorityReady:boolean) {
  const issues: string[] = [];
  if (!form.name.trim()) issues.push("名称");
  if (!form.categoryId||!categoryAuthorityReady) issues.push("有效平台分类");
  if (!(Number(form.price) > 0)) issues.push("价格");
  if (!form.coverUrl.trim()) issues.push("主图");
  return issues;
}

export function productPublishIssues(product: MarketApiProduct) {
  const issues: string[] = [];
  if (!String(product.name || "").trim()) issues.push("名称");
  if (!product.category_id) issues.push("有效平台分类");
  if (!(Number(product.base_price) > 0)) issues.push("价格");
  if (!String(product.cover_url || "").trim()) issues.push("主图");
  return issues;
}

function readInitialProductSearch(): { mode: ProductMode; filter: MerchantProductListStatus; query: string } {
  if (typeof window === "undefined") return { mode: "list", filter: "all", query: "" };
  const params = new URLSearchParams(window.location.search);
  const rawMode = params.get("mode");
  const mode: ProductMode = rawMode === "inventory" || rawMode === "manufacturing" || rawMode === "import" ? rawMode : "list";
  const rawStatus = params.get("status");
  const filter: MerchantProductListStatus = PRODUCT_FILTERS.some(([value]) => value === rawStatus)
    ? (rawStatus as MerchantProductListStatus)
    : "all";
  return { mode, filter, query: (params.get("q") || "").trim().slice(0, 80) };
}

/** layout="console" renders the desktop management-console view; the default "panel" is the in-app layout. */
export function StoreProductManagerPage({ store, onBack, onChanged, layout = "panel" }: { store: MerchantStore; onBack: () => void; onChanged: () => Promise<void>; layout?: "panel" | "console" }) {
  const initialSearch = useMemo(() => readInitialProductSearch(), []);
  const [mode, setMode] = useState<ProductMode>(initialSearch.mode);
  const [products, setProducts] = useState<MarketApiProduct[]>([]);
  const [filter, setFilter] = useState<MerchantProductListStatus>(initialSearch.filter);
  // Name/SKU search applied to the list; counts are the store-wide totals per status tab.
  const [query, setQuery] = useState(initialSearch.query), [counts, setCounts] = useState<MerchantProductPage["counts"]>();
  const [editing, setEditing] = useState<MarketApiProduct | null>(null);
  const [form, setForm] = useState<ProductForm>(EMPTY_FORM);
  const [commerceRules, setCommerceRules] = useState<CommerceRuleForm>(NEW_COMMERCE_RULE_FORM);
  const commerceIssue = commerceRuleUiIssue(commerceRules);
  const [loading, setLoading] = useState(true);
  const [loadingMore,setLoadingMore]=useState(false);
  const [nextCursor,setNextCursor]=useState<string|null>(null);
  const [hasMore,setHasMore]=useState(false);
  const [listError,setListError]=useState("");
  const [continuationError,setContinuationError]=useState("");
  const [busy, setBusy] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [notice, setNotice] = useState("");
  const [categoryAuthorityReady,setCategoryAuthorityReady]=useState(false);
  const [variantProduct, setVariantProduct] = useState<MarketApiProduct | null>(null);
  const productRequestRevision=useRef(0);
  const productReadFailure=useRef("");
  const policyOptions=useMerchantPolicyOptions(store.id,mode==="form");
  const productIntent=useMutationIntent();

  const loadOwnProducts = useCallback(async ({status,query="",cursor=null,append=false}:{status:MerchantProductListStatus;query?:string;cursor?:string|null;append?:boolean}) => {
    const revision=++productRequestRevision.current;
    productReadFailure.current="";
    if(append)setLoadingMore(true);else setLoading(true);
    if(append)setContinuationError("");else{setListError("");setContinuationError("");}
    try {
      const page=await listMerchantProducts({status,query:query||undefined,cursor:cursor||undefined,limit:20});if(revision!==productRequestRevision.current)return false;
      if(page.counts)setCounts(page.counts);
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

  useEffect(() => { let active=true;queueMicrotask(()=>{if(active)void loadOwnProducts({status:filter,query});});return()=>{active=false;productRequestRevision.current+=1;}; }, [filter,query,loadOwnProducts]);
  const loadMoreProducts=useCallback(()=>{if(nextCursor&&!loadingMore)void loadOwnProducts({status:filter,query,cursor:nextCursor,append:true});},[filter,query,loadOwnProducts,loadingMore,nextCursor]);
  const policySelection=useMemo<MerchantProductPolicySelection>(()=>({mode:form.policyMode,brandId:form.brandId,licenseId:form.licenseId,categoryId:form.categoryId}),[form.brandId,form.categoryId,form.licenseId,form.policyMode]);
  const policyIssue=useMemo(()=>merchantPolicySelectionIssue(policySelection,policyOptions),[policyOptions,policySelection]);
  const nameVisualWidth = useMemo(() => visualCharCount(form.name), [form.name]);
  const nameChanged = !editing || form.name.trim() !== editing.name.trim();
  const nameIssue = useMemo(
    () => (nameChanged && form.name.trim() ? validateProductNameVisualWidth(form.name) : null),
    [nameChanged, form.name],
  );
  const nameLegacyHint = !nameChanged && nameVisualWidth > PRODUCT_NAME_MAX_WIDTH
    ? `当前历史商品名称为 ${nameVisualWidth} 字，修改名称时需精简至 ${PRODUCT_NAME_MAX_WIDTH} 字以内以适配 APP 展示。`
    : null;
  const publishIssues = useMemo(() => [...productFormPublishIssues(form,categoryAuthorityReady),...(nameIssue?["符合字数要求的名称"]:[]),...(policyIssue?[`授权：${policyIssue}`]:[])], [categoryAuthorityReady,form,nameIssue,policyIssue]);
  const handleCategoryAuthorityChange=useCallback((ready:boolean)=>setCategoryAuthorityReady(ready),[]);

  const updateForm = <K extends keyof ProductForm>(key: K, value: ProductForm[K]) => {
    setForm(current => ({ ...current, [key]: value }));
  };
  const setDisplayMode = (displayMode: ProductDisplayMode) => {
    setForm(current => ({ ...current, displayMode, displayModeDirty: true }));
  };

  const liveEditTier = useMemo(
    () => evaluateLiveProductEditTier(editing, form, commerceRules.dirty),
    [editing, form, commerceRules.dirty],
  );

  const draft = (status: ProductForm["status"]): ProductDraft => {
    const isExemptLive = status === "active" && editing?.status === "active";
    const shippingFee = Number(form.shippingFee || 0);
    const deliveryMinDays = Math.max(1, Math.trunc(Number(form.deliveryMinDays || 7) || 7));
    const deliveryMaxDays = Math.max(deliveryMinDays, Math.trunc(Number(form.deliveryMaxDays || 14) || 14));
    const afterSalesSummary = form.afterSalesSummary.trim() || "质量问题可申请售后复核";
    return {
      sku: isExemptLive ? (editing.sku || undefined) : (form.sku.trim() || undefined),
      name: isExemptLive ? editing.name : form.name.trim(),
      category: isExemptLive ? editing.category : form.category,
      category_id: isExemptLive ? (editing.category_id || null) : form.categoryId,
      brand_id: isExemptLive ? (editing.brand_id || null) : (form.policyMode==="none"?null:form.brandId),
      ip_license_id: isExemptLive ? (editing.ip_license_id || null) : (form.policyMode==="licensed"?form.licenseId:null),
      resource_type: "product",
      description: isExemptLive ? (editing.description || "") : (form.description.trim() || `${form.name.trim()}，支持继续完善个性化定制。`),
      cover_url: isExemptLive ? (editing.cover_url || "") : form.coverUrl.trim(),
      gallery: isExemptLive ? [...(editing.gallery || [])] : form.gallery.map(url => url.trim()).filter(Boolean).slice(0, GALLERY_LIMIT),
      base_price: Number(form.price || 0),
      currency: "CNY",
      shipping_fee: Number.isFinite(shippingFee) && shippingFee >= 0 ? shippingFee : 0,
      delivery_min_days: deliveryMinDays,
      delivery_max_days: deliveryMaxDays,
      after_sales_summary: afterSalesSummary,
      customizable: isExemptLive ? (editing.customizable !== false) : form.customizable,
      ...(!isExemptLive && (form.displayModeDirty || form.displayMode !== "none")
        ? { catalog_attributes: applyProductDisplayMode(form.displayMode, editing?.catalog_attributes) }
        : {}),
      ...(isExemptLive ? {} : commerceRulePatch(commerceRules, editing?.customization_schema)),
      status,
      metadata: isExemptLive
        ? (editing.metadata || {})
        : {
            ...(form.material.trim() ? { material: form.material.trim() } : {}),
            ...(form.size.trim() ? { size: form.size.trim() } : {}),
            label: status === "draft" ? "草稿" : "待审核",
          },
    };
  };

  const run = async (action: () => Promise<unknown>, success: string, refreshMarket = false) => {
    setBusy(true);
    setNotice("");
    try {
      await action();
      if(!await loadOwnProducts({status:filter,query}))throw new Error(`操作回执已收到，但权威商品列表重读失败；请保持当前内容并重试${productReadFailure.current?`：${productReadFailure.current}`:""}`);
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
    setCommerceRules({ ...NEW_COMMERCE_RULE_FORM });
    setCategoryAuthorityReady(false);
    setNotice("");
    setMode("form");
  };

  const startEdit = (product: MarketApiProduct) => {
    setEditing(product);
    setForm(productToForm(product));
    setCommerceRules(readCommerceRuleForm(product.customization_schema));
    setCategoryAuthorityReady(false);
    setNotice("");
    setMode("form");
  };

  const startDuplicate = (product: MarketApiProduct) => {
    setEditing(null);
    setForm({
      ...productToForm(product),
      sku: "",
      name: `${product.name}（副本）`.slice(0, 80),
      status: "draft",
    });
    setCommerceRules(readCommerceRuleForm(product.customization_schema));
    setCategoryAuthorityReady(false);
    setNotice("已复制商品内容为新草稿，修改后可保存或提交审核。");
    setMode("form");
  };

  const startVariants = (product: MarketApiProduct) => {
    // Only the shortcut from an open editor should return to that unsaved form.
    if (mode !== "form") setEditing(null);
    setVariantProduct(product);
    setNotice("");
    setMode("variants");
  };

  const saveProduct = async (status: ProductForm["status"]) => {
    if (nameIssue) { setNotice(nameIssue); return; }
    if (commerceIssue) { setNotice(commerceIssue); return; }
    if (status === "pending_review" && publishIssues.length) {
      setNotice(`暂不能提交审核，请补充：${publishIssues.join("、")}`);
      return;
    }
    const data = draft(status);
    const signature=JSON.stringify({operation:editing?"update":"create",productId:editing?.id||null,expectedUpdatedAt:editing?.updated_at||null,data});
    const key=productIntent.keyFor(signature);
    const success = status === "active"
      ? "免审修改已即时生效，原商品与定制模板保持正常售卖"
      : status === "pending_review"
        ? editing?.status === "active" ? "商品修改已提交审核，审核期间原版本继续销售" : "商品已提交平台审核"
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

  const saveAndOpenVariants = async () => {
    if (editing && (editing.status === "active" || editing.status === "pending_review")) {
      startVariants(editing);
      return;
    }
    if (nameIssue) { setNotice(nameIssue); return; }
    if (commerceIssue) { setNotice(commerceIssue); return; }
    if (!form.name.trim()) { setNotice("请先填写商品名称，再保存并配置规格与库存"); return; }
    const data = draft("draft");
    const signature = JSON.stringify({ operation: editing ? "update" : "create", productId: editing?.id || null, expectedUpdatedAt: editing?.updated_at || null, data });
    const key = productIntent.keyFor(signature);
    setBusy(true);
    setNotice("");
    try {
      const savedProduct = editing
        ? await updateMerchantProduct(editing.id, data, editing.updated_at, key)
        : await createProduct(data, key);
      if (!await loadOwnProducts({ status: filter, query })) {
        throw new Error(`商品草稿已保存，但权威商品列表重读失败；请刷新后再进入规格配置${productReadFailure.current ? `：${productReadFailure.current}` : ""}`);
      }
      await onChanged();
      productIntent.clear(signature);
      setEditing(null);
      setForm(EMPTY_FORM);
      setVariantProduct(savedProduct);
      setMode("variants");
      setNotice("商品草稿已保存，请继续设置颜色、材质、尺码及库存");
    } catch (error) {
      setNotice(error instanceof Error ? error.message : "保存商品失败，请稍后重试");
    } finally {
      setBusy(false);
    }
  };

  const saveDraftInPlace = async () => {
    if (nameIssue) { setNotice(nameIssue); return false; }
    if (commerceIssue) { setNotice(commerceIssue); return false; }
    if (!form.name.trim()) { setNotice("请先在「① 基本信息与详情」填写商品名称"); return false; }
    const data = draft("draft");
    const signature = JSON.stringify({ operation: editing ? "update" : "create", productId: editing?.id || null, expectedUpdatedAt: editing?.updated_at || null, data });
    const key = productIntent.keyFor(signature);
    setBusy(true);
    setNotice("");
    try {
      const savedProduct = editing
        ? await updateMerchantProduct(editing.id, data, editing.updated_at, key)
        : await createProduct(data, key);
      await loadOwnProducts({ status: filter, query });
      await onChanged();
      productIntent.clear(signature);
      setEditing(savedProduct);
      setForm(productToForm(savedProduct));
      setCommerceRules(readCommerceRuleForm(savedProduct.customization_schema));
      setNotice("商品草稿已保存，可继续配置规格与 AI 边界");
      return true;
    } catch (error) {
      setNotice(error instanceof Error ? error.message : "保存商品草稿失败，请稍后重试");
      return false;
    } finally {
      setBusy(false);
    }
  };

  const handleVariantsChanged = useCallback(async () => {
    await loadOwnProducts({ status: filter, query });
    await onChanged();
  }, [filter, query, loadOwnProducts, onChanged]);

  const changeStatus = async (product: MarketApiProduct, status: "draft" | "pending_review" | "archived" | "active") => {
    if (status === "pending_review") {
      const issues = productPublishIssues(product);
      if (issues.length) {
        setNotice(`“${product.name}”暂不能提交审核，请先补充：${issues.join("、")}`);
        return;
      }
    }
    const label = status === "active" ? "已撤回修改，原版本继续在售" : status === "pending_review" ? "商品已提交平台审核" : status === "archived" ? "商品已归档" : product.status === "pending_review" ? "商品已撤回为草稿" : "商品已下架并转为草稿";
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

  const uploadGallery = async (file?: File) => {
    if (!file || uploading) return;
    if (form.gallery.length >= GALLERY_LIMIT) { setNotice(`最多 ${GALLERY_LIMIT} 张照片`); return; }
    setUploading(true);
    setNotice("");
    try {
      const uploaded = await uploadProductImage(file);
      setForm(current => current.gallery.includes(uploaded.url) ? current : { ...current, gallery: [...current.gallery, uploaded.url].slice(0, GALLERY_LIMIT) });
      setNotice("照片已上传，保存商品后生效");
    } catch (error) {
      setNotice(error instanceof Error ? error.message : "图片上传失败");
    } finally {
      setUploading(false);
    }
  };
  const setGallery = (gallery: string[]) => setForm(current => ({ ...current, gallery }));
  // The chosen photo becomes the cover; the previous cover takes its place in the gallery.
  const setCoverFromGallery = (url: string) => setForm(current => ({ ...current, coverUrl: url,
    gallery: current.gallery.map(item => item === url ? current.coverUrl : item).filter(Boolean) }));

  const refreshAfterImport=useCallback(async()=>{if(!await loadOwnProducts({status:filter,query}))return false;try{await onChanged();return true;}catch{return false;}},[filter,query,loadOwnProducts,onChanged]);

  if (layout === "console") return <Suspense fallback={<p role="status" className="p-5 text-sm text-slate-500">正在加载商品管理…</p>}><StoreProductConsoleView ctx={{
    store, mode, setMode, onChanged, onVariantsChanged: handleVariantsChanged, products, filter, setFilter, query, setQuery, counts, loading, loadingMore, listError, continuationError, hasMore, nextCursor,
    loadMoreProducts, retryProducts: () => void loadOwnProducts({ status: filter, query }),
    retryManufacturingProducts: () => void loadOwnProducts({ status: "all", cursor: nextCursor, append: Boolean(nextCursor) }), refreshAfterImport,
    startNew, startEdit, startDuplicate, startVariants, saveAndOpenVariants, saveDraftInPlace, changeStatus, busy, uploading, notice, setNotice, editing, form, updateForm, setDisplayMode, liveEditTier,
    nameVisualWidth, nameIssue, nameLegacyHint,
    setCategory: selection => setForm(current => ({ ...current, category: selection.categoryName, categoryId: selection.categoryId })),
    setPolicy: selection => setForm(current => ({ ...current, policyMode: selection.mode, brandId: selection.brandId, licenseId: selection.licenseId })),
    onCategoryAuthorityChange: handleCategoryAuthorityChange, commerceRules, setCommerceRules, commerceIssue, publishIssues, saveProduct, uploadCover, uploadGallery, setGallery, setCoverFromGallery,
    policySelection, policyOptions, variantProduct,
  }} /></Suspense>;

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
              {PRODUCT_FILTERS.map(([value, label]) => (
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
                  const state = productStateMeta(product), pendingChange = hasPendingChange(product), changeRejected = rejectedChangeReason(product), approvalNote = approvedReviewNote(product);
                  const readinessIssues = productPublishIssues(product);
                  return (
                    <article key={product.id} className="rounded-[20px] bg-white p-3 shadow-sm ring-1 ring-slate-100">
                      <div className="flex gap-3">
                        <div className="h-20 w-20 flex-shrink-0 overflow-hidden rounded-[15px] bg-slate-100">
                          {product.cover_url ? <CatalogImage src={product.cover_url} alt={product.name} className="h-full w-full object-cover" /> : <div className="flex h-full items-center justify-center"><ImageIcon size={20} className="text-slate-300" /></div>}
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
                          {pendingChange && <p className="mt-1 line-clamp-2 text-[9px] font-bold leading-4 text-indigo-600">修改审核中，原版本继续在售</p>}
                          {changeRejected && <p className="mt-1 line-clamp-2 text-[9px] font-bold leading-4 text-rose-600">修改未通过：{changeRejected}</p>}
                          {approvalNote && <p className="mt-1 line-clamp-2 text-[9px] font-medium leading-4 text-slate-500">审核备注：{approvalNote}</p>}
                        </div>
                      </div>
                      <div className="mt-3 grid grid-cols-4 gap-2">
                        <button disabled={product.status==="suspended" || pendingChange} title={pendingChange ? "修改审核中，撤回后可重新编辑" : undefined} onClick={() => startEdit(product)} className="flex h-9 items-center justify-center gap-1 rounded-[12px] bg-slate-50 text-[10px] font-extrabold text-slate-700 ring-1 ring-slate-100 disabled:opacity-35"><Pencil size={12} />编辑</button>
                        <button onClick={() => startVariants(product)} className="flex h-9 items-center justify-center gap-1 rounded-[12px] bg-cyan-50 text-[10px] font-extrabold text-cyan-700 ring-1 ring-cyan-100"><Boxes size={12} />规格</button>
                        {product.status === "suspended" ? (
                          <button disabled className="h-9 rounded-[12px] bg-rose-50 text-[10px] font-extrabold text-rose-700 opacity-60">平台锁定</button>
                        ) : pendingChange ? (
                          <button disabled={busy} onClick={() => void changeStatus(product, "active")} className="h-9 rounded-[12px] bg-indigo-50 text-[10px] font-extrabold text-indigo-700 disabled:opacity-40">撤回修改</button>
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
              <div className="mt-3"><ProductGalleryField gallery={form.gallery} coverUrl={form.coverUrl} uploading={uploading} onUpload={file => void uploadGallery(file)} onChange={setGallery} onSetCover={setCoverFromGallery} /></div>
            </section>

            <section className="rounded-[22px] bg-white p-4 shadow-sm ring-1 ring-slate-100">
              <div className="mb-3 flex items-center gap-2"><Package size={17} /><h2 className="text-[15px] font-extrabold">{editing ? "编辑商品" : "新增商品"}</h2></div>
              <div className="grid grid-cols-2 gap-2">
                <div className="col-span-2 space-y-1">
                  <div className="relative">
                    <input value={form.name} onChange={event => updateForm("name", event.target.value)} placeholder="商品名称 *" className="h-11 w-full rounded-[14px] bg-slate-50 pl-3 pr-16 text-[13px] outline-none ring-1 ring-slate-200" />
                    <span className={`pointer-events-none absolute right-3 top-1/2 -translate-y-1/2 text-[11px] font-medium tabular-nums ${nameIssue ? "text-rose-700" : "text-slate-400"}`}>{nameVisualWidth}/{PRODUCT_NAME_MAX_WIDTH} 字</span>
                  </div>
                  {nameIssue && <p role="alert" className="text-[11px] font-medium text-rose-700">{nameIssue}</p>}
                  {!nameIssue && nameLegacyHint && <p className="text-[11px] text-amber-700">{nameLegacyHint}</p>}
                </div>
                <input value={form.sku} onChange={event => updateForm("sku", event.target.value)} placeholder="SKU（可自动生成）" className="col-span-2 h-11 rounded-[14px] bg-slate-50 px-3 text-[13px] outline-none ring-1 ring-slate-200" />
                <Suspense fallback={<div role="status" aria-live="polite" className="col-span-2 flex min-h-11 items-center rounded-[14px] bg-slate-50 px-3 text-[11px] font-bold text-slate-500">正在准备平台商品分类</div>}><MerchantProductCategoryField categoryId={form.categoryId} categoryName={form.category} disabled={busy} onAuthorityChange={handleCategoryAuthorityChange} onChange={selection=>setForm(current=>({...current,category:selection.categoryName,categoryId:selection.categoryId}))}/></Suspense>
                <div className="col-span-2"><ProductDisplayModeField value={form.displayMode} disabled={busy || uploading} onChange={setDisplayMode} /></div>
                <input value={form.price} onChange={event => updateForm("price", event.target.value)} inputMode="decimal" placeholder="价格 *" className="col-span-2 h-11 rounded-[14px] bg-slate-50 px-3 text-[13px] outline-none ring-1 ring-slate-200" />
                <select value={form.customizable ? "custom" : "direct"} onChange={event => updateForm("customizable", event.target.value === "custom")} className="col-span-2 h-11 rounded-[14px] bg-slate-50 px-3 text-[13px] outline-none ring-1 ring-slate-200"><option value="custom">支持定制</option><option value="direct">仅直接购买</option></select>
                <MerchantCommerceRulesFields value={commerceRules} disabled={busy || uploading} onChange={setCommerceRules} />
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
                <button disabled={busy || uploading || Boolean(nameIssue) || Boolean(commerceIssue) || !form.name.trim()} onClick={() => void saveProduct("draft")} className="h-11 rounded-[15px] bg-white text-[12px] font-extrabold text-slate-700 ring-1 ring-slate-200 disabled:opacity-40">{busy ? "正在保存..." : editing?.status === "active" ? "下架并存草稿" : editing?.status === "pending_review" ? "撤回并存草稿" : "保存草稿"}</button>
                <button disabled={busy || uploading || Boolean(nameIssue) || Boolean(commerceIssue) || publishIssues.length > 0 || editing?.status === "pending_review"} onClick={() => void saveProduct("pending_review")} className="h-11 rounded-[15px] bg-slate-950 text-[12px] font-extrabold text-white disabled:cursor-not-allowed disabled:opacity-35">{busy ? "正在提交..." : editing?.status === "active" ? "提交修改复审" : editing?.status === "pending_review" ? "审核中" : "提交平台审核"}</button>
              </div>
            </section>

            <Suspense fallback={<section role="status" aria-live="polite" className="rounded-[22px] bg-white p-4 text-[11px] font-bold text-slate-500 ring-1 ring-slate-100">正在准备品牌与授权表单</section>}><MerchantProductPolicySection selection={policySelection} options={policyOptions} onChange={selection=>setForm(current=>({...current,policyMode:selection.mode,brandId:selection.brandId,licenseId:selection.licenseId}))}/></Suspense>
          </>
        )}

        {mode === "variants" && variantProduct && (
          <Suspense fallback={<p role="status" aria-live="polite" className="py-12 text-center text-[11px] font-bold text-slate-500">正在准备规格与库存</p>}>
            <MerchantProductVariantManager product={variantProduct} onChanged={handleVariantsChanged}/>
          </Suspense>
        )}

        {mode === "import" && <Suspense fallback={<p role="status" aria-live="polite" className="py-12 text-center text-[11px] font-bold text-slate-500">正在准备批量导入与任务记录</p>}><MerchantProductImportPanel storeName={store.name} onImported={refreshAfterImport}/></Suspense>}

        {mode === "manufacturing" && <Suspense fallback={<p role="status" className="py-12 text-center text-[11px] font-bold text-slate-500">正在准备制造配置</p>}><MerchantManufacturingPanel products={products} hasMoreProducts={hasMore} productsBusy={loading||loadingMore} productsError={listError||continuationError} onLoadMoreProducts={loadMoreProducts} onRetryProducts={()=>void loadOwnProducts({status:"all",cursor:nextCursor,append:Boolean(nextCursor)})} /></Suspense>}

        {mode === "inventory" && <Suspense fallback={<p role="status" className="py-12 text-center text-[11px] font-bold text-slate-500">正在准备库存中心</p>}><MerchantInventoryCenter /></Suspense>}

        {notice && <p className="rounded-[14px] bg-slate-900 px-3 py-2.5 text-center text-[11px] font-bold text-white">{notice}</p>}
      </main>
    </div>
  );
}
