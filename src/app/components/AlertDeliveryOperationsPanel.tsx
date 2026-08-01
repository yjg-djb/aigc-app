import { useCallback,useRef,useState } from "react";
import {
  CheckCircle2,
  ChevronRight,
  Clock3,
  History,
  Loader2,
  LockKeyhole,
  RefreshCw,
  RotateCcw,
  Send,
  ShieldCheck,
  TriangleAlert,
} from "lucide-react";

import { useAsyncLoad } from "../hooks/useAsyncLoad";
import {
  getAlertDeliveryJobDetail,
  listAlertDeliveryOperations,
  requeueAlertDeliveryJob,
} from "../services/api/aiOperations";
import { describeApiError,formatApiErrorMessage } from "../services/api/errors";
import type {
  AlertDeliveryAttempt,
  AlertDeliveryJob,
  AlertDeliveryJobDetail,
  AlertDeliveryOperationsPage,
  AlertDeliveryStatus,
  AlertDeliveryStatusScope,
} from "../services/api/types";

const DEMO_CHECKED_AT="2026-08-01T03:10:00.000Z";
const DEMO_JOBS:AlertDeliveryJob[]=[
  {id:"81000000-0000-4000-8000-000000000001",alertCode:"api_error_rate",severity:"critical",alertState:"open",status:"processing",providerCode:"notifier-primary",attemptCount:2,maxAttempts:5,availableAt:"2026-08-01T03:05:00.000Z",leaseExpiresAt:"2026-08-01T03:11:20.000Z",lastErrorCode:null,actualValue:7.4,targetValue:5,unit:"percent",observedAt:"2026-08-01T03:04:00.000Z",deliveredAt:null,deadLetteredAt:null,createdAt:"2026-08-01T03:04:01.000Z",updatedAt:"2026-08-01T03:09:20.000Z"},
  {id:"81000000-0000-4000-8000-000000000002",alertCode:"ai_queue_oldest",severity:"warning",alertState:"open",status:"queued",providerCode:null,attemptCount:0,maxAttempts:5,availableAt:"2026-08-01T03:08:00.000Z",leaseExpiresAt:null,lastErrorCode:null,actualValue:740,targetValue:600,unit:"seconds",observedAt:"2026-08-01T03:08:00.000Z",deliveredAt:null,deadLetteredAt:null,createdAt:"2026-08-01T03:08:01.000Z",updatedAt:"2026-08-01T03:08:01.000Z"},
  {id:"81000000-0000-4000-8000-000000000003",alertCode:"worker_availability",severity:"critical",alertState:"open",status:"dead_letter",providerCode:"notifier-primary",attemptCount:5,maxAttempts:5,availableAt:"2026-08-01T02:42:00.000Z",leaseExpiresAt:null,lastErrorCode:"ALERT_DELIVERY_PROVIDER_UNAVAILABLE",actualValue:0,targetValue:1,unit:"count",observedAt:"2026-08-01T02:40:00.000Z",deliveredAt:null,deadLetteredAt:"2026-08-01T03:01:00.000Z",createdAt:"2026-08-01T02:40:01.000Z",updatedAt:"2026-08-01T03:01:00.000Z"},
  {id:"81000000-0000-4000-8000-000000000004",alertCode:"web_lcp_p75",severity:"warning",alertState:"recovered",status:"delivered",providerCode:"notifier-primary",attemptCount:1,maxAttempts:5,availableAt:"2026-08-01T02:22:00.000Z",leaseExpiresAt:null,lastErrorCode:null,actualValue:2180,targetValue:2500,unit:"milliseconds",observedAt:"2026-08-01T02:21:00.000Z",deliveredAt:"2026-08-01T02:22:14.000Z",deadLetteredAt:null,createdAt:"2026-08-01T02:21:01.000Z",updatedAt:"2026-08-01T02:22:14.000Z"},
];

