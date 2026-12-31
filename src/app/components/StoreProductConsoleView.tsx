import { CatalogImage } from "./CatalogImage";
import { InfoTip } from "./InfoTip";
import { lazy, Suspense, useId, useState } from "react";
import { ProductGalleryField } from "../features/merchant/ProductGalleryField";
import { PRODUCT_NAME_MAX_WIDTH, PRODUCT_NAME_MIN_WIDTH, type ProductDisplayMode } from "../features/merchant/appInputLimits";
import { ProductDisplayModeField } from "../features/merchant/ProductDisplayModeField";
import { Archive, ArrowLeft, Boxes, Copy, Factory, Image as ImageIcon, Loader2, Package, Pencil, Plus, Save, Search, ShieldCheck, Sliders, Upload, X, Zap } from "lucide-react";
import type { MarketApiProduct, MerchantProductListStatus, MerchantProductPage } from "../features/catalog/types";
import type { MerchantProductPolicySelection } from "../features/catalog/merchantProductPolicy";
import type { CommerceRuleForm } from "../features/catalog/merchantCommerceRules";
import type { useMerchantPolicyOptions } from "../features/catalog/useMerchantPolicyOptions";
import type { MerchantStore } from "../features/merchant/types";
import { MerchantCommerceRulesFields } from "../features/catalog/MerchantCommerceRulesFields";
import { BuyerCustomOptionsInlinePanel, ProductTemplateInlinePanel, useProductTemplateDraft } from "../features/merchant/ProductTemplateInlinePanel";
import { PRODUCT_FILTERS, approvedReviewNote, hasPendingChange, productPublishIssues, productStateMeta, rejectedChangeReason, type LiveProductEditTier, type ProductForm, type ProductMode } from "./StoreProductManagerPage";

const MerchantProductPolicySection = lazy(() => import("../features/catalog/MerchantProductPolicySection").then(module => ({ default: module.MerchantProductPolicySection })));
const MerchantProductCategoryField = lazy(() => import("../features/catalog/MerchantProductCategoryField").then(module => ({ default: module.MerchantProductCategoryField })));
const MerchantManufacturingPanel = lazy(() => import("../features/merchant/MerchantManufacturingPanel").then(module => ({ default: module.MerchantManufacturingPanel })));
const MerchantInventoryCenter = lazy(() => import("../features/merchant/MerchantInventoryCenter").then(module => ({ default: module.MerchantInventoryCenter })));
const MerchantProductVariantManager = lazy(() => import("../features/catalog/MerchantProductVariantManager").then(module => ({ default: module.MerchantProductVariantManager })));
const MerchantProductImportPanel = lazy(() => import("../features/catalog/MerchantProductImportPanel").then(module => ({ default: module.MerchantProductImportPanel })));

export type ProductEditorTab = "basic" | "specs" | "custom";

export interface StoreProductConsoleContext {
  store: MerchantStore; mode: ProductMode; setMode: (mode: ProductMode) => void; onChanged: () => Promise<void>; onVariantsChanged: () => Promise<void>;
  products: MarketApiProduct[]; filter: MerchantProductListStatus; setFilter: (filter: MerchantProductListStatus) => void;
  query: string; setQuery: (query: string) => void; counts: MerchantProductPage["counts"];
  loading: boolean; loadingMore: boolean; listError: string; continuationError: string; hasMore: boolean; nextCursor: string | null;
  loadMoreProducts: () => void; retryProducts: () => void; retryManufacturingProducts: () => void; refreshAfterImport: () => Promise<boolean>;
  startNew: () => void; startEdit: (product: MarketApiProduct) => void; startDuplicate: (product: MarketApiProduct) => void; startVariants: (product: MarketApiProduct) => void; saveAndOpenVariants: () => Promise<void>;
  saveDraftInPlace: () => Promise<boolean>;
  changeStatus: (product: MarketApiProduct, status: "draft" | "pending_review" | "archived" | "active") => Promise<void>;
  busy: boolean; uploading: boolean; notice: string; setNotice: (notice: string) => void;
  editing: MarketApiProduct | null; form: ProductForm; updateForm: <K extends keyof ProductForm>(key: K, value: ProductForm[K]) => void; setDisplayMode: (mode: ProductDisplayMode) => void; liveEditTier: LiveProductEditTier | null;
  nameVisualWidth: number; nameIssue: string | null; nameLegacyHint: string | null;
  setCategory: (selection: { categoryId: string; categoryName: string }) => void; setPolicy: (selection: MerchantProductPolicySelection) => void;
  onCategoryAuthorityChange: (ready: boolean) => void; commerceRules: CommerceRuleForm; setCommerceRules: (rules: CommerceRuleForm) => void;
  commerceIssue: string | null; publishIssues: string[]; saveProduct: (status: ProductForm["status"]) => Promise<void>; uploadCover: (file?: File) => Promise<void>;
  uploadGallery: (file?: File) => Promise<void>; setGallery: (gallery: string[]) => void; setCoverFromGallery: (url: string) => void;
  policySelection: MerchantProductPolicySelection; policyOptions: ReturnType<typeof useMerchantPolicyOptions>; variantProduct: MarketApiProduct | null;
}

