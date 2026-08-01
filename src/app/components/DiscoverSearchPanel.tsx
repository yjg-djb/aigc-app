import { useEffect,useMemo,useRef,useState } from "react";
import {
  ArrowRight,
  Building2,
  Clock3,
  Loader2,
  Package,
  RotateCcw,
  Search,
  Trash2,
  UserRound,
  Video,
  X,
} from "lucide-react";

import type { ProductItem } from "../domain/catalog";
import type { ShareItem } from "../domain/content";
import {
  clearSearchHistory,
  listSearchHistory,
  recordSearchHistory,
  searchDiscovery,
} from "../services/api/search";
import type {
  DiscoverySearchResult,
  DiscoverySearchType,
  SearchHistoryItem,
} from "../services/api/types";
import { describeApiError,formatApiErrorMessage } from "../services/api/errors";
import { OptimizedImage } from "./OptimizedImage";

const SEARCH_SUGGESTIONS=["滑雪","机能服装","珠宝","城市通勤"];
const SEARCH_TYPES:Array<{ value:DiscoverySearchType;label:string }>=[
  { value:"all",label:"全部" },
  { value:"content",label:"作品" },
  { value:"product",label:"商品" },
  { value:"store",label:"店铺" },
  { value:"creator",label:"创作者" },
];
const RESULT_LABELS:Record<DiscoverySearchResult["type"],string>={
  content:"作品",product:"商品",store:"店铺",creator:"创作者",
};
let presentationDemoSearchHistory:SearchHistoryItem[]=[];

function searchable(...values:unknown[]) {
  return values.map(value=>String(value || "")).join(" ").normalize("NFKC").toLocaleLowerCase("zh-CN");
}

function scoreFor(title:string,document:string,query:string) {
  const normalizedTitle=searchable(title),normalizedQuery=searchable(query);
  return normalizedTitle === normalizedQuery ? 12 : normalizedTitle.startsWith(normalizedQuery) ? 8 : document.includes(normalizedQuery) ? 5 : 1;
}

export function buildDemoDiscoveryResults(
  stories:ShareItem[],
  products:ProductItem[],
  query:string,
  type:DiscoverySearchType="all",
):DiscoverySearchResult[] {
  const needle=searchable(query).trim();
  if (!needle) return [];
  const results:DiscoverySearchResult[]=[];
  if (["all","content"].includes(type)) stories.forEach(story=>{
    const document=searchable(story.title,story.desc,story.creator,story.tag,story.category,story.product.title);
    if (!document.includes(needle)) return;
    results.push({ type:"content",id:story.id,title:story.title,subtitle:story.creator,image_url:story.cover,badge:story.kind === "video" ? "视频作品" : "场景作品",score:scoreFor(story.title,document,needle),target:{ type:"content",resource_id:story.id },content_id:story.id });
  });
  if (["all","product"].includes(type)) products.forEach(product=>{
    const document=searchable(product.title,product.type,product.creator,product.story,product.material);
    if (!document.includes(needle)) return;
    const id=product.remoteId || String(product.id);
    results.push({ type:"product",id,title:product.title,subtitle:product.marketMeta?.source || product.creator,image_url:product.img,badge:product.type,score:scoreFor(product.title,document,needle),target:{ type:"product",resource_id:id },product:{ category:product.type,base_price:Number(product.price.replace(/[^0-9.]/gu,"")) || 0,currency:"CNY",customizable:product.canProduce } });
  });
  if (["all","creator"].includes(type)) {
    const seen=new Set<string>();
    stories.forEach(story=>{
      const id=String(story.creatorId);
      const identity=searchable(story.creator);
      if (seen.has(identity)) return;
      const document=searchable(story.creator,story.title,story.category);
      if (!document.includes(needle)) return;
      seen.add(identity);
      results.push({ type:"creator",id,title:story.creator,subtitle:"在 IDO 发布公开作品",image_url:story.avatarImg,badge:"创作者",score:scoreFor(story.creator,document,needle),target:{ type:"creator",resource_id:id },content_id:story.id });
    });
  }
  if (["all","store"].includes(type)) {
    const seen=new Set<string>();
    products.forEach(product=>{
      const title=product.marketMeta?.source || product.creator;
      const id=product.remoteStoreId || searchable(title).replace(/\s+/gu,"-");
      if (seen.has(id)) return;
      const document=searchable(title,product.type,product.title,product.marketMeta?.sourceType);
      if (!document.includes(needle)) return;
      seen.add(id);
      results.push({ type:"store",id,title,subtitle:"IDO 认证店铺",image_url:product.img,badge:product.marketMeta?.sourceType || "店铺",score:scoreFor(title,document,needle),target:{ type:"store",resource_id:id } });
    });
  }
  return results
    .sort((left,right)=>right.score-left.score || left.type.localeCompare(right.type) || left.id.localeCompare(right.id))
    .slice(0,12);
}