const DEMO_ATTEMPTS:Record<string,AlertDeliveryAttempt[]>={
  "81000000-0000-4000-8000-000000000001":[
    {id:"12",attemptNumber:2,providerCode:"notifier-primary",outcome:"retry",errorCode:"ALERT_DELIVERY_TIMEOUT",hasDeliveryReference:false,attemptedAt:"2026-08-01T03:06:00.000Z"},
    {id:"11",attemptNumber:1,providerCode:"notifier-primary",outcome:"retry",errorCode:"ALERT_DELIVERY_RATE_LIMITED",hasDeliveryReference:false,attemptedAt:"2026-08-01T03:04:30.000Z"},
  ],
  "81000000-0000-4000-8000-000000000003":[
    {id:"25",attemptNumber:5,providerCode:"notifier-primary",outcome:"dead_letter",errorCode:"ALERT_DELIVERY_PROVIDER_UNAVAILABLE",hasDeliveryReference:false,attemptedAt:"2026-08-01T03:01:00.000Z"},
    {id:"24",attemptNumber:4,providerCode:"notifier-primary",outcome:"retry",errorCode:"ALERT_DELIVERY_TIMEOUT",hasDeliveryReference:false,attemptedAt:"2026-08-01T02:54:00.000Z"},
    {id:"23",attemptNumber:3,providerCode:"notifier-primary",outcome:"retry",errorCode:"ALERT_DELIVERY_TIMEOUT",hasDeliveryReference:false,attemptedAt:"2026-08-01T02:49:00.000Z"},
  ],
  "81000000-0000-4000-8000-000000000004":[
    {id:"8",attemptNumber:1,providerCode:"notifier-primary",outcome:"delivered",errorCode:null,hasDeliveryReference:true,attemptedAt:"2026-08-01T02:22:14.000Z"},
  ],
};

const DEMO_ADAPTER={providerCode:null,adapterAvailable:false,configured:false,ready:false,message:"演示环境未接入外部告警供应商，安全重排保持锁定。"};
const STATUS_LABELS:Record<AlertDeliveryStatus,string>={queued:"等待投递",processing:"投递中",delivered:"已送达",dead_letter:"死信"};
const SCOPE_OPTIONS:Array<{id:AlertDeliveryStatusScope;label:string}>=[
  {id:"active",label:"进行中"},{id:"dead_letter",label:"死信"},{id:"delivered",label:"已送达"},
];
const ERROR_LABELS:Record<string,string>={
  ALERT_DELIVERY_TIMEOUT:"供应商响应超时",
  ALERT_DELIVERY_RATE_LIMITED:"供应商触发限流",
  ALERT_DELIVERY_PROVIDER_UNAVAILABLE:"供应商暂不可用",
  ALERT_DELIVERY_LEASE_EXPIRED:"处理租约已过期",
  ALERT_DELIVERY_MANUAL_REQUEUE:"管理员已安全重排",
};

function demoPage(scope:AlertDeliveryStatusScope):AlertDeliveryOperationsPage {
  const items=DEMO_JOBS.filter(job => scope === "active"
    ? job.status === "queued" || job.status === "processing"
    : scope === "all" || job.status === scope);
  return {
    overview:{checkedAt:DEMO_CHECKED_AT,queuedCount:1,retryWaitCount:0,processingCount:1,expiredLeaseCount:0,deadLetterCount:1,delivered24hCount:14,oldestQueuedAt:"2026-08-01T03:08:01.000Z",oldestQueuedSeconds:119,lastDeliveredAt:"2026-08-01T02:22:14.000Z"},
    items,has_more:false,next_cursor:null,adapter:DEMO_ADAPTER,capabilities:{canRequeue:false},
  };
}

function demoDetail(job:AlertDeliveryJob):AlertDeliveryJobDetail {
  return {job,attempts:{items:DEMO_ATTEMPTS[job.id] || [],has_more:false,next_cursor:null},adapter:DEMO_ADAPTER,capabilities:{canRequeue:false}};
}

function dateTime(value:string | null) {
  return value ? new Intl.DateTimeFormat("zh-CN",{month:"numeric",day:"numeric",hour:"2-digit",minute:"2-digit",second:"2-digit"}).format(new Date(value)) : "—";
}

function waitTime(seconds:number) {
  if (seconds < 60) return `${seconds} 秒`;
  if (seconds < 3600) return `${Math.round(seconds / 60)} 分钟`;
  return `${(seconds / 3600).toFixed(1)} 小时`;
}

function metricValue(job:AlertDeliveryJob) {
  if (job.unit === "milliseconds") return `${Math.round(job.actualValue)} ms`;
  if (job.unit === "seconds") return waitTime(job.actualValue);
  if (job.unit === "percent") return `${job.actualValue}%`;
  return String(job.actualValue);
}

