import { useCallback, useState } from "react";
import { Ban, CheckCircle2, CheckSquare2, ChevronLeft, Clock3, GitCompareArrows, Image as ImageIcon, Loader2, LockKeyhole, PackageCheck, RotateCcw, ShieldCheck, Square, Store, XCircle } from "lucide-react";
import {
  listProductReviews,
  reviewProduct,
  type MarketApiProduct,
  type ProductReviewStatus,
} from "../services/api";
import { batchReviewProducts, governProduct } from "../services/api/productGovernance";
import { useAsyncLoad } from "../hooks/useAsyncLoad";
import { describeApiError, formatApiErrorMessage } from "../services/api/errors";
import { OptimizedImage } from "./OptimizedImage";

const PRODUCT_REVIEW_PAGE_SIZE = 20;
const PRODUCT_REVIEW_BATCH_LIMIT = 50;

const STATUS_LABELS: Record<ProductReviewStatus, string> = {
  pending_review: "待审核",
  active: "已通过",
  rejected: "已驳回",
  suspended: "强制下架",
};

const DEMO_PRODUCTS: MarketApiProduct[] = [
  { id:"demo-product-review-1", store_id:"demo-store-1", name:"模块化城市机能夹克", category:"服装 / 外套", resource_type:"product", description:"可替换拼片、滚边与个人编号的城市短夹克。", base_price:699, status:"pending_review", submitted_at:"2026-07-29T06:20:00.000Z", current_review_version_id:"demo-review-version-1", stores:{ id:"demo-store-1", name:"IDO LAB 店铺", status:"active" }, review_version:{ id:"demo-review-version-1", product_id:"demo-product-review-1", store_id:"demo-store-1", version:3, base_version_id:"demo-review-version-base-1", base_version:{ id:"demo-review-version-base-1",version:2,status:"approved" }, status:"pending", snapshot:{ product:{}, variants:[], template:null }, submitted_at:"2026-07-29T06:20:00.000Z", changes:[{ path:"product.base_price", label:"基础价格", kind:"modified", before:729, after:699 }] } },
  { id:"demo-product-review-2", store_id:"demo-store-2", name:"轻量雕塑感斜挎包", category:"箱包 / 斜挎包", resource_type:"product", description:"轻量结构与可定制肩带组合。", base_price:429, status:"pending_review", submitted_at:"2026-07-29T05:10:00.000Z", current_review_version_id:"demo-review-version-2", stores:{ id:"demo-store-2", name:"NOVA 设计商店", status:"active" }, review_version:{ id:"demo-review-version-2", product_id:"demo-product-review-2", store_id:"demo-store-2", version:1, status:"pending", snapshot:{ product:{}, variants:[], template:null }, submitted_at:"2026-07-29T05:10:00.000Z", changes:[] } },
  { id:"demo-product-active-1", store_id:"demo-store-1", name:"雾蓝建筑感风衣", category:"服装 / 风衣", resource_type:"product", description:"已通过平台审核并在市场销售。", base_price:899, status:"active", reviewed_at:"2026-07-28T08:00:00.000Z", review_reason:"商品资料和制造约束符合规范。", stores:{ id:"demo-store-1", name:"IDO LAB 店铺", status:"active" } },
  { id:"demo-product-suspended-1", store_id:"demo-store-2", name:"联名印花针织衫", category:"服装 / 针织", resource_type:"product", description:"因授权证明不完整被平台强制下架。", base_price:559, status:"suspended", governance_reason:"联名图案授权文件已过期，请补充有效授权证明。", governed_at:"2026-07-28T10:30:00.000Z", stores:{ id:"demo-store-2", name:"NOVA 设计商店", status:"active" }, governance_appeals:[{ id:"demo-appeal-1", product_id:"demo-product-suspended-1", store_id:"demo-store-2", reason:"已取得品牌方续期授权，补充文件正在归档，请平台复核。", status:"pending", created_at:"2026-07-29T03:30:00.000Z", updated_at:"2026-07-29T03:30:00.000Z" }] },
];

