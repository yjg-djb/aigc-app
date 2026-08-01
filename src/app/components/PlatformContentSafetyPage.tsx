import { useCallback, useRef, useState } from "react";
import { Ban, CheckCircle2, ChevronLeft, Clock3, EyeOff, ImageIcon, Loader2, MessageCircle, RotateCcw, ShieldAlert, XCircle } from "lucide-react";
import { useAsyncLoad } from "../hooks/useAsyncLoad";
import { listContentSafetyCaseEvents, moderateContentCase, listContentSafetyCases } from "../services/api/contentSafety";
import { reviewContentPublication, reviewContentPublicationAppeal } from "../services/api/contentPublication";
import type { ContentModerationEvent, ContentResourceType, ContentSafetyCase, ContentSafetyQueue } from "../services/api";
import { describeApiError, formatApiErrorMessage } from "../services/api/errors";
import { OptimizedImage } from "./OptimizedImage";

const CONTENT_CASE_PAGE_SIZE = 20;
const CONTENT_EVENT_PAGE_SIZE = 20;

const QUEUES: ReadonlyArray<{ id:ContentSafetyQueue; label:string }> = [
  { id:"reported",label:"待处理" }, { id:"reviewing",label:"复核中" }, { id:"hidden",label:"已屏蔽" }, { id:"appealed",label:"待申诉" }, { id:"resolved",label:"已结案" },
];
const CATEGORY_LABELS: Record<string,string> = { illegal:"违法违规",abuse:"辱骂骚扰",infringement:"侵权",spam:"垃圾营销",privacy:"隐私泄露",misleading:"虚假误导",other:"其他" };
const ACTION_LABELS: Record<ContentModerationEvent["action"],string> = { report_submit:"提交举报",start_review:"开始复核",hide:"屏蔽内容",dismiss:"驳回举报",restore:"恢复展示",appeal_submit:"提交申诉",appeal_approve:"申诉通过",appeal_reject:"申诉驳回" };

function ago(days:number) { return new Date(Date.now() - days * 24 * 60 * 60 * 1000).toISOString(); }
function event(id:string,resourceType:ContentResourceType,resourceId:string,action:ContentModerationEvent["action"],fromStatus:string,toStatus:string,reason:string,createdAt:string):ContentModerationEvent { return { id,resource_type:resourceType,resource_id:resourceId,actor_role:action === "report_submit" || action === "appeal_submit" ? "consumer" : "platform",action,from_status:fromStatus,to_status:toStatus,reason,created_at:createdAt }; }

