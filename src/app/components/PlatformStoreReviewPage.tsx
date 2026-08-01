import { useCallback,useEffect,useState } from "react";
import { Ban,CheckCircle2,ChevronLeft,Clock3,Loader2,RotateCcw,ShieldCheck,Store,XCircle } from "lucide-react";
import {
  listStoreApplications,
  listStoreGovernanceHistory,
  reviewStoreApplication,
  updateStoreQualification,
} from "../features/merchant/api";
import type { StoreApplication,StoreApplicationStatus,StoreGovernanceEvent } from "../features/merchant/types";

const STATUS_LABELS: Record<StoreApplicationStatus,string>={ draft:"草稿",pending:"待审核",active:"营业中",rejected:"已驳回",disabled:"已停用" };
const QUEUES: ReadonlyArray<{ value:"pending"|"active"|"disabled"|"rejected";label:string }>=[
  { value:"pending",label:"待审核" },{ value:"active",label:"营业中" },{ value:"disabled",label:"已停用" },{ value:"rejected",label:"已驳回" },
];

function formatDate(value?: string|null) {
  if (!value) return "--";
  return new Intl.DateTimeFormat("zh-CN",{ year:"numeric",month:"2-digit",day:"2-digit",hour:"2-digit",minute:"2-digit" }).format(new Date(value));
}

function qualificationState(item: StoreApplication): "current"|"expiring"|"expired"|"missing" {
  if (item.qualification_state) return item.qualification_state;
  const expiry=Date.parse(String(item.qualification_expires_at || ""));
  if (!Number.isFinite(expiry)) return "missing";
  if (expiry<=Date.now()) return "expired";
  return expiry-Date.now()<=30*86_400_000 ? "expiring" : "current";
}

function qualificationLabel(item: StoreApplication): string {
  const state=qualificationState(item);
  return state==="current" ? "资质有效" : state==="expiring" ? "30 天内到期" : state==="expired" ? "资质已过期" : "待补资质";
}

