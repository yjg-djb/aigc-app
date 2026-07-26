import { useCallback, useState } from "react";
import { CheckCircle2, ChevronLeft, Clock3, Loader2, ShieldCheck, Store, XCircle } from "lucide-react";
import { listStoreApplications, reviewStoreApplication, type StoreApplication, type StoreApplicationStatus } from "../services/api";
import { useAsyncLoad } from "../hooks/useAsyncLoad";

const STATUS_LABELS: Record<StoreApplicationStatus, string> = { draft:"草稿", pending:"待审核", active:"已通过", rejected:"已驳回", disabled:"已停用" };

function formatDate(value?: string | null) {
  if (!value) return "--";
  return new Intl.DateTimeFormat("zh-CN", { month:"short", day:"numeric", hour:"2-digit", minute:"2-digit" }).format(new Date(value));
}

export function PlatformStoreReviewPage({ onBack }: { onBack: () => void }) {
  const [status, setStatus] = useState<"pending" | "active" | "rejected">("pending");
  const [items, setItems] = useState<StoreApplication[]>([]);
  const [selected, setSelected] = useState<StoreApplication | null>(null);
  const [reason, setReason] = useState("");
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState("");
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState("");

  const load = useCallback(async () => {
    setLoading(true);
    setLoadError("");
    try {
      const rows = await listStoreApplications(status);
      setItems(rows);
      setSelected(current => current ? rows.find(item => item.id === current.id) || null : null);
    } catch (error) {
      setLoadError(error instanceof Error ? error.message : "无法读取店铺申请");
    } finally {
      setLoading(false);
    }
  }, [status]);

  useAsyncLoad(load);

  const review = async (decision: "approve" | "reject") => {
    if (!selected || busy) return;
    setBusy(true);
    setNotice("");
    try {
      await reviewStoreApplication(selected.id, decision, reason.trim());
      setNotice(decision === "approve" ? "店铺已审核通过并通知申请人" : "修改意见已发送给申请人");
      setSelected(null);
      setReason("");
      await load();
    } catch (error) {
      setNotice(error instanceof Error ? error.message : "审核操作失败");
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="flex h-full flex-col overflow-hidden bg-[#F7F8FB]">
      <header className="flex flex-shrink-0 items-center justify-between px-5 pb-3 pt-11">
        <button onClick={selected ? () => setSelected(null) : onBack} className="flex h-10 w-10 items-center justify-center rounded-full bg-white ring-1 ring-slate-200" aria-label={selected ? "返回申请列表" : "返回市场"}><ChevronLeft size={18} /></button>
        <div className="text-center"><h1 className="text-[18px] font-extrabold text-slate-950">平台店铺审核</h1><p className="text-[10px] text-slate-400">平台管理员专用 · 与商家后台分离</p></div>
        <div className="flex h-10 w-10 items-center justify-center rounded-full bg-indigo-50 text-indigo-600"><ShieldCheck size={17} /></div>
      </header>

      <main className="min-h-0 flex-1 space-y-4 overflow-y-auto px-5 pb-8 scrollbar-hide">
        {!selected && (
          <>
            <div className="grid grid-cols-3 gap-2 rounded-[16px] bg-white p-1 ring-1 ring-slate-100">
              {([['pending','待审核'],['active','已通过'],['rejected','已驳回']] as const).map(([value, label]) => <button key={value} onClick={() => setStatus(value)} className={`h-9 rounded-[12px] text-[11px] font-extrabold ${status === value ? "bg-slate-950 text-white" : "text-slate-500"}`}>{label}</button>)}
            </div>

            {loading ? <div className="flex items-center justify-center gap-2 py-20 text-[12px] font-bold text-slate-400"><Loader2 size={17} className="animate-spin" />正在读取审核队列</div> : loadError ? (
              <div role="alert" className="rounded-[22px] bg-white px-5 py-12 text-center ring-1 ring-rose-100"><p className="text-[12px] font-bold leading-5 text-rose-700">{loadError}</p><button onClick={() => void load()} className="mt-4 h-10 rounded-[12px] bg-slate-950 px-5 text-[11px] font-extrabold text-white">重新加载</button></div>
            ) : items.length === 0 ? (
              <div className="rounded-[22px] bg-white py-16 text-center ring-1 ring-slate-100"><Store size={28} className="mx-auto mb-3 text-slate-300" /><p className="text-[13px] font-extrabold text-slate-700">当前没有{STATUS_LABELS[status]}申请</p></div>
            ) : (
              <div className="space-y-3">
                {items.map(item => (
                  <button key={item.id} onClick={() => { setSelected(item); setReason(""); }} className="w-full rounded-[20px] bg-white p-4 text-left shadow-sm ring-1 ring-slate-100">
                    <div className="flex items-start justify-between gap-3"><div className="min-w-0"><h2 className="truncate text-[14px] font-extrabold text-slate-950">{item.name}</h2><p className="mt-1 text-[10px] text-slate-400">{item.application?.entity_name || "未填写主体"} · {formatDate(item.submitted_at)}</p></div><span className={`rounded-full px-2 py-1 text-[9px] font-extrabold ${item.status === "active" ? "bg-emerald-50 text-emerald-700" : item.status === "rejected" ? "bg-red-50 text-red-700" : "bg-amber-50 text-amber-700"}`}>{STATUS_LABELS[item.status]}</span></div>
                    <p className="mt-3 line-clamp-2 text-[11px] leading-5 text-slate-500">{item.description}</p>
                  </button>
                ))}
              </div>
            )}
          </>
        )}

        {selected && (
          <>
            <section className="rounded-[22px] bg-white p-4 shadow-sm ring-1 ring-slate-100">
              <div className="flex items-center justify-between"><h2 className="text-[17px] font-extrabold text-slate-950">{selected.name}</h2><span className="rounded-full bg-amber-50 px-2.5 py-1 text-[10px] font-extrabold text-amber-700">{STATUS_LABELS[selected.status]}</span></div>
              <p className="mt-3 text-[11px] leading-5 text-slate-600">{selected.description}</p>
            </section>
            <section className="rounded-[22px] bg-white p-4 text-[11px] leading-6 text-slate-600 shadow-sm ring-1 ring-slate-100">
              <h3 className="mb-2 text-[14px] font-extrabold text-slate-900">申请资料</h3>
              <p><strong>主体类型：</strong>{selected.application?.entity_type === "company" ? "企业" : "个人"}</p>
              <p><strong>主体名称：</strong>{selected.application?.entity_name || "--"}</p>
              <p><strong>联系人：</strong>{selected.application?.contact_name || "--"}</p>
              <p><strong>联系电话：</strong>{selected.application?.contact_phone || "--"}</p>
              <p><strong>主营品类：</strong>{selected.application?.product_categories?.join("、") || "--"}</p>
              <p><strong>提交时间：</strong>{formatDate(selected.submitted_at)}</p>
            </section>

            {selected.status === "pending" && (
              <section className="rounded-[22px] bg-white p-4 shadow-sm ring-1 ring-slate-100">
                <h3 className="mb-2 text-[14px] font-extrabold text-slate-900">审核决定</h3>
                <textarea value={reason} onChange={event => setReason(event.target.value)} placeholder="驳回时必须填写需要修改的具体内容" className="h-24 w-full resize-none rounded-[14px] bg-slate-50 p-3 text-[11px] leading-5 outline-none ring-1 ring-slate-200" />
                <div className="mt-3 grid grid-cols-2 gap-2">
                  <button disabled={busy || reason.trim().length < 4} onClick={() => void review("reject")} className="flex h-11 items-center justify-center gap-2 rounded-[14px] bg-red-50 text-[12px] font-extrabold text-red-700 disabled:opacity-35"><XCircle size={15} />退回修改</button>
                  <button disabled={busy} onClick={() => void review("approve")} className="flex h-11 items-center justify-center gap-2 rounded-[14px] bg-emerald-600 text-[12px] font-extrabold text-white disabled:opacity-40"><CheckCircle2 size={15} />审核通过</button>
                </div>
              </section>
            )}

            {selected.status !== "pending" && <section className="flex items-center gap-3 rounded-[18px] bg-white p-4 text-[11px] text-slate-600 ring-1 ring-slate-100"><Clock3 size={17} className="text-slate-400" /><span>审核完成时间：{formatDate(selected.reviewed_at)}</span></section>}
          </>
        )}

        {notice && <p className="rounded-[14px] bg-slate-900 px-3 py-2.5 text-center text-[11px] font-bold text-white">{notice}</p>}
      </main>
    </div>
  );
}
