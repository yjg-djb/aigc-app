import { useCallback, useMemo, useRef, useState } from "react";
import {
  Activity,
  ArrowLeft,
  Bot,
  CheckCircle2,
  ChevronRight,
  CircleDollarSign,
  Clock3,
  Gauge,
  ListChecks,
  Loader2,
  RefreshCw,
  RotateCcw,
  ShieldAlert,
  TriangleAlert,
  UserCheck,
  XCircle,
} from "lucide-react";

import { useAsyncLoad } from "../hooks/useAsyncLoad";
import {
  getAiOperationsDashboard,
  getExperienceObservability,
  operateAiManualTask,
} from "../services/api/aiOperations";
import type {
  AiManualTask,
  AiManualTaskAction,
  AiOperationsDashboard,
  ExperienceObservabilitySnapshot,
} from "../services/api/types";
import { describeApiError, formatApiErrorMessage } from "../services/api/errors";
import { ExperienceObservabilityPanel } from "./ExperienceObservabilityPanel";
import { AlertDeliveryOperationsPanel } from "./AlertDeliveryOperationsPanel";

type AiOperationsTab = "overview" | "experience" | "tasks" | "safety" | "queue";

const DEMO_NOW = "2026-07-29T10:30:00.000Z";
const DEMO_TASKS: AiManualTask[] = [
  { id:"10000000-0000-4000-8000-000000000001",deploymentScope:"development",taskType:"generation_failure",sourceType:"generation_job",sourceId:"20000000-0000-4000-8000-000000000001",generationId:"20000000-0000-4000-8000-000000000001",userRef:"用户 7ac913f2",title:"生成任务需要人工处理",priority:"high",status:"open",assignedTo:null,reason:"供应商请求超时，任务已安全释放且没有重复扣费。",resolution:null,createdAt:"2026-07-29T10:12:00.000Z",updatedAt:"2026-07-29T10:12:00.000Z",resolvedAt:null,events:[{ id:"event-ai-1",action:"task_open",fromStatus:null,toStatus:"open",reason:"失败任务自动进入运营队列",actorRef:"系统",createdAt:"2026-07-29T10:12:00.000Z" }] },
  { id:"10000000-0000-4000-8000-000000000002",deploymentScope:"development",taskType:"safety_review",sourceType:"safety_event",sourceId:"30000000-0000-4000-8000-000000000001",safetyEventId:"30000000-0000-4000-8000-000000000001",userRef:"用户 08d4be31",title:"真人与品牌授权需要人工复核",priority:"high",status:"in_progress",assignedTo:"用户 admin-de",reason:"自动规则命中真人肖像与品牌授权边界；运营端不展示原始提示词或图片。",resolution:null,createdAt:"2026-07-29T09:42:00.000Z",updatedAt:"2026-07-29T09:55:00.000Z",resolvedAt:null,events:[{ id:"event-ai-2",action:"claim",fromStatus:"open",toStatus:"in_progress",reason:"转交授权资料核验",actorRef:"用户 admin-de",createdAt:"2026-07-29T09:55:00.000Z" },{ id:"event-ai-3",action:"task_open",fromStatus:null,toStatus:"open",reason:"安全规则要求人工复核",actorRef:"系统",createdAt:"2026-07-29T09:42:00.000Z" }] },
  { id:"10000000-0000-4000-8000-000000000003",deploymentScope:"development",taskType:"quota_review",sourceType:"quota",sourceId:"40000000-0000-4000-8000-000000000001",userRef:"用户 66b010df",title:"单用户生成量接近每日上限",priority:"medium",status:"resolved",assignedTo:"用户 admin-de",reason:"当天准入量达到预警阈值。",resolution:"核对为正常创作高峰，无需临时扩容。",createdAt:"2026-07-29T08:15:00.000Z",updatedAt:"2026-07-29T08:35:00.000Z",resolvedAt:"2026-07-29T08:35:00.000Z",events:[{ id:"event-ai-4",action:"resolve",fromStatus:"in_progress",toStatus:"resolved",reason:"核对为正常创作高峰，无需临时扩容。",actorRef:"用户 admin-de",createdAt:"2026-07-29T08:35:00.000Z" }] },
];