const DEMO_CASES:ContentSafetyCase[] = [
  { id:"creation:demo-publication-review",resource_type:"creation",resource_id:"demo-publication-review",owner_id:"demo-creator-review",title:"城市机能夹克 · 用户穿搭",body:"以矿砂和橄榄为主色，展示个人编号与夜间反光细节。",image_url:"https://images.unsplash.com/photo-1551028719-00167b16eac5?auto=format&fit=crop&w=600&q=80",publication_status:"pending_review",moderation_status:"active",created_at:ago(0.5),reports:[],appeals:[],events:[],active_report:null,active_appeal:null },
  { id:"creation:demo-publication-appeal",resource_type:"creation",resource_id:"demo-publication-appeal",owner_id:"demo-creator-appeal",title:"极光折线城市风衣",body:"原创结构线与可替换反光滚边的城市风衣，已补充原创过程说明。",image_url:"https://images.unsplash.com/photo-1539533113208-f6df8cc8b543?auto=format&fit=crop&w=600&q=80",publication_status:"rejected",moderation_status:"active",created_at:ago(4),reports:[],appeals:[],publication_appeals:[{ id:"demo-publication-appeal-1",creation_id:"demo-publication-appeal",publication_version:2,reason:"该作品为本人原创，品牌文字仅用于设计说明，已移除可能引起误解的联名表述并补充源文件时间线。",status:"pending",resolution_note:null,reviewed_at:null,created_at:ago(0.25),updated_at:ago(0.25) }],events:[],active_report:null,active_appeal:null,active_publication_appeal:{ id:"demo-publication-appeal-1",creation_id:"demo-publication-appeal",publication_version:2,reason:"该作品为本人原创，品牌文字仅用于设计说明，已移除可能引起误解的联名表述并补充源文件时间线。",status:"pending",resolution_note:null,reviewed_at:null,created_at:ago(0.25),updated_at:ago(0.25) } },
  { id:"creation:demo-content-1",resource_type:"creation",resource_id:"demo-content-1",owner_id:"demo-creator-1",title:"雪线跃迁 · 滑雪穿搭作品",body:"展示雪场穿搭和个人编号定制效果。",image_url:"https://images.unsplash.com/photo-1551698618-1dfe5d97d256?auto=format&fit=crop&w=600&q=80",moderation_status:"active",created_at:ago(2),reports:[{ id:"demo-report-1",resource_type:"creation",resource_id:"demo-content-1",category:"infringement",details:"画面中的品牌标识可能未经授权，请核验授权证明。",status:"pending",created_at:ago(1),updated_at:ago(1) }],appeals:[],events:[event("demo-event-1","creation","demo-content-1","report_submit","active","active","疑似品牌标识侵权",ago(1))],active_report:{ id:"demo-report-1",resource_type:"creation",resource_id:"demo-content-1",category:"infringement",details:"画面中的品牌标识可能未经授权，请核验授权证明。",status:"pending",created_at:ago(1),updated_at:ago(1) },active_appeal:null },
  { id:"comment:demo-comment-1",resource_type:"comment",resource_id:"demo-comment-1",owner_id:"demo-user-2",title:"评论 · 模块化城市短夹克",body:"夸大宣传，实际成品和页面完全不一样，大家别买。",image_url:null,moderation_status:"reviewing",created_at:ago(3),reports:[{ id:"demo-report-2",resource_type:"comment",resource_id:"demo-comment-1",category:"misleading",details:"评论包含尚未核实的交易指控。",status:"under_review",created_at:ago(2),updated_at:ago(1) }],appeals:[],events:[event("demo-event-3","comment","demo-comment-1","start_review","active","reviewing","转交人工核验订单证据",ago(1)),event("demo-event-2","comment","demo-comment-1","report_submit","active","active","疑似虚假交易指控",ago(2))],active_report:{ id:"demo-report-2",resource_type:"comment",resource_id:"demo-comment-1",category:"misleading",details:"评论包含尚未核实的交易指控。",status:"under_review",created_at:ago(2),updated_at:ago(1) },active_appeal:null },
  { id:"creation:demo-content-2",resource_type:"creation",resource_id:"demo-content-2",owner_id:"demo-creator-3",title:"霓虹城市联名海报",body:"包含未经核验的联名名称和人物肖像。",image_url:"https://images.unsplash.com/photo-1519608487953-e999c86e7455?auto=format&fit=crop&w=600&q=80",moderation_status:"hidden",moderation_reason:"未提供联名授权及肖像使用证明",created_at:ago(8),reports:[{ id:"demo-report-3",resource_type:"creation",resource_id:"demo-content-2",category:"infringement",details:"疑似未经许可使用人物肖像和品牌名称。",status:"resolved",resolution:"未提供联名授权及肖像使用证明",created_at:ago(7),updated_at:ago(5),resolved_at:ago(5) }],appeals:[],events:[event("demo-event-5","creation","demo-content-2","hide","reviewing","hidden","未提供联名授权及肖像使用证明",ago(5)),event("demo-event-4","creation","demo-content-2","report_submit","active","active","肖像和品牌授权存疑",ago(7))],active_report:null,active_appeal:null },
  { id:"comment:demo-comment-2",resource_type:"comment",resource_id:"demo-comment-2",owner_id:"demo-user-4",title:"评论 · 轻量雕塑感斜挎包",body:"这家店全是骗子，负责人电话是 138****0021，去找他。",image_url:null,moderation_status:"hidden",moderation_reason:"包含人身攻击与个人联系方式",created_at:ago(10),reports:[{ id:"demo-report-4",resource_type:"comment",resource_id:"demo-comment-2",category:"privacy",details:"公开他人联系方式并带有人身攻击。",status:"resolved",resolution:"包含人身攻击与个人联系方式",created_at:ago(9),updated_at:ago(7),resolved_at:ago(7) }],appeals:[{ id:"demo-appeal-1",resource_type:"comment",resource_id:"demo-comment-2",reason:"联系方式已经打码，评论是基于真实售后经历，请允许修改后恢复。",status:"pending",created_at:ago(1),updated_at:ago(1) }],events:[event("demo-event-8","comment","demo-comment-2","appeal_submit","hidden","hidden","请求修改后恢复",ago(1)),event("demo-event-7","comment","demo-comment-2","hide","reviewing","hidden","包含人身攻击与个人联系方式",ago(7)),event("demo-event-6","comment","demo-comment-2","report_submit","active","active","泄露联系方式",ago(9))],active_report:null,active_appeal:{ id:"demo-appeal-1",resource_type:"comment",resource_id:"demo-comment-2",reason:"联系方式已经打码，评论是基于真实售后经历，请允许修改后恢复。",status:"pending",created_at:ago(1),updated_at:ago(1) } },
  { id:"creation:demo-content-3",resource_type:"creation",resource_id:"demo-content-3",owner_id:"demo-creator-5",title:"矿砂与橄榄的城市短夹克",body:"用户举报后已核实为原创设计，举报不成立。",image_url:null,moderation_status:"active",created_at:ago(15),reports:[{ id:"demo-report-5",resource_type:"creation",resource_id:"demo-content-3",category:"infringement",details:"疑似复制其他设计师作品。",status:"dismissed",resolution:"已核验源文件和创作时间线，举报不成立",created_at:ago(12),updated_at:ago(10),resolved_at:ago(10) }],appeals:[],events:[event("demo-event-9","creation","demo-content-3","dismiss","reviewing","active","已核验源文件和创作时间线，举报不成立",ago(10))],active_report:null,active_appeal:null },
];

