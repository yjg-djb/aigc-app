import { useCallback, useEffect, useState } from "react";
import { CheckCircle2, ChevronLeft, Clock3, Image as ImageIcon, Loader2, PackageCheck, ShieldCheck, Store, XCircle } from "lucide-react";
import {
  listProductReviews,
  reviewProduct,
  reviewProductsBatch,
} from "../features/catalog/api";
import type { MarketApiProduct, ProductReviewStatus } from "../features/catalog/types";

const STATUS_LABELS: Record<ProductReviewStatus, string> = {
  pending_review: "待审核",
  active: "已通过",
  rejected: "已驳回",
};

function formatDate(value?: string | null) {
  if (!value) return "--";
  return new Intl.DateTimeFormat("zh-CN", { month:"short", day:"numeric", hour:"2-digit", minute:"2-digit" }).format(new Date(value));
}

function statusClass(status?: MarketApiProduct["status"]) {
  if (status === "active") return "bg-emerald-50 text-emerald-700";
  if (status === "rejected") return "bg-rose-50 text-rose-700";
  return "bg-amber-50 text-amber-700";
}

export function PlatformProductReviewPage({ onBack, onChanged }: { onBack: () => void; onChanged: () => Promise<void> }) {
  const [status, setStatus] = useState<ProductReviewStatus>("pending_review");
  const [items, setItems] = useState<MarketApiProduct[]>([]);
  const [selected, setSelected] = useState<MarketApiProduct | null>(null);
  const [reason, setReason] = useState("");
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState("");
  const [selectedIds,setSelectedIds]=useState<Set<string>>(new Set());

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const rows = await listProductReviews(status);
      setItems(rows);
      setSelectedIds(current=>new Set([...current].filter(id=>rows.some(item=>item.id===id))));
      setSelected(current => current ? rows.find(item => item.id === current.id) || null : null);
    } catch (error) {
      setNotice(error instanceof Error ? error.message : "无法读取商品审核队列");
    } finally {
      setLoading(false);
    }
  }, [status]);

  useEffect(() => { void load(); }, [load]);

  const review = async (decision: "approve" | "reject") => {
    if (!selected || busy) return;
    setBusy(true);
    setNotice("");
    try {
      await reviewProduct(selected.id, decision, reason.trim(),selected.current_review_version_id || selected.review_version?.id);
      await onChanged();
      setNotice(decision === "approve" ? "商品已审核通过并上架市场" : "驳回原因已发送给店主");
      setSelected(null);
      setReason("");
      await load();
    } catch (error) {
      setNotice(error instanceof Error ? error.message : "审核操作失败");
    } finally {
      setBusy(false);
    }
  };

  const batchReview=async(decision:"approve"|"reject")=>{
    const selectedItems=items.filter(item=>selectedIds.has(item.id)).map(item=>({product_id:item.id,review_version_id:item.current_review_version_id||item.review_version?.id||""})).filter(item=>item.review_version_id);
    if(!selectedItems.length||busy)return;
    if(decision==="reject"&&reason.trim().length<4){setNotice("批量驳回时请填写至少 4 个字符的统一修改要求");return;}
    if(!window.confirm(`确认批量${decision==="approve"?"通过":"驳回"} ${selectedItems.length} 件商品吗？`))return;
    setBusy(true);setNotice("");
    try{const result=await reviewProductsBatch(selectedItems,decision,reason.trim());setNotice(`批量审核完成：成功 ${result.batch.succeeded_count} 件，失败 ${result.batch.failed_count} 件`);setReason("");setSelectedIds(new Set());await onChanged();await load();}catch(error){setNotice(error instanceof Error?error.message:"批量审核失败");}finally{setBusy(false);}
  };

  return (
    <div className="flex h-full flex-col overflow-hidden bg-[#F7F8FB]">
      <header className="flex flex-shrink-0 items-center justify-between px-5 pb-3 pt-11">
        <button onClick={selected ? () => setSelected(null) : onBack} className="flex h-10 w-10 items-center justify-center rounded-full bg-white ring-1 ring-slate-200" aria-label={selected ? "返回商品审核列表" : "返回市场"}><ChevronLeft size={18} /></button>
        <div className="text-center"><h1 className="text-[18px] font-extrabold text-slate-950">平台商品审核</h1><p className="text-[10px] text-slate-400">平台管理员专用 · 店主不能自行上架</p></div>
        <div className="flex h-10 w-10 items-center justify-center rounded-full bg-indigo-50 text-indigo-600"><ShieldCheck size={17} /></div>
      </header>

      <main className="min-h-0 flex-1 space-y-4 overflow-y-auto px-5 pb-8 scrollbar-hide">
        {!selected && (
          <>
            <div className="grid grid-cols-3 gap-2 rounded-[16px] bg-white p-1 ring-1 ring-slate-100">
              {([['pending_review','待审核'],['active','已通过'],['rejected','已驳回']] as const).map(([value, label]) => <button key={value} onClick={() => setStatus(value)} className={`h-9 rounded-[12px] text-[11px] font-extrabold ${status === value ? "bg-slate-950 text-white" : "text-slate-500"}`}>{label}</button>)}
            </div>

            {status==="pending_review"&&items.length>0&&(
              <section className="rounded-[20px] bg-white p-4 shadow-sm ring-1 ring-slate-100">
                <div className="flex items-center justify-between gap-3"><div><h2 className="text-[12px] font-extrabold text-slate-900">批量审核</h2><p className="mt-1 text-[9px] text-slate-400">最多 50 件；每件独立记录结果</p></div><button onClick={()=>setSelectedIds(selectedIds.size===items.length?new Set():new Set(items.slice(0,50).map(item=>item.id)))} className="rounded-full bg-slate-50 px-3 py-2 text-[9px] font-extrabold text-slate-600">{selectedIds.size===items.length?"取消全选":"选择当前"}</button></div>
                <textarea value={reason} onChange={event=>setReason(event.target.value)} placeholder="统一审核说明；批量驳回时必填" className="mt-3 h-16 w-full resize-none rounded-[14px] bg-slate-50 p-3 text-[10px] leading-5 outline-none ring-1 ring-slate-200" />
                <div className="mt-3 grid grid-cols-2 gap-2"><button disabled={busy||selectedIds.size===0||reason.trim().length<4} onClick={()=>void batchReview("reject")} className="h-10 rounded-[12px] bg-rose-50 text-[10px] font-extrabold text-rose-700 disabled:opacity-35">批量驳回 {selectedIds.size||""}</button><button disabled={busy||selectedIds.size===0} onClick={()=>void batchReview("approve")} className="h-10 rounded-[12px] bg-emerald-600 text-[10px] font-extrabold text-white disabled:opacity-35">批量通过 {selectedIds.size||""}</button></div>
              </section>
            )}

            {loading ? <div className="flex items-center justify-center gap-2 py-20 text-[12px] font-bold text-slate-400"><Loader2 size={17} className="animate-spin" />正在读取商品审核队列</div> : items.length === 0 ? (
              <div className="rounded-[22px] bg-white py-16 text-center ring-1 ring-slate-100"><PackageCheck size={28} className="mx-auto mb-3 text-slate-300" /><p className="text-[13px] font-extrabold text-slate-700">当前没有{STATUS_LABELS[status]}商品</p></div>
            ) : (
              <div className="space-y-3">
                {items.map(item => (
                  <article key={item.id} className="flex w-full gap-3 rounded-[20px] bg-white p-3 text-left shadow-sm ring-1 ring-slate-100">
                    {status==="pending_review"&&<input type="checkbox" checked={selectedIds.has(item.id)} onChange={()=>setSelectedIds(current=>{const next=new Set(current);if(next.has(item.id))next.delete(item.id);else if(next.size<50)next.add(item.id);return next;})} aria-label={`选择${item.name}`} className="mt-1 h-4 w-4 flex-shrink-0 accent-indigo-600" />}
                    <button onClick={() => { setSelected(item); setReason(""); }} className="flex min-w-0 flex-1 gap-3 text-left">
                    <div className="h-20 w-20 flex-shrink-0 overflow-hidden rounded-[15px] bg-slate-100">
                      {item.cover_url ? <img src={item.cover_url} alt={item.name} className="h-full w-full object-cover" /> : <div className="flex h-full items-center justify-center"><ImageIcon size={20} className="text-slate-300" /></div>}
                    </div>
                    <div className="min-w-0 flex-1">
                      <div className="flex items-start justify-between gap-2"><h2 className="line-clamp-2 text-[13px] font-extrabold leading-5 text-slate-950">{item.name}</h2><span className={`flex-shrink-0 rounded-full px-2 py-1 text-[9px] font-extrabold ${statusClass(item.status)}`}>{STATUS_LABELS[item.status as ProductReviewStatus]}</span></div>
                      <p className="mt-1 truncate text-[10px] text-slate-400">{item.stores?.name || "未知店铺"} · {formatDate(item.submitted_at || item.updated_at)}</p>
                      <p className="mt-2 text-[14px] font-extrabold text-slate-950">¥{Number(item.base_price).toLocaleString("zh-CN")}</p>
                    </div>
                    </button>
                  </article>
                ))}
              </div>
            )}
          </>
        )}

        {selected && (
          <>
            <section className="overflow-hidden rounded-[22px] bg-white shadow-sm ring-1 ring-slate-100">
              <div className="h-52 bg-slate-100">{selected.cover_url ? <img src={selected.cover_url} alt={selected.name} className="h-full w-full object-cover" /> : <div className="flex h-full items-center justify-center"><ImageIcon size={26} className="text-slate-300" /></div>}</div>
              <div className="p-4">
                <div className="flex items-start justify-between gap-3"><h2 className="text-[17px] font-extrabold leading-6 text-slate-950">{selected.name}</h2><span className={`flex-shrink-0 rounded-full px-2.5 py-1 text-[10px] font-extrabold ${statusClass(selected.status)}`}>{STATUS_LABELS[selected.status as ProductReviewStatus]}</span></div>
                <p className="mt-2 text-[11px] leading-5 text-slate-600">{selected.description || "店主未填写商品描述"}</p>
              </div>
            </section>

            <section className="rounded-[22px] bg-white p-4 text-[11px] leading-6 text-slate-600 shadow-sm ring-1 ring-slate-100">
              <h3 className="mb-2 text-[14px] font-extrabold text-slate-900">商品与店铺信息</h3>
              <p className="flex items-center gap-1.5"><Store size={13} /><strong>来源店铺：</strong>{selected.stores?.name || "--"}</p>
              <p><strong>商品分类：</strong>{selected.category}</p>
              <p><strong>销售方式：</strong>{selected.customizable === false ? "仅直接购买" : "支持 AI 定制"}</p>
              <p><strong>基础价格：</strong>¥{Number(selected.base_price).toLocaleString("zh-CN")}</p>
              <p><strong>商品 SKU：</strong>{selected.sku || "--"}</p>
              <p><strong>提交时间：</strong>{formatDate(selected.submitted_at)}</p>
            </section>

            {selected.status === "pending_review" && (
              <section className="rounded-[22px] bg-white p-4 shadow-sm ring-1 ring-slate-100">
                <h3 className="mb-2 text-[14px] font-extrabold text-slate-900">审核决定</h3>
                <textarea value={reason} onChange={event => setReason(event.target.value)} placeholder="驳回时必须填写具体修改要求；通过时可选填审核备注" className="h-24 w-full resize-none rounded-[14px] bg-slate-50 p-3 text-[11px] leading-5 outline-none ring-1 ring-slate-200" />
                <div className="mt-3 grid grid-cols-2 gap-2">
                  <button disabled={busy || reason.trim().length < 4} onClick={() => void review("reject")} className="flex h-11 items-center justify-center gap-2 rounded-[14px] bg-rose-50 text-[12px] font-extrabold text-rose-700 disabled:opacity-35"><XCircle size={15} />退回修改</button>
                  <button disabled={busy} onClick={() => void review("approve")} className="flex h-11 items-center justify-center gap-2 rounded-[14px] bg-emerald-600 text-[12px] font-extrabold text-white disabled:opacity-40"><CheckCircle2 size={15} />审核并上架</button>
                </div>
              </section>
            )}

            {selected.status !== "pending_review" && <section className="rounded-[18px] bg-white p-4 text-[11px] text-slate-600 ring-1 ring-slate-100"><div className="flex items-center gap-3"><Clock3 size={17} className="text-slate-400" /><span>审核完成时间：{formatDate(selected.reviewed_at)}</span></div>{selected.review_reason && <p className="mt-2 rounded-[12px] bg-slate-50 px-3 py-2 leading-5">审核说明：{selected.review_reason}</p>}</section>}
          </>
        )}

        {notice && <p className="rounded-[14px] bg-slate-900 px-3 py-2.5 text-center text-[11px] font-bold text-white">{notice}</p>}
      </main>
    </div>
  );
}