const DEMO_DASHBOARD: AiOperationsDashboard = {
  checkedAt:DEMO_NOW,deploymentScope:"development",
  health:{ ok:true,status:"healthy",reasons:[],worker:{deploymentScope:"development",freshCount:1,totalCount:1,lastHeartbeatAt:"2026-07-29T10:29:53.000Z",heartbeatAgeMs:7000,staleAfterMs:60000,expectedReleaseSha:"demo-release",releaseCompatible:true},queue:{queuedCount:3,activeCount:2,oldestQueuedAt:"2026-07-29T10:26:00.000Z",oldestQueuedAgeMs:240000,alertDepth:10,alertAgeMs:600000},failures:{lastHour:1,lastDay:3,alertCount:5},workers:[{workerId:"50000000-0000-4000-8000-000000000001",runtimeName:"ai-generation-worker",deploymentScope:"development",releaseSha:"demo-release",status:"online",heartbeatAt:"2026-07-29T10:29:53.000Z",processedCount:1842,failedCount:17,lastJobAt:"2026-07-29T10:29:20.000Z",lastErrorAt:"2026-07-29T10:12:00.000Z"}] },
  reliability:{ completed24h:126,failed24h:3,cancelled24h:2,failureRate:2.3 },
  quota:{ dailyLimitPerUser:20,activeLimitPerUser:2,minimumIntervalMs:30000,admissionsToday:148,activeUsers:39,topConsumers:[{userRef:"用户 7ac913f2",count:18},{userRef:"用户 08d4be31",count:12},{userRef:"用户 66b010df",count:9}] },
  cost:{ currency:"USD",todayEstimatedMicros:2180000,monthEstimatedMicros:38640000,invokedAttempts:531,accountingBasis:"estimated",providerBreakdown:[{provider:"openai",model:"gpt-image-2",attempts:407,estimatedCostMicros:30180000},{provider:"doubao",model:"seedream",attempts:124,estimatedCostMicros:8460000}] },
  safety:{ total24h:164,review24h:2,blocked24h:5,categories:[{category:"brand_ip",count:4},{category:"real_person",count:2},{category:"minor_safety",count:1}],events:[{id:"30000000-0000-4000-8000-000000000001",userRef:"用户 08d4be31",requestType:"product_design",stage:"preflight",decision:"review",enforcementMode:"enforce",policyVersion:"2026-07-25.1",categories:["brand_ip","real_person"],ruleIds:["brand-reference","real-person-likeness"],createdAt:"2026-07-29T09:42:00.000Z"},{id:"30000000-0000-4000-8000-000000000002",userRef:"用户 1cd77a91",requestType:"product_design",stage:"intent",decision:"block",enforcementMode:"enforce",policyVersion:"2026-07-25.1",categories:["minor_safety"],ruleIds:["minor-sexual-content"],createdAt:"2026-07-29T08:58:00.000Z"}] },
  queue:{ jobs:[{id:"20000000-0000-4000-8000-000000000004",userRef:"用户 d0730e12",status:"processing",mode:"live",model:"gpt-image-2",attemptCount:1,failureCategory:null,createdAt:"2026-07-29T10:28:00.000Z",startedAt:"2026-07-29T10:28:12.000Z",completedAt:null},{id:"20000000-0000-4000-8000-000000000003",userRef:"用户 7ac913f2",status:"queued",mode:"live",model:"gpt-image-2",attemptCount:0,failureCategory:null,createdAt:"2026-07-29T10:26:00.000Z",startedAt:null,completedAt:null},{id:"20000000-0000-4000-8000-000000000001",userRef:"用户 7ac913f2",status:"failed",mode:"live",model:"gpt-image-2",attemptCount:2,failureCategory:"timeout",createdAt:"2026-07-29T10:08:00.000Z",startedAt:"2026-07-29T10:09:00.000Z",completedAt:"2026-07-29T10:12:00.000Z"}] },
  manual:{ open:1,inProgress:1,highPriority:2,tasks:DEMO_TASKS },
};