function dateLabel(value:string) { return new Intl.DateTimeFormat("zh-CN",{ month:"short",day:"numeric",hour:"2-digit",minute:"2-digit" }).format(new Date(value)); }
function statusLabel(item:ContentSafetyCase) { return item.publication_status === "pending_review" ? "发布待复核" : item.active_publication_appeal ? "发布申诉待裁决" : item.active_appeal ? "待处理申诉" : item.moderation_status === "hidden" ? "已屏蔽" : item.moderation_status === "reviewing" ? "人工复核中" : item.active_report ? "待处理举报" : "已结案"; }
function filterDemo(queue:ContentSafetyQueue,type:ContentResourceType | "all") { return DEMO_CASES.filter(item => (type === "all" || item.resource_type === type) && (queue === "reported" ? item.active_report?.status === "pending" : queue === "reviewing" ? item.publication_status === "pending_review" || item.active_report?.status === "under_review" || item.moderation_status === "reviewing" : queue === "hidden" ? item.moderation_status === "hidden" : queue === "appealed" ? Boolean(item.active_appeal || item.active_publication_appeal) : !item.active_report && !item.active_appeal && !item.active_publication_appeal && (item.reports.some(report => ["resolved","dismissed"].includes(report.status)) || (item.publication_appeals || []).some(appeal => ["approved","rejected","superseded"].includes(appeal.status))))); }