const input = "h-10 w-full rounded-lg border border-slate-200 bg-white px-3 text-[14px] text-slate-900 outline-none focus:border-slate-400 focus:ring-2 focus:ring-slate-100";
const card = "rounded-xl border border-slate-200 bg-white p-5";
const secondary = "inline-flex h-10 items-center gap-2 rounded-lg border border-slate-200 bg-white px-4 text-[14px] font-medium text-slate-700 hover:bg-slate-50 disabled:cursor-not-allowed disabled:opacity-40";
const primary = "inline-flex h-10 items-center justify-center gap-2 rounded-lg bg-slate-900 px-4 text-[14px] font-semibold text-white hover:bg-slate-800 disabled:cursor-not-allowed disabled:opacity-40";
const loadingText = (text: string) => <p role="status" aria-live="polite" className="py-10 text-center text-[13px] text-slate-500">{text}</p>;

/** Label + optional clickable `?` InfoTip kept cleanly outside <label> so accessible names stay exact. */
function Field({ label, tip, children, wide, htmlFor }: { label: string; tip?: string; children: React.ReactNode; wide?: boolean; htmlFor?: string }) {
  const autoId = useId();
  const labelId = htmlFor ?? autoId;
  return (
    <div className={`flex flex-col gap-1.5 ${wide ? "sm:col-span-2" : ""}`}>
      <div className="flex items-center gap-1.5">
        {htmlFor ? (
          <label htmlFor={labelId} className="text-[13px] font-medium text-slate-700">{label}</label>
        ) : (
          <span className="text-[13px] font-medium text-slate-700">{label}</span>
        )}
        {tip && <InfoTip label={label} text={tip} />}
      </div>
      {children}
    </div>
  );
}

/** Minimalist 2-column APP marketplace card preview (strictly buyer-facing, zero factory craft jargon). */
function AppMarketCardPreview({ form, storeName, nameVisualWidth }: { form: ProductForm; storeName: string; nameVisualWidth: number }) {
  const overflow = nameVisualWidth > PRODUCT_NAME_MAX_WIDTH;
  const priceNumber = Number(form.price);
  const priceText = Number.isFinite(priceNumber) && priceNumber > 0 ? priceNumber.toLocaleString("zh-CN") : "0";
  return (
    <section className={card} aria-label="APP 市场卡片预览">
      <div className="mb-3 flex items-center justify-between gap-2">
        <div className="flex items-center gap-1.5">
          <h2 className="text-[15px] font-semibold text-slate-900">APP 市场卡片预览</h2>
          <InfoTip align="right" label="APP 市场卡片预览" text="实时预览买家在 APP 双列瀑布流中看到的卡片效果。名称超长会在单行处高亮提示；仅展示买家信息，不暴露工厂工艺。" />
        </div>
        {overflow && (
          <span className="rounded-md bg-rose-50 px-2 py-0.5 text-[11px] font-semibold text-rose-700 ring-1 ring-rose-200">
            名称超长
          </span>
        )}
      </div>
      <div className="flex justify-center rounded-lg border border-slate-100 bg-slate-50 p-3">
        <div className="w-[172px] overflow-hidden rounded-xl border border-slate-200 bg-white shadow-xs">
          <div className="relative aspect-square w-full bg-slate-100">
            {form.coverUrl ? (
              <CatalogImage src={form.coverUrl} alt={form.name || "商品预览"} className="h-full w-full object-cover" />
            ) : (
              <div className="flex h-full flex-col items-center justify-center gap-1 text-slate-400">
                <ImageIcon size={22} aria-hidden="true" />
                <span className="text-[10px]">待上传主图</span>
              </div>
            )}
            {form.customizable && (
              <span className="absolute left-2 top-2 rounded-md bg-slate-900/85 px-1.5 py-0.5 text-[10px] font-medium text-white">
                可定制
              </span>
            )}
          </div>
          <div className="space-y-1 p-2.5">
            <p
              className={`truncate text-[13px] font-semibold leading-5 ${
                overflow
                  ? "rounded bg-rose-50 px-1 text-rose-700 ring-1 ring-rose-300"
                  : "text-slate-900"
              }`}
              title={form.name || "商品名称预览"}
            >
              {form.name.trim() || "商品名称预览"}
            </p>
            <div className="flex items-baseline justify-between gap-2">
              <span className="text-[14px] font-bold tabular-nums text-slate-950">¥{priceText}</span>
              <span className="truncate text-[10px] text-slate-500">{storeName}</span>
            </div>
          </div>
        </div>
      </div>
    </section>
  );
}

/** Name/SKU search; the list reloads when the search is submitted or cleared. */
function ProductSearch({ query, onSearch }: { query: string; onSearch: (query: string) => void }) {
  const [text, setText] = useState(query);
  return <form role="search" onSubmit={event => { event.preventDefault(); onSearch(text.trim()); }} className="relative w-full max-w-sm">
    <Search size={16} aria-hidden="true" className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" />
    <input value={text} onChange={event => setText(event.target.value)} maxLength={80} aria-label="搜索商品名称或 SKU" placeholder="搜索商品名称或 SKU" className="h-10 w-full rounded-lg border border-slate-200 bg-white pl-8 pr-8 text-[14px] outline-none focus:border-slate-400 focus:ring-2 focus:ring-slate-100" />
    {(text || query) && <button type="button" aria-label="清除搜索" onClick={() => { setText(""); onSearch(""); }} className="absolute right-2 top-1/2 flex h-7 w-7 -translate-y-1/2 items-center justify-center rounded-md text-slate-400 hover:bg-slate-100 hover:text-slate-900"><X size={14} aria-hidden="true" /></button>}
  </form>;
}