function ResultIcon({ type }:{ type:DiscoverySearchResult["type"] }) {
  const Icon=type === "content" ? Video : type === "product" ? Package : type === "store" ? Building2 : UserRound;
  return <Icon size={18} />;
}

export function DiscoverSearchPanel({
  stories,
  products,
  presentationDemo,
  initialQuery,
  onClose,
  onApply,
  onSelect,
}:{
  stories:ShareItem[];
  products:ProductItem[];
  presentationDemo:boolean;
  initialQuery:string;
  onClose:()=>void;
  onApply:(query:string,type:DiscoverySearchType,items:DiscoverySearchResult[])=>void | Promise<void>;
  onSelect:(item:DiscoverySearchResult,query:string,type:DiscoverySearchType)=>void | Promise<void>;
}) {
  const [query,setQuery]=useState(initialQuery);
  const [type,setType]=useState<DiscoverySearchType>("all");
  const [items,setItems]=useState<DiscoverySearchResult[]>([]);
  const [history,setHistory]=useState<SearchHistoryItem[]>(()=>presentationDemo ? presentationDemoSearchHistory : []);
  const [serverSuggestions,setServerSuggestions]=useState<string[]>([]);
  const [loading,setLoading]=useState(false);
  const [loadingMore,setLoadingMore]=useState(false);
  const [nextCursor,setNextCursor]=useState<string | null>(null);
  const [error,setError]=useState("");
  const [retryKey,setRetryKey]=useState(0);
  const inputRef=useRef<HTMLInputElement | null>(null);
  const lastLatencyRef=useRef(0);
  const normalizedQuery=query.normalize("NFKC").trim();

  useEffect(()=>{
    inputRef.current?.focus();
    if (presentationDemo) return;
    let cancelled=false;
    void listSearchHistory().then(result=>{ if (!cancelled) setHistory(result.items); }).catch(()=>undefined);
    return ()=>{ cancelled=true; };
  },[presentationDemo]);

  useEffect(()=>{
    if (!normalizedQuery) return;
    let cancelled=false;
    const timer=window.setTimeout(()=>{
      const startedAt=performance.now();
      setLoading(true);setError("");setNextCursor(null);
      const request=presentationDemo
        ? Promise.resolve({ items:buildDemoDiscoveryResults(stories,products,normalizedQuery,type),next_cursor:null,suggestions:[] })
        : searchDiscovery({ query:normalizedQuery,type,limit:12 });
      void request.then(page=>{
        if (cancelled) return;
        setItems(page.items);
        setNextCursor(page.next_cursor || null);
        setServerSuggestions(page.suggestions || []);
        lastLatencyRef.current=performance.now()-startedAt;
      }).catch(cause=>{
        if (cancelled) return;
        setItems([]);setNextCursor(null);
        setError(formatApiErrorMessage(describeApiError(cause,"搜索服务暂时不可用")));
      }).finally(()=>{ if (!cancelled) setLoading(false); });
    },presentationDemo ? 0 : 280);
    return ()=>{ cancelled=true;window.clearTimeout(timer); };
  },[normalizedQuery,type,presentationDemo,stories,products,retryKey]);

  const suggestions=useMemo(()=>[...new Set([...serverSuggestions,...SEARCH_SUGGESTIONS])].slice(0,6),[serverSuggestions]);
  const visibleSuggestions=suggestions.filter(suggestion=>!history.some(item=>item.query_text === suggestion));
  const contentResults=items.filter(item=>item.type === "content");
  const rememberSearch=async (resultCount:number) => {
    if (!normalizedQuery) return;
    const searchedAt=new Date().toISOString();
    setHistory(current=>{
      const next=[
        { id:`search-${searchedAt}`,query_text:normalizedQuery,resource_type:type,filters:{},searched_at:searchedAt },
        ...current.filter(item=>item.query_text !== normalizedQuery || item.resource_type !== type),
      ].slice(0,presentationDemo ? 8 : 20);
      if (presentationDemo) presentationDemoSearchHistory=next;
      return next;
    });
    if (presentationDemo) return;
    await recordSearchHistory({ query:normalizedQuery,type,resultCount,latencyMs:lastLatencyRef.current,outcome:resultCount ? "results" : "empty" });
  };
  const selectResult=async (item:DiscoverySearchResult) => {
    await rememberSearch(items.length).catch(()=>undefined);
    await onSelect(item,normalizedQuery,type);
  };
  const applyResults=async () => {
    if (!items.length) return;
    await rememberSearch(items.length).catch(()=>undefined);
    if (contentResults.length) await onApply(normalizedQuery,type,items);
    else await onSelect(items[0],normalizedQuery,type);
  };
  const loadMore=async () => {
    if (!nextCursor || loadingMore || presentationDemo) return;
    setLoadingMore(true);setError("");
    try {
      const page=await searchDiscovery({ query:normalizedQuery,type,cursor:nextCursor,limit:12 });
      setItems(current=>{
        const existing=new Set(current.map(item=>`${item.type}:${item.id}`));
        return [...current,...page.items.filter(item=>!existing.has(`${item.type}:${item.id}`))];
      });
      setNextCursor(page.next_cursor || null);
    } catch (cause) {
      setError(formatApiErrorMessage(describeApiError(cause,"更多结果暂时无法读取")));
    } finally { setLoadingMore(false); }
  };
  const clearHistory=async () => {
    try {
      if (!presentationDemo) await clearSearchHistory();
      else presentationDemoSearchHistory=[];
      setHistory([]);
    } catch (cause) {
      setError(formatApiErrorMessage(describeApiError(cause,"搜索历史暂时无法清空")));
    }
  };
  const emptyResults=(
    <div className="rounded-[15px] bg-slate-100 p-3 text-center">
      <p className="text-[12px] font-extrabold text-slate-700">暂时没有匹配结果</p>
      <p className="mt-1 text-[10px] text-slate-400">试试更短的关键词或切换类型</p>
      <div className="mt-2 flex flex-wrap justify-center gap-1.5">
        {visibleSuggestions.slice(0,3).map(suggestion=><button key={suggestion} type="button" onClick={()=>setQuery(suggestion)} className="rounded-full bg-white px-2.5 py-1.5 text-[10px] font-bold text-slate-600 shadow-sm">{suggestion}</button>)}
      </div>
    </div>
  );

  return (
    <section id="discover-search-panel" role="search" aria-label="发现搜索面板" className="pointer-events-auto mt-3 rounded-[24px] bg-white/96 p-3 text-slate-950 shadow-[0_18px_48px_rgba(15,23,42,0.3)] ring-1 ring-white/70 backdrop-blur-2xl">
      <div className="mb-2 flex items-center justify-between px-1">
        <div>
          <p className="text-[14px] font-extrabold">发现你想要的</p>
          <p className="mt-0.5 text-[10px] font-medium text-slate-500">作品、商品、店铺与创作者统一检索</p>
        </div>
        <button type="button" onClick={onClose} aria-label="关闭发现搜索" className="flex h-8 w-8 items-center justify-center rounded-full bg-slate-100 text-slate-500 transition-transform active:scale-95"><X size={14} /></button>
      </div>

      <form onSubmit={event=>{ event.preventDefault();void applyResults(); }} className="flex h-11 items-center gap-2 rounded-[15px] bg-slate-100 px-3 ring-1 ring-slate-200/80 focus-within:bg-white focus-within:ring-cyan-300">
        <Search size={16} className="flex-shrink-0 text-slate-400" />
        <input ref={inputRef} value={query} maxLength={80} onChange={event=>setQuery(event.target.value)} onKeyDown={event=>{ if (event.key === "Escape") onClose(); }} placeholder="搜索作品、商品、店铺或创作者" aria-label="搜索作品、商品、店铺或创作者" className="min-w-0 flex-1 bg-transparent text-[13px] font-semibold text-slate-900 outline-none placeholder:text-slate-400" />
        {query && <button type="button" onClick={()=>setQuery("")} className="flex h-7 w-7 items-center justify-center rounded-full bg-white text-slate-400 shadow-sm" aria-label="清空搜索输入"><X size={12} /></button>}
      </form>

      <div className="mt-2 grid grid-cols-5 gap-1 rounded-[15px] bg-slate-100 p-1" aria-label="搜索类型">
        {SEARCH_TYPES.map(option=><button key={option.value} type="button" onClick={()=>setType(option.value)} aria-pressed={type === option.value} className={`rounded-[13px] px-2 py-1.5 text-[9px] font-extrabold transition-colors ${type === option.value ? "bg-slate-950 text-white shadow-sm" : "text-slate-500"}`}>{option.label}</button>)}
      </div>

      {!normalizedQuery ? (
        <div className="mt-3">
          {history.length > 0 && <div className="mb-3"><div className="mb-2 flex items-center justify-between"><p className="flex items-center gap-1.5 text-[10px] font-extrabold text-slate-500"><Clock3 size={12} />最近搜索</p><button type="button" onClick={()=>void clearHistory()} className="flex items-center gap-1 text-[9px] font-bold text-slate-400"><Trash2 size={11} />清空</button></div><div className="flex flex-wrap gap-1.5">{history.slice(0,8).map(item=><button key={item.id} type="button" onClick={()=>{ setQuery(item.query_text);setType(item.resource_type); }} className="rounded-full bg-slate-100 px-2.5 py-1.5 text-[10px] font-bold text-slate-600">{item.query_text}</button>)}</div></div>}
          <p className="mb-2 text-[10px] font-extrabold text-slate-500">热门发现</p>
          <div className="flex flex-wrap gap-1.5">{visibleSuggestions.map(suggestion=><button key={suggestion} type="button" onClick={()=>setQuery(suggestion)} className="rounded-full bg-slate-100 px-2.5 py-1.5 text-[10px] font-bold text-slate-600 transition-colors hover:bg-slate-200">{suggestion}</button>)}</div>
        </div>
      ) : (
        <div className="mt-3">
          <div className="mb-2 flex items-center justify-between"><p className="text-[10px] font-extrabold text-slate-500" aria-live="polite">{loading ? "正在匹配…" : error ? "搜索暂时中断" : `找到 ${items.length} 个结果`}</p>{error && <button type="button" onClick={()=>setRetryKey(value=>value+1)} className="flex items-center gap-1 text-[9px] font-extrabold text-rose-600"><RotateCcw size={11} />重试</button>}</div>
          <div className="space-y-1.5 overflow-y-auto scrollbar-hide" style={{maxHeight:280}}>
            {loading ? <div className="flex items-center justify-center gap-2 py-8 text-[11px] font-bold text-slate-400"><Loader2 size={16} className="animate-spin" />正在搜索</div> : error ? <p role="alert" className="rounded-[15px] bg-rose-50 p-3 text-[10px] font-bold leading-5 text-rose-700">{error}</p> : items.length === 0 ? emptyResults : items.map(item=><button key={`${item.type}:${item.id}`} type="button" onClick={()=>void selectResult(item)} className="flex w-full items-center gap-2.5 rounded-[15px] bg-slate-50 p-2 text-left ring-1 ring-slate-100 transition-colors hover:bg-white"><span className="flex h-10 w-10 flex-shrink-0 items-center justify-center overflow-hidden rounded-[13px] bg-slate-200 text-slate-500">{item.image_url ? <OptimizedImage src={item.image_url} fallbackSrc="/brand/ido-app-icon.svg" alt="" className="h-full w-full object-cover" /> : <ResultIcon type={item.type} />}</span><span className="min-w-0 flex-1"><span className="flex items-center gap-1.5"><span className="rounded-full bg-cyan-50 px-2 py-1 text-[8px] font-extrabold text-cyan-700">{RESULT_LABELS[item.type]}</span><span className="truncate text-[11px] font-extrabold text-slate-900">{item.title}</span></span><span className="mt-1 block truncate text-[9px] font-bold text-slate-400">{item.subtitle} · {item.badge}</span></span><ArrowRight size={14} className="flex-shrink-0 text-slate-300" /></button>)}
            {nextCursor && <button type="button" onClick={()=>void loadMore()} disabled={loadingMore} className="flex h-9 w-full items-center justify-center gap-2 rounded-[13px] bg-slate-100 text-[10px] font-extrabold text-slate-600 disabled:opacity-45">{loadingMore && <Loader2 size={13} className="animate-spin" />}加载更多</button>}
          </div>
        </div>
      )}

      {normalizedQuery && <div className="mt-3 flex items-center justify-between gap-3 border-t border-slate-100 pt-3"><p className="text-[9px] font-bold text-slate-400">搜索历史仅对当前账号可见</p><button type="button" onClick={()=>void applyResults()} disabled={!items.length || loading} className="flex h-9 flex-shrink-0 items-center gap-1.5 rounded-full bg-slate-950 px-4 text-[11px] font-extrabold text-white shadow-sm disabled:cursor-not-allowed disabled:bg-slate-300">{contentResults.length ? "查看内容流" : "打开首个结果"}<ArrowRight size={13} /></button></div>}
    </section>
  );
}