export function PlatformContentSafetyPage({ onBack,presentationDemo = false }:{ onBack:()=>void; presentationDemo?:boolean }) {
  const [queue,setQueue] = useState<ContentSafetyQueue>("reported");
  const [resourceType,setResourceType] = useState<ContentResourceType | "all">("all");
  const [items,setItems] = useState<ContentSafetyCase[]>([]);
  const [selected,setSelected] = useState<ContentSafetyCase | null>(null);
  const [reason,setReason] = useState("");
  const [loading,setLoading] = useState(true);
  const [loadError,setLoadError] = useState("");
  const [busy,setBusy] = useState(false);
  const [notice,setNotice] = useState("");
  const [nextCursor,setNextCursor] = useState<string | null>(null);
  const [hasMore,setHasMore] = useState(false);
  const [loadingMore,setLoadingMore] = useState(false);
  const [historyEvents,setHistoryEvents] = useState<ContentModerationEvent[]>([]);
  const [historyNextCursor,setHistoryNextCursor] = useState<string | null>(null);
  const [historyHasMore,setHistoryHasMore] = useState(false);
  const [historyLoading,setHistoryLoading] = useState(false);
  const [historyLoadingMore,setHistoryLoadingMore] = useState(false);
  const [historyError,setHistoryError] = useState("");
  const historyTargetRef = useRef("");
  const actionRef = useRef<{ signature:string;key:string } | null>(null);

  const load = useCallback(async () => {
    setLoading(true); setLoadError("");
    try {
      const page=presentationDemo
        ? { items:filterDemo(queue,resourceType).slice(0,CONTENT_CASE_PAGE_SIZE),has_more:false,next_cursor:null }
        : await listContentSafetyCases(queue,resourceType,{ limit:CONTENT_CASE_PAGE_SIZE });
      setItems(page.items);setHasMore(page.has_more);setNextCursor(page.next_cursor);setSelected(current => current ? page.items.find(item => item.id === current.id) || null : null);
    }
    catch (error) { setLoadError(formatApiErrorMessage(describeApiError(error,"无法读取内容安全队列"))); }
    finally { setLoading(false); }
  },[presentationDemo,queue,resourceType]);
  useAsyncLoad(load);

  const loadMore = async () => {
    if (presentationDemo || !hasMore || !nextCursor || loadingMore) return;
    setLoadingMore(true);setNotice("");
    try {
      const page=await listContentSafetyCases(queue,resourceType,{ cursor:nextCursor,limit:CONTENT_CASE_PAGE_SIZE });
      setItems(current => {
        const existing=new Set(current.map(item => item.id));
        return [...current,...page.items.filter(item => !existing.has(item.id))];
      });
      setHasMore(page.has_more);setNextCursor(page.next_cursor);
    } catch (error) {
      setNotice(formatApiErrorMessage(describeApiError(error,"无法继续读取内容安全队列")));
    } finally { setLoadingMore(false); }
  };

  const loadHistory = useCallback(async (item:ContentSafetyCase) => {
    const target=item.id;
    historyTargetRef.current=target;
    setHistoryLoading(true);setHistoryLoadingMore(false);setHistoryError("");setHistoryEvents([]);setHistoryHasMore(false);setHistoryNextCursor(null);
    try {
      const page=presentationDemo
        ? { items:item.events.slice(0,CONTENT_EVENT_PAGE_SIZE),has_more:item.events.length > CONTENT_EVENT_PAGE_SIZE,next_cursor:item.events.length > CONTENT_EVENT_PAGE_SIZE ? String(CONTENT_EVENT_PAGE_SIZE) : null }
        : await listContentSafetyCaseEvents(item.resource_type,item.resource_id,{ limit:CONTENT_EVENT_PAGE_SIZE });
      if (historyTargetRef.current !== target) return;
      setHistoryEvents(page.items);setHistoryHasMore(page.has_more);setHistoryNextCursor(page.next_cursor);
    } catch (error) {
      if (historyTargetRef.current === target) setHistoryError(formatApiErrorMessage(describeApiError(error,"无法读取内容治理历史")));
    } finally {
      if (historyTargetRef.current === target) setHistoryLoading(false);
    }
  },[presentationDemo]);

  const loadMoreHistory = async () => {
    if (!selected || !historyHasMore || !historyNextCursor || historyLoadingMore) return;
    const target=selected.id,cursor=historyNextCursor;
    setHistoryLoadingMore(true);setHistoryError("");
    try {
      const page=presentationDemo
        ? (() => { const offset=Number(cursor);const items=selected.events.slice(offset,offset + CONTENT_EVENT_PAGE_SIZE);const nextOffset=offset + items.length;return { items,has_more:nextOffset < selected.events.length,next_cursor:nextOffset < selected.events.length ? String(nextOffset) : null }; })()
        : await listContentSafetyCaseEvents(selected.resource_type,selected.resource_id,{ cursor,limit:CONTENT_EVENT_PAGE_SIZE });
      if (historyTargetRef.current !== target) return;
      setHistoryEvents(current => { const ids=new Set(current.map(item => item.id));return [...current,...page.items.filter(item => !ids.has(item.id))]; });
      setHistoryHasMore(page.has_more);setHistoryNextCursor(page.next_cursor);
    } catch (error) {
      if (historyTargetRef.current === target) setHistoryError(formatApiErrorMessage(describeApiError(error,"无法继续读取内容治理历史")));
    } finally {
      if (historyTargetRef.current === target) setHistoryLoadingMore(false);
    }
  };

  const openCase = (item:ContentSafetyCase) => {
    setSelected(item);setReason("");setNotice("");actionRef.current=null;
    void loadHistory(item);
  };

  const returnToQueue = () => {
    historyTargetRef.current="";setSelected(null);setNotice("");setHistoryEvents([]);setHistoryLoading(false);setHistoryLoadingMore(false);setHistoryError("");setHistoryHasMore(false);setHistoryNextCursor(null);
    if (!presentationDemo) void load();
  };

  const moderate = async (action:"start_review" | "hide" | "dismiss" | "restore" | "appeal_reject") => {
    if (!selected || busy || reason.trim().length < 4) return;
    if (action === "hide" && !window.confirm(`确定屏蔽“${selected.title}”吗？屏蔽后社区将不再展示此内容。`)) return;
    if (action === "restore" && !window.confirm(`确定恢复“${selected.title}”展示吗？`)) return;
    const input = { action,reason:reason.trim(),report_id:selected.active_report?.id || null,appeal_id:selected.active_appeal?.id || null };
    const signature = JSON.stringify(input);
    const key = actionRef.current?.signature === signature ? actionRef.current.key : crypto.randomUUID();
    actionRef.current = { signature,key }; setBusy(true); setNotice("");
    try {
      let updated:ContentSafetyCase;
      if (presentationDemo) {
        const now = new Date().toISOString();
        const nextStatus = action === "start_review" ? "reviewing" : action === "hide" || action === "appeal_reject" ? "hidden" : "active";
        const report = selected.active_report ? { ...selected.active_report,status:(action === "start_review" ? "under_review" : action === "hide" ? "resolved" : action === "dismiss" ? "dismissed" : selected.active_report.status) as typeof selected.active_report.status,resolution:["hide","dismiss"].includes(action) ? reason.trim() : selected.active_report.resolution,updated_at:now } : null;
        const appeal = selected.active_appeal ? { ...selected.active_appeal,status:(action === "restore" ? "approved" : action === "appeal_reject" ? "rejected" : selected.active_appeal.status) as typeof selected.active_appeal.status,resolution_note:["restore","appeal_reject"].includes(action) ? reason.trim() : selected.active_appeal.resolution_note,updated_at:now } : null;
        const actionName:ContentModerationEvent["action"] = action === "restore" && appeal ? "appeal_approve" : action;
        const nextEvent:ContentModerationEvent = event(crypto.randomUUID(),selected.resource_type,selected.resource_id,actionName,selected.moderation_status,nextStatus,reason.trim(),now);
        updated = { ...selected,moderation_status:nextStatus,moderation_reason:nextStatus === "active" ? null : reason.trim(),reports:report ? selected.reports.map(item => item.id === report.id ? report : item) : selected.reports,appeals:appeal ? selected.appeals.map(item => item.id === appeal.id ? appeal : item) : selected.appeals,events:[nextEvent,...selected.events],active_report:report && ["pending","under_review"].includes(report.status) ? report : null,active_appeal:appeal?.status === "pending" ? appeal : null };
      } else updated = await moderateContentCase(selected.resource_type,selected.resource_id,input,key);
      setSelected(updated); setItems(current => current.map(item => item.id === updated.id ? updated : item)); await loadHistory(updated);setReason(""); actionRef.current=null;
      setNotice(action === "start_review" ? "案件已进入人工复核" : action === "hide" ? "内容已屏蔽并通知发布者" : action === "dismiss" ? "举报已驳回并结案" : action === "restore" ? "内容已恢复展示" : "申诉已驳回，内容保持屏蔽");
    } catch (error) { const failure=describeApiError(error,"内容治理操作失败"); setNotice(formatApiErrorMessage(failure)); if (!failure.retryable) actionRef.current=null; if (failure.recoveryAction === "refresh") await load(); }
    finally { setBusy(false); }
  };

  const reviewPublication = async (action:"approve" | "reject") => {
    if (!selected || selected.publication_status !== "pending_review" || busy || reason.trim().length < 4) return;
    if (!window.confirm(action === "approve" ? `确定通过“${selected.title}”的发布审核吗？` : `确定驳回“${selected.title}”的发布申请吗？`)) return;
    const signature=JSON.stringify({ action,reason:reason.trim(),resourceId:selected.resource_id });
    const key=actionRef.current?.signature === signature ? actionRef.current.key : crypto.randomUUID();
    actionRef.current={ signature,key };setBusy(true);setNotice("");
    try {
      if (!presentationDemo) await reviewContentPublication(selected.resource_id,action,reason.trim(),key);
      setNotice(action === "approve" ? "作品已通过审核并进入公开内容流" : "作品发布已驳回并通知作者");
      actionRef.current=null;setReason("");setSelected(null);
      if (presentationDemo) {
        setItems(current => current.filter(item => item.id !== selected.id));
      } else {
        await load();
      }
    } catch (error) {
      const failure=describeApiError(error,"发布审核失败");
      setNotice(formatApiErrorMessage(failure));
      if (!failure.retryable) actionRef.current=null;
      if (failure.recoveryAction === "refresh") await load();
    } finally { setBusy(false); }
  };

  const reviewPublicationAppeal = async (action:"approve" | "reject") => {
    const appeal=selected?.active_publication_appeal;
    if (!selected || !appeal || busy || reason.trim().length < 4) return;
    if (!window.confirm(action === "approve" ? `确定通过“${selected.title}”的发布申诉并公开作品吗？` : `确定驳回“${selected.title}”的发布申诉吗？`)) return;
    const signature=JSON.stringify({ action,reason:reason.trim(),appealId:appeal.id });
    const key=actionRef.current?.signature === signature ? actionRef.current.key : crypto.randomUUID();
    actionRef.current={ signature,key };setBusy(true);setNotice("");
    try {
      if (!presentationDemo) await reviewContentPublicationAppeal(appeal.id,action,reason.trim(),key);
      setNotice(action === "approve" ? "发布申诉已通过，作品已进入公开内容流" : "发布申诉已驳回并通知作者");
      actionRef.current=null;setReason("");setSelected(null);
      if (presentationDemo) setItems(current => current.filter(item => item.id !== selected.id));
      else await load();
    } catch (error) {
      const failure=describeApiError(error,"发布申诉裁决失败");
      setNotice(formatApiErrorMessage(failure));
      if (!failure.retryable) actionRef.current=null;
      if (failure.recoveryAction === "refresh") await load();
    } finally { setBusy(false); }
  };

  return <div className="flex h-full flex-col overflow-hidden bg-[#F7F8FB]">
      <header className="flex flex-shrink-0 items-center justify-between px-5 pb-3 pt-11"><button onClick={selected ? returnToQueue : onBack} className="flex h-10 w-10 items-center justify-center rounded-full bg-white ring-1 ring-slate-200" aria-label={selected ? "返回内容队列" : "返回平台总览"}><ChevronLeft size={18} /></button><div className="text-center"><h1 className="text-[18px] font-extrabold text-slate-950">内容安全中心</h1><p className="text-[10px] text-slate-400">发布审核 · 举报 · 屏蔽与申诉</p></div><div className="flex h-10 w-10 items-center justify-center rounded-full bg-rose-50 text-rose-600"><ShieldAlert size={17} /></div></header>
    <main className="min-h-0 flex-1 space-y-4 overflow-y-auto px-5 pb-8 scrollbar-hide">
      {!selected && <><div className="flex gap-2 overflow-x-auto rounded-[16px] bg-white p-1 ring-1 ring-slate-100 scrollbar-hide">{QUEUES.map(item => <button key={item.id} onClick={() => { setQueue(item.id);setNotice(""); }} className={`h-9 flex-shrink-0 rounded-[12px] px-3 text-[11px] font-extrabold ${queue === item.id ? "bg-slate-950 text-white" : "text-slate-500"}`}>{item.label}</button>)}</div><div className="grid grid-cols-3 gap-2">{([['all','全部'],['creation','作品'],['comment','评论']] as const).map(([value,label]) => <button key={value} onClick={() => { setResourceType(value);setNotice(""); }} className={`h-9 rounded-[12px] text-[10px] font-extrabold ring-1 ${resourceType === value ? "bg-indigo-50 text-indigo-700 ring-indigo-100" : "bg-white text-slate-500 ring-slate-100"}`}>{label}</button>)}</div>
      {loading ? <div className="flex items-center justify-center gap-2 py-20 text-[12px] font-bold text-slate-400"><Loader2 size={17} className="animate-spin" />正在读取内容安全队列</div> : loadError ? <div role="alert" className="rounded-[22px] bg-white px-5 py-12 text-center ring-1 ring-rose-100"><p className="text-[12px] font-bold leading-5 text-rose-700">{loadError}</p><button onClick={() => void load()} className="mt-4 h-10 rounded-[12px] bg-slate-950 px-5 text-[11px] font-extrabold text-white">重新加载</button></div> : items.length === 0 ? <div className="rounded-[22px] bg-white py-16 text-center ring-1 ring-slate-100"><ShieldAlert size={28} className="mx-auto mb-3 text-slate-300" /><p className="text-[13px] font-extrabold text-slate-700">当前队列没有匹配内容</p></div> : <div className="space-y-3">{items.map(item => <button key={item.id} data-testid="platform-content-case-card" onClick={() => openCase(item)} className="deferred-render-card w-full rounded-[20px] bg-white p-4 text-left shadow-sm ring-1 ring-slate-100"><div className="flex items-start gap-3">{item.image_url ? <OptimizedImage src={item.image_url} alt="" width={64} height={64} referrerPolicy="no-referrer" className="h-16 w-16 flex-shrink-0 rounded-[14px] object-cover" /> : <div className="flex h-16 w-16 flex-shrink-0 items-center justify-center rounded-[14px] bg-slate-100 text-slate-400">{item.resource_type === "creation" ? <ImageIcon size={20} /> : <MessageCircle size={20} />}</div>}<div className="min-w-0 flex-1"><div className="flex items-start justify-between gap-2"><h2 className="line-clamp-1 text-[13px] font-extrabold text-slate-950">{item.title}</h2><span className={`flex-shrink-0 rounded-full px-2 py-1 text-[8px] font-extrabold ${item.moderation_status === "hidden" ? "bg-rose-50 text-rose-700" : item.moderation_status === "reviewing" ? "bg-amber-50 text-amber-700" : "bg-indigo-50 text-indigo-700"}`}>{statusLabel(item)}</span></div><p className="mt-1 line-clamp-2 text-[10px] leading-4 text-slate-500">{item.body || "暂无内容摘要"}</p><p className="mt-1 text-[9px] font-bold text-slate-400">{item.resource_type === "creation" ? "作品" : "评论"} · {item.active_report ? CATEGORY_LABELS[item.active_report.category] : item.active_publication_appeal ? "发布申诉待裁决" : item.active_appeal ? "申诉待复核" : "处理完成"}</p></div></div></button>)}{hasMore && <button type="button" disabled={loadingMore} onClick={() => void loadMore()} className="flex h-11 w-full items-center justify-center gap-2 rounded-[14px] bg-white text-[11px] font-extrabold text-slate-700 ring-1 ring-slate-200 disabled:opacity-50" aria-label={`加载更多内容案件（已显示 ${items.length}）`}>{loadingMore && <Loader2 size={14} className="animate-spin" />}{loadingMore ? "正在加载" : `加载更多（已显示 ${items.length}）`}</button>}</div>}</>}
      {selected && <><section className="rounded-[22px] bg-white p-4 shadow-sm ring-1 ring-slate-100">{selected.image_url && <OptimizedImage src={selected.image_url} alt="内容证据预览" width={640} height={176} priority referrerPolicy="no-referrer" className="h-44 w-full rounded-[16px] object-cover" />}<div className={selected.image_url ? "mt-3" : ""}><div className="flex items-start justify-between gap-3"><h2 className="text-[17px] font-extrabold text-slate-950">{selected.title}</h2><span className="rounded-full bg-rose-50 px-2 py-1 text-[9px] font-extrabold text-rose-700">{statusLabel(selected)}</span></div><p className="mt-2 text-[11px] leading-5 text-slate-600">{selected.body || "暂无内容摘要"}</p><p className="mt-3 text-[9px] text-slate-400">资源编号：{selected.resource_id} · {dateLabel(selected.created_at)}</p></div></section>
      {selected.publication_status === "pending_review" && <section className="rounded-[22px] bg-white p-4 shadow-sm ring-1 ring-indigo-100"><h3 className="text-[14px] font-extrabold text-slate-900">发布前人工复核</h3><p className="mt-1 text-[9px] leading-4 text-slate-400">内容命中“需复核”规则，只有通过后才进入公开内容流；私有创作提示词与素材路径不会显示在此处。</p><textarea value={reason} onChange={event => { setReason(event.target.value);actionRef.current=null; }} placeholder="填写审核依据和处理结论，至少 4 个字符" className="mt-3 h-24 w-full resize-none rounded-[14px] bg-slate-50 p-3 text-[11px] leading-5 outline-none ring-1 ring-slate-200" /><div className="mt-3 grid grid-cols-2 gap-2"><button disabled={busy || reason.trim().length < 4} onClick={() => void reviewPublication("reject")} className="flex h-11 items-center justify-center gap-2 rounded-[14px] bg-rose-50 text-[11px] font-extrabold text-rose-700 disabled:opacity-35"><XCircle size={15} />驳回发布</button><button disabled={busy || reason.trim().length < 4} onClick={() => void reviewPublication("approve")} className="flex h-11 items-center justify-center gap-2 rounded-[14px] bg-emerald-600 text-[11px] font-extrabold text-white disabled:opacity-35"><CheckCircle2 size={15} />审核通过</button></div></section>}
      {selected.active_publication_appeal && <section className="rounded-[22px] bg-white p-4 shadow-sm ring-1 ring-violet-100"><div className="flex items-center justify-between"><h3 className="text-[14px] font-extrabold text-slate-900">发布审核申诉</h3><span className="rounded-full bg-violet-50 px-2 py-1 text-[9px] font-extrabold text-violet-700">版本 {selected.active_publication_appeal.publication_version}</span></div><p className="mt-3 rounded-[14px] bg-violet-50 p-3 text-[10px] leading-5 text-violet-800">{selected.active_publication_appeal.reason}</p><p className="mt-2 text-[9px] text-slate-400">提交于 {dateLabel(selected.active_publication_appeal.created_at)} · 私有提示词、素材路径和请求指纹不会进入裁决界面</p><textarea value={reason} onChange={event => { setReason(event.target.value);actionRef.current=null; }} placeholder="填写发布申诉裁决结论，至少 4 个字符" className="mt-3 h-24 w-full resize-none rounded-[14px] bg-slate-50 p-3 text-[11px] leading-5 outline-none ring-1 ring-slate-200" /><div className="mt-3 grid grid-cols-2 gap-2"><button disabled={busy || reason.trim().length < 4} onClick={() => void reviewPublicationAppeal("reject")} className="flex h-11 items-center justify-center gap-2 rounded-[14px] bg-rose-50 text-[11px] font-extrabold text-rose-700 disabled:opacity-35"><XCircle size={15} />驳回发布申诉</button><button disabled={busy || reason.trim().length < 4} onClick={() => void reviewPublicationAppeal("approve")} className="flex h-11 items-center justify-center gap-2 rounded-[14px] bg-emerald-600 text-[11px] font-extrabold text-white disabled:opacity-35"><CheckCircle2 size={15} />申诉通过并发布</button></div></section>}
      {selected.active_report && <section className="rounded-[22px] bg-white p-4 shadow-sm ring-1 ring-amber-100"><div className="flex items-center justify-between"><h3 className="text-[14px] font-extrabold text-slate-900">举报证据</h3><span className="rounded-full bg-amber-50 px-2 py-1 text-[9px] font-extrabold text-amber-700">{CATEGORY_LABELS[selected.active_report.category]}</span></div><p className="mt-3 rounded-[14px] bg-amber-50 p-3 text-[10px] leading-5 text-amber-800">{selected.active_report.details || "举报人未补充说明"}</p><p className="mt-2 text-[9px] text-slate-400">举报时间：{dateLabel(selected.active_report.created_at)}</p></section>}
      {selected.active_appeal && <section className="rounded-[22px] bg-indigo-50 p-4 ring-1 ring-indigo-100"><h3 className="text-[14px] font-extrabold text-indigo-950">发布者申诉</h3><p className="mt-2 text-[10px] leading-5 text-indigo-800">{selected.active_appeal.reason}</p><p className="mt-2 text-[9px] text-indigo-500">提交于 {dateLabel(selected.active_appeal.created_at)}</p></section>}
      {(selected.active_report || selected.moderation_status === "hidden") && <section className="rounded-[22px] bg-white p-4 shadow-sm ring-1 ring-slate-100"><h3 className="text-[14px] font-extrabold text-slate-900">人工复核结论</h3><p className="mt-1 text-[9px] leading-4 text-slate-400">结论、操作者、前后状态和请求编号都会写入不可变审计。</p><textarea value={reason} onChange={event => { setReason(event.target.value);actionRef.current=null; }} placeholder="填写证据判断、处理结论或申诉复核说明，至少 4 个字符" className="mt-3 h-24 w-full resize-none rounded-[14px] bg-slate-50 p-3 text-[11px] leading-5 outline-none ring-1 ring-slate-200" />
      {selected.active_appeal ? <div className="mt-3 grid grid-cols-2 gap-2"><button disabled={busy || reason.trim().length < 4} onClick={() => void moderate("appeal_reject")} className="flex h-11 items-center justify-center gap-2 rounded-[14px] bg-rose-50 text-[11px] font-extrabold text-rose-700 disabled:opacity-35"><XCircle size={15} />驳回申诉</button><button disabled={busy || reason.trim().length < 4} onClick={() => void moderate("restore")} className="flex h-11 items-center justify-center gap-2 rounded-[14px] bg-emerald-600 text-[11px] font-extrabold text-white disabled:opacity-35"><RotateCcw size={15} />申诉通过并恢复</button></div> : selected.active_report ? <div className="mt-3 grid grid-cols-2 gap-2">{selected.active_report.status === "pending" && <button disabled={busy || reason.trim().length < 4} onClick={() => void moderate("start_review")} className="flex h-11 items-center justify-center gap-2 rounded-[14px] bg-amber-50 text-[11px] font-extrabold text-amber-700 disabled:opacity-35"><Clock3 size={15} />进入人工复核</button>}<button disabled={busy || reason.trim().length < 4} onClick={() => void moderate("dismiss")} className="flex h-11 items-center justify-center gap-2 rounded-[14px] bg-emerald-50 text-[11px] font-extrabold text-emerald-700 disabled:opacity-35"><CheckCircle2 size={15} />举报不成立</button><button disabled={busy || reason.trim().length < 4} onClick={() => void moderate("hide")} className="col-span-2 flex h-11 items-center justify-center gap-2 rounded-[14px] bg-rose-600 text-[11px] font-extrabold text-white disabled:opacity-35"><Ban size={15} />确认屏蔽内容</button></div> : <button disabled={busy || reason.trim().length < 4} onClick={() => void moderate("restore")} className="mt-3 flex h-11 w-full items-center justify-center gap-2 rounded-[14px] bg-emerald-600 text-[11px] font-extrabold text-white disabled:opacity-35"><EyeOff size={15} />复核完成并恢复展示</button>}</section>}
      <section className="rounded-[22px] bg-white p-4 shadow-sm ring-1 ring-slate-100"><div className="flex items-center justify-between"><h3 className="text-[14px] font-extrabold text-slate-900">内容治理历史</h3><span className="text-[9px] font-bold text-slate-400">已加载 {historyEvents.length} 条</span></div><div className="mt-3 space-y-3">{historyLoading ? <div className="flex items-center justify-center gap-2 py-8 text-[10px] font-bold text-slate-400"><Loader2 size={14} className="animate-spin" />正在读取治理历史</div> : historyEvents.length === 0 && !historyError ? <p className="rounded-[14px] bg-slate-50 px-3 py-5 text-center text-[10px] font-bold text-slate-400">暂无治理历史</p> : historyEvents.map(item => <div key={item.id} className="deferred-render-card flex gap-3 rounded-[14px] bg-slate-50 p-3"><Clock3 size={14} className="mt-1 flex-shrink-0 text-slate-400" /><div><p className="text-[10px] font-extrabold text-slate-800">{ACTION_LABELS[item.action]} · {dateLabel(item.created_at)}</p><p className="mt-1 text-[9px] leading-4 text-slate-500">{item.from_status} → {item.to_status}{item.reason ? ` · ${item.reason}` : ""}</p></div></div>)}{historyError && <div role="alert" className="rounded-[14px] bg-rose-50 px-3 py-3 text-center"><p className="text-[10px] font-bold leading-4 text-rose-700">{historyError}</p><button type="button" onClick={() => void loadHistory(selected)} className="mt-2 h-9 rounded-[11px] bg-white px-4 text-[10px] font-extrabold text-rose-700 ring-1 ring-rose-100">重新读取治理历史</button></div>}{historyHasMore && <button type="button" disabled={historyLoadingMore} onClick={() => void loadMoreHistory()} className="flex h-10 w-full items-center justify-center gap-2 rounded-[12px] bg-slate-100 text-[10px] font-extrabold text-slate-600 disabled:opacity-50" aria-label={`加载更多治理历史（已显示 ${historyEvents.length}）`}>{historyLoadingMore && <Loader2 size={13} className="animate-spin" />}{historyLoadingMore ? "正在加载" : "加载更多治理历史"}</button>}</div></section></>}
      {notice && <p className="rounded-[14px] bg-slate-950 px-3 py-2.5 text-center text-[11px] font-bold text-white">{notice}</p>}
    </main>
  </div>;
}
