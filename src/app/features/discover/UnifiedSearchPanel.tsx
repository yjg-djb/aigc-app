import { useEffect,useMemo,useState } from "react";
import { LoaderCircle,Search,X } from "lucide-react";

import type { ProductItem } from "../catalog/viewModel";
import { searchDiscovery } from "./api";
import type { ShareItem } from "./DiscoverPage";
import type { DiscoverySearchResult,DiscoverySearchType } from "./types";

const SEARCH_TYPES: Array<{ value:DiscoverySearchType;label:string }> = [
  { value:"all",label:"全部" },{ value:"content",label:"作品" },{ value:"product",label:"商品" },
  { value:"store",label:"店铺" },{ value:"creator",label:"创作者" },
];

function demoResults(
  stories: readonly ShareItem[],
  products: readonly ProductItem[],
  query: string,
  type: DiscoverySearchType,
): DiscoverySearchResult[] {
  const needle = query.normalize("NFKC").toLocaleLowerCase("zh-CN");
  const results: DiscoverySearchResult[] = [];
  if (type === "all" || type === "product") for (const product of products) {
    if (!`${product.title} ${product.type} ${product.creator} ${product.story}`.toLocaleLowerCase("zh-CN").includes(needle)) continue;
    results.push({
      type:"product",id:product.remoteId || String(product.id),title:product.title,subtitle:product.creator,
      image_url:product.img,badge:product.type,score:5,target:{ type:"product",resource_id:product.remoteId || String(product.id) },
      product:{ category:product.type,base_price:Number(product.price.replace(/[^0-9.]/gu,"")) || 0,currency:"CNY",customizable:product.canProduce },
    });
  }
  if (type === "all" || type === "content") for (const story of stories) {
    if (!`${story.title} ${story.desc} ${story.creator} ${story.tag}`.toLocaleLowerCase("zh-CN").includes(needle)) continue;
    results.push({
      type:"content",id:story.id,title:story.title,subtitle:story.creator,image_url:story.cover,
      badge:story.kind === "video" ? "视频作品" : "场景作品",score:5,
      target:{ type:"content",resource_id:story.id },content_id:story.id,
    });
  }
  return results.slice(0,12);
}

