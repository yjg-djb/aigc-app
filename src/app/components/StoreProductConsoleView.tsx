import { CatalogImage } from "./CatalogImage";
import { lazy, Suspense, useState } from "react";
import { ProductGalleryField } from "../features/merchant/ProductGalleryField";
import { PRODUCT_NAME_MAX_WIDTH, PRODUCT_NAME_MIN_WIDTH, type ProductDisplayMode } from "../features/merchant/appInputLimits";
import { ProductDisplayModeField } from "../features/merchant/ProductDisplayModeField";
import { Archive, ArrowLeft, Boxes, Copy, Factory, Image as ImageIcon, Loader2, Package, Pencil, Plus, Search, Upload, X, Zap } from "lucide-react";
import type { MarketApiProduct, MerchantProductListStatus, MerchantProductPage } from "../features/catalog/types";
import type { MerchantProductPolicySelection } from "../features/catalog/merchantProductPolicy";
import type { CommerceRuleForm } from "../features/catalog/merchantCommerceRules";
import type { useMerchantPolicyOptions } from "../features/catalog/useMerchantPolicyOptions";
import type { MerchantStore } from "../features/merchant/types";
import { MerchantCommerceRulesFields } from "../features/catalog/MerchantCommerceRulesFields";
import { PRODUCT_FILTERS, approvedReviewNote, hasPendingChange, productPublishIssues, productStateMeta, rejectedChangeReason, type LiveProductEditTier, type ProductForm, type ProductMode } from "./StoreProductManagerPage";

const MerchantProductPolicySection = lazy(() => import("../features/catalog/MerchantProductPolicySection").then(module => ({ default: module.MerchantProductPolicySection })));
const MerchantProductCategoryField = lazy(() => import("../features/catalog/MerchantProductCategoryField").then(module => ({ default: module.MerchantProductCategoryField })));
const MerchantManufacturingPanel = lazy(() => import("../features/merchant/MerchantManufacturingPanel").then(module => ({ default: module.MerchantManufacturingPanel })));
const MerchantInventoryCenter = lazy(() => import("../features/merchant/MerchantInventoryCenter").then(module => ({ default: module.MerchantInventoryCenter })));
const MerchantProductVariantManager = lazy(() => import("../features/catalog/MerchantProductVariantManager").then(module => ({ default: module.MerchantProductVariantManager })));
const MerchantProductImportPanel = lazy(() => import("../features/catalog/MerchantProductImportPanel").then(module => ({ default: module.MerchantProductImportPanel })));

