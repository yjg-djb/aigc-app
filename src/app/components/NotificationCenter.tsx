import { useCallback,useEffect,useMemo,useRef,useState } from "react";
import { Bell,ChevronRight,Loader2,MessageCircleMore,Package,RefreshCw,Settings2,ShieldCheck,Sparkles } from "lucide-react";

import { PROFILE_MESSAGES } from "../data/profileMessages";
import {
  getNotificationPreferences,
  listNotifications,
  markNotificationsRead,
  updateNotificationPreferences,
} from "../services/api/notifications";
import type { ApiNotification,NotificationPreferences,NotificationTarget } from "../services/api/types";
import { describeApiError,formatApiErrorMessage } from "../services/api/errors";

const CATEGORIES=[
  ["all","全部"],["interaction","互动"],["order","订单"],["work","作品"],["system","通知"],["support","客服"],
] as const;
const DEFAULT_PREFERENCES:NotificationPreferences={ follow_enabled:true,interaction_enabled:true,include_message_preview:false };

function demoCategory(category:string):ApiNotification["category"] {
  if (category === "订单") return "order";
  if (category === "互动") return "interaction";
  if (category === "作品" || category === "创作建议") return "work";
  if (category === "客服") return "support";
  return "system";
}

const DEMO_NOTIFICATIONS:ApiNotification[]=PROFILE_MESSAGES.map((item,index) => ({
  id:`demo-notification-${index}`,
  type:`demo_${demoCategory(item.cat)}`,
  category:demoCategory(item.cat),
  title:item.title,
  body:item.sub,
  is_read:!item.unread,
  created_at:new Date(Date.now()-index*60*60*1000).toISOString(),
  target:item.target ?? null,
}));

function categoryIcon(category:ApiNotification["category"]) {
  if (category === "interaction") return MessageCircleMore;
  if (category === "order") return Package;
  if (category === "work") return Sparkles;
  if (category === "support") return ShieldCheck;
  return Bell;
}

function relativeTime(value:string) {
  const elapsed=Math.max(0,Date.now()-new Date(value).getTime());
  if (elapsed < 60000) return "刚刚";
  if (elapsed < 3600000) return `${Math.floor(elapsed/60000)} 分钟前`;
  if (elapsed < 86400000) return `${Math.floor(elapsed/3600000)} 小时前`;
  if (elapsed < 604800000) return `${Math.floor(elapsed/86400000)} 天前`;
  return new Intl.DateTimeFormat("zh-CN",{ month:"short",day:"numeric" }).format(new Date(value));
}

function PreferenceSwitch({ checked,description,disabled,label,onChange }:{ checked:boolean;description:string;disabled:boolean;label:string;onChange:(checked:boolean)=>void }) {
  return <button type="button" disabled={disabled} aria-pressed={checked} aria-label={`${label}：${description}`} onClick={()=>onChange(!checked)} className="flex w-full items-center justify-between gap-3 rounded-[14px] bg-slate-50 px-3 py-2.5 text-left disabled:opacity-50"><span><span className="block text-[11px] font-extrabold text-slate-800">{label}</span><span className="mt-0.5 block text-[9px] leading-4 text-slate-500">{description}</span></span><span className={`relative h-6 w-10 flex-shrink-0 rounded-full transition-colors ${checked?"bg-blue-600":"bg-slate-300"}`}><span className={`absolute top-1 h-4 w-4 rounded-full bg-white shadow-sm transition-transform ${checked?"translate-x-5":"translate-x-1"}`}/></span></button>;
}