export function UnifiedSearchPanel({
  query,stories,products,presentationDemo,onQueryChange,onClose,onSelect,
}: {
  query:string;
  stories:readonly ShareItem[];
  products:readonly ProductItem[];
  presentationDemo:boolean;
  onQueryChange:(query:string)=>void;
  onClose:()=>void;
  onSelect:(result:DiscoverySearchResult)=>void;
}) {
  const [type,setType] = useState<DiscoverySearchType>("all");
  const [items,setItems] = useState<DiscoverySearchResult[]>([]);
  const [suggestions,setSuggestions] = useState<string[]>([]);
  const [nextCursor,setNextCursor] = useState<string | null>(null);
  const [loading,setLoading] = useState(false);
  const [loadingMore,setLoadingMore] = useState(false);
  const [error,setError] = useState("");
  const normalizedQuery = query.normalize("NFKC").trim();
  const localResults = useMemo(
    () => presentationDemo && normalizedQuery ? demoResults(stories,products,normalizedQuery,type) : [],
    [normalizedQuery,presentationDemo,products,stories,type],
  );

  useEffect(() => {
    let active = true;
    if (!normalizedQuery) {
      queueMicrotask(() => {
        if (!active) return;
        setItems([]);setNextCursor(null);setSuggestions([]);setError("");
      });
      return () => { active = false; };
    }
    if (presentationDemo) {
      queueMicrotask(() => {
        if (!active) return;
        setItems(localResults);setNextCursor(null);setSuggestions([]);setError("");
      });
      return () => { active = false; };
    }
    const timer = window.setTimeout(() => {
      setLoading(true);setError("");
      void searchDiscovery({ query:normalizedQuery,type,limit:12 }).then(page => {
        if (!active) return;
        setItems(page.items);setNextCursor(page.next_cursor || null);setSuggestions(page.suggestions || []);
      }).catch(caught => {
        if (!active) return;
        setItems([]);setNextCursor(null);
        setError(caught instanceof Error ? caught.message : "搜索服务暂时不可用");
      }).finally(() => { if (active) setLoading(false); });
    },280);
    return () => { active = false;window.clearTimeout(timer); };
  },[localResults,normalizedQuery,presentationDemo,type]);

  const loadMore = async () => {
    if (!nextCursor || loadingMore) return;
    setLoadingMore(true);
    try {
      const page = await searchDiscovery({ query:normalizedQuery,type,cursor:nextCursor,limit:12 });
      setItems(current => {
        const existing = new Set(current.map(item => `${item.type}:${item.id}`));
        return [...current,...page.items.filter(item => !existing.has(`${item.type}:${item.id}`))];
      });
      setNextCursor(page.next_cursor || null);
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "更多结果暂时无法读取");
    } finally {
      setLoadingMore(false);
    }
  };

  return <section role="search" aria-label="统一发现搜索" className="pointer-events-auto mt-4 rounded-[22px] bg-white/95 p-3 text-slate-950 shadow-xl ring-1 ring-white/70 backdrop-blur-2xl">
    <div className="flex h-10 items-center gap-2 rounded-[14px] bg-slate-100 px-3">
      <Search size={15} className="text-slate-400" />
      <input autoFocus value={query} maxLength={80} onChange={event => onQueryChange(event.target.value)} placeholder="搜索作品、商品、店铺或创作者" className="min-w-0 flex-1 bg-transparent text-[12px] font-semibold outline-none" />
      {query && <button type="button" onClick={() => onQueryChange("")} aria-label="清空搜索"><X size={12} /></button>}
      <button type="button" onClick={onClose} aria-label="关闭搜索" className="rounded-full bg-white p-1.5"><X size={12} /></button>
    </div>
    <div className="mt-2 grid grid-cols-5 gap-1 rounded-[13px] bg-slate-100 p-1">
      {SEARCH_TYPES.map(option => <button key={option.value} type="button" onClick={() => setType(option.value)} className={`rounded-[11px] px-1 py-1.5 text-[9px] font-extrabold ${type === option.value ? "bg-slate-950 text-white" : "text-slate-500"}`}>{option.label}</button>)}
    </div>
    {suggestions.length > 0 && <div className="mt-2 flex flex-wrap gap-1">{suggestions.map(suggestion => <button key={suggestion} type="button" onClick={() => onQueryChange(suggestion)} className="rounded-full bg-cyan-50 px-2 py-1 text-[9px] font-bold text-cyan-700">{suggestion}</button>)}</div>}
    <div className="mt-2 max-h-64 space-y-1.5 overflow-y-auto">
      {loading && <div className="flex items-center justify-center gap-2 py-5 text-[10px] font-bold text-slate-500"><LoaderCircle size={13} className="animate-spin" />正在搜索</div>}
      {error && <p role="alert" className="rounded-[12px] bg-rose-50 p-2 text-[10px] font-bold text-rose-700">{error}</p>}
      {!loading && normalizedQuery && !error && items.length === 0 && <p className="rounded-[12px] bg-slate-100 p-3 text-center text-[10px] font-bold text-slate-500">暂时没有匹配结果</p>}
      {!loading && items.map(item => <button key={`${item.type}:${item.id}`} type="button" onClick={() => onSelect(item)} className="flex w-full items-center gap-2 rounded-[13px] bg-slate-50 p-2 text-left">
        {item.image_url ? <img src={item.image_url} alt="" className="h-9 w-9 rounded-[10px] object-cover" /> : <span className="flex h-9 w-9 items-center justify-center rounded-[10px] bg-slate-200"><Search size={13} /></span>}
        <span className="min-w-0 flex-1"><span className="block truncate text-[11px] font-extrabold">{item.title}</span><span className="block truncate text-[9px] text-slate-500">{item.subtitle} · {item.badge}</span></span>
      </button>)}
      {nextCursor && <button type="button" onClick={() => void loadMore()} disabled={loadingMore} className="h-8 w-full rounded-[11px] bg-slate-100 text-[9px] font-extrabold text-slate-600">{loadingMore ? "正在加载" : "加载更多"}</button>}
    </div>
  </section>;
}