function statusTone(status:AlertDeliveryStatus) {
  if (status === "dead_letter") return "bg-rose-50 text-rose-700";
  if (status === "delivered") return "bg-emerald-50 text-emerald-700";
  if (status === "processing") return "bg-cyan-50 text-cyan-700";
  return "bg-amber-50 text-amber-700";
}

function DeliveryRail({status}:{status:AlertDeliveryStatus}) {
  const terminal=status === "dead_letter" ? "死信" : "送达";
  const activeIndex=status === "queued" ? 0 : status === "processing" ? 1 : 2;
  return <div className="mt-3 grid grid-cols-3 gap-1" aria-label={`投递状态：${STATUS_LABELS[status]}`}>
    {["入队","投递",terminal].map((label,index) => <div key={label} className="min-w-0">
      <div className={`h-1.5 rounded-full ${index > activeIndex ? "bg-slate-100" : index === 2 && status === "dead_letter" ? "bg-rose-500" : index === activeIndex && status === "processing" ? "bg-cyan-500" : "bg-slate-900"}`}/>
      <p className={`mt-1 text-[8px] font-bold ${index <= activeIndex ? "text-slate-600" : "text-slate-300"}`}>{label}</p>
    </div>)}
  </div>;
}

export function AlertDeliveryOperationsPanel({
  presentationDemo,
  canManage,
}:{
  presentationDemo:boolean;
  canManage:boolean;
}) {
  const [scope,setScope]=useState<AlertDeliveryStatusScope>("active");
  const [page,setPage]=useState<AlertDeliveryOperationsPage | null>(presentationDemo ? demoPage("active") : null);
  const [selected,setSelected]=useState<AlertDeliveryJobDetail | null>(null);
  const [loading,setLoading]=useState(!presentationDemo);
  const [loadingMore,setLoadingMore]=useState(false);
  const [detailLoading,setDetailLoading]=useState(false);
  const [busy,setBusy]=useState(false);
  const [error,setError]=useState("");
  const [notice,setNotice]=useState("");
  const [reason,setReason]=useState("");
  const actionRef=useRef<{signature:string;key:string} | null>(null);

  const load=useCallback(async () => {
    setLoading(true);setError("");setSelected(null);setReason("");setNotice("");
    try {
      setPage(presentationDemo ? demoPage(scope) : await listAlertDeliveryOperations(scope,{limit:20}));
    } catch (loadError) {
      setError(formatApiErrorMessage(describeApiError(loadError,"告警外送队列暂时无法载入")));
    } finally { setLoading(false); }
  },[presentationDemo,scope]);
  useAsyncLoad(load);

  const loadMore=async () => {
    if (!page?.next_cursor || loadingMore) return;
    setLoadingMore(true);setNotice("");
    try {
      const next=await listAlertDeliveryOperations(scope,{cursor:page.next_cursor,limit:20});
      setPage(current => current ? {...next,items:[...current.items,...next.items]} : next);
    } catch (loadError) {
      setNotice(formatApiErrorMessage(describeApiError(loadError,"下一页告警外送任务载入失败")));
    } finally { setLoadingMore(false); }
  };

  const openDetail=async (job:AlertDeliveryJob) => {
    setDetailLoading(true);setNotice("");setReason("");actionRef.current=null;
    try {
      setSelected(presentationDemo ? demoDetail(job) : await getAlertDeliveryJobDetail(job.id,{limit:20}));
    } catch (detailError) {
      setNotice(formatApiErrorMessage(describeApiError(detailError,"投递轨迹暂时无法载入")));
    } finally { setDetailLoading(false); }
  };

  const requeue=async () => {
    const job=selected?.job;
    const requeueAllowed=selected?.capabilities.canRequeue === true;
    if (!job?.updatedAt || job.status !== "dead_letter" || !canManage || !requeueAllowed || reason.trim().length < 4) return;
    if (!window.confirm("只会使用该任务原供应商重新排队，并保留全部尝试和审计记录。确认继续吗？")) return;
    const signature=`${job.id}:${job.updatedAt}:${reason.trim()}`;
    const key=actionRef.current?.signature === signature ? actionRef.current.key : crypto.randomUUID();
    actionRef.current={signature,key};setBusy(true);setNotice("");
    try {
      await requeueAlertDeliveryJob(job.id,{expected_updated_at:job.updatedAt,reason:reason.trim()},key);
      setNotice("死信任务已使用原供应商安全重排，审计记录已写入。");
      setSelected(null);setReason("");actionRef.current=null;
      const refreshed=await listAlertDeliveryOperations(scope,{limit:20});
      setPage(refreshed);
    } catch (actionError) {
      const failure=describeApiError(actionError,"告警外送任务重排失败");
      setNotice(formatApiErrorMessage(failure));
      if (!failure.retryable) actionRef.current=null;
      if (failure.recoveryAction === "refresh") await load();
    } finally { setBusy(false); }
  };

  const overview=page?.overview;
  return <section className="overflow-hidden rounded-2xl bg-slate-950 text-white shadow-xl">
    <div className="border-b border-white/10 px-4 pb-4 pt-4">
      <div className="flex items-start justify-between gap-3">
        <div>
          <div className="flex items-center gap-2 text-cyan-300"><Send size={15}/><p className="text-[9px] font-extrabold tracking-widest">ALERT DELIVERY</p></div>
          <h3 className="mt-1 text-[15px] font-extrabold">告警外送运维轨道</h3>
          <p className="mt-1 text-[9px] leading-4 text-slate-400">只展示状态码和投递轨迹；接收人、凭据、原始错误与供应商响应不会进入后台。</p>
        </div>
        <button type="button" onClick={() => void load()} disabled={loading} aria-label="刷新告警外送队列" className="flex h-9 w-9 flex-shrink-0 items-center justify-center rounded-full bg-white/10 text-cyan-200 outline-none ring-1 ring-white/10 focus-visible:ring-2 focus-visible:ring-violet-300 disabled:opacity-50">
          <RefreshCw size={14} className={loading ? "animate-spin" : ""}/>
        </button>
      </div>
      <div className="mt-4 grid grid-cols-4 gap-1.5">
        <Pulse label="等待" value={overview?.queuedCount ?? 0} tone="text-amber-300"/>
        <Pulse label="投递中" value={overview?.processingCount ?? 0} tone="text-cyan-200"/>
        <Pulse label="24h 送达" value={overview?.delivered24hCount ?? 0} tone="text-emerald-200"/>
        <Pulse label="死信" value={overview?.deadLetterCount ?? 0} tone="text-rose-200"/>
      </div>
      <div className="mt-3 flex flex-wrap items-center gap-2 text-[8px] text-slate-400">
        <span>最久等待 {overview ? waitTime(overview.oldestQueuedSeconds) : "—"}</span>
        <span>重试退避 {overview?.retryWaitCount ?? 0}</span>
        <span className={overview?.expiredLeaseCount ? "font-bold text-rose-200" : ""}>过期租约 {overview?.expiredLeaseCount ?? 0}</span>
      </div>
    </div>

    <div className="bg-slate-50 p-3 text-slate-950">
      <div className={`mb-3 flex items-start gap-2 rounded-xl px-3 py-2.5 ${page?.adapter.ready ? "bg-emerald-50 text-emerald-800" : "bg-amber-50 text-amber-800"}`}>
        {page?.adapter.ready ? <ShieldCheck size={15} className="mt-0.5 flex-shrink-0"/> : <LockKeyhole size={15} className="mt-0.5 flex-shrink-0"/>}
        <div><p className="text-[9px] font-extrabold">{page?.adapter.ready ? `供应商 ${page.adapter.providerCode} 已就绪` : "外送恢复操作已锁定"}</p><p className="mt-0.5 text-[8px] leading-4 opacity-75">{page?.adapter.message || "正在核对供应商适配器状态。"}</p></div>
      </div>

      <div role="tablist" aria-label="告警外送任务范围" className="grid grid-cols-3 gap-1 rounded-xl bg-slate-200 p-1">
        {SCOPE_OPTIONS.map(option => <button key={option.id} type="button" role="tab" aria-selected={scope === option.id} onClick={() => setScope(option.id)} className={`h-8 rounded-[10px] text-[9px] font-extrabold outline-none focus-visible:ring-2 focus-visible:ring-violet-300 ${scope === option.id ? "bg-white text-slate-950 shadow-sm" : "text-slate-500"}`}>{option.label}</button>)}
      </div>

      {error ? <div role="alert" className="mt-3 rounded-2xl bg-rose-50 p-4 text-center"><TriangleAlert size={18} className="mx-auto text-rose-500"/><p className="mt-2 text-[9px] font-bold text-rose-700">{error}</p></div>
        : loading && !page ? <div className="flex items-center justify-center gap-2 py-12 text-[9px] font-bold text-slate-400"><Loader2 size={15} className="animate-spin"/>正在读取投递轨迹</div>
          : <div className="mt-3 space-y-2">
            {page?.items.map(job => <button key={job.id} type="button" onClick={() => void openDetail(job)} className={`w-full rounded-2xl bg-white p-3 text-left outline-none ring-1 transition focus-visible:ring-2 focus-visible:ring-violet-300 ${selected?.job.id === job.id ? "ring-indigo-100" : "ring-slate-100"}`}>
              <div className="flex items-start justify-between gap-3"><div className="min-w-0"><p className={`text-[8px] font-extrabold ${job.severity === "critical" ? "text-rose-600" : "text-amber-600"}`}>{job.alertCode} · {metricValue(job)}</p><p className="mt-1 truncate text-[11px] font-extrabold text-slate-900">{job.alertState === "recovered" ? "恢复通知" : "异常通知"} · 尝试 {job.attemptCount}/{job.maxAttempts}</p></div><div className="flex flex-shrink-0 items-center gap-1.5"><span className={`rounded-full px-2 py-1 text-[8px] font-extrabold ${statusTone(job.status)}`}>{STATUS_LABELS[job.status]}</span><ChevronRight size={13} className="text-slate-300"/></div></div>
              <DeliveryRail status={job.status}/>
              <p className="mt-2 text-[8px] text-slate-400">更新 {dateTime(job.updatedAt)}{job.lastErrorCode ? ` · ${ERROR_LABELS[job.lastErrorCode] || job.lastErrorCode}` : ""}</p>
            </button>)}
            {!loading && !page?.items.length && <div className="rounded-2xl bg-white px-4 py-8 text-center ring-1 ring-slate-100"><CheckCircle2 size={20} className="mx-auto text-emerald-500"/><p className="mt-2 text-[10px] font-extrabold text-slate-700">当前范围没有投递任务</p><p className="mt-1 text-[8px] text-slate-400">队列状态变化后会自动出现在这里。</p></div>}
            {page?.has_more && <button type="button" onClick={() => void loadMore()} disabled={loadingMore} className="flex h-9 w-full items-center justify-center gap-2 rounded-xl bg-white text-[9px] font-extrabold text-slate-600 ring-1 ring-slate-100 disabled:opacity-50">{loadingMore && <Loader2 size={13} className="animate-spin"/>}加载更多</button>}
          </div>}

      {detailLoading && <div className="mt-3 flex items-center justify-center gap-2 rounded-2xl bg-white py-8 text-[9px] font-bold text-slate-400 ring-1 ring-slate-100"><Loader2 size={14} className="animate-spin"/>正在读取尝试记录</div>}
      {selected && !detailLoading && (
        <DeliveryDetail
          detail={selected}
          canManage={canManage}
          reason={reason}
          setReason={setReason}
          busy={busy}
          onRequeue={() => void requeue()}
        />
      )}
      {notice && <p role="status" className="mt-3 rounded-xl bg-slate-950 px-3 py-2.5 text-center text-[9px] font-bold text-white">{notice}</p>}
    </div>
  </section>;
}