const DEMO_EXPERIENCE:ExperienceObservabilitySnapshot = {
  checkedAt:DEMO_NOW,
  windowMinutes:15,
  status:"healthy",
  sampleCount:184,
  vitals:{
    lcp:{sampleCount:32,p75:1840,p95:2760,good:27,needsImprovement:4,poor:1},
    cls:{sampleCount:32,p75:0.043,p95:0.12,good:29,needsImprovement:3,poor:0},
    fcp:{sampleCount:32,p75:920,p95:1520,good:31,needsImprovement:1,poor:0},
    ttfb:{sampleCount:32,p75:218,p95:480,good:32,needsImprovement:0,poor:0},
    interactionLatency:{sampleCount:18,p75:126,p95:244,good:16,needsImprovement:2,poor:0},
  },
  api:{requests:38,errors:1,errorRate:2.6,p75:286,p95:820,networkErrors:1,serverErrors:0},
  frontend:{errors:0,unhandledRejections:0,resourceErrors:1},
  routes:[
    {routeGroup:"create",count:54,poorCount:1},
    {routeGroup:"market",count:43,poorCount:0},
    {routeGroup:"merchant",count:31,poorCount:0},
    {routeGroup:"platform",count:28,poorCount:0},
    {routeGroup:"home",count:28,poorCount:0},
  ],
  issues:[],
  storage:"demo",
  deploymentScope:"development",
  releaseSha:"demo-release",
  retentionDays:null,
  operational:{
    workers:{freshCount:1,staleCount:0},
    aiQueue:{queuedCount:3,oldestQueuedSeconds:240},
    creditReservations:{reservedCount:2,staleCount:0},
    afterSales:{backlogCount:7,oldestSeconds:18600},
    refunds:{processingCount:2,staleCount:0,failed24h:0},
    catalogTasks:{activeCount:4,failed24h:0},
  },
  slo:{
    status:"healthy",
    warningCount:0,
    criticalCount:0,
    evaluatedCount:12,
    objectives:[
      {code:"web_lcp_p75",label:"主要内容呈现 P75",actual:1840,target:2500,unit:"milliseconds",status:"met"},
      {code:"web_interaction_p75",label:"最长交互响应 P75",actual:126,target:200,unit:"milliseconds",status:"met"},
      {code:"api_latency_p95",label:"API 响应 P95",actual:820,target:2500,unit:"milliseconds",status:"met"},
      {code:"api_error_rate",label:"API 错误率",actual:2.6,target:5,unit:"percent",status:"met"},
      {code:"frontend_runtime_errors",label:"前端运行异常",actual:0,target:0,unit:"count",status:"met"},
      {code:"worker_availability",label:"在线 Worker",actual:1,target:1,unit:"count",status:"met"},
      {code:"ai_queue_depth",label:"AI 排队任务",actual:3,target:10,unit:"count",status:"met"},
      {code:"ai_queue_oldest",label:"AI 最长等待",actual:240,target:600,unit:"seconds",status:"met"},
      {code:"credit_reservation_stale",label:"额度结算漂移",actual:0,target:0,unit:"count",status:"met"},
      {code:"after_sale_backlog",label:"售后处理中",actual:7,target:20,unit:"count",status:"met"},
      {code:"refund_processing_stale",label:"退款处理超时",actual:0,target:0,unit:"count",status:"met"},
      {code:"catalog_task_backlog",label:"商品批量任务积压",actual:4,target:10,unit:"count",status:"met"},
    ],
  },
  privacy:{accountIdentifiers:false,rawUrls:false,errorMessages:false,promptsOrAssets:false},
};

const TABS: Array<{id:AiOperationsTab;label:string}> = [{id:"overview",label:"运营总览"},{id:"experience",label:"体验质量"},{id:"tasks",label:"人工任务"},{id:"safety",label:"安全事件"},{id:"queue",label:"生成队列"}];
const TASK_LABELS: Record<AiManualTask["taskType"],string> = { generation_failure:"生成失败",safety_review:"安全复核",cost_anomaly:"成本异常",worker_incident:"Worker 异常",quota_review:"额度复核" };
const STATUS_LABELS: Record<AiManualTask["status"],string> = { open:"待接管",in_progress:"处理中",resolved:"已解决",dismissed:"已忽略" };
const JOB_STATUS: Record<string,string> = { queued:"排队中",processing:"生成中",completed:"已完成",failed:"失败",cancel_requested:"取消中",cancelled:"已取消" };
const FAILURE_LABELS: Record<string,string> = { timeout:"供应商超时",rate_limited:"限流/额度",safety:"安全策略",provider:"供应商异常",unknown:"待进一步诊断" };

function dateTime(value?: string | null) { return value ? new Intl.DateTimeFormat("zh-CN",{month:"numeric",day:"numeric",hour:"2-digit",minute:"2-digit"}).format(new Date(value)) : "—"; }
function money(micros:number,currency:string) { return new Intl.NumberFormat("zh-CN",{style:"currency",currency,maximumFractionDigits:2}).format(micros / 1_000_000); }
function taskTone(task:AiManualTask) { return task.status === "resolved" ? "bg-emerald-50 text-emerald-700" : task.status === "dismissed" ? "bg-slate-100 text-slate-500" : ["high","critical"].includes(task.priority) ? "bg-rose-50 text-rose-700" : "bg-amber-50 text-amber-700"; }