export function PlatformStoreReviewPage({ onBack }: { onBack:()=>void }) {
  const [status,setStatus]=useState<"pending"|"active"|"disabled"|"rejected">("pending");
  const [items,setItems]=useState<StoreApplication[]>([]);
  const [selected,setSelected]=useState<StoreApplication|null>(null);
  const [history,setHistory]=useState<StoreGovernanceEvent[]>([]);
  const [reason,setReason]=useState("");
  const [qualificationType,setQualificationType]=useState("");
  const [qualificationNumber,setQualificationNumber]=useState("");
  const [qualificationExpiresAt,setQualificationExpiresAt]=useState("");
  const [qualificationReason,setQualificationReason]=useState("");
  const [loading,setLoading]=useState(true);
  const [busy,setBusy]=useState(false);
  const [notice,setNotice]=useState("");

  const load=useCallback(async()=>{
    setLoading(true);
    try {
      const rows=await listStoreApplications(status);
      setItems(rows);
      setSelected(current=>current ? rows.find(item=>item.id===current.id) || null : null);
    } catch(error) { setNotice(error instanceof Error ? error.message : "无法读取店铺治理队列"); }
    finally { setLoading(false); }
  },[status]);

  useEffect(()=>{ void load(); },[load]);

  const open=async(item: StoreApplication)=>{
    setSelected(item);setReason("");setQualificationType(item.qualification_type || "");setQualificationNumber(item.qualification_number || "");
    setQualificationExpiresAt(item.qualification_expires_at?.slice(0,10) || "");setQualificationReason("");
    try { setHistory(await listStoreGovernanceHistory(item.id)); } catch { setHistory([]); }
  };

  const review=async(decision:"approve"|"reject"|"disable"|"restore")=>{
    if (!selected || busy) return;setBusy(true);setNotice("");
    try {
      await reviewStoreApplication(selected.id,decision,reason.trim());
      setNotice(decision==="approve" ? "店铺已通过审核" : decision==="restore" ? "店铺已恢复营业" : decision==="disable" ? "店铺已停用" : "修改意见已发送给申请人");
      setSelected(null);setReason("");await load();
    } catch(error) { setNotice(error instanceof Error ? error.message : "治理操作失败"); }
    finally { setBusy(false); }
  };

  const saveQualification=async()=>{
    if (!selected || busy) return;setBusy(true);setNotice("");
    try {
      const updated=await updateStoreQualification(selected.id,{
        qualification_type:qualificationType.trim(),qualification_number:qualificationNumber.trim(),
        qualification_expires_at:new Date(`${qualificationExpiresAt}T23:59:59`).toISOString(),reason:qualificationReason.trim(),
      });
      setSelected(updated);setNotice("商家资质已更新");setHistory(await listStoreGovernanceHistory(selected.id));
    } catch(error) { setNotice(error instanceof Error ? error.message : "资质更新失败"); }
    finally { setBusy(false); }
  };

  return <div className="flex h-full flex-col overflow-hidden bg-[#F7F8FB]">
    <header className="flex flex-shrink-0 items-center justify-between px-5 pb-3 pt-11">
      <button onClick={selected ? ()=>setSelected(null) : onBack} className="flex h-10 w-10 items-center justify-center rounded-full bg-white ring-1 ring-slate-200" aria-label={selected ? "返回店铺列表" : "返回市场"}><ChevronLeft size={18}/></button>
      <div className="text-center"><h1 className="text-[18px] font-extrabold text-slate-950">平台店铺治理</h1><p className="text-[10px] text-slate-400">审核、资质与营业状态</p></div>
      <div className="flex h-10 w-10 items-center justify-center rounded-full bg-indigo-50 text-indigo-600"><ShieldCheck size={17}/></div>
    </header>
    <main className="min-h-0 flex-1 space-y-4 overflow-y-auto px-5 pb-8 scrollbar-hide">
      {!selected && <>
        <div className="grid grid-cols-4 gap-1 rounded-[16px] bg-white p-1 ring-1 ring-slate-100">
          {QUEUES.map(item=><button key={item.value} onClick={()=>setStatus(item.value)} className={`h-9 rounded-[12px] text-[10px] font-extrabold ${status===item.value ? "bg-slate-950 text-white" : "text-slate-500"}`}>{item.label}</button>)}
        </div>
        {loading ? <div className="flex items-center justify-center gap-2 py-20 text-[12px] font-bold text-slate-400"><Loader2 size={17} className="animate-spin"/>正在读取治理队列</div>
          : items.length===0 ? <div className="rounded-[22px] bg-white py-16 text-center ring-1 ring-slate-100"><Store size={28} className="mx-auto mb-3 text-slate-300"/><p className="text-[13px] font-extrabold text-slate-700">当前没有{STATUS_LABELS[status]}店铺</p></div>
          : <div className="space-y-3">{items.map(item=><button key={item.id} onClick={()=>void open(item)} className="w-full rounded-[20px] bg-white p-4 text-left shadow-sm ring-1 ring-slate-100">
            <div className="flex items-start justify-between gap-3"><div className="min-w-0"><h2 className="truncate text-[14px] font-extrabold text-slate-950">{item.name}</h2><p className="mt-1 text-[10px] text-slate-400">{item.application?.entity_name || "未填写主体"} · {formatDate(item.submitted_at)}</p></div><span className="rounded-full bg-slate-100 px-2 py-1 text-[9px] font-extrabold text-slate-600">{STATUS_LABELS[item.status]}</span></div>
            <p className="mt-2 text-[10px] font-bold text-indigo-600">{qualificationLabel(item)}</p><p className="mt-2 line-clamp-2 text-[11px] leading-5 text-slate-500">{item.description}</p>
          </button>)}</div>}
      </>}
      {selected && <>
        <section className="rounded-[22px] bg-white p-4 shadow-sm ring-1 ring-slate-100"><div className="flex items-center justify-between"><h2 className="text-[17px] font-extrabold text-slate-950">{selected.name}</h2><span className="rounded-full bg-slate-100 px-2.5 py-1 text-[10px] font-extrabold text-slate-700">{STATUS_LABELS[selected.status]}</span></div><p className="mt-3 text-[11px] leading-5 text-slate-600">{selected.description}</p></section>
        <section className="rounded-[22px] bg-white p-4 text-[11px] leading-6 text-slate-600 shadow-sm ring-1 ring-slate-100"><h3 className="mb-2 text-[14px] font-extrabold text-slate-900">申请资料</h3><p><strong>主体：</strong>{selected.application?.entity_name || "--"}</p><p><strong>联系人：</strong>{selected.application?.contact_name || "--"} / {selected.application?.contact_phone || "--"}</p><p><strong>主营品类：</strong>{selected.application?.product_categories?.join("、") || "--"}</p><p><strong>提交时间：</strong>{formatDate(selected.submitted_at)}</p></section>
        <section className="space-y-3 rounded-[22px] bg-white p-4 shadow-sm ring-1 ring-slate-100"><div><h3 className="text-[14px] font-extrabold text-slate-900">商家资质</h3><p className="mt-1 text-[10px] font-bold text-indigo-600">{qualificationLabel(selected)}</p></div>
          <input value={qualificationType} onChange={event=>setQualificationType(event.target.value)} placeholder="资质类型，如营业执照" className="h-10 w-full rounded-[12px] bg-slate-50 px-3 text-[11px] outline-none ring-1 ring-slate-200"/>
          <input value={qualificationNumber} onChange={event=>setQualificationNumber(event.target.value)} placeholder="资质编号" className="h-10 w-full rounded-[12px] bg-slate-50 px-3 text-[11px] outline-none ring-1 ring-slate-200"/>
          <input type="date" value={qualificationExpiresAt} onChange={event=>setQualificationExpiresAt(event.target.value)} className="h-10 w-full rounded-[12px] bg-slate-50 px-3 text-[11px] outline-none ring-1 ring-slate-200"/>
          <textarea value={qualificationReason} onChange={event=>setQualificationReason(event.target.value)} placeholder="资质核验依据（至少 4 个字符）" className="h-16 w-full resize-none rounded-[12px] bg-slate-50 p-3 text-[11px] outline-none ring-1 ring-slate-200"/>
          <button disabled={busy || qualificationType.trim().length<2 || qualificationNumber.trim().length<4 || !qualificationExpiresAt || qualificationReason.trim().length<4} onClick={()=>void saveQualification()} className="h-10 w-full rounded-[12px] bg-indigo-600 text-[11px] font-extrabold text-white disabled:opacity-35">保存资质</button>
        </section>
        <section className="rounded-[22px] bg-white p-4 shadow-sm ring-1 ring-slate-100"><h3 className="mb-2 text-[14px] font-extrabold text-slate-900">治理决定</h3><textarea value={reason} onChange={event=>setReason(event.target.value)} placeholder="驳回、停用或恢复时填写明确原因" className="h-20 w-full resize-none rounded-[14px] bg-slate-50 p-3 text-[11px] leading-5 outline-none ring-1 ring-slate-200"/>
          {selected.status==="pending" && <div className="mt-3 grid grid-cols-2 gap-2"><button disabled={busy || reason.trim().length<4} onClick={()=>void review("reject")} className="flex h-11 items-center justify-center gap-2 rounded-[14px] bg-red-50 text-[12px] font-extrabold text-red-700 disabled:opacity-35"><XCircle size={15}/>退回修改</button><button disabled={busy || !["current","expiring"].includes(qualificationState(selected))} onClick={()=>void review("approve")} className="flex h-11 items-center justify-center gap-2 rounded-[14px] bg-emerald-600 text-[12px] font-extrabold text-white disabled:opacity-35"><CheckCircle2 size={15}/>审核通过</button></div>}
          {selected.status==="active" && <button disabled={busy || reason.trim().length<4} onClick={()=>void review("disable")} className="mt-3 flex h-11 w-full items-center justify-center gap-2 rounded-[14px] bg-red-50 text-[12px] font-extrabold text-red-700 disabled:opacity-35"><Ban size={15}/>停用店铺</button>}
          {selected.status==="disabled" && <button disabled={busy || reason.trim().length<4 || !["current","expiring"].includes(qualificationState(selected))} onClick={()=>void review("restore")} className="mt-3 flex h-11 w-full items-center justify-center gap-2 rounded-[14px] bg-emerald-600 text-[12px] font-extrabold text-white disabled:opacity-35"><RotateCcw size={15}/>恢复营业</button>}
        </section>
        <section className="rounded-[22px] bg-white p-4 ring-1 ring-slate-100"><h3 className="mb-2 text-[14px] font-extrabold text-slate-900">治理记录</h3>{history.length ? <div className="space-y-2">{history.map(event=><div key={event.id} className="flex items-start gap-2 text-[10px] text-slate-500"><Clock3 size={13} className="mt-0.5"/><span>{formatDate(event.created_at)} · {event.action} · {event.reason || "无备注"}</span></div>)}</div> : <p className="text-[10px] text-slate-400">暂无治理记录</p>}</section>
      </>}
      {notice && <p className="rounded-[14px] bg-slate-900 px-3 py-2.5 text-center text-[11px] font-bold text-white">{notice}</p>}
    </main>
  </div>;
}