export interface StoreProductConsoleContext {
  store: MerchantStore; mode: ProductMode; setMode: (mode: ProductMode) => void; onChanged: () => Promise<void>; onVariantsChanged: () => Promise<void>;
  products: MarketApiProduct[]; filter: MerchantProductListStatus; setFilter: (filter: MerchantProductListStatus) => void;
  query: string; setQuery: (query: string) => void; counts: MerchantProductPage["counts"];
  loading: boolean; loadingMore: boolean; listError: string; continuationError: string; hasMore: boolean; nextCursor: string | null;
  loadMoreProducts: () => void; retryProducts: () => void; retryManufacturingProducts: () => void; refreshAfterImport: () => Promise<boolean>;
  startNew: () => void; startEdit: (product: MarketApiProduct) => void; startDuplicate: (product: MarketApiProduct) => void; startVariants: (product: MarketApiProduct) => void; saveAndOpenVariants: () => Promise<void>;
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

function Field({ label, hint, children, wide }: { label: string; hint?: string; children: React.ReactNode; wide?: boolean }) {
  return <label className={`flex flex-col gap-1.5 ${wide ? "sm:col-span-2" : ""}`}><span className="text-[13px] font-medium text-slate-700">{label}</span>{children}{hint && <span className="text-[12px] text-slate-500">{hint}</span>}</label>;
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
  const [confirmLiveAction, setConfirmLiveAction] = useState<{ product: MarketApiProduct; nextStatus: "draft" | "archived" } | null>(null);
  const returnToEditor = mode === "variants" && editing !== null && editing.id === ctx.variantProduct?.id;
  const back = <button type="button" onClick={() => setMode(returnToEditor ? "form" : "list")} className="inline-flex items-center gap-1.5 text-[14px] font-medium text-slate-600 hover:text-slate-900"><ArrowLeft size={16} aria-hidden="true" />{returnToEditor ? "返回商品编辑" : "返回商品列表"}</button>;
  const notice = ctx.notice && <p role="status" aria-live="polite" className="fixed bottom-6 right-6 z-40 max-w-sm rounded-lg bg-slate-900 px-4 py-3 text-[14px] text-white shadow-lg">{ctx.notice}</p>;

  if (mode === "list") return <div className="space-y-4">
    <div className="flex flex-wrap items-center justify-between gap-3">
      <ProductSearch query={ctx.query} onSearch={ctx.setQuery} />
      <div className="flex flex-wrap gap-2">
        <button type="button" className={secondary} onClick={() => { setMode("import"); ctx.setNotice(""); }}><Upload size={16} aria-hidden="true" />批量导入</button>
        <button type="button" className={secondary} onClick={() => { ctx.setFilter("all"); ctx.setQuery(""); setMode("manufacturing"); ctx.setNotice(""); }}><Factory size={16} aria-hidden="true" />制造配置</button>
        <button type="button" className={secondary} onClick={() => { setMode("inventory"); ctx.setNotice(""); }}><Boxes size={16} aria-hidden="true" />库存中心</button>
        <button type="button" className={primary} onClick={ctx.startNew}><Plus size={16} aria-hidden="true" />新增商品</button>
      </div>
    </div>
    <div role="group" aria-label="商品状态筛选" className="flex w-fit flex-wrap gap-1 rounded-lg border border-slate-200 bg-white p-1">
      {PRODUCT_FILTERS.map(([value, label]) => { const count = ctx.counts?.[value]; return <button key={value} type="button" aria-pressed={ctx.filter === value} onClick={() => ctx.setFilter(value)}
        className={`h-8 rounded-md px-3 text-[13px] ${ctx.filter === value ? "bg-slate-900 font-semibold text-white" : "text-slate-600 hover:bg-slate-100"}`}>{label}{count !== undefined && <span className={`ml-1 tabular-nums ${ctx.filter === value ? "text-slate-300" : "text-slate-400"}`}>{count}</span>}</button>; })}
    </div>
    <p className="text-[13px] text-slate-500">商品提交后由平台审核，审核通过才会在 APP 市场展示。列表只包含当前店铺的商品。</p>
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
            // Only a note that says something is shown, under the product name.
            const note = product.status === "rejected" && product.review_reason ? <span className="text-rose-700">驳回：{product.review_reason}</span> : pendingChange ? <span className="text-indigo-700">修改审核中，原版本继续在售</span> : changeRejected ? <span className="text-rose-700">修改未通过：{changeRejected}</span> : approvalNote ? <span className="text-slate-500">审核备注：{approvalNote}</span> : product.status !== "active" && issues.length ? <span className="text-amber-700">待完善：{issues.join("、")}</span> : null;
            const variants = product.variant_count, activeVariants = product.active_variant_count, stock = product.stock_total;
            const allPaused = typeof variants === "number" && variants > 0 && activeVariants === 0;
            return <tr key={product.id} className="align-middle hover:bg-slate-50/60">
              <td className="px-5 py-3"><div className="flex items-center gap-3">
                <div className="h-12 w-12 flex-shrink-0 overflow-hidden rounded-lg bg-slate-100">{product.cover_url ? <CatalogImage src={product.cover_url} alt="" className="h-full w-full object-cover" /> : <div className="flex h-full items-center justify-center"><ImageIcon size={18} className="text-slate-300" aria-hidden="true" /></div>}</div>
                <div className="min-w-0 max-w-sm"><p className="truncate font-semibold text-slate-900">{product.name}</p><p className="truncate text-[12px] text-slate-500">{product.sku || "无 SKU"}</p>{note && <p className="mt-0.5 line-clamp-2 text-[12px]">{note}</p>}</div></div></td>
              <td className="px-4 py-3 text-slate-600">{product.category}</td>
              <td className="px-4 py-3 text-right font-semibold tabular-nums text-slate-900">¥{Number(product.base_price).toLocaleString("zh-CN")}</td>
              <td className="px-4 py-3 text-right tabular-nums">{variants === undefined ? <span className="text-slate-400">—</span> : variants === 0 ? <span className="text-[13px] text-amber-700">未设置规格</span> : <><p className={`font-semibold ${stock === 0 ? "text-rose-700" : "text-slate-900"}`}>{stock ?? 0}</p><p className="text-[12px] text-slate-500">{variants} 个规格</p>{allPaused && <span className="mt-0.5 inline-flex rounded bg-amber-50 px-1.5 py-0.5 text-[10px] font-semibold text-amber-800 ring-1 ring-amber-200">全规格停售</span>}</>}</td>
              <td className="px-4 py-3"><span className={`inline-flex rounded-full px-2.5 py-1 text-[12px] font-semibold ${state.className}`}>{state.label}</span></td>
              <td className="px-5 py-3"><div className="flex justify-end gap-1.5">
                <button type="button" disabled={product.status === "suspended" || pendingChange} title={pendingChange ? "修改审核中，撤回后可重新编辑" : undefined} onClick={() => ctx.startEdit(product)} className="inline-flex h-8 items-center gap-1 rounded-md px-2.5 text-[13px] text-slate-700 hover:bg-slate-100 disabled:opacity-35"><Pencil size={14} aria-hidden="true" />编辑</button>
                <button type="button" onClick={() => ctx.startVariants(product)} className="inline-flex h-8 items-center gap-1 rounded-md px-2.5 text-[13px] text-slate-700 hover:bg-slate-100"><Boxes size={14} aria-hidden="true" />规格</button>
                <button type="button" onClick={() => ctx.startDuplicate(product)} className="inline-flex h-8 items-center gap-1 rounded-md px-2.5 text-[13px] text-slate-600 hover:bg-slate-100"><Copy size={13} aria-hidden="true" />复制</button>
                {product.status === "suspended" ? <button type="button" disabled className="h-8 rounded-md px-2.5 text-[13px] text-rose-700 opacity-60">平台锁定</button>
                  : pendingChange ? <button type="button" disabled={ctx.busy} onClick={() => void ctx.changeStatus(product, "active")} className="h-8 rounded-md px-2.5 text-[13px] text-indigo-700 hover:bg-indigo-50 disabled:opacity-40">撤回修改</button>
                  : product.status === "active" ? <button type="button" disabled={ctx.busy} onClick={() => setConfirmLiveAction({ product, nextStatus: "draft" })} className="h-8 rounded-md px-2.5 text-[13px] text-amber-700 hover:bg-amber-50 disabled:opacity-40">下架</button>
                  : product.status === "pending_review" ? <button type="button" disabled={ctx.busy} onClick={() => void ctx.changeStatus(product, "draft")} className="h-8 rounded-md px-2.5 text-[13px] text-indigo-700 hover:bg-indigo-50 disabled:opacity-40">撤回审核</button>
                  : <button type="button" disabled={ctx.busy || issues.length > 0} onClick={() => void ctx.changeStatus(product, "pending_review")} className="h-8 rounded-md px-2.5 text-[13px] text-emerald-700 hover:bg-emerald-50 disabled:cursor-not-allowed disabled:opacity-35">提交审核</button>}
                <button type="button" disabled={ctx.busy || product.status === "archived" || product.status === "suspended"} onClick={() => { if (product.status === "active") setConfirmLiveAction({ product, nextStatus: "archived" }); else void ctx.changeStatus(product, "archived"); }} className="inline-flex h-8 items-center gap-1 rounded-md px-2.5 text-[13px] text-slate-500 hover:bg-slate-100 disabled:opacity-35"><Archive size={14} aria-hidden="true" />归档</button>
              </div></td>
            </tr>;
          })}</tbody></table></div>}
      {!ctx.loading && !ctx.listError && ctx.products.length > 0 && <div className="flex flex-wrap items-center justify-between gap-3 border-t border-slate-100 px-5 py-3">
        <p role="status" aria-live="polite" aria-atomic="true" className="text-[13px] text-slate-500">{ctx.loadingMore ? "正在加载下一页" : ctx.hasMore ? `已加载 ${ctx.products.length} 件商品，可继续加载` : `已加载全部 ${ctx.products.length} 件商品`}</p>
        {ctx.continuationError ? <div role="alert" className="flex items-center gap-3 text-[13px] text-rose-700"><span>{ctx.continuationError}</span><button type="button" className={secondary} onClick={ctx.loadMoreProducts}>重试加载下一页</button></div>
          : ctx.hasMore && <button type="button" disabled={ctx.loadingMore} className={secondary} onClick={ctx.loadMoreProducts}>{ctx.loadingMore ? "正在加载更多商品..." : "加载更多商品"}</button>}
      </div>}
    </section>
    {notice}
  </div>;

  if (mode === "form") return <div className="space-y-4">
    <div className="flex flex-wrap items-center justify-between gap-3">{back}<p className="text-[13px] text-slate-500">{editing ? `编辑：${editing.name}` : "新增商品"} · {ctx.store.name}</p></div>
    {editing?.status === "rejected" && editing.review_reason && <p role="note" className="rounded-lg border border-rose-200 bg-rose-50 px-4 py-3 text-[14px] text-rose-800">上次驳回原因：{editing.review_reason}</p>}
    {editing?.status === "pending_review" && <p role="note" className="rounded-lg border border-indigo-200 bg-indigo-50 px-4 py-3 text-[14px] text-indigo-800">商品正在审核。若要修改内容，请先撤回为草稿；当前表单的修改会在点击“撤回并存草稿”时保存。</p>}
    <div className="grid gap-5 lg:grid-cols-[minmax(0,1fr)_340px]">
      <div className="space-y-5">
        <section className={card} aria-labelledby="product-basic-title">
          <h2 id="product-basic-title" className="mb-4 text-[16px] font-semibold text-slate-900">基本信息</h2>
          <div className="grid gap-4 sm:grid-cols-2">
            <div className="flex flex-col gap-1.5 sm:col-span-2">
              <div className="flex items-center justify-between gap-2">
                <label htmlFor="store-product-name-input" className="text-[13px] font-medium text-slate-700">商品名称 *</label>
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
              {ctx.nameIssue ? (
                <p role="alert" className="text-[12px] text-rose-700">{ctx.nameIssue}</p>
              ) : ctx.nameLegacyHint ? (
                <p className="text-[12px] text-amber-700">{ctx.nameLegacyHint}</p>
              ) : (
                <span className="text-[12px] text-slate-500">支持 {PRODUCT_NAME_MIN_WIDTH}–{PRODUCT_NAME_MAX_WIDTH} 个字（2 个英文或数字计 1 字），简洁易读更适合 APP 首页与市场展示</span>
              )}
            </div>
            <Field label="商品编码" hint="可留空，保存时自动生成"><input className={input} value={form.sku} onChange={event => ctx.updateForm("sku", event.target.value)} placeholder="选填" /></Field>
            <Field label="价格（元）*"><input className={input} value={form.price} onChange={event => ctx.updateForm("price", event.target.value)} inputMode="decimal" placeholder="0.00" /></Field>
            <div className="sm:col-span-2"><Suspense fallback={loadingText("正在准备平台商品分类")}><MerchantProductCategoryField categoryId={form.categoryId} categoryName={form.category} disabled={ctx.busy} onAuthorityChange={ctx.onCategoryAuthorityChange} onChange={ctx.setCategory} /></Suspense></div>
            <ProductDisplayModeField value={form.displayMode} disabled={ctx.busy || ctx.uploading} onChange={ctx.setDisplayMode} />
            <Field label="材质参数（展示用）" hint="展示在 APP 商品详情页「商品信息」；如需让买家选不同材质/颜色，请在下方「规格与库存」设置"><input className={input} value={form.material} onChange={event => ctx.updateForm("material", event.target.value)} placeholder="例如：3层压胶防水面料 / 925纯银" /></Field>
            <Field label="尺码 / 规格参考（展示用）" hint="仅展示在 APP 详情页参数栏，不会自动生成可选规格；实际可买规格与库存请在下方「规格与库存」配置"><input className={input} value={form.size} onChange={event => ctx.updateForm("size", event.target.value)} placeholder="例如：成人中性款 S-XL，详细尺码见描述" /></Field>
            <Field label="商品描述" wide hint="展示在 APP 商品详情页标题下方，建议写清发货包含物（如：仅含保护壳，不含耳机本体）"><textarea className={`${input} h-28 resize-y py-2`} value={form.description} onChange={event => ctx.updateForm("description", event.target.value)} placeholder="介绍材质、版型、发货包含物及可定制部分" /></Field>
          </div>
        </section>
        <section className={card} aria-labelledby="product-variants-entry-title">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div className="min-w-0 flex-1 space-y-1">
              <h2 id="product-variants-entry-title" className="text-[16px] font-semibold text-slate-900">销售规格与库存（颜色 / 材质 / 尺码）</h2>
              <p className="text-[13px] leading-5 text-slate-500">
                对应 APP 详情页「选择规格」与创作页「属性设置」。同款商品的不同颜色、材质（如银色/金色、925银/18K金）、尺码或适配型号应合并在此处配置，可分别设定售价、库存和实拍图。
              </p>
              {editing ? (
                <p className="pt-1 text-[13px] font-medium text-slate-700">
                  {(editing.status === "active" || editing.status === "pending_review") && (
                    <span className="block">进入规格页会保留当前修改，返回商品编辑后可继续填写。修改尚未保存或提交。</span>
                  )}
                  {typeof editing.variant_count === "number" && editing.variant_count > 0
                    ? `当前已配置 ${editing.variant_count} 个规格，总库存 ${editing.stock_total ?? 0} 件。`
                    : "当前尚未设置可选规格（列表将显示“未设置规格”），点击右侧按钮可一键批量生成组合并同步配图。"}
                </p>
              ) : (
                <p className="pt-1 text-[13px] font-medium text-amber-800">
                  填完商品名称后，可先保存草稿并直接进入配置颜色、材质、尺码和库存。
                </p>
              )}
            </div>
            <button
              type="button"
              disabled={ctx.busy || ctx.uploading || (!(editing && (editing.status === "active" || editing.status === "pending_review")) && (!form.name.trim() || Boolean(ctx.nameIssue) || Boolean(ctx.commerceIssue)))}
              onClick={() => void ctx.saveAndOpenVariants()}
              className={secondary}
            >
              <Boxes size={16} aria-hidden="true" />
              {editing && (editing.status === "active" || editing.status === "pending_review")
                ? "管理规格与库存"
                : "保存草稿并配置规格"}
            </button>
          </div>
        </section>
        <section className={card} aria-labelledby="product-purchase-title">
          <h2 id="product-purchase-title" className="mb-4 text-[16px] font-semibold text-slate-900">购买方式、运费与定制计价</h2>
          <div className="grid gap-4 sm:grid-cols-2">
            <Field label="购买方式"><select className={input} value={form.customizable ? "custom" : "direct"} onChange={event => ctx.updateForm("customizable", event.target.value === "custom")}><option value="custom">支持定制</option><option value="direct">仅直接购买</option></select></Field>
            <Field label="运费（元）" hint="在售商品调整运费免审即时生效"><input className={input} value={form.shippingFee} onChange={event => ctx.updateForm("shippingFee", event.target.value)} inputMode="decimal" placeholder="0" /></Field>
            <Field label="最短交付天数" hint="免审即时生效"><input className={input} value={form.deliveryMinDays} onChange={event => ctx.updateForm("deliveryMinDays", event.target.value)} inputMode="numeric" placeholder="7" /></Field>
            <Field label="最长交付天数" hint="免审即时生效"><input className={input} value={form.deliveryMaxDays} onChange={event => ctx.updateForm("deliveryMaxDays", event.target.value)} inputMode="numeric" placeholder="14" /></Field>
            <Field label="售后说明摘要" wide hint="免审即时生效，展示在商品详情服务承诺中"><input className={input} value={form.afterSalesSummary} onChange={event => ctx.updateForm("afterSalesSummary", event.target.value)} maxLength={200} placeholder="质量问题可申请售后复核" /></Field>
            <div className="sm:col-span-2"><MerchantCommerceRulesFields value={ctx.commerceRules} disabled={ctx.busy || ctx.uploading} onChange={ctx.setCommerceRules} /></div>
          </div>
        </section>
        <Suspense fallback={loadingText("正在准备品牌与授权表单")}><MerchantProductPolicySection selection={ctx.policySelection} options={ctx.policyOptions} onChange={ctx.setPolicy} /></Suspense>
      </div>
      <aside className="space-y-5 lg:sticky lg:top-[96px] lg:self-start">
        <section className={card} aria-labelledby="product-image-title">
          <h2 id="product-image-title" className="mb-3 text-[16px] font-semibold text-slate-900">商品主图 *</h2>
          {form.coverUrl ? <img src={form.coverUrl} alt="商品主图预览" className="mb-3 h-48 w-full rounded-lg object-contain bg-slate-50 ring-1 ring-slate-200" /> : <div className="mb-3 flex h-40 w-full flex-col items-center justify-center gap-2 rounded-lg border border-dashed border-slate-300 bg-slate-50 text-[13px] text-slate-500"><ImageIcon size={28} className="text-slate-300" aria-hidden="true" />暂无主图</div>}
          <label className={`${primary} w-full cursor-pointer`}><Upload size={16} aria-hidden="true" />{ctx.uploading ? "正在上传..." : "上传图片"}
            <input type="file" accept="image/jpeg,image/png,image/webp" disabled={ctx.uploading} className="hidden" onChange={event => { void ctx.uploadCover(event.target.files?.[0]); event.currentTarget.value = ""; }} /></label>
          <p className="mt-2 text-[12px] text-slate-500">支持 JPG / PNG / WebP，最大 6 MB。展示在 APP 详情页主图轮播；支持定制的商品建议在图集中保留纯色无图案素坯实拍图供 AI 创作使用。</p>
          <Field label="或粘贴已有图片地址"><input className={input} value={form.coverUrl} onChange={event => ctx.updateForm("coverUrl", event.target.value)} placeholder="https://" /></Field>
          <div className="mt-3"><ProductGalleryField gallery={form.gallery} coverUrl={form.coverUrl} uploading={ctx.uploading} onUpload={file => void ctx.uploadGallery(file)} onChange={ctx.setGallery} onSetCover={ctx.setCoverFromGallery} /></div>
        </section>
        <section className={card} aria-label="提交商品">
          <h2 className="mb-3 text-[16px] font-semibold text-slate-900">提交检查</h2>
          {ctx.liveEditTier && (
            <div className={`mb-3 rounded-lg border px-3 py-2.5 text-[12px] leading-5 ${
              ctx.liveEditTier.tier === "exempt"
                ? "border-emerald-200 bg-emerald-50 text-emerald-900"
                : "border-indigo-200 bg-indigo-50 text-indigo-900"
            }`}>
              {ctx.liveEditTier.tier === "exempt" ? (
                <p><strong className="inline-flex items-center gap-1"><Zap size={13} aria-hidden="true" />免审即时生效：</strong>本次仅调整运费、交付周期、售后说明或在 ±20% 内的价格微调，保存后立即生效，不中断在售也不影响定制模板。</p>
              ) : (
                <p><strong>需平台复审：</strong>涉及 {ctx.liveEditTier.reasons.join("、")} 变更，提交后由平台复审，审核期间原已上架版本继续正常售卖。</p>
              )}
            </div>
          )}
          {ctx.publishIssues.length ? <div className="rounded-lg bg-amber-50 px-3 py-2.5 text-[13px] leading-6 text-amber-800">提交审核前还需补充：<ul className="list-inside list-disc">{ctx.publishIssues.map(issue => <li key={issue}>{issue}</li>)}</ul><p className="mt-1 text-amber-700">当前内容仍可保存为草稿。</p></div>
            : <p className="rounded-lg bg-emerald-50 px-3 py-2.5 text-[13px] leading-6 text-emerald-800">提交检查已通过；平台审核通过后商品才会在市场上架。</p>}
          {ctx.nameIssue && <p role="alert" className="mt-3 rounded-lg bg-rose-50 px-3 py-2.5 text-[13px] text-rose-800">{ctx.nameIssue}</p>}
          {ctx.commerceIssue && <p role="alert" className="mt-3 rounded-lg bg-rose-50 px-3 py-2.5 text-[13px] text-rose-800">{ctx.commerceIssue}</p>}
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
            <button type="button" disabled={ctx.busy || ctx.uploading || Boolean(ctx.nameIssue) || Boolean(ctx.commerceIssue) || ctx.publishIssues.length > 0 || editing?.status === "pending_review"} onClick={() => void ctx.saveProduct("pending_review")} className={primary}>{ctx.busy ? "正在提交..." : editing?.status === "active" ? "提交修改复审" : editing?.status === "pending_review" ? "审核中" : "提交平台审核"}</button>
            <button type="button" disabled={ctx.busy || ctx.uploading || Boolean(ctx.nameIssue) || Boolean(ctx.commerceIssue) || !form.name.trim()} onClick={() => void ctx.saveProduct("draft")} className={`${secondary} justify-center`}>{ctx.busy ? "正在保存..." : editing?.status === "active" ? "下架并存草稿" : editing?.status === "pending_review" ? "撤回并存草稿" : "保存草稿"}</button>
          </div>
        </section>
      </aside>
    </div>
    {notice}
  </div>;

  const titles: Record<Exclude<ProductMode, "list" | "form">, string> = { import: "批量导入", variants: "规格与库存", manufacturing: "制造能力与模板", inventory: "库存中心" };
  return <div className="space-y-4">
    <div className="flex flex-wrap items-center justify-between gap-3">{back}<p className="text-[13px] text-slate-500">{titles[mode]}{mode === "variants" && ctx.variantProduct ? ` · ${ctx.variantProduct.name}` : ""}</p></div>
    <div className={card}>
      {mode === "variants" && ctx.variantProduct && <Suspense fallback={loadingText("正在准备规格与库存")}><MerchantProductVariantManager product={ctx.variantProduct} onChanged={ctx.onVariantsChanged} /></Suspense>}
      {mode === "import" && <Suspense fallback={loadingText("正在准备批量导入与任务记录")}><MerchantProductImportPanel storeName={ctx.store.name} onImported={ctx.refreshAfterImport} /></Suspense>}
      {mode === "manufacturing" && <Suspense fallback={loadingText("正在准备制造配置")}><MerchantManufacturingPanel products={ctx.products} hasMoreProducts={ctx.hasMore} productsBusy={ctx.loading || ctx.loadingMore} productsError={ctx.listError || ctx.continuationError} onLoadMoreProducts={ctx.loadMoreProducts} onRetryProducts={ctx.retryManufacturingProducts} /></Suspense>}
      {mode === "inventory" && <Suspense fallback={loadingText("正在准备库存中心")}><MerchantInventoryCenter /></Suspense>}
    </div>
    {notice}
  </div>;
}