export function PlatformAiOperationsPage({ onBack,presentationDemo,canManage,canManageObservability=canManage }:{onBack:()=>void;presentationDemo:boolean;canManage:boolean;canManageObservability?:boolean}) {
  const [dashboard,setDashboard] = useState<AiOperationsDashboard | null>(presentationDemo ? DEMO_DASHBOARD : null);
  const [experience,setExperience] = useState<ExperienceObservabilitySnapshot | null>(presentationDemo ? DEMO_EXPERIENCE : null);
  const [experienceError,setExperienceError] = useState("");
  const [tab,setTab] = useState<AiOperationsTab>("overview");
  const [selectedTaskId,setSelectedTaskId] = useState<string | null>(null);
  const [reason,setReason] = useState("");
  const [loading,setLoading] = useState(!presentationDemo);
  const [busy,setBusy] = useState(false);
  const [error,setError] = useState("");
  const [notice,setNotice] = useState("");
  const actionRef = useRef<{signature:string;key:string} | null>(null);
  const tabRefs = useRef<Array<HTMLButtonElement | null>>([]);
  const selectedTask = dashboard?.manual.tasks.find(item => item.id === selectedTaskId) || null;

  const moveTabFocus = (nextIndex:number) => {
    const normalizedIndex = (nextIndex + TABS.length) % TABS.length;
    setTab(TABS[normalizedIndex].id);
    tabRefs.current[normalizedIndex]?.focus();
    setNotice("");
  };

  const load = useCallback(async () => {
    if (presentationDemo) { setDashboard(DEMO_DASHBOARD);setExperience(DEMO_EXPERIENCE);setLoading(false);setError("");setExperienceError("");return; }
    setLoading(true);setError("");setExperienceError("");
    const [dashboardResult,experienceResult] = await Promise.allSettled([
      getAiOperationsDashboard(),
      getExperienceObservability(),
    ]);
    if (dashboardResult.status === "fulfilled") setDashboard(dashboardResult.value);
    else setError(formatApiErrorMessage(describeApiError(dashboardResult.reason,"AI 运营数据暂时无法载入")));
    if (experienceResult.status === "fulfilled") setExperience(experienceResult.value);
    else setExperienceError(formatApiErrorMessage(describeApiError(experienceResult.reason,"体验质量数据暂时无法载入")));
    setLoading(false);
  },[presentationDemo]);
  useAsyncLoad(load);

  const updateDemoTask = useCallback((task:AiManualTask) => {
    setDashboard(current => {
      if (!current) return current;
      const tasks=current.manual.tasks.map(item => item.id === task.id ? task : item);
      const active=tasks.filter(item => item.status === "open" || item.status === "in_progress");
      return { ...current,manual:{ tasks,open:active.filter(item => item.status === "open").length,inProgress:active.filter(item => item.status === "in_progress").length,highPriority:active.filter(item => item.priority === "high" || item.priority === "critical").length } };
    });
  },[]);

  const runAction = async (action:AiManualTaskAction) => {
    if (!selectedTask || !canManage || reason.trim().length < 4) return;
    if (action === "retry_generation" && !window.confirm("重新排队会再次调用 AI 供应商，可能产生费用并占用用户额度。确认继续吗？")) return;
    const signature=`${selectedTask.id}:${action}:${reason.trim()}`;
    const key=actionRef.current?.signature === signature ? actionRef.current.key : crypto.randomUUID();
    actionRef.current={signature,key};setBusy(true);setNotice("");
    try {
      let updated:AiManualTask;
      if (presentationDemo) {
        const now=new Date().toISOString();
        const nextStatus=action === "claim" ? "in_progress" : action === "dismiss" ? "dismissed" : "resolved";
        updated={ ...selectedTask,status:nextStatus,assignedTo:selectedTask.assignedTo || "当前管理员",resolution:action === "claim" ? selectedTask.resolution : reason.trim(),updatedAt:now,resolvedAt:action === "claim" ? null : now,events:[{id:crypto.randomUUID(),action,fromStatus:selectedTask.status,toStatus:nextStatus,reason:reason.trim(),actorRef:"当前管理员",createdAt:now},...selectedTask.events] };
      } else updated=await operateAiManualTask(selectedTask.id,{action,reason:reason.trim()},key);
      updateDemoTask(updated);setReason("");actionRef.current=null;
      setNotice(action === "claim" ? "人工任务已接管" : action === "retry_generation" ? "生成任务已安全重新排队" : action === "dismiss" ? "任务已忽略并保留审计记录" : "人工任务已标记解决");
      if (!presentationDemo && action === "retry_generation") void load();
    } catch (actionError) { const failure=describeApiError(actionError,"AI 人工任务操作失败");setNotice(formatApiErrorMessage(failure));if (!failure.retryable) actionRef.current=null;if (failure.recoveryAction === "refresh") await load(); }
    finally { setBusy(false); }
  };

  const safetyDecisionCounts = useMemo(() => dashboard ? [{label:"24 小时判定",value:dashboard.safety.total24h},{label:"待人工复核",value:dashboard.safety.review24h},{label:"已阻断",value:dashboard.safety.blocked24h}] : [],[dashboard]);

  return <div className="flex h-full min-h-0 flex-col bg-[#F7F8FB]">
    <header className="flex flex-shrink-0 items-center justify-between px-5 pb-3 pt-11"><button onClick={selectedTask ? () => {setSelectedTaskId(null);setReason("");setNotice("");} : onBack} className="flex h-10 w-10 items-center justify-center rounded-full bg-white ring-1 ring-slate-200" aria-label={selectedTask ? "返回人工任务" : "返回平台总览"}><ArrowLeft size={18}/></button><div className="text-center"><h1 className="text-[18px] font-extrabold text-slate-950">AI 运营中心</h1><p className="text-[10px] font-medium text-slate-600">队列 · 成本 · 安全 · 体验质量</p></div><button onClick={() => void load()} disabled={loading} className="flex h-10 w-10 items-center justify-center rounded-full bg-indigo-50 text-indigo-600" aria-label="刷新运营数据"><RefreshCw size={16} className={loading ? "animate-spin" : ""}/></button></header>
    <main className="min-h-0 flex-1 overflow-y-auto px-4 pb-24 scrollbar-hide"><div className="mx-auto max-w-4xl space-y-3">
      {error ? <div role="alert" className="rounded-[20px] bg-white p-6 text-center ring-1 ring-rose-100"><TriangleAlert size={22} className="mx-auto text-rose-500"/><p className="mt-3 text-[11px] font-bold text-rose-700">{error}</p><button onClick={() => void load()} className="mt-4 rounded-full bg-slate-950 px-5 py-2 text-[10px] font-extrabold text-white">重新加载</button></div> : loading && !dashboard ? <div className="flex items-center justify-center gap-2 py-20 text-[11px] font-bold text-slate-400"><Loader2 size={17} className="animate-spin"/>正在汇总 AI 运营数据</div> : dashboard && !selectedTask && <>
        <div role="tablist" aria-label="AI 运营中心视图" className="flex gap-2 overflow-x-auto rounded-[16px] bg-white p-1 ring-1 ring-slate-100 scrollbar-hide">{TABS.map((item,index) => <button key={item.id} ref={element => {tabRefs.current[index]=element;}} id={`ai-operations-tab-${item.id}`} type="button" role="tab" aria-selected={tab === item.id} aria-controls={`ai-operations-panel-${item.id}`} tabIndex={tab === item.id ? 0 : -1} onKeyDown={event => {if (event.key === "ArrowRight") {event.preventDefault();moveTabFocus(index + 1);} else if (event.key === "ArrowLeft") {event.preventDefault();moveTabFocus(index - 1);} else if (event.key === "Home") {event.preventDefault();moveTabFocus(0);} else if (event.key === "End") {event.preventDefault();moveTabFocus(TABS.length - 1);}}} onClick={() => {setTab(item.id);setNotice("");}} className={`h-9 flex-shrink-0 rounded-[12px] px-3 text-[10px] font-extrabold ${tab === item.id ? "bg-slate-950 text-white" : "text-slate-500"}`}>{item.label}</button>)}</div>
        <div role="tabpanel" id={`ai-operations-panel-${tab}`} aria-labelledby={`ai-operations-tab-${tab}`} tabIndex={0} className="space-y-3">
        {tab === "overview" && <>
          <section className="rounded-[22px] bg-slate-950 p-4 text-white"><div className="flex items-start justify-between"><div><p className="text-[9px] font-extrabold text-cyan-300">{dashboard.deploymentScope.toUpperCase()} 作用域</p><h2 className="mt-1 text-[16px] font-extrabold">{dashboard.health.ok ? "AI 服务运行正常" : "AI 服务需要关注"}</h2><p className="mt-1 text-[9px] text-white/50">只汇总当前部署作用域，不跨环境混合队列与成本。</p></div><Activity size={21} className={dashboard.health.ok ? "text-emerald-300" : "text-amber-300"}/></div><div className="mt-4 grid grid-cols-3 gap-2"><div className="rounded-[13px] bg-white/10 p-2.5"><p className="text-[15px] font-extrabold">{dashboard.health.worker.freshCount}</p><p className="mt-1 text-[8px] text-white/50">在线 Worker</p></div><div className="rounded-[13px] bg-white/10 p-2.5"><p className="text-[15px] font-extrabold">{dashboard.health.queue.queuedCount}</p><p className="mt-1 text-[8px] text-white/50">排队任务</p></div><div className="rounded-[13px] bg-white/10 p-2.5"><p className="text-[15px] font-extrabold">{dashboard.reliability.failureRate}%</p><p className="mt-1 text-[8px] text-white/50">24h 失败率</p></div></div></section>
          <div className="grid grid-cols-2 gap-3"><Metric Icon={ListChecks} label="人工待办" value={dashboard.manual.open + dashboard.manual.inProgress} note={`高优先级 ${dashboard.manual.highPriority}`} onClick={() => setTab("tasks")}/><Metric Icon={CircleDollarSign} label="今日预估成本" value={money(dashboard.cost.todayEstimatedMicros,dashboard.cost.currency)} note="供应商调用估算值"/><Metric Icon={ShieldAlert} label="安全复核" value={dashboard.safety.review24h} note={`24h 阻断 ${dashboard.safety.blocked24h}`} onClick={() => setTab("safety")}/><Metric Icon={Gauge} label="今日准入" value={dashboard.quota.admissionsToday} note={`${dashboard.quota.activeUsers} 个活跃用户`}/></div>
          <section className="rounded-[20px] bg-white p-4 ring-1 ring-slate-100"><div className="flex items-center justify-between"><div><h3 className="text-[12px] font-extrabold text-slate-900">额度与成本边界</h3><p className="mt-1 text-[9px] text-slate-400">每日每用户 {dashboard.quota.dailyLimitPerUser} 次 · 同时 {dashboard.quota.activeLimitPerUser} 个任务</p></div><CircleDollarSign size={17} className="text-indigo-500"/></div><div className="mt-3 space-y-2">{dashboard.cost.providerBreakdown.map(item => <div key={`${item.provider}:${item.model}`} className="flex items-center justify-between rounded-[13px] bg-slate-50 px-3 py-2.5"><div><p className="text-[10px] font-extrabold text-slate-800">{item.provider} · {item.model}</p><p className="mt-0.5 text-[8px] text-slate-400">本月 {item.attempts} 次供应商调用</p></div><p className="text-[11px] font-extrabold text-slate-700">{money(item.estimatedCostMicros,dashboard.cost.currency)}</p></div>)}</div><p className="mt-3 text-[8px] leading-4 text-slate-400">成本为配置单价估算值，不等同于供应商最终账单；对账仍以真实账单为准。</p></section>
          <section className="rounded-[20px] bg-white p-4 ring-1 ring-slate-100"><h3 className="text-[12px] font-extrabold text-slate-900">Worker 与发布一致性</h3><div className="mt-3 space-y-2">{dashboard.health.workers.map(worker => <div key={worker.workerId} className="rounded-[13px] bg-slate-50 px-3 py-2.5"><div className="flex items-center justify-between"><p className="text-[10px] font-extrabold text-slate-800">{worker.runtimeName}</p><span className="rounded-full bg-emerald-50 px-2 py-1 text-[8px] font-extrabold text-emerald-700">{worker.status}</span></div><p className="mt-1 text-[8px] text-slate-400">心跳 {dateTime(worker.heartbeatAt)} · 已处理 {worker.processedCount} · 失败 {worker.failedCount}</p></div>)}</div></section>
        </>}
        {tab === "experience" && <><ExperienceObservabilityPanel snapshot={experience} error={experienceError}/><AlertDeliveryOperationsPanel presentationDemo={presentationDemo} canManage={canManageObservability}/></>}
        {tab === "tasks" && <><div className="grid grid-cols-3 gap-2"><SmallStat label="待接管" value={dashboard.manual.open}/><SmallStat label="处理中" value={dashboard.manual.inProgress}/><SmallStat label="高优先级" value={dashboard.manual.highPriority}/></div><div className="space-y-3">{dashboard.manual.tasks.map(task => <button key={task.id} onClick={() => {setSelectedTaskId(task.id);setReason("");setNotice("");actionRef.current=null;}} className="w-full rounded-[20px] bg-white p-4 text-left ring-1 ring-slate-100"><div className="flex items-start justify-between gap-3"><div className="min-w-0"><p className="text-[9px] font-extrabold text-indigo-600">{TASK_LABELS[task.taskType]} · {task.userRef}</p><h2 className="mt-1 line-clamp-1 text-[13px] font-extrabold text-slate-950">{task.title}</h2><p className="mt-1 line-clamp-2 text-[9px] leading-4 text-slate-500">{task.reason}</p></div><div className="flex items-center gap-2"><span className={`rounded-full px-2 py-1 text-[8px] font-extrabold ${taskTone(task)}`}>{STATUS_LABELS[task.status]}</span><ChevronRight size={14} className="text-slate-300"/></div></div></button>)}</div></>}
        {tab === "safety" && <><div className="grid grid-cols-3 gap-2">{safetyDecisionCounts.map(item => <SmallStat key={item.label} label={item.label} value={item.value}/>)}</div><section className="rounded-[18px] bg-indigo-50 px-4 py-3 text-[9px] leading-4 text-indigo-700">安全运营只展示规则、类别和摘要标识，不展示原始提示词、参考图片、输入指纹或供应商密钥。</section><div className="space-y-3">{dashboard.safety.events.map(event => <div key={event.id} className="rounded-[20px] bg-white p-4 ring-1 ring-slate-100"><div className="flex items-center justify-between"><p className="text-[10px] font-extrabold text-slate-900">{event.requestType} · {event.stage}</p><span className={`rounded-full px-2 py-1 text-[8px] font-extrabold ${event.decision === "block" ? "bg-rose-50 text-rose-700" : event.decision === "review" ? "bg-amber-50 text-amber-700" : "bg-emerald-50 text-emerald-700"}`}>{event.decision}</span></div><p className="mt-2 text-[9px] text-slate-500">{event.userRef} · 策略 {event.policyVersion} · {dateTime(event.createdAt)}</p><div className="mt-2 flex flex-wrap gap-1.5">{event.categories.map(category => <span key={category} className="rounded-full bg-slate-100 px-2 py-1 text-[8px] font-bold text-slate-600">{category}</span>)}</div></div>)}</div></>}
        {tab === "queue" && <><section className="rounded-[18px] bg-white px-4 py-3 ring-1 ring-slate-100"><p className="text-[10px] font-extrabold text-slate-900">队列深度 {dashboard.health.queue.queuedCount} · 处理中 {dashboard.health.queue.activeCount}</p><p className="mt-1 text-[8px] text-slate-400">失败信息已归类，不返回原始错误栈、提示词或输入资产。</p></section><div className="space-y-2">{dashboard.queue.jobs.map(job => <div key={job.id} className="rounded-[18px] bg-white p-3.5 ring-1 ring-slate-100"><div className="flex items-center justify-between"><div><p className="text-[10px] font-extrabold text-slate-900">{job.model}</p><p className="mt-1 text-[8px] text-slate-400">{job.userRef} · 尝试 {job.attemptCount} 次 · {dateTime(job.createdAt)}</p></div><span className={`rounded-full px-2 py-1 text-[8px] font-extrabold ${job.status === "failed" ? "bg-rose-50 text-rose-700" : job.status === "processing" ? "bg-indigo-50 text-indigo-700" : job.status === "completed" ? "bg-emerald-50 text-emerald-700" : "bg-slate-100 text-slate-600"}`}>{JOB_STATUS[job.status] || job.status}</span></div>{job.failureCategory && <p className="mt-2 text-[8px] font-bold text-rose-600">失败分类：{FAILURE_LABELS[job.failureCategory]}</p>}</div>)}</div></>}
        </div>
      </>}
      {dashboard && selectedTask && (
        <TaskDetail
          task={selectedTask}
          reason={reason}
          setReason={setReason}
          busy={busy}
          notice={notice}
          canManage={canManage}
          onAction={runAction}
        />
      )}
    </div></main>
  </div>;
}