/** Desktop management-console view of the store product manager; all state and mutations come from StoreProductManagerPage. */
export function StoreProductConsoleView({ ctx }: { ctx: StoreProductConsoleContext }) {
  const { mode, setMode, form, editing } = ctx;
  const [activeTab, setActiveTab] = useState<ProductEditorTab>("basic");
  const [confirmLiveAction, setConfirmLiveAction] = useState<{ product: MarketApiProduct; nextStatus: "draft" | "archived" } | null>(null);

  const templateDraft = useProductTemplateDraft(
    editing,
    mode === "form" && (activeTab === "specs" || activeTab === "custom"),
  );

  const openNewProduct = () => {
    setActiveTab("basic");
    ctx.startNew();
  };
  const openEditProduct = (product: MarketApiProduct) => {
    setActiveTab("basic");
    ctx.startEdit(product);
  };
  const openDuplicateProduct = (product: MarketApiProduct) => {
    setActiveTab("basic");
    ctx.startDuplicate(product);
  };

  const returnToEditor = mode === "variants" && editing !== null && editing.id === ctx.variantProduct?.id;
  const back = <button type="button" onClick={() => setMode(returnToEditor ? "form" : "list")} className="inline-flex items-center gap-1.5 text-[14px] font-medium text-slate-600 hover:text-slate-900"><ArrowLeft size={16} aria-hidden="true" />{returnToEditor ? "返回商品编辑" : "返回商品列表"}</button>;
  const notice = ctx.notice && <p role="status" aria-live="polite" className="fixed bottom-6 right-6 z-40 max-w-sm rounded-lg bg-slate-900 px-4 py-3 text-[14px] text-white shadow-lg">{ctx.notice}</p>;

  const submitCheckCard = (
    <section className={card} aria-label="提交商品">
      <div className="mb-3 flex items-center gap-1.5">
        <h2 className="text-[15px] font-semibold text-slate-900">提交检查</h2>
        <InfoTip align="right" label="提交检查" text="草稿可随时保存；提交平台审核通过后会在 APP 市场上架。在售商品仅调运费、交付周期、售后或 ±20% 内价格可免审即时生效。" />
      </div>
      {ctx.liveEditTier && (
        <div className={`mb-3 rounded-lg border px-3 py-2 text-[12px] leading-5 ${
          ctx.liveEditTier.tier === "exempt"
            ? "border-emerald-200 bg-emerald-50 text-emerald-900"
            : "border-indigo-200 bg-indigo-50 text-indigo-900"
        }`}>
          {ctx.liveEditTier.tier === "exempt" ? (
            <p><strong className="inline-flex items-center gap-1"><Zap size={13} aria-hidden="true" />免审即时生效：</strong>本次变更保存后立即生效，不中断售卖。</p>
          ) : (
            <p><strong>需平台复审：</strong>涉及 {ctx.liveEditTier.reasons.join("、")} 变更，审核期间原版本继续售卖。</p>
          )}
        </div>
      )}
      {ctx.publishIssues.length ? (
        <div className="rounded-lg bg-amber-50 px-3 py-2.5 text-[12px] leading-6 text-amber-800">
          提交审核前还需补充：
          <ul className="list-inside list-disc">{ctx.publishIssues.map(issue => <li key={issue}>{issue}</li>)}</ul>
        </div>
      ) : (
        <p className="rounded-lg bg-emerald-50 px-3 py-2 text-[12px] font-medium text-emerald-800">提交检查已通过</p>
      )}
      {ctx.nameIssue && <p role="alert" className="mt-3 rounded-lg bg-rose-50 px-3 py-2 text-[12px] font-medium text-rose-800">{ctx.nameIssue}</p>}
      {ctx.commerceIssue && <p role="alert" className="mt-3 rounded-lg bg-rose-50 px-3 py-2 text-[12px] font-medium text-rose-800">{ctx.commerceIssue}</p>}
      <div className="mt-4 grid gap-2">
        {ctx.liveEditTier?.tier === "exempt" && (
          <button
            type="button"
            disabled={ctx.busy || ctx.uploading || Boolean(ctx.nameIssue) || Boolean(ctx.commerceIssue) || !(Number(form.price) > 0)}
            onClick={() => void ctx.saveProduct("active")}
            className="inline-flex h-10 items-center justify-center gap-1.5 rounded-lg bg-slate-900 px-4 text-[14px] font-semibold text-white hover:bg-slate-800 disabled:cursor-not-allowed disabled:opacity-40"
          >
            <Zap size={15} aria-hidden="true" />
            {ctx.busy ? "正在生效..." : "免审立即生效"}
          </button>
        )}
        <button
          type="button"
          disabled={ctx.busy || ctx.uploading || Boolean(ctx.nameIssue) || Boolean(ctx.commerceIssue) || ctx.publishIssues.length > 0 || editing?.status === "pending_review"}
          onClick={() => void ctx.saveProduct("pending_review")}
          className={primary}
        >
          {ctx.busy ? "正在提交..." : editing?.status === "active" ? "提交修改复审" : editing?.status === "pending_review" ? "审核中" : "提交平台审核"}
        </button>
        <button
          type="button"
          disabled={ctx.busy || ctx.uploading || Boolean(ctx.nameIssue) || Boolean(ctx.commerceIssue) || !form.name.trim()}
          onClick={() => void ctx.saveProduct("draft")}
          className={`${secondary} justify-center`}
        >
          {ctx.busy ? "正在保存..." : editing?.status === "active" ? "下架并存草稿" : editing?.status === "pending_review" ? "撤回并存草稿" : "保存草稿"}
        </button>
      </div>
    </section>
  );

  if (mode === "list") return <div className="space-y-4">
    <div className="flex flex-wrap items-center justify-between gap-3">
      <ProductSearch query={ctx.query} onSearch={ctx.setQuery} />
      <div className="flex flex-wrap gap-2">
        <button type="button" className={secondary} onClick={() => { setMode("import"); ctx.setNotice(""); }}><Upload size={16} aria-hidden="true" />批量导入</button>
        <button type="button" className={secondary} onClick={() => { ctx.setFilter("all"); ctx.setQuery(""); setMode("manufacturing"); ctx.setNotice(""); }}><Factory size={16} aria-hidden="true" />店铺能力库</button>
        <button type="button" className={secondary} onClick={() => { setMode("inventory"); ctx.setNotice(""); }}><Boxes size={16} aria-hidden="true" />库存中心</button>
        <button type="button" className={primary} onClick={openNewProduct}><Plus size={16} aria-hidden="true" />新增商品</button>
      </div>
    </div>
    <div className="flex flex-wrap items-center gap-2">
      <div role="group" aria-label="商品状态筛选" className="flex w-fit flex-wrap gap-1 rounded-lg border border-slate-200 bg-white p-1">
        {PRODUCT_FILTERS.map(([value, label]) => {
          const count = ctx.counts?.[value];
          return (
            <button
              key={value}
              type="button"
              aria-pressed={ctx.filter === value}
              onClick={() => ctx.setFilter(value)}
              className={`h-8 rounded-md px-3 text-[13px] ${ctx.filter === value ? "bg-slate-900 font-semibold text-white" : "text-slate-600 hover:bg-slate-100"}`}
            >
              {label}{count !== undefined && <span className={`ml-1 tabular-nums ${ctx.filter === value ? "text-slate-300" : "text-slate-400"}`}>{count}</span>}
            </button>
          );
        })}
      </div>
      <InfoTip label="商品列表说明" text="列表仅展示当前店铺商品；提交审核通过后商品才会在 APP 市场展示。" />
    </div>
    {confirmLiveAction && (
      <div role="alertdialog" aria-label="确认在售商品变更" className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-amber-300 bg-amber-50 px-4 py-3 text-[13px] text-amber-950">
        <span>
          确认将正在售卖的商品「<strong>{confirmLiveAction.product.name}</strong>」{confirmLiveAction.nextStatus === "archived" ? "归档" : "下架为草稿"}吗？执行后该商品将立即从 APP 下架，重新上架需再次提交平台审核。
        </span>
        <div className="flex items-center gap-2">
          <button type="button" disabled={ctx.busy} onClick={() => setConfirmLiveAction(null)} className="h-8 rounded-lg border border-amber-300 bg-white px-3 text-xs font-semibold text-amber-900 hover:bg-amber-100">取消</button>
          <button type="button" disabled={ctx.busy} onClick={() => { const target = confirmLiveAction; setConfirmLiveAction(null); void ctx.changeStatus(target.product, target.nextStatus); }} className="h-8 rounded-lg bg-rose-600 px-3 text-xs font-semibold text-white hover:bg-rose-700 disabled:opacity-40">
            确认{confirmLiveAction.nextStatus === "archived" ? "归档" : "下架"}
          </button>
        </div>
      </div>
    )}
    <section aria-label="店铺商品列表" aria-busy={ctx.loading || ctx.loadingMore} className="overflow-hidden rounded-xl border border-slate-200 bg-white">
      {ctx.loading ? <div role="status" aria-live="polite" className="flex items-center justify-center gap-2 py-16 text-[14px] text-slate-500"><Loader2 size={18} className="animate-spin" aria-hidden="true" />正在读取店铺商品</div>
        : ctx.listError ? <div role="alert" className="px-6 py-12 text-center"><p className="text-[14px] text-rose-700">{ctx.listError}</p><button type="button" className={`${primary} mt-4`} onClick={ctx.retryProducts}>重试读取商品</button></div>
        : ctx.products.length === 0 ? <div className="px-6 py-16 text-center"><Package size={32} className="mx-auto mb-3 text-slate-300" aria-hidden="true" /><p className="text-[15px] font-semibold text-slate-700">{ctx.query ? `没有找到“${ctx.query}”` : "当前筛选下还没有商品"}</p><p className="mt-1 text-[13px] text-slate-500">{ctx.query ? "换个名称或 SKU 再试，或清除搜索。" : "点击右上角“新增商品”创建第一件商品。"}</p></div>
        : <div className="overflow-x-auto"><table className="w-full min-w-[880px] text-left text-[14px]">
          <thead className="bg-slate-50 text-[12px] font-semibold uppercase tracking-wide text-slate-500"><tr>
            <th scope="col" className="px-5 py-3">商品</th><th scope="col" className="px-4 py-3">分类</th><th scope="col" className="px-4 py-3 text-right">价格</th>
            <th scope="col" className="px-4 py-3 text-right">库存</th><th scope="col" className="px-4 py-3">状态</th><th scope="col" className="px-5 py-3 text-right">操作</th></tr></thead>
          <tbody className="divide-y divide-slate-100">{ctx.products.map(product => {
            const state = productStateMeta(product), issues = productPublishIssues(product), pendingChange = hasPendingChange(product), changeRejected = rejectedChangeReason(product), approvalNote = approvedReviewNote(product);
            const note = product.status === "rejected" && product.review_reason ? <span className="text-rose-700">驳回：{product.review_reason}</span> : pendingChange ? <span className="text-indigo-700">修改审核中，原版本继续在售</span> : changeRejected ? <span className="text-rose-700">修改未通过：{changeRejected}</span> : approvalNote ? <span className="text-slate-500">审核备注：{approvalNote}</span> : product.status !== "active" && issues.length ? <span className="text-amber-700">待完善：{issues.join("、")}</span> : null;
            const variants = product.variant_count, activeVariants = product.active_variant_count, stock = product.stock_total;
            const allPaused = typeof variants === "number" && variants > 0 && activeVariants === 0;
            return <tr key={product.id} className="align-middle hover:bg-slate-50/60">
              <td className="px-5 py-3"><div className="flex items-center gap-3">
                <div className="h-12 w-12 flex-shrink-0 overflow-hidden rounded-lg bg-slate-100">{product.cover_url ? <CatalogImage src={product.cover_url} alt="" className="h-full w-full object-cover" /> : <div className="flex h-full items-center justify-center"><ImageIcon size={18} className="text-slate-300" aria-hidden="true" /></div>}</div>
                <div className="min-w-0 max-w-sm"><p className="truncate font-semibold text-slate-900">{product.name}</p><p className="truncate text-[12px] text-slate-500">{product.sku || "无 SKU"}</p>{note && <p className="mt-0.5 line-clamp-2 text-[12px]">{note}</p>}</div></div></td>
              <td className="px-4 py-3 text-slate-600">{product.category}</td>
              <td className="px-4 py-3 text-right font-semibold tabular-nums text-slate-900">¥{Number(product.base_price).toLocaleString("zh-CN")}</td>
              <td className="px-4 py-3 text-right tabular-nums">{variants === undefined ? <span className="text-slate-400">—</span> : variants === 0 ? <span className="text-[13px] text-amber-700">未设置规格</span> : <><p className={`font-semibold ${stock === 0 ? "text-rose-700" : "text-slate-900"}`}>{stock ?? 0}</p><p className="text-[12px] text-slate-500">{variants} 个规格</p>{allPaused && <span className="mt-0.5 inline-flex rounded-md bg-amber-50 px-1.5 py-0.5 text-[10px] font-semibold text-amber-800 ring-1 ring-amber-200">全规格停售</span>}</>}</td>
              <td className="px-4 py-3"><span className={`inline-flex rounded-md px-2.5 py-1 text-[12px] font-semibold ${state.className}`}>{state.label}</span></td>
              <td className="px-5 py-3"><div className="flex justify-end gap-1.5">
                <button type="button" disabled={product.status === "suspended" || pendingChange} title={pendingChange ? "修改审核中，撤回后可重新编辑" : undefined} onClick={() => openEditProduct(product)} className="inline-flex h-8 items-center gap-1 rounded-md px-2.5 text-[13px] text-slate-700 hover:bg-slate-100 disabled:opacity-35"><Pencil size={14} aria-hidden="true" />编辑</button>
                <button type="button" onClick={() => ctx.startVariants(product)} className="inline-flex h-8 items-center gap-1 rounded-md px-2.5 text-[13px] text-slate-700 hover:bg-slate-100"><Boxes size={14} aria-hidden="true" />规格</button>
                <button type="button" onClick={() => openDuplicateProduct(product)} className="inline-flex h-8 items-center gap-1 rounded-md px-2.5 text-[13px] text-slate-600 hover:bg-slate-100"><Copy size={13} aria-hidden="true" />复制</button>
                {product.status === "suspended" ? <button type="button" disabled className="h-8 rounded-md px-2.5 text-[13px] text-rose-700 opacity-60">平台锁定</button>
                  : pendingChange ? <button type="button" disabled={ctx.busy} onClick={() => void ctx.changeStatus(product, "active")} className="h-8 rounded-md px-2.5 text-[13px] text-indigo-700 hover:bg-indigo-50 disabled:opacity-40">撤回修改</button>
                  : product.status === "active" ? <button type="button" disabled={ctx.busy} onClick={() => setConfirmLiveAction({ product, nextStatus: "draft" })} className="h-8 rounded-md px-2.5 text-[13px] text-amber-700 hover:bg-amber-50 disabled:opacity-40">下架</button>
                  : product.status === "pending_review" ? <button type="button" disabled={ctx.busy} onClick={() => void ctx.changeStatus(product, "draft")} className="h-8 rounded-md px-2.5 text-[13px] text-indigo-700 hover:bg-indigo-50 disabled:opacity-40">撤回审核</button>
                  : <button type="button" disabled={ctx.busy || issues.length > 0} onClick={() => void ctx.changeStatus(product, "pending_review")} className="h-8 rounded-md px-2.5 text-[13px] text-emerald-700 hover:bg-emerald-50 disabled:cursor-not-allowed disabled:opacity-35">提交审核</button>}
                <button type="button" disabled={ctx.busy || product.status === "archived" || product.status === "suspended"} onClick={() => { if (product.status === "active") setConfirmLiveAction({ product, nextStatus: "archived" }); else void ctx.changeStatus(product, "archived"); }} className="inline-flex h-8 items-center gap-1 rounded-md px-2.5 text-[13px] text-slate-500 hover:bg-slate-100 disabled:opacity-35"><Archive size={14} aria-hidden="true" />归档</button>
              </div></td>
            </tr>;
          })}</tbody></table></div>}
      {!ctx.loading && !ctx.listError && ctx.products.length > 0 && (ctx.hasMore || ctx.loadingMore || ctx.continuationError) && (
        <div className="flex flex-wrap items-center justify-between gap-3 border-t border-slate-100 px-5 py-3">
          <p role="status" aria-live="polite" aria-atomic="true" className="text-[13px] text-slate-500">
            {ctx.loadingMore ? "正在加载下一页" : `已加载 ${ctx.products.length} 件商品`}
          </p>
          {ctx.continuationError ? (
            <div role="alert" className="flex items-center gap-3 text-[13px] text-rose-700">
              <span>{ctx.continuationError}</span>
              <button type="button" className={secondary} onClick={ctx.loadMoreProducts}>重试加载下一页</button>
            </div>
          ) : (
            <button type="button" disabled={ctx.loadingMore} className={secondary} onClick={ctx.loadMoreProducts}>
              {ctx.loadingMore ? "正在加载更多商品..." : "加载更多商品"}
            </button>
          )}
        </div>
      )}
    </section>
    {notice}
  </div>;

  if (mode === "form") {
    const productPhotos = [...new Set([form.coverUrl, ...form.gallery].filter(Boolean))];
    return (
      <div className="space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          {back}
          <p className="text-[13px] text-slate-500">{editing ? `编辑：${editing.name}` : "新增商品"} · {ctx.store.name}</p>
        </div>

        {/* Unified 3-Tab Switcher (zero 3-way bounce, crisp rounded-rect tabs) */}
        <div role="tablist" aria-label="商品编辑分区" className="flex flex-wrap gap-1.5 rounded-xl border border-slate-200 bg-white p-1.5">
          {([
            ["basic", "① 基本信息与详情", Package],
            ["specs", "② 规格与买家选项", Sliders],
            ["custom", "③ AI 边界、安全区与定价", ShieldCheck],
          ] as const).map(([id, label, Icon]) => {
            const active = activeTab === id;
            return (
              <button
                key={id}
                type="button"
                role="tab"
                aria-selected={active}
                onClick={() => setActiveTab(id)}
                className={`inline-flex h-9 items-center gap-2 rounded-lg px-3.5 text-[13px] font-semibold transition-colors ${
                  active
                    ? "bg-slate-900 text-white"
                    : "text-slate-600 hover:bg-slate-100 hover:text-slate-900"
                }`}
              >
                <Icon size={15} aria-hidden="true" />
                <span>{label}</span>
              </button>
            );
          })}
        </div>

        {editing?.status === "rejected" && editing.review_reason && (
          <p role="note" className="rounded-lg border border-rose-200 bg-rose-50 px-4 py-3 text-[13px] text-rose-800">上次驳回原因：{editing.review_reason}</p>
        )}
        {editing?.status === "pending_review" && (
          <p role="note" className="rounded-lg border border-indigo-200 bg-indigo-50 px-4 py-3 text-[13px] text-indigo-800">商品正在审核。若要修改内容，请先点击“撤回并存草稿”。</p>
        )}

        {/* TAB 1: 基本信息与详情 (给买家看) */}
        {activeTab === "basic" && (
          <div role="tabpanel" aria-label="基本信息与详情" className="grid gap-5 lg:grid-cols-[minmax(0,1fr)_340px]">
            <div className="space-y-5">
              <section className={card} aria-labelledby="product-basic-title">
                <div className="mb-4 flex items-center gap-1.5">
                  <h2 id="product-basic-title" className="text-[16px] font-semibold text-slate-900">基本信息</h2>
                  <InfoTip label="基本信息" text="此页信息面向 APP 买家展示，包含名称、价格、分类、展示方式、运费交付与商品描述。" />
                </div>
                <div className="grid gap-4 sm:grid-cols-2">
                  <div className="flex flex-col gap-1.5 sm:col-span-2">
                    <div className="flex items-center justify-between gap-2">
                      <div className="flex items-center gap-1.5">
                        <label htmlFor="store-product-name-input" className="text-[13px] font-medium text-slate-700">商品名称 *</label>
                        <InfoTip label="商品名称" text={`支持 ${PRODUCT_NAME_MIN_WIDTH}–${PRODUCT_NAME_MAX_WIDTH} 个字（2 个英文或数字计 1 字），简洁易读更适合 APP 市场双列展示。`} />
                      </div>
                      <span aria-live="polite" className={`text-[12px] font-medium tabular-nums ${ctx.nameIssue ? "text-rose-700" : "text-slate-500"}`}>
                        {ctx.nameVisualWidth}/{PRODUCT_NAME_MAX_WIDTH} 字
                      </span>
                    </div>
                    <input
                      id="store-product-name-input"
                      className={input}
                      value={form.name}
                      aria-invalid={Boolean(ctx.nameIssue)}
                      onChange={event => ctx.updateForm("name", event.target.value)}
                      placeholder={`例如：弧光解构短袖（${PRODUCT_NAME_MIN_WIDTH}–${PRODUCT_NAME_MAX_WIDTH} 字）`}
                    />
                    {ctx.nameIssue && <p role="alert" className="text-[12px] font-medium text-rose-700">{ctx.nameIssue}</p>}
                    {!ctx.nameIssue && ctx.nameLegacyHint && <p className="text-[12px] text-amber-700">{ctx.nameLegacyHint}</p>}
                  </div>

                  <Field label="商品编码" htmlFor="store-product-sku-input" tip="可留空，保存时系统自动生成内部编码。">
                    <input id="store-product-sku-input" className={input} value={form.sku} onChange={event => ctx.updateForm("sku", event.target.value)} placeholder="选填" />
                  </Field>
                  <Field label="价格（元）*" htmlFor="store-product-price-input" tip="商品基础起售价；若在「② 规格与买家选项」中设置了不同规格价格，买家端以所选规格价为准。">
                    <input id="store-product-price-input" className={input} value={form.price} onChange={event => ctx.updateForm("price", event.target.value)} inputMode="decimal" placeholder="0.00" />
                  </Field>

                  <div className="sm:col-span-2">
                    <Suspense fallback={loadingText("正在准备平台商品分类")}>
                      <MerchantProductCategoryField categoryId={form.categoryId} categoryName={form.category} disabled={ctx.busy} onAuthorityChange={ctx.onCategoryAuthorityChange} onChange={ctx.setCategory} />
                    </Suspense>
                  </div>

                  <ProductDisplayModeField value={form.displayMode} disabled={ctx.busy || ctx.uploading} onChange={ctx.setDisplayMode} />

                  <Field label="购买方式" htmlFor="store-product-customizable-select" tip="选择「支持定制」后，可在「③ AI 边界、安全区与定价」中配置工艺边界、安全框和定制计价。">
                    <select id="store-product-customizable-select" className={input} value={form.customizable ? "custom" : "direct"} onChange={event => ctx.updateForm("customizable", event.target.value === "custom")}>
                      <option value="custom">支持定制</option>
                      <option value="direct">仅直接购买</option>
                    </select>
                  </Field>
                  <Field label="运费（元）" htmlFor="store-product-shipping-input" tip="在售商品调整运费免审即时生效。">
                    <input id="store-product-shipping-input" className={input} value={form.shippingFee} onChange={event => ctx.updateForm("shippingFee", event.target.value)} inputMode="decimal" placeholder="0" />
                  </Field>
                  <Field label="最短交付天数" htmlFor="store-product-min-days-input" tip="免审即时生效。">
                    <input id="store-product-min-days-input" className={input} value={form.deliveryMinDays} onChange={event => ctx.updateForm("deliveryMinDays", event.target.value)} inputMode="numeric" placeholder="7" />
                  </Field>
                  <Field label="最长交付天数" htmlFor="store-product-max-days-input" tip="免审即时生效。">
                    <input id="store-product-max-days-input" className={input} value={form.deliveryMaxDays} onChange={event => ctx.updateForm("deliveryMaxDays", event.target.value)} inputMode="numeric" placeholder="14" />
                  </Field>

                  <Field label="材质参数（展示用）" htmlFor="store-product-material-input" tip="展示在 APP 商品详情页「商品信息」；如需让买家选不同材质，请在「② 规格与买家选项」配置。">
                    <input id="store-product-material-input" className={input} value={form.material} onChange={event => ctx.updateForm("material", event.target.value)} placeholder="例如：3层压胶防水面料 / 925纯银" />
                  </Field>
                  <Field label="尺码 / 规格参考（展示用）" htmlFor="store-product-size-input" tip="仅展示在 APP 详情页参数栏，不会自动生成可选规格；实际可买规格与库存请在「② 规格与买家选项」配置。">
                    <input id="store-product-size-input" className={input} value={form.size} onChange={event => ctx.updateForm("size", event.target.value)} placeholder="例如：成人中性款 S-XL，详细尺码见描述" />
                  </Field>
                  <Field label="商品描述" htmlFor="store-product-desc-input" wide tip="展示在 APP 商品详情页标题下方，建议写清发货包含物（如：仅含保护壳，不含耳机本体）。">
                    <textarea id="store-product-desc-input" className={`${input} h-28 resize-y py-2`} value={form.description} onChange={event => ctx.updateForm("description", event.target.value)} placeholder="介绍材质、版型、发货包含物及可定制部分" />
                  </Field>
                  <Field label="售后说明摘要" htmlFor="store-product-aftersales-input" wide tip="免审即时生效，展示在 APP 商品详情页服务承诺中。">
                    <input id="store-product-aftersales-input" className={input} value={form.afterSalesSummary} onChange={event => ctx.updateForm("afterSalesSummary", event.target.value)} maxLength={200} placeholder="质量问题可申请售后复核" />
                  </Field>
                </div>
              </section>

              <Suspense fallback={loadingText("正在准备品牌与授权表单")}>
                <MerchantProductPolicySection selection={ctx.policySelection} options={ctx.policyOptions} onChange={ctx.setPolicy} />
              </Suspense>
            </div>

            <aside className="space-y-4 lg:sticky lg:top-[96px] lg:self-start">
              <section className={card} aria-labelledby="product-image-title">
                <div className="mb-3 flex items-center gap-1.5">
                  <h2 id="product-image-title" className="text-[15px] font-semibold text-slate-900">商品主图 *</h2>
                  <InfoTip align="right" label="商品主图" text="支持 JPG / PNG / WebP，最大 6 MB。展示在 APP 详情页主图轮播；支持定制的商品建议在图集中保留纯色无图案素坯实拍图供 AI 创作使用。" />
                </div>
                {form.coverUrl ? (
                  <img src={form.coverUrl} alt="商品主图预览" className="mb-3 h-48 w-full rounded-lg bg-slate-50 object-contain ring-1 ring-slate-200" />
                ) : (
                  <div className="mb-3 flex h-36 w-full flex-col items-center justify-center gap-2 rounded-lg border border-dashed border-slate-300 bg-slate-50 text-[13px] text-slate-500">
                    <ImageIcon size={26} className="text-slate-300" aria-hidden="true" />
                    暂无主图
                  </div>
                )}
                <label className={`${primary} w-full cursor-pointer`}>
                  <Upload size={16} aria-hidden="true" />
                  {ctx.uploading ? "正在上传..." : "上传图片"}
                  <input type="file" accept="image/jpeg,image/png,image/webp" disabled={ctx.uploading} className="hidden" onChange={event => { void ctx.uploadCover(event.target.files?.[0]); event.currentTarget.value = ""; }} />
                </label>
                <div className="mt-3">
                  <ProductGalleryField gallery={form.gallery} coverUrl={form.coverUrl} uploading={ctx.uploading} onUpload={file => void ctx.uploadGallery(file)} onChange={ctx.setGallery} onSetCover={ctx.setCoverFromGallery} />
                </div>
              </section>

              <AppMarketCardPreview form={form} storeName={ctx.store.name} nameVisualWidth={ctx.nameVisualWidth} />

              {submitCheckCard}
            </aside>
          </div>
        )}

        {/* TAB 2: 规格与买家选项 (全后台唯一给买家选的入口) */}
        {activeTab === "specs" && (
          <div role="tabpanel" aria-label="规格与买家选项" className="space-y-5">
            {editing ? (
              <>
                <Suspense fallback={loadingText("正在准备规格与库存")}>
                  <MerchantProductVariantManager product={editing} onChanged={ctx.onVariantsChanged} />
                </Suspense>
                <BuyerCustomOptionsInlinePanel
                  draft={templateDraft}
                  disabled={ctx.busy || editing.status === "suspended"}
                />
              </>
            ) : (
              <section className={`${card} flex flex-wrap items-center justify-between gap-4 py-8`}>
                <div className="space-y-1">
                  <h2 className="text-[15px] font-semibold text-slate-900">保存草稿后即可配置规格与买家选项</h2>
                  <p className="text-[13px] text-slate-500">请先在「① 基本信息与详情」填写商品名称，保存为草稿后将立即在当前页展开规格表与买家定制选项。</p>
                </div>
                <button
                  type="button"
                  disabled={ctx.busy || ctx.uploading || !form.name.trim() || Boolean(ctx.nameIssue) || Boolean(ctx.commerceIssue)}
                  onClick={() => void ctx.saveDraftInPlace()}
                  className={primary}
                >
                  <Save size={15} aria-hidden="true" />
                  {ctx.busy ? "正在保存草稿..." : "保存草稿并开启规格配置"}
                </button>
              </section>
            )}
          </div>
        )}

        {/* TAB 3: AI 边界、安全区与定价 (给 AI 和工厂看，默认买家不可见) */}
        {activeTab === "custom" && (
          <div role="tabpanel" aria-label="AI 边界、安全区与定价" className="grid gap-5 lg:grid-cols-[minmax(0,1fr)_320px]">
            <div className="space-y-5">
              {editing ? (
                <ProductTemplateInlinePanel
                  product={editing}
                  photos={productPhotos}
                  draft={templateDraft}
                  onOpenCapabilities={() => { ctx.setFilter("all"); ctx.setQuery(""); setMode("manufacturing"); }}
                  disabled={ctx.busy || editing.status === "suspended"}
                />
              ) : (
                <section className={`${card} flex flex-wrap items-center justify-between gap-4 py-6`}>
                  <div className="space-y-1">
                    <h2 className="text-[15px] font-semibold text-slate-900">保存草稿后即可配置 AI 生产边界与安全区</h2>
                    <p className="text-[13px] text-slate-500">下方「定制购买计价」可直接填写；点击右侧按钮保存草稿后将立即展开工艺边界与安全区配置。</p>
                  </div>
                  <button
                    type="button"
                    disabled={ctx.busy || ctx.uploading || !form.name.trim() || Boolean(ctx.nameIssue) || Boolean(ctx.commerceIssue)}
                    onClick={() => void ctx.saveDraftInPlace()}
                    className={primary}
                  >
                    <Save size={15} aria-hidden="true" />
                    {ctx.busy ? "正在保存草稿..." : "保存草稿并开启 AI 边界配置"}
                  </button>
                </section>
              )}

              <section className={card} aria-labelledby="product-pricing-rules-title">
                <h2 id="product-pricing-rules-title" className="mb-2 text-[15px] font-semibold text-slate-900">定制价格配置</h2>
                <MerchantCommerceRulesFields
                  value={ctx.commerceRules}
                  disabled={ctx.busy || ctx.uploading}
                  onChange={ctx.setCommerceRules}
                  availableCrafts={templateDraft.allowedProcesses}
                />
              </section>
            </div>

            <aside className="space-y-4 lg:sticky lg:top-[96px] lg:self-start">
              {submitCheckCard}
            </aside>
          </div>
        )}

        {notice}
      </div>
    );
  }

  const titles: Record<Exclude<ProductMode, "list" | "form">, string> = { import: "批量导入", variants: "规格与库存", manufacturing: "店铺能力库", inventory: "库存中心" };
  return <div className="space-y-4">
    <div className="flex flex-wrap items-center justify-between gap-3">{back}<p className="text-[13px] text-slate-500">{titles[mode]}{mode === "variants" && ctx.variantProduct ? ` · ${ctx.variantProduct.name}` : ""}</p></div>
    <div className={card}>
      {mode === "variants" && ctx.variantProduct && <Suspense fallback={loadingText("正在准备规格与库存")}><MerchantProductVariantManager product={ctx.variantProduct} onChanged={ctx.onVariantsChanged} /></Suspense>}
      {mode === "import" && <Suspense fallback={loadingText("正在准备批量导入与任务记录")}><MerchantProductImportPanel storeName={ctx.store.name} onImported={ctx.refreshAfterImport} /></Suspense>}
      {mode === "manufacturing" && <Suspense fallback={loadingText("正在准备店铺能力库")}><MerchantManufacturingPanel products={ctx.products} hasMoreProducts={ctx.hasMore} productsBusy={ctx.loading || ctx.loadingMore} productsError={ctx.listError || ctx.continuationError} onLoadMoreProducts={ctx.loadMoreProducts} onRetryProducts={ctx.retryManufacturingProducts} /></Suspense>}
      {mode === "inventory" && <Suspense fallback={loadingText("正在准备库存中心")}><MerchantInventoryCenter /></Suspense>}
    </div>
    {notice}
  </div>;
}