export function NotificationCenter({ demo=false,initialUnreadCount=0,onOpenTarget,onUnreadChange }:{
  demo?:boolean;
  initialUnreadCount?:number;
  onOpenTarget:(target:NotificationTarget)=>void | Promise<void>;
  onUnreadChange:(count:number)=>void;
}) {
  const [category,setCategory]=useState("all");
  const [items,setItems]=useState<ApiNotification[]>(demo ? DEMO_NOTIFICATIONS : []);
  const [unreadCount,setUnreadCount]=useState(demo ? PROFILE_MESSAGES.filter(item=>item.unread).length : initialUnreadCount);
  const [nextCursor,setNextCursor]=useState<string | null>(null);
  const [loading,setLoading]=useState(!demo);
  const [loadingMore,setLoadingMore]=useState(false);
  const [error,setError]=useState("");
  const [notice,setNotice]=useState("");
  const [preferencesOpen,setPreferencesOpen]=useState(false);
  const [preferences,setPreferences]=useState<NotificationPreferences>(DEFAULT_PREFERENCES);
  const [preferenceBusy,setPreferenceBusy]=useState(false);
  const loadGeneration=useRef(0);

  const filteredDemo=useMemo(()=>category === "all" ? items : items.filter(item=>item.category === category),[category,items]);
  const visibleItems=demo ? filteredDemo : items;

  const load=useCallback(async (cursor:string | null=null) => {
    if (demo) return;
    const generation=++loadGeneration.current;
    if (cursor) setLoadingMore(true);
    else setLoading(true);
    setError("");
    try {
      const page=await listNotifications({ category,cursor,limit:20 });
      if (generation !== loadGeneration.current) return;
      setItems(current=>cursor ? [...current,...page.items.filter(item=>!current.some(existing=>existing.id===item.id))] : page.items);
      setNextCursor(page.next_cursor || null);
      setUnreadCount(page.unread_count);
      onUnreadChange(page.unread_count);
    } catch (loadError) {
      if (generation !== loadGeneration.current) return;
      setError(formatApiErrorMessage(describeApiError(loadError,"消息暂时无法读取")));
    } finally {
      if (generation === loadGeneration.current) { setLoading(false);setLoadingMore(false); }
    }
  },[category,demo,onUnreadChange]);

  useEffect(()=>{
    const timer=window.setTimeout(()=>void load(),0);
    return ()=>window.clearTimeout(timer);
  },[load]);
  useEffect(()=>{
    if (demo || !preferencesOpen) return;
    let active=true;
    void getNotificationPreferences().then(value=>{ if (active) setPreferences(value); }).catch(loadError=>{ if (active) setNotice(formatApiErrorMessage(describeApiError(loadError,"通知偏好暂时无法读取"))); });
    return ()=>{ active=false; };
  },[demo,preferencesOpen]);

  const markRead=async (ids?:string[]) => {
    const selected=ids ? new Set(ids) : null;
    const affected=items.filter(item=>!item.is_read && (!selected || selected.has(item.id))).length;
    if (!affected) return;
    const previous=items;
    const previousUnread=unreadCount;
    const nextUnread=Math.max(0,previousUnread-affected);
    setItems(current=>current.map(item=>!item.is_read && (!selected || selected.has(item.id)) ? { ...item,is_read:true } : item));
    setUnreadCount(nextUnread);onUnreadChange(nextUnread);
    if (demo) return;
    try { await markNotificationsRead(ids); }
    catch (readError) {
      setItems(previous);setUnreadCount(previousUnread);onUnreadChange(previousUnread);
      setNotice(formatApiErrorMessage(describeApiError(readError,"消息已读状态同步失败")));
    }
  };

  const openNotification=async (item:ApiNotification) => {
    if (!item.is_read) await markRead([item.id]);
    if (!item.target) return;
    try { await onOpenTarget(item.target); }
    catch (openError) { setNotice(formatApiErrorMessage(describeApiError(openError,"目标内容暂时无法打开"))); }
  };

  const changePreference=async (key:keyof NotificationPreferences,value:boolean) => {
    const previous=preferences;
    const next={ ...preferences,[key]:value };
    setPreferences(next);setPreferenceBusy(true);setNotice("");
    if (demo) { setPreferenceBusy(false);setNotice("演示偏好已更新，仅在本次预览中生效");return; }
    try { setPreferences(await updateNotificationPreferences(next));setNotice("通知偏好已保存"); }
    catch (saveError) { setPreferences(previous);setNotice(formatApiErrorMessage(describeApiError(saveError,"通知偏好保存失败"))); }
    finally { setPreferenceBusy(false); }
  };

  return <section aria-label="消息中心">
    <div className="mb-3 flex items-center justify-between gap-3"><div><h2 className="text-[15px] font-extrabold text-slate-950">消息中心</h2><p className="mt-0.5 text-[10px] text-slate-500">{unreadCount ? `${unreadCount} 条未读消息` : "消息已全部读完"}</p></div><div className="flex gap-1.5"><button type="button" onClick={()=>setPreferencesOpen(value=>!value)} aria-expanded={preferencesOpen} className="flex h-9 w-9 items-center justify-center rounded-full bg-slate-100 text-slate-600" aria-label="通知偏好"><Settings2 size={14}/></button><button type="button" onClick={()=>void markRead()} disabled={!unreadCount} className="h-9 rounded-full bg-slate-950 px-3 text-[10px] font-extrabold text-white disabled:bg-slate-200 disabled:text-slate-400">全部已读</button></div></div>
    {preferencesOpen&&<div className="mb-3 space-y-2 rounded-[18px] border border-slate-200 bg-white p-3 shadow-sm"><div className="flex items-start gap-2"><ShieldCheck size={14} className="mt-0.5 text-indigo-600"/><p className="text-[9px] leading-4 text-slate-500">偏好按当前账号保存。通知只保留安全跳转标识；评论正文不会写入通知元数据或推送摘要。</p></div><PreferenceSwitch checked={preferences.follow_enabled} disabled={preferenceBusy} label="新关注通知" description="有人关注你时提醒" onChange={value=>void changePreference("follow_enabled",value)}/><PreferenceSwitch checked={preferences.interaction_enabled} disabled={preferenceBusy} label="作品互动通知" description="点赞、收藏、评论和回复" onChange={value=>void changePreference("interaction_enabled",value)}/><PreferenceSwitch checked={preferences.include_message_preview} disabled={preferenceBusy} label="锁屏内容预览" description="关闭时仅显示通用提示，默认关闭" onChange={value=>void changePreference("include_message_preview",value)}/></div>}
    {notice&&<p role="status" className="mb-3 rounded-[12px] bg-slate-100 px-3 py-2 text-[10px] leading-5 text-slate-700">{notice}</p>}
    <div className="-mx-5 mb-4 flex gap-1.5 overflow-x-auto px-5 scrollbar-hide">{CATEGORIES.map(([id,label])=><button key={id} type="button" onClick={()=>setCategory(id)} aria-pressed={category===id} className={`flex-shrink-0 rounded-full border border-slate-200 px-3 py-1.5 text-[10px] font-extrabold ${category===id?"bg-slate-950 text-white":"bg-white text-slate-500"}`}>{label}{id==="all"&&unreadCount>0?` ${unreadCount}`:""}</button>)}</div>
    {loading?<div className="flex py-16 items-center justify-center gap-2 text-[11px] font-bold text-slate-400"><Loader2 size={15} className="animate-spin"/>正在读取账号消息</div>:error?<button type="button" onClick={()=>void load()} className="flex w-full flex-col items-center justify-center rounded-2xl bg-rose-50 px-6 py-16 text-center text-[11px] font-bold leading-5 text-rose-700"><RefreshCw size={18} className="mb-2"/>{error}<span className="mt-1 text-[9px]">点击重新读取</span></button>:visibleItems.length===0?<div className="flex flex-col items-center justify-center rounded-2xl border border-dashed border-slate-200 bg-white px-6 py-16 text-center"><Bell size={20} className="mb-2 text-slate-300"/><p className="text-[12px] font-extrabold text-slate-700">这个分类暂时没有消息</p><p className="mt-1 text-[10px] leading-5 text-slate-400">新的订单、作品状态和互动会出现在这里</p></div>:<div className="space-y-2.5">{visibleItems.map(item=>{const Icon=categoryIcon(item.category);const interactive=Boolean(item.target);return <button key={item.id} type="button" disabled={!interactive} onClick={()=>void openNotification(item)} className={`flex w-full gap-3 rounded-2xl border p-3.5 text-left shadow-sm ${item.is_read?"border-slate-100 bg-white":"border-slate-200 bg-blue-50"} disabled:cursor-default`}><span className={`flex h-10 w-10 flex-shrink-0 items-center justify-center rounded-[14px] ${item.is_read?"bg-slate-100 text-slate-500":"bg-white text-blue-600 shadow-sm"}`}><Icon size={16}/></span><span className="min-w-0 flex-1"><span className="flex items-start justify-between gap-2"><span className={`text-[12px] font-extrabold leading-5 ${item.is_read?"text-slate-700":"text-slate-950"}`}>{item.title}</span><span className="flex flex-shrink-0 items-center gap-1.5 text-[9px] text-slate-400">{!item.is_read&&<span className="h-1.5 w-1.5 rounded-full bg-blue-600"/>}{relativeTime(item.created_at)}</span></span><span className="mt-0.5 block text-[10px] leading-5 text-slate-500">{item.body}</span></span>{interactive&&<ChevronRight size={14} className="self-center text-slate-300"/>}</button>;})}{!demo&&nextCursor&&<button type="button" disabled={loadingMore} onClick={()=>void load(nextCursor)} className="flex h-10 w-full items-center justify-center gap-2 rounded-[13px] bg-slate-100 text-[10px] font-extrabold text-slate-600 disabled:opacity-50">{loadingMore&&<Loader2 size={13} className="animate-spin"/>}加载更早消息</button>}</div>}
  </section>;
}