function Metric({Icon,label,value,note,onClick}:{Icon:typeof Bot;label:string;value:string|number;note:string;onClick?:()=>void}) { const content=<><div className="flex items-center justify-between"><Icon size={17} className="text-indigo-600"/>{onClick && <ChevronRight size={14} className="text-slate-300"/>}</div><p className="mt-4 text-[20px] font-extrabold text-slate-950">{value}</p><p className="mt-1 text-[10px] font-extrabold text-slate-800">{label}</p><p className="mt-1 text-[8px] text-slate-400">{note}</p></>;return onClick ? <button onClick={onClick} className="rounded-[20px] bg-white p-4 text-left ring-1 ring-slate-100">{content}</button> : <div className="rounded-[20px] bg-white p-4 ring-1 ring-slate-100">{content}</div>; }
function SmallStat({label,value}:{label:string;value:number}) { return <div className="rounded-[15px] bg-white px-3 py-3 text-center ring-1 ring-slate-100"><p className="text-[17px] font-extrabold text-slate-950">{value}</p><p className="mt-1 text-[8px] font-bold text-slate-400">{label}</p></div>; }

function TaskDetail({task,reason,setReason,busy,notice,canManage,onAction}:{task:AiManualTask;reason:string;setReason:(value:string)=>void;busy:boolean;notice:string;canManage:boolean;onAction:(action:AiManualTaskAction)=>void}) {
  const active=task.status === "open" || task.status === "in_progress";
  return <><section className="rounded-[22px] bg-white p-5 ring-1 ring-slate-100"><div className="flex items-start justify-between gap-3"><div><p className="text-[9px] font-extrabold text-indigo-600">{TASK_LABELS[task.taskType]} · {task.deploymentScope}</p><h2 className="mt-1 text-[16px] font-extrabold text-slate-950">{task.title}</h2></div><span className={`rounded-full px-2 py-1 text-[8px] font-extrabold ${taskTone(task)}`}>{STATUS_LABELS[task.status]}</span></div><p className="mt-4 rounded-[14px] bg-slate-50 p-3 text-[10px] leading-5 text-slate-600">{task.reason}</p><div className="mt-3 grid grid-cols-2 gap-2 text-[8px] text-slate-400"><p>来源：{task.sourceType}</p><p>用户：{task.userRef}</p><p>创建：{dateTime(task.createdAt)}</p><p>接管：{task.assignedTo || "待分配"}</p></div>{task.resolution && <div className="mt-3 rounded-[14px] bg-emerald-50 p-3"><p className="text-[8px] font-extrabold text-emerald-700">处理结论</p><p className="mt-1 text-[10px] leading-5 text-emerald-800">{task.resolution}</p></div>}</section>
    {active && <section className="rounded-[22px] bg-white p-4 ring-1 ring-slate-100"><div className="flex items-center gap-2"><UserCheck size={16} className="text-indigo-600"/><div><h3 className="text-[11px] font-extrabold text-slate-900">人工处置</h3><p className="mt-0.5 text-[8px] text-slate-400">原因、操作者、状态和请求编号将写入不可变审计。</p></div></div><textarea value={reason} onChange={event => setReason(event.target.value)} disabled={!canManage || busy} maxLength={500} placeholder="填写诊断依据或处理结论，至少 4 个字符" className="mt-3 min-h-20 w-full resize-none rounded-[14px] bg-slate-50 p-3 text-[10px] leading-5 text-slate-700 outline-none ring-1 ring-slate-100 disabled:opacity-50"/>{!canManage && <p className="mt-2 text-[8px] font-bold text-amber-600">当前角色只有 AI 运营读取权限。</p>}<div className="mt-3 grid grid-cols-2 gap-2">{task.status === "open" && <ActionButton Icon={UserCheck} label="接管任务" disabled={!canManage || busy || reason.trim().length < 4} onClick={() => onAction("claim")}/>} {task.taskType === "generation_failure" && <ActionButton Icon={RotateCcw} label="重新排队" disabled={!canManage || busy || reason.trim().length < 4} onClick={() => onAction("retry_generation")}/>}<ActionButton Icon={CheckCircle2} label="标记解决" disabled={!canManage || busy || reason.trim().length < 4} onClick={() => onAction("resolve")}/><ActionButton Icon={XCircle} label="忽略告警" disabled={!canManage || busy || reason.trim().length < 4} onClick={() => onAction("dismiss")}/></div></section>}
    {notice && <p className="rounded-[14px] bg-slate-950 px-3 py-2.5 text-center text-[10px] font-bold text-white">{notice}</p>}
    <section className="rounded-[22px] bg-white p-4 ring-1 ring-slate-100"><div className="flex items-center justify-between"><h3 className="text-[11px] font-extrabold text-slate-900">运营处理历史</h3><span className="text-[8px] font-bold text-slate-400">{task.events.length} 条</span></div><div className="mt-3 space-y-3">{task.events.map(event => <div key={event.id} className="border-l-2 border-slate-100 pl-3"><div className="flex items-center justify-between"><p className="text-[9px] font-extrabold text-slate-700">{event.action}</p><p className="text-[8px] text-slate-400">{dateTime(event.createdAt)}</p></div><p className="mt-1 text-[8px] leading-4 text-slate-500">{event.fromStatus || "创建"} → {event.toStatus} · {event.reason}</p><p className="mt-0.5 text-[8px] text-slate-300">{event.actorRef}</p></div>)}</div></section>
  </>;
}

function ActionButton({Icon,label,disabled,onClick}:{Icon:typeof Clock3;label:string;disabled:boolean;onClick:()=>void}) { return <button onClick={onClick} disabled={disabled} className="flex h-10 items-center justify-center gap-1.5 rounded-[12px] bg-slate-950 text-[9px] font-extrabold text-white disabled:bg-slate-200 disabled:text-slate-400"><Icon size={14}/>{label}</button>; }