function formatDate(value?: string | null) {
  if (!value) return "--";
  return new Intl.DateTimeFormat("zh-CN", { month:"short", day:"numeric", hour:"2-digit", minute:"2-digit" }).format(new Date(value));
}

function statusClass(status?: MarketApiProduct["status"]) {
  if (status === "active") return "bg-emerald-50 text-emerald-700";
  if (status === "rejected") return "bg-rose-50 text-rose-700";
  if (status === "suspended") return "bg-rose-50 text-rose-700";
  return "bg-amber-50 text-amber-700";
}

function evidenceText(value: unknown) {
  if (value === null || value === undefined || value === "") return "未设置";
  if (typeof value === "boolean") return value ? "是" : "否";
  if (typeof value === "number") return String(value);
  if (typeof value === "string") return value;
  return JSON.stringify(value, null, 2);
}

export function PlatformProductReviewPage({ onBack, onChanged, canReview = true, canGovern = true, presentationDemo = false }: { onBack: () => void; onChanged: () => Promise<void>; canReview?: boolean; canGovern?: boolean; presentationDemo?: boolean }) {
  const [status, setStatus] = useState<ProductReviewStatus>("pending_review");
  const [items, setItems] = useState<MarketApiProduct[]>([]);
  const [selected, setSelected] = useState<MarketApiProduct | null>(null);
  const [reason, setReason] = useState("");
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState("");
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState("");
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());
  const [nextCursor, setNextCursor] = useState<string | null>(null);
  const [hasMore, setHasMore] = useState(false);
  const [loadingMore, setLoadingMore] = useState(false);

  const selectableVisibleItems = items.slice(0, PRODUCT_REVIEW_BATCH_LIMIT);
  const allVisibleSelected = selectableVisibleItems.length > 0
    && selectableVisibleItems.every(item => selectedIds.has(item.id));

  const load = useCallback(async () => {
    setLoading(true);
    setLoadError("");
    try {
      const page = presentationDemo
        ? { items:DEMO_PRODUCTS.filter(item => item.status === status).slice(0,PRODUCT_REVIEW_PAGE_SIZE),has_more:false,next_cursor:null }
        : await listProductReviews(status,{ limit:PRODUCT_REVIEW_PAGE_SIZE });
      setItems(page.items);
      setHasMore(page.has_more);
      setNextCursor(page.next_cursor);
      setSelectedIds(new Set());
      setSelected(current => current ? page.items.find(item => item.id === current.id) || null : null);
    } catch (error) {
      setLoadError(formatApiErrorMessage(describeApiError(error, "无法读取商品审核队列")));
    } finally {
      setLoading(false);
    }
  }, [presentationDemo, status]);

  useAsyncLoad(load);

  const loadMore = async () => {
    if (presentationDemo || !hasMore || !nextCursor || loadingMore) return;
    setLoadingMore(true);
    setNotice("");
    try {
      const page=await listProductReviews(status,{ cursor:nextCursor,limit:PRODUCT_REVIEW_PAGE_SIZE });
      setItems(current => {
        const existing=new Set(current.map(item => item.id));
        return [...current,...page.items.filter(item => !existing.has(item.id))];
      });
      setHasMore(page.has_more);
      setNextCursor(page.next_cursor);
    } catch (error) {
      setNotice(formatApiErrorMessage(describeApiError(error,"无法继续读取商品审核队列")));
    } finally {
      setLoadingMore(false);
    }
  };

  const toggleProductSelection = (productId: string) => {
    setSelectedIds(current => {
      const next = new Set(current);
      if (next.has(productId)) {
        next.delete(productId);
      } else if (next.size < PRODUCT_REVIEW_BATCH_LIMIT) {
        next.add(productId);
      }
      return next;
    });
  };

  const review = async (decision: "approve" | "reject") => {
    if (!selected || busy) return;
    const reviewVersionId = selected.review_version?.id || selected.current_review_version_id || "";
    if (!reviewVersionId) {
      setNotice("当前商品缺少审核版本证据，请刷新后重试");
      return;
    }
    setBusy(true);
    setNotice("");
    try {
      if (!presentationDemo) await reviewProduct(selected.id, reviewVersionId, decision, reason.trim());
      let successMessage = decision === "approve"
        ? "商品已审核通过并上架市场"
        : "驳回原因已发送给店主";
      try {
        if (!presentationDemo) await onChanged();
      } catch (refreshError) {
        const failure = describeApiError(refreshError, "市场列表暂时无法刷新");
        successMessage = `${successMessage}；${formatApiErrorMessage(failure)}`;
      }
      setNotice(successMessage);
      setSelected(null);
      setReason("");
      await load();
    } catch (error) {
      const failure = describeApiError(error, "审核操作失败");
      setNotice(formatApiErrorMessage(failure));
      if (failure.recoveryAction === "refresh") await load();
    } finally {
      setBusy(false);
    }
  };

  const batchReview = async (decision: "approve" | "reject") => {
    const selectedItems = items.filter(item => selectedIds.has(item.id)).map(item => ({ product_id:item.id, review_version_id:item.review_version?.id || item.current_review_version_id || "" })).filter(item => item.review_version_id);
    if (!selectedItems.length || busy) return;
    if (decision === "reject" && reason.trim().length < 4) { setNotice("批量驳回时请填写至少 4 个字符的统一修改要求"); return; }
    if (!window.confirm(`确认批量${decision === "approve" ? "通过" : "驳回"}已选择的 ${selectedItems.length} 件商品吗？`)) return;
    setBusy(true); setNotice("");
    try {
      const result = presentationDemo ? { batch:{ id:"demo-batch", status:"completed" as const, total_count:selectedItems.length, succeeded_count:selectedItems.length, failed_count:0 }, items:[] } : await batchReviewProducts(selectedItems, decision, reason.trim());
      setNotice(`批量审核完成：成功 ${result.batch.succeeded_count} 件，失败 ${result.batch.failed_count} 件${result.batch.failed_count ? "；失败项已保留在队列中" : ""}`);
      setReason(""); if (!presentationDemo) await onChanged().catch(() => undefined); await load();
    } catch (error) { setNotice(formatApiErrorMessage(describeApiError(error, "批量审核失败"))); }
    finally { setBusy(false); }
  };

  const govern = async (action: "force_offline" | "restore" | "appeal_reject", appealId?: string) => {
    if (!canGovern) { setNotice("当前角色只有商品查看权限，不能执行强制下架或恢复"); return; }
    if (!selected || busy || reason.trim().length < 4) return;
    const label = action === "force_offline" ? "强制下架" : action === "restore" ? "恢复上架" : "驳回申诉";
    if (!window.confirm(`确认${label}《${selected.name}》吗？该操作会通知商家并写入审计记录。`)) return;
    setBusy(true); setNotice("");
    try {
      if (!presentationDemo) await governProduct(selected.id, action, reason.trim(), appealId);
      setNotice(`${label}已完成，商家已收到治理原因`); setSelected(null); setReason("");
      if (!presentationDemo) await onChanged().catch(() => undefined); await load();
    } catch (error) { setNotice(formatApiErrorMessage(describeApiError(error, `${label}失败`))); }
    finally { setBusy(false); }
  };

  return (
    <div className="flex h-full flex-col overflow-hidden bg-[#F7F8FB]">
      <header className="flex flex-shrink-0 items-center justify-between px-5 pb-3 pt-11">
        <button onClick={selected ? () => setSelected(null) : onBack} className="flex h-10 w-10 items-center justify-center rounded-full bg-white ring-1 ring-slate-200" aria-label={selected ? "返回商品审核列表" : "返回市场"}><ChevronLeft size={18} /></button>
        <div className="text-center"><h1 className="text-[18px] font-extrabold text-slate-950">平台商品治理</h1><p className="text-[10px] text-slate-400">版本审核 · 强制下架 · 商家申诉</p></div>
        <div className="flex h-10 w-10 items-center justify-center rounded-full bg-indigo-50 text-indigo-600"><ShieldCheck size={17} /></div>
      </header>

      <main className="min-h-0 flex-1 space-y-4 overflow-y-auto px-5 pb-8 scrollbar-hide">
        {!selected && (
          <>
            <div className="grid grid-cols-4 gap-2 rounded-[16px] bg-white p-1 ring-1 ring-slate-100">
              {([['pending_review','待审核'],['active','已通过'],['rejected','已驳回'],['suspended','已下架']] as const).map(([value, label]) => <button key={value} onClick={() => setStatus(value)} className={`h-9 rounded-[12px] text-[10px] font-extrabold ${status === value ? "bg-slate-950 text-white" : "text-slate-500"}`}>{label}</button>)}
            </div>

            {canReview && status === "pending_review" && items.length > 0 && <section className="rounded-[20px] bg-white p-4 shadow-sm ring-1 ring-slate-100">
              <div className="flex items-center justify-between gap-3"><div><h2 className="text-[12px] font-extrabold text-slate-900">批量审核</h2><p className="mt-1 text-[9px] text-slate-400">最多 50 件 · 每件独立校验 · 失败项不影响其余商品</p></div><button onClick={() => setSelectedIds(allVisibleSelected ? new Set() : new Set(selectableVisibleItems.map(item => item.id)))} className="rounded-full bg-slate-50 px-3 py-2 text-[9px] font-extrabold text-slate-600">{allVisibleSelected ? "取消全选" : "选择已显示"}</button></div>
              <textarea value={reason} onChange={event => setReason(event.target.value)} placeholder="统一审核说明；批量驳回时必填" className="mt-3 h-16 w-full resize-none rounded-[14px] bg-slate-50 p-3 text-[10px] leading-5 outline-none ring-1 ring-slate-200" />
              <div className="mt-3 grid grid-cols-2 gap-2"><button disabled={busy || selectedIds.size === 0 || reason.trim().length < 4} onClick={() => void batchReview("reject")} className="h-10 rounded-[12px] bg-rose-50 text-[10px] font-extrabold text-rose-700 disabled:opacity-35">批量驳回 {selectedIds.size || ""}</button><button disabled={busy || selectedIds.size === 0} onClick={() => void batchReview("approve")} className="h-10 rounded-[12px] bg-emerald-600 text-[10px] font-extrabold text-white disabled:opacity-35">批量通过 {selectedIds.size || ""}</button></div>
            </section>}

            {loading ? <div className="flex items-center justify-center gap-2 py-20 text-[12px] font-bold text-slate-400"><Loader2 size={17} className="animate-spin" />正在读取商品审核队列</div> : loadError ? (
              <div role="alert" className="rounded-[22px] bg-white px-5 py-12 text-center ring-1 ring-rose-100"><p className="text-[12px] font-bold leading-5 text-rose-700">{loadError}</p><button onClick={() => void load()} className="mt-4 h-10 rounded-[12px] bg-slate-950 px-5 text-[11px] font-extrabold text-white">重新加载</button></div>
            ) : items.length === 0 ? (
              <div className="rounded-[22px] bg-white py-16 text-center ring-1 ring-slate-100"><PackageCheck size={28} className="mx-auto mb-3 text-slate-300" /><p className="text-[13px] font-extrabold text-slate-700">当前没有{STATUS_LABELS[status]}商品</p></div>
            ) : (
              <div className="space-y-3">
                {items.map(item => (
                  <article key={item.id} data-testid="platform-product-review-card" className="deferred-render-card flex w-full gap-3 rounded-[20px] bg-white p-3 text-left shadow-sm ring-1 ring-slate-100">
                    {canReview && status === "pending_review" && <button role="checkbox" aria-checked={selectedIds.has(item.id)} onClick={() => toggleProductSelection(item.id)} className="flex h-8 w-8 flex-shrink-0 items-center justify-center rounded-[10px] bg-slate-50 text-indigo-600" aria-label={`${selectedIds.has(item.id) ? "取消选择" : "选择"}${item.name}`}>{selectedIds.has(item.id) ? <CheckSquare2 size={16} /> : <Square size={16} />}</button>}
                    <button onClick={() => { setSelected(item); setReason(""); }} className="flex min-w-0 flex-1 gap-3 text-left" aria-label={`查看${item.name}`}>
                      <div className="h-20 w-20 flex-shrink-0 overflow-hidden rounded-[15px] bg-slate-100">
                        {item.cover_url ? <OptimizedImage src={item.cover_url} alt={item.name} width={80} height={80} referrerPolicy="no-referrer" className="h-full w-full object-cover" /> : <div className="flex h-full items-center justify-center"><ImageIcon size={20} className="text-slate-300" /></div>}
                      </div>
                      <div className="min-w-0 flex-1">
                        <div className="flex items-start justify-between gap-2"><h2 className="line-clamp-2 text-[13px] font-extrabold leading-5 text-slate-950">{item.name}</h2><span className={`flex-shrink-0 rounded-full px-2 py-1 text-[9px] font-extrabold ${statusClass(item.status)}`}>{STATUS_LABELS[item.status as ProductReviewStatus]}</span></div>
                        <p className="mt-1 truncate text-[10px] text-slate-400">{item.stores?.name || "未知店铺"} · {formatDate(item.submitted_at || item.updated_at)}</p>
                        {item.review_version && <p className="mt-1 text-[9px] font-extrabold text-indigo-600">审核版本 V{item.review_version.version} · {item.review_version.changes.length ? `${item.review_version.changes.length} 项变更` : "首次提交"}</p>}
                        <p className="mt-2 text-[14px] font-extrabold text-slate-950">¥{Number(item.base_price).toLocaleString("zh-CN")}</p>
                      </div>
                    </button>
                  </article>
                ))}
                {hasMore && <button type="button" disabled={loadingMore} onClick={() => void loadMore()} className="flex h-11 w-full items-center justify-center gap-2 rounded-[14px] bg-white text-[11px] font-extrabold text-slate-700 ring-1 ring-slate-200 disabled:opacity-50" aria-label={`加载更多商品审核（已显示 ${items.length}）`}>{loadingMore && <Loader2 size={14} className="animate-spin" />}{loadingMore ? "正在加载" : `加载更多（已显示 ${items.length}）`}</button>}
              </div>
            )}
          </>
        )}

        {selected && (
          <>
            <section className="overflow-hidden rounded-[22px] bg-white shadow-sm ring-1 ring-slate-100">
              <div className="h-52 bg-slate-100">{selected.cover_url ? <OptimizedImage src={selected.cover_url} alt={selected.name} width={640} height={208} priority referrerPolicy="no-referrer" className="h-full w-full object-cover" /> : <div className="flex h-full items-center justify-center"><ImageIcon size={26} className="text-slate-300" /></div>}</div>
              <div className="p-4">
                <div className="flex items-start justify-between gap-3"><h2 className="text-[17px] font-extrabold leading-6 text-slate-950">{selected.name}</h2><span className={`flex-shrink-0 rounded-full px-2.5 py-1 text-[10px] font-extrabold ${statusClass(selected.status)}`}>{STATUS_LABELS[selected.status as ProductReviewStatus]}</span></div>
                <p className="mt-2 text-[11px] leading-5 text-slate-600">{selected.description || "店主未填写商品描述"}</p>
              </div>
            </section>

            {selected.status !== "suspended" && <section className="rounded-[22px] bg-slate-950 p-4 text-white shadow-sm" data-testid="product-review-version-evidence">
              <div className="flex items-start justify-between gap-3">
                <div><div className="flex items-center gap-2 text-cyan-300"><GitCompareArrows size={16} /><p className="text-[10px] font-extrabold">审核版本证据</p></div><h3 className="mt-1 text-[15px] font-extrabold">V{selected.review_version?.version || "—"}{selected.review_version?.base_version ? ` 对比 V${selected.review_version.base_version.version}` : " · 首次提交"}</h3></div>
                <span className="inline-flex items-center gap-1 rounded-full bg-white/10 px-2.5 py-1 text-[9px] font-extrabold text-white/75 ring-1 ring-white/15"><LockKeyhole size={11} />内容已锁定</span>
              </div>
              {!selected.review_version ? (
                <p className="mt-3 rounded-[13px] bg-amber-400/15 px-3 py-2.5 text-[10px] font-bold leading-5 text-amber-100">未读取到审核版本，当前不能执行审核决定，请刷新列表。</p>
              ) : selected.review_version.changes.length === 0 ? (
                <p className="mt-3 rounded-[13px] bg-white/8 px-3 py-3 text-[10px] leading-5 text-white/60">这是首次提交，商品主信息、销售规格与 AI 商品模板已经封存为 V{selected.review_version.version}。</p>
              ) : (
                <div className="mt-3 space-y-2">
                  {selected.review_version.changes.map(change => (
                    <article key={change.path} className="rounded-[14px] bg-white/8 p-3 ring-1 ring-white/10">
                      <div className="flex items-center justify-between gap-2"><p className="text-[10px] font-extrabold">{change.label}</p><span className="rounded-full bg-white/10 px-2 py-0.5 text-[8px] font-bold text-white/60">{change.kind === "added" ? "新增" : change.kind === "removed" ? "删除" : "修改"}</span></div>
                      <div className="mt-2 grid grid-cols-2 gap-2 text-[9px] leading-4">
                        <div className="min-w-0 rounded-[10px] bg-black/20 p-2"><p className="mb-1 font-extrabold text-white/40">修改前</p><p className="max-h-20 overflow-hidden whitespace-pre-wrap break-all text-white/65">{evidenceText(change.before)}</p></div>
                        <div className="min-w-0 rounded-[10px] bg-cyan-300/10 p-2"><p className="mb-1 font-extrabold text-cyan-200">提交版本</p><p className="max-h-20 overflow-hidden whitespace-pre-wrap break-all text-white">{evidenceText(change.after)}</p></div>
                      </div>
                    </article>
                  ))}
                </div>
              )}
            </section>}

            <section className="rounded-[22px] bg-white p-4 text-[11px] leading-6 text-slate-600 shadow-sm ring-1 ring-slate-100">
              <h3 className="mb-2 text-[14px] font-extrabold text-slate-900">商品与店铺信息</h3>
              <p className="flex items-center gap-1.5"><Store size={13} /><strong>来源店铺：</strong>{selected.stores?.name || "--"}</p>
              <p><strong>商品分类：</strong>{selected.category}</p>
              <p><strong>销售方式：</strong>{selected.customizable === false ? "仅直接购买" : "支持 AI 定制"}</p>
              <p><strong>基础价格：</strong>¥{Number(selected.base_price).toLocaleString("zh-CN")}</p>
              <p><strong>商品 SKU：</strong>{selected.sku || "--"}</p>
              <p><strong>提交时间：</strong>{formatDate(selected.submitted_at)}</p>
            </section>

            {canReview && selected.status === "pending_review" && (
              <section className="rounded-[22px] bg-white p-4 shadow-sm ring-1 ring-slate-100">
                <h3 className="mb-2 text-[14px] font-extrabold text-slate-900">审核决定</h3>
                <textarea value={reason} onChange={event => setReason(event.target.value)} placeholder="驳回时必须填写具体修改要求；通过时可选填审核备注" className="h-24 w-full resize-none rounded-[14px] bg-slate-50 p-3 text-[11px] leading-5 outline-none ring-1 ring-slate-200" />
                <div className="mt-3 grid grid-cols-2 gap-2">
                  <button disabled={busy || !selected.review_version || reason.trim().length < 4} onClick={() => void review("reject")} className="flex h-11 items-center justify-center gap-2 rounded-[14px] bg-rose-50 text-[12px] font-extrabold text-rose-700 disabled:opacity-35"><XCircle size={15} />退回修改</button>
                  <button disabled={busy || !selected.review_version} onClick={() => void review("approve")} className="flex h-11 items-center justify-center gap-2 rounded-[14px] bg-emerald-600 text-[12px] font-extrabold text-white disabled:opacity-40"><CheckCircle2 size={15} />审核并上架</button>
                </div>
              </section>
            )}

            {selected.status === "active" && <section className="rounded-[22px] bg-white p-4 shadow-sm ring-1 ring-rose-100"><div className="flex items-start gap-3"><Ban size={18} className="mt-0.5 flex-shrink-0 text-rose-600" /><div><h3 className="text-[14px] font-extrabold text-slate-900">违规强制下架</h3><p className="mt-1 text-[9px] leading-4 text-slate-500">只用于违禁、侵权、虚假或重大质量风险。商家可针对本次治理提交一次待处理申诉。</p></div></div><textarea value={reason} onChange={event => setReason(event.target.value)} placeholder="填写具体违规事实和整改要求，至少 4 个字符" className="mt-3 h-20 w-full resize-none rounded-[14px] bg-rose-50 p-3 text-[11px] leading-5 outline-none ring-1 ring-rose-100" /><button disabled={busy || reason.trim().length < 4} onClick={() => void govern("force_offline")} className="mt-3 flex h-11 w-full items-center justify-center gap-2 rounded-[14px] bg-rose-600 text-[12px] font-extrabold text-white disabled:opacity-35"><Ban size={15} />确认强制下架</button></section>}

            {selected.status === "suspended" && (() => { const appeal = selected.governance_appeals?.find(item => item.status === "pending"); return <section className="rounded-[22px] bg-white p-4 shadow-sm ring-1 ring-rose-100"><h3 className="text-[14px] font-extrabold text-slate-900">下架治理与申诉</h3><p className="mt-2 rounded-[12px] bg-rose-50 px-3 py-2 text-[10px] font-bold leading-5 text-rose-700">下架原因：{selected.governance_reason || "未记录"}</p>{appeal ? <div className="mt-3 rounded-[14px] bg-indigo-50 p-3 text-[10px] leading-5 text-indigo-800"><p className="font-extrabold">商家申诉 · {formatDate(appeal.created_at)}</p><p className="mt-1">{appeal.reason}</p></div> : <p className="mt-3 text-[10px] text-slate-500">商家尚未提交待处理申诉；平台仍可在核查完成后直接恢复。</p>}<textarea value={reason} onChange={event => setReason(event.target.value)} placeholder="填写复核结论，至少 4 个字符" className="mt-3 h-20 w-full resize-none rounded-[14px] bg-slate-50 p-3 text-[11px] leading-5 outline-none ring-1 ring-slate-200" /><div className="mt-3 grid grid-cols-2 gap-2">{appeal && <button disabled={busy || reason.trim().length < 4} onClick={() => void govern("appeal_reject", appeal.id)} className="flex h-11 items-center justify-center gap-2 rounded-[14px] bg-rose-50 text-[11px] font-extrabold text-rose-700 disabled:opacity-35"><XCircle size={15} />驳回申诉</button>}<button disabled={busy || reason.trim().length < 4} onClick={() => void govern("restore", appeal?.id)} className="flex h-11 items-center justify-center gap-2 rounded-[14px] bg-emerald-600 text-[11px] font-extrabold text-white disabled:opacity-35"><RotateCcw size={15} />恢复上架</button></div></section>; })()}

            {selected.status !== "pending_review" && <section className="rounded-[18px] bg-white p-4 text-[11px] text-slate-600 ring-1 ring-slate-100"><div className="flex items-center gap-3"><Clock3 size={17} className="text-slate-400" /><span>{selected.status === "suspended" ? "最近治理时间" : "审核完成时间"}：{formatDate(selected.status === "suspended" ? selected.governed_at : selected.reviewed_at)}</span></div>{selected.review_reason && <p className="mt-2 rounded-[12px] bg-slate-50 px-3 py-2 leading-5">审核说明：{selected.review_reason}</p>}</section>}
          </>
        )}

        {notice && <p className="rounded-[14px] bg-slate-900 px-3 py-2.5 text-center text-[11px] font-bold text-white">{notice}</p>}
      </main>
    </div>
  );
}