function Pulse({label,value,tone}:{label:string;value:number;tone:string}) {
  return <div className="rounded-xl bg-white/10 px-2 py-2"><p className={`text-[15px] font-extrabold ${tone}`}>{value}</p><p className="mt-0.5 text-[8px] font-bold text-slate-400">{label}</p></div>;
}

function DeliveryDetail({detail,canManage,reason,setReason,busy,onRequeue}:{detail:AlertDeliveryJobDetail;canManage:boolean;reason:string;setReason:(value:string)=>void;busy:boolean;onRequeue:()=>void}) {
  const {job}=detail;
  const canRequeue=job.status === "dead_letter" && canManage && detail.capabilities.canRequeue;
  return <div className="mt-3 space-y-2 rounded-2xl bg-white p-3 ring-1 ring-slate-100">
    <div className="flex items-start justify-between gap-3"><div><p className="text-[8px] font-extrabold text-indigo-600">投递轨迹详情</p><h4 className="mt-1 text-[12px] font-extrabold text-slate-900">{job.alertCode}</h4></div><span className={`rounded-full px-2 py-1 text-[8px] font-extrabold ${statusTone(job.status)}`}>{STATUS_LABELS[job.status]}</span></div>
    <div className="grid grid-cols-2 gap-2 rounded-xl bg-slate-50 p-3 text-[8px] text-slate-500"><p>指标 <strong className="text-slate-700">{metricValue(job)}</strong></p><p>供应商 <strong className="text-slate-700">{job.providerCode || "待领取"}</strong></p><p>观察时间 <strong className="text-slate-700">{dateTime(job.observedAt)}</strong></p><p>版本时间 <strong className="text-slate-700">{dateTime(job.updatedAt)}</strong></p></div>
    <div className="pt-1"><div className="flex items-center justify-between"><div className="flex items-center gap-1.5"><History size={14} className="text-indigo-500"/><p className="text-[9px] font-extrabold text-slate-800">尝试记录</p></div><span className="text-[8px] font-bold text-slate-400">{detail.attempts.items.length} 条</span></div>
      <div className="mt-2 space-y-2">{detail.attempts.items.map(attempt => <AttemptRow key={attempt.id} attempt={attempt}/>)}{!detail.attempts.items.length && <p className="rounded-xl bg-slate-50 px-3 py-3 text-[8px] text-slate-400">任务尚未调用外部供应商。</p>}</div>
    </div>
    {job.status === "dead_letter" && <div className="border-t border-slate-100 pt-3"><div className="flex items-start gap-2"><RotateCcw size={14} className="mt-0.5 flex-shrink-0 text-rose-500"/><div><p className="text-[9px] font-extrabold text-slate-800">同供应商安全重排</p><p className="mt-0.5 text-[8px] leading-4 text-slate-400">要求 AAL2、独立运维权限、当前版本一致；不会清空历史尝试。</p></div></div>
      <textarea value={reason} onChange={event => setReason(event.target.value)} maxLength={500} disabled={!canRequeue || busy} placeholder="填写诊断依据或恢复原因，至少 4 个字符" className="mt-2 h-20 w-full resize-none rounded-xl bg-slate-50 p-3 text-[9px] leading-4 text-slate-700 outline-none ring-1 ring-slate-100 focus-visible:ring-2 focus-visible:ring-violet-300 disabled:opacity-60"/>
      {!detail.adapter.ready && <p className="mt-2 text-[8px] font-bold text-amber-700">供应商适配器未就绪，当前只允许查看证据。</p>}
      {!canManage && <p className="mt-2 text-[8px] font-bold text-amber-700">当前角色只有告警外送读取权限。</p>}
      <button type="button" onClick={onRequeue} disabled={!canRequeue || busy || reason.trim().length < 4} className="mt-2 flex h-10 w-full items-center justify-center gap-2 rounded-xl bg-rose-600 text-[9px] font-extrabold text-white outline-none focus-visible:ring-2 focus-visible:ring-violet-300 focus-visible:ring-offset-2 disabled:bg-slate-200 disabled:text-slate-400">{busy ? <Loader2 size={14} className="animate-spin"/> : <RotateCcw size={14}/>}使用原供应商重新排队</button>
    </div>}
  </div>;
}

function AttemptRow({attempt}:{attempt:AlertDeliveryAttempt}) {
  const success=attempt.outcome === "delivered";
  const terminal=attempt.outcome === "dead_letter";
  return <div className="flex gap-2.5"><div className={`mt-0.5 flex h-6 w-6 flex-shrink-0 items-center justify-center rounded-full ${success ? "bg-emerald-50 text-emerald-600" : terminal ? "bg-rose-50 text-rose-600" : "bg-amber-50 text-amber-600"}`}>{success ? <CheckCircle2 size={13}/> : terminal ? <TriangleAlert size={13}/> : <Clock3 size={13}/>}</div><div className="min-w-0 flex-1 border-b border-slate-100 pb-2"><div className="flex items-center justify-between gap-2"><p className="text-[8px] font-extrabold text-slate-700">第 {attempt.attemptNumber} 次 · {attempt.providerCode}</p><p className="flex-shrink-0 text-[8px] text-slate-400">{dateTime(attempt.attemptedAt)}</p></div><p className="mt-0.5 truncate text-[8px] text-slate-400">{success ? "供应商已确认接收（仅保留引用校验结果）" : ERROR_LABELS[attempt.errorCode || ""] || attempt.errorCode || "等待下一次尝试"}</p></div></div>;
}
