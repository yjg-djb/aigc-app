import { useCallback,useState } from "react";
import {
  ArrowDown,ArrowLeft,ArrowUp,Clock3,Eye,Loader2,Plus,RefreshCw,RotateCcw,Save,Send,ShieldCheck,Trash2,TriangleAlert,
} from "lucide-react";

import { useAsyncLoad } from "../hooks/useAsyncLoad";
import {
  listAdminMarketExperience,
  saveMarketExperienceDraft,
  transitionMarketExperienceVersion,
  type AdminMarketExperienceVersion,
  type MarketExperienceAuditEvent,
  type MarketExperienceItem,
  type MarketExperienceItemType,
} from "../services/api";
import { describeApiError,formatApiErrorMessage } from "../services/api/errors";

const DEMO_VERSION_ID="71000000-0000-4000-8000-000000000001";
const DEMO_STORE_ID="71000000-0000-4000-8000-000000000101";
const DEMO_ITEMS:MarketExperienceItem[]=[
  { id:"71000000-0000-4000-8000-000000000011",item_key:"ido-market-intro",item_type:"brand_intro",sort_order:0,store_id:null,title:"把灵感变成可购买、可定制的真实作品",subtitle:"品牌、创作者与认证商家的精选模板，由平台统一审核后发布。",asset_url:"/brand/ido-app-icon.svg",payload:{ eyebrow:"IDO CURATED MARKET",accent:"#0891B2" },is_enabled:true },
  { id:"71000000-0000-4000-8000-000000000012",item_key:"northline-lab",item_type:"store",sort_order:100,store_id:DEMO_STORE_ID,title:"Northline Lab",subtitle:"户外服装、滑雪装备和雪场场景方案",asset_url:"https://images.unsplash.com/photo-1551524559-8af4e6624178?w=160&h=160&fit=crop&auto=format",payload:{ type:"商家",tint:"#ECFDF5",product_label:"72 款商品" },is_enabled:true },
  { id:"71000000-0000-4000-8000-000000000013",item_key:"snow-pals",item_type:"topic",sort_order:200,store_id:null,title:"雪粒同伴",subtitle:"冰雪运动 · 户外陪伴",asset_url:null,payload:{ mark:"SN",categories:["滑雪服","帽子","配饰"],store_ids:[DEMO_STORE_ID],tint:"linear-gradient(145deg,#ECFEFF 0%,#EFF6FF 100%)",accent:"#0F8AA8" },is_enabled:true },
];

const STATUS_LABELS={ draft:"草稿",published:"已发布",withdrawn:"已撤回",archived:"历史版本" } as const;
const ITEM_LABELS:Record<MarketExperienceItemType,string>={ brand_intro:"品牌介绍",store:"推荐店铺",topic:"IP 主题",section:"版块配置" };

type DraftState={ id:string | null;label:string;effectiveFrom:string;effectiveUntil:string;items:MarketExperienceItem[] };

function demoVersion():AdminMarketExperienceVersion {
  return { id:DEMO_VERSION_ID,version_no:12,label:"夏季灵感市场",status:"published",cache_version:"71000000-0000-4000-8000-000000000002",layout:{ density:"compact",signature:"curated-orbit" },effective_from:"2026-07-01T00:00:00.000Z",effective_until:null,published_at:"2026-07-28T03:20:00.000Z",created_at:"2026-07-28T03:00:00.000Z",items:DEMO_ITEMS };
}

function toDraft(version:AdminMarketExperienceVersion | null):DraftState {
  return {
    id:version?.status === "draft" ? version.id : null,
    label:version?.status === "draft" ? version.label : `${version?.label || "市场编排"} · 新草稿`,
    effectiveFrom:new Date().toISOString().slice(0,16),effectiveUntil:"",
    items:(version?.items || DEMO_ITEMS).map(item=>({ ...item,id:crypto.randomUUID(),version_id:undefined })),
  };
}

function versionStatusClass(status:AdminMarketExperienceVersion["status"]) {
  return status === "published" ? "bg-emerald-50 text-emerald-700 ring-emerald-100" : status === "draft" ? "bg-indigo-50 text-indigo-700 ring-indigo-100" : "bg-slate-100 text-slate-500 ring-slate-200";
}

function uniqueItemKey(type:MarketExperienceItemType,items:MarketExperienceItem[]) {
  const base=type === "brand_intro" ? "brand-intro" : type === "store" ? "store-slot" : type === "topic" ? "topic" : "section";
  let index=items.length+1;
  while(items.some(item=>item.item_key === `${base}-${index}`)) index+=1;
  return `${base}-${index}`;
}

function MarketExperiencePreview({items,label}:{items:MarketExperienceItem[];label:string}) {
  return <div className="mt-4 rounded-[20px] bg-[#F7F8FB] p-4 ring-1 ring-slate-100">
    <p className="text-[9px] font-extrabold tracking-[0.12em] text-cyan-700">PUBLIC MARKET PREVIEW</p>
    <h3 className="mt-2 text-[18px] font-extrabold text-slate-950">{items.find(item=>item.item_type === "brand_intro")?.title || label}</h3>
    <p className="mt-1 text-[10px] text-slate-500">店铺 {items.filter(item=>item.item_type === "store").length} · IP 专题 {items.filter(item=>item.item_type === "topic").length} · 启用条目 {items.length}</p>
    <div className="mt-4 grid grid-cols-2 gap-2">{items.slice(0,8).map(item=><div key={item.id} className="rounded-[14px] bg-white p-3 ring-1 ring-slate-100"><span className="text-[8px] font-extrabold text-cyan-700">{ITEM_LABELS[item.item_type]}</span><p className="mt-1 truncate text-[10px] font-extrabold text-slate-900">{item.title}</p><p className="mt-1 line-clamp-2 text-[8px] leading-3 text-slate-400">{item.subtitle || item.item_key}</p></div>)}</div>
  </div>;
}

export function PlatformMarketOperationsPage({onBack,presentationDemo,canManage,canPublish}:{onBack:()=>void;presentationDemo:boolean;canManage:boolean;canPublish:boolean}) {
  const [versions,setVersions]=useState<AdminMarketExperienceVersion[]>(presentationDemo ? [demoVersion()] : []);
  const [events,setEvents]=useState<MarketExperienceAuditEvent[]>(presentationDemo ? [{ id:"71000000-0000-4000-8000-000000000099",actor_id:"platform-demo-admin",action:"market_experience.publish",resource_id:DEMO_VERSION_ID,reason:"完成夏季主题与店铺资质复核",after_state:{ status:"published" },metadata:{ version_no:12 },created_at:"2026-07-28T03:20:00.000Z" }] : []);
  const [selectedId,setSelectedId]=useState<string | null>(presentationDemo ? DEMO_VERSION_ID : null);
  const [draft,setDraft]=useState<DraftState | null>(null);
  const [preview,setPreview]=useState(false);
  const [reason,setReason]=useState("市场运营例行更新");
  const [loading,setLoading]=useState(!presentationDemo);
  const [busy,setBusy]=useState(false);
  const [error,setError]=useState("");
  const [notice,setNotice]=useState("");

  const load=useCallback(async()=>{
    if (presentationDemo) { setLoading(false);return; }
    setLoading(true);setError("");
    try {
      const result=await listAdminMarketExperience();
      setVersions(result.items);setEvents(result.events);
      setSelectedId(current=>current && result.items.some(item=>item.id === current) ? current : result.items[0]?.id || null);
    } catch(loadError) { setError(formatApiErrorMessage(describeApiError(loadError,"市场运营数据暂时无法载入"))); }
    finally { setLoading(false); }
  },[presentationDemo]);
  useAsyncLoad(load);

  const selected=versions.find(item=>item.id === selectedId) || null;
  const startDraft=(source=selected)=>{ setDraft(toDraft(source));setPreview(false);setError("");setNotice(""); };
  const updateItem=(index:number,patch:Partial<MarketExperienceItem>)=>setDraft(current=>current ? { ...current,items:current.items.map((item,itemIndex)=>itemIndex === index ? { ...item,...patch } : item) } : current);
  const moveItem=(index:number,direction:-1|1)=>setDraft(current=>{
    if (!current) return current;
    const target=index+direction;
    if (target < 0 || target >= current.items.length) return current;
    const items=[...current.items];
    [items[index],items[target]]=[items[target],items[index]];
    return { ...current,items:items.map((item,itemIndex)=>({ ...item,sort_order:itemIndex*10 })) };
  });
  const addItem=(type:MarketExperienceItemType)=>setDraft(current=>{
    if (!current) return current;
    const item:MarketExperienceItem={ id:crypto.randomUUID(),item_key:uniqueItemKey(type,current.items),item_type:type,sort_order:current.items.length*10,store_id:type === "store" ? DEMO_STORE_ID : null,title:ITEM_LABELS[type],subtitle:"",asset_url:null,payload:type === "topic" ? { mark:"IP",categories:[],store_ids:[] } : {},is_enabled:true };
    return { ...current,items:[...current.items,item] };
  });

  const saveDraft=async()=>{
    if (!draft || !canManage) return;
    if (reason.trim().length < 4) { setError("请填写至少 4 个字符的操作原因");return; }
    setBusy(true);setError("");setNotice("");
    try {
      if (presentationDemo) {
        const now=new Date().toISOString();
        const id=draft.id || crypto.randomUUID();
        const version:AdminMarketExperienceVersion={ id,version_no:draft.id ? Number(versions.find(item=>item.id===draft.id)?.version_no || 13) : Math.max(12,...versions.map(item=>item.version_no))+1,label:draft.label,status:"draft",cache_version:crypto.randomUUID(),layout:{ density:"compact",signature:"curated-orbit" },effective_from:new Date(draft.effectiveFrom).toISOString(),effective_until:draft.effectiveUntil ? new Date(draft.effectiveUntil).toISOString() : null,published_at:null,created_at:now,items:draft.items.map(item=>({ ...item,version_id:id })) };
        setVersions(current=>[version,...current.filter(item=>item.id !== id)]);setSelectedId(id);setDraft({ ...draft,id });
        setEvents(current=>[{ id:crypto.randomUUID(),actor_id:"platform-demo-admin",action:draft.id ? "market_experience.update" : "market_experience.create",resource_id:id,reason,created_at:now },...current]);
      } else {
        const saved=await saveMarketExperienceDraft({
          version_id:draft.id,label:draft.label,layout:{ density:"compact",signature:"curated-orbit" },
          effective_from:new Date(draft.effectiveFrom).toISOString(),effective_until:draft.effectiveUntil ? new Date(draft.effectiveUntil).toISOString() : null,
          items:draft.items.map(({id:ignoredId,...item})=>{ void ignoredId;return { ...item,version_id:undefined }; }),reason,idempotency_key:crypto.randomUUID(),
        });
        setSelectedId(saved.id);setDraft(toDraft(saved));await load();
      }
      setNotice("草稿已保存，发布前可继续预览和调整");
    } catch(saveError) { setError(formatApiErrorMessage(describeApiError(saveError,"市场草稿保存失败"))); }
    finally { setBusy(false); }
  };

  const transition=async(action:"publish"|"withdraw"|"restore")=>{
    if (!selected || reason.trim().length < 4) { setError("请选择版本并填写明确原因");return; }
    setBusy(true);setError("");setNotice("");
    try {
      if (presentationDemo) {
        const now=new Date().toISOString();
        if (action === "restore") {
          const restored={ ...selected,id:crypto.randomUUID(),version_no:Math.max(...versions.map(item=>item.version_no))+1,label:`${selected.label} · 恢复`,status:"draft" as const,cache_version:crypto.randomUUID(),source_version_id:selected.id,published_at:null,effective_from:now,created_at:now,items:selected.items.map(item=>({ ...item,id:crypto.randomUUID() })) };
          setVersions(current=>[restored,...current]);setSelectedId(restored.id);setDraft(toDraft(restored));
        } else {
          setVersions(current=>current.map(item=>item.id === selected.id ? { ...item,status:action === "publish" ? "published" : "withdrawn",cache_version:crypto.randomUUID(),published_at:action === "publish" ? now : item.published_at } : action === "publish" && item.status === "published" ? { ...item,status:"archived" } : item));
        }
        setEvents(current=>[{ id:crypto.randomUUID(),actor_id:"platform-demo-admin",action:`market_experience.${action}`,resource_id:selected.id,reason,created_at:now },...current]);
      } else {
        const result=await transitionMarketExperienceVersion(selected.id,action,reason);
        setSelectedId(result.id);await load();
      }
      setNotice(action === "publish" ? "市场版本已发布，公共缓存版本已更新" : action === "withdraw" ? "市场版本已撤回，公共端将切换安全基线" : "历史版本已复制为新草稿");
    } catch(actionError) { setError(formatApiErrorMessage(describeApiError(actionError,"市场版本操作失败"))); }
    finally { setBusy(false); }
  };

  if (loading && !versions.length) return <div className="flex h-full items-center justify-center gap-2 bg-[#F7F8FB] text-[11px] font-bold text-slate-400"><Loader2 size={16} className="animate-spin" />正在载入市场运营版本</div>;

  const previewItems=draft?.items.filter(item=>item.is_enabled !== false) || selected?.items.filter(item=>item.is_enabled !== false) || [];
  return (
    <div className="h-full overflow-y-auto bg-[#F7F8FB] p-4 sm:p-6 scrollbar-hide">
      <div className="mx-auto max-w-5xl">
        <header className="flex items-start justify-between gap-3">
          <div className="flex items-start gap-3"><button onClick={onBack} className="flex h-10 w-10 items-center justify-center rounded-full bg-white text-slate-700 ring-1 ring-slate-200" aria-label="返回平台总览"><ArrowLeft size={18}/></button><div><p className="text-[10px] font-extrabold text-cyan-700">MARKET RELEASE CONTROL</p><h1 className="mt-1 text-[22px] font-extrabold text-slate-950">市场运营</h1><p className="mt-1 text-[11px] text-slate-500">推荐店铺、IP 主题与品牌介绍统一版本化发布</p></div></div>
          <button onClick={()=>void load()} disabled={loading} className="flex h-10 w-10 items-center justify-center rounded-full bg-white text-slate-600 ring-1 ring-slate-200" aria-label="刷新市场版本"><RefreshCw size={16} className={loading ? "animate-spin" : ""}/></button>
        </header>

        <section className="mt-4 grid gap-3 md:grid-cols-[220px_1fr]">
          <div className="rounded-[20px] bg-white p-3 ring-1 ring-slate-100">
            <div className="flex items-center justify-between"><div><p className="text-[12px] font-extrabold text-slate-900">版本记录</p><p className="mt-1 text-[9px] text-slate-400">历史只读，恢复会生成新草稿</p></div>{canManage && <button onClick={()=>startDraft()} className="flex h-8 items-center gap-1 rounded-full bg-slate-950 px-3 text-[9px] font-extrabold text-white"><Plus size={12}/>新草稿</button>}</div>
            <div className="mt-3 max-h-[250px] space-y-2 overflow-y-auto pr-1 scrollbar-hide">
              {versions.map(version=><button key={version.id} onClick={()=>{setSelectedId(version.id);setDraft(version.status === "draft" ? toDraft(version) : null);setPreview(false);}} className={`w-full rounded-[15px] p-3 text-left ring-1 ${selectedId === version.id ? "bg-slate-950 text-white ring-slate-950" : "bg-slate-50 text-slate-700 ring-slate-100"}`}><div className="flex items-center justify-between gap-2"><span className="truncate text-[11px] font-extrabold">V{version.version_no} · {version.label}</span><span className={`rounded-full px-2 py-0.5 text-[8px] font-extrabold ring-1 ${selectedId === version.id ? "bg-white/10 text-white/70 ring-white/10" : versionStatusClass(version.status)}`}>{STATUS_LABELS[version.status]}</span></div><p className={`mt-2 text-[9px] ${selectedId === version.id ? "text-white/50" : "text-slate-400"}`}>{version.items.length} 个条目 · {new Date(version.effective_from).toLocaleString("zh-CN")}</p></button>)}
              {!versions.length && <div className="rounded-[15px] bg-slate-50 p-4 text-center text-[10px] font-bold text-slate-400">尚未创建市场版本</div>}
            </div>
          </div>

          <div className="min-w-0 rounded-[20px] bg-white p-4 ring-1 ring-slate-100">
            {(error || notice) && <div role={error ? "alert" : "status"} className={`mb-3 flex items-start gap-2 rounded-[14px] px-3 py-2.5 text-[10px] font-bold ${error ? "bg-rose-50 text-rose-700" : "bg-emerald-50 text-emerald-700"}`}>{error ? <TriangleAlert size={14}/> : <ShieldCheck size={14}/>}<span>{error || notice}</span></div>}
            {draft ? <>
              <div className="flex flex-wrap items-center justify-between gap-2"><div><p className="text-[12px] font-extrabold text-slate-900">编辑草稿</p><p className="mt-1 text-[9px] text-slate-400">素材仅允许平台白名单路径或 images.unsplash.com</p></div><div className="flex gap-2"><button onClick={()=>setPreview(value=>!value)} className="flex h-9 items-center gap-1.5 rounded-full bg-slate-100 px-3 text-[9px] font-extrabold text-slate-700"><Eye size={13}/>{preview ? "返回编辑" : "预览"}</button><button onClick={()=>void saveDraft()} disabled={busy || !canManage} className="flex h-9 items-center gap-1.5 rounded-full bg-slate-950 px-3 text-[9px] font-extrabold text-white disabled:opacity-40"><Save size={13}/>{busy ? "保存中" : "保存草稿"}</button></div></div>
              {preview ? <div className="mt-4 rounded-[20px] bg-[#F7F8FB] p-4 ring-1 ring-slate-100"><p className="text-[9px] font-extrabold tracking-[0.12em] text-cyan-700">PUBLIC MARKET PREVIEW</p><h2 className="mt-2 text-[18px] font-extrabold text-slate-950">{previewItems.find(item=>item.item_type === "brand_intro")?.title || draft.label}</h2><p className="mt-1 text-[10px] text-slate-500">店铺 {previewItems.filter(item=>item.item_type === "store").length} · IP 主题 {previewItems.filter(item=>item.item_type === "topic").length} · 启用条目 {previewItems.length}</p><div className="mt-4 grid grid-cols-2 gap-2">{previewItems.slice(0,8).map(item=><div key={item.id} className="rounded-[14px] bg-white p-3 ring-1 ring-slate-100"><span className="text-[8px] font-extrabold text-cyan-700">{ITEM_LABELS[item.item_type]}</span><p className="mt-1 truncate text-[10px] font-extrabold text-slate-900">{item.title}</p><p className="mt-1 line-clamp-2 text-[8px] leading-3 text-slate-400">{item.subtitle || item.item_key}</p></div>)}</div></div> : <>
                <div className="mt-4 grid gap-3 sm:grid-cols-2"><label className="text-[9px] font-bold text-slate-500">版本名称<input value={draft.label} onChange={event=>setDraft(current=>current ? { ...current,label:event.target.value } : current)} maxLength={80} className="mt-1 h-10 w-full rounded-[12px] bg-slate-50 px-3 text-[11px] font-bold text-slate-900 outline-none ring-1 ring-slate-200"/></label><label className="text-[9px] font-bold text-slate-500">计划生效<input type="datetime-local" value={draft.effectiveFrom} onChange={event=>setDraft(current=>current ? { ...current,effectiveFrom:event.target.value } : current)} className="mt-1 h-10 w-full rounded-[12px] bg-slate-50 px-3 text-[10px] text-slate-900 outline-none ring-1 ring-slate-200"/></label></div>
                <div className="mt-4 flex flex-wrap gap-2">{(["brand_intro","store","topic","section"] as MarketExperienceItemType[]).map(type=><button key={type} onClick={()=>addItem(type)} className="rounded-full bg-cyan-50 px-3 py-2 text-[9px] font-extrabold text-cyan-800 ring-1 ring-cyan-100">+ {ITEM_LABELS[type]}</button>)}</div>
                <div className="mt-3 space-y-2">{draft.items.map((item,index)=><article key={item.id} className="rounded-[16px] bg-slate-50 p-3 ring-1 ring-slate-100"><div className="flex items-center gap-2"><button onClick={()=>updateItem(index,{is_enabled:item.is_enabled === false})} className={`rounded-full px-2 py-1 text-[8px] font-extrabold ${item.is_enabled === false ? "bg-slate-200 text-slate-500" : "bg-emerald-50 text-emerald-700"}`}>{item.is_enabled === false ? "已停用" : "已启用"}</button><span className="text-[8px] font-extrabold text-cyan-700">{ITEM_LABELS[item.item_type]}</span><span className="min-w-0 flex-1 truncate text-[8px] text-slate-400">{item.item_key}</span><button onClick={()=>moveItem(index,-1)} aria-label="上移条目" className="text-slate-400"><ArrowUp size={13}/></button><button onClick={()=>moveItem(index,1)} aria-label="下移条目" className="text-slate-400"><ArrowDown size={13}/></button><button onClick={()=>setDraft(current=>current ? { ...current,items:current.items.filter((_,itemIndex)=>itemIndex !== index) } : current)} aria-label="删除条目" className="text-rose-400"><Trash2 size={13}/></button></div><div className="mt-2 grid gap-2 sm:grid-cols-2"><input value={item.title} onChange={event=>updateItem(index,{title:event.target.value})} placeholder="标题" maxLength={120} className="h-9 rounded-[10px] bg-white px-3 text-[10px] font-bold outline-none ring-1 ring-slate-200"/><input value={item.subtitle} onChange={event=>updateItem(index,{subtitle:event.target.value})} placeholder="说明" maxLength={300} className="h-9 rounded-[10px] bg-white px-3 text-[10px] outline-none ring-1 ring-slate-200"/>{item.item_type === "store" && <input value={item.store_id || ""} onChange={event=>updateItem(index,{store_id:event.target.value})} placeholder="已通过资质审核的店铺 UUID" className="h-9 rounded-[10px] bg-white px-3 text-[9px] outline-none ring-1 ring-slate-200"/>}<input value={item.asset_url || ""} onChange={event=>updateItem(index,{asset_url:event.target.value || null})} placeholder="可选素材地址" className="h-9 rounded-[10px] bg-white px-3 text-[9px] outline-none ring-1 ring-slate-200"/></div></article>)}</div>
              </>}
            </> : selected ? <>
              <div className="flex items-start justify-between gap-3"><div><p className="text-[10px] font-extrabold text-cyan-700">V{selected.version_no}</p><h2 className="mt-1 text-[18px] font-extrabold text-slate-950">{selected.label}</h2><p className="mt-1 text-[9px] text-slate-400">缓存版本 {selected.cache_version.slice(0,8)} · {selected.items.length} 个条目</p></div><span className={`rounded-full px-2.5 py-1 text-[9px] font-extrabold ring-1 ${versionStatusClass(selected.status)}`}>{STATUS_LABELS[selected.status]}</span></div>
              <div className="mt-4 grid grid-cols-3 gap-2">{(["store","topic","brand_intro"] as MarketExperienceItemType[]).map(type=><div key={type} className="rounded-[14px] bg-slate-50 p-3 text-center"><p className="text-[18px] font-extrabold text-slate-950">{selected.items.filter(item=>item.item_type === type && item.is_enabled !== false).length}</p><p className="mt-1 text-[8px] font-bold text-slate-400">{ITEM_LABELS[type]}</p></div>)}</div>
              <div className="mt-4 flex flex-wrap gap-2"><button onClick={()=>setPreview(value=>!value)} className="flex h-9 items-center gap-1.5 rounded-full bg-slate-100 px-3 text-[9px] font-extrabold text-slate-700"><Eye size={13}/>预览</button>{selected.status === "draft" && canManage && <button onClick={()=>startDraft(selected)} className="h-9 rounded-full bg-white px-3 text-[9px] font-extrabold text-slate-700 ring-1 ring-slate-200">继续编辑</button>}{selected.status === "draft" && canPublish && <button onClick={()=>void transition("publish")} disabled={busy} className="flex h-9 items-center gap-1.5 rounded-full bg-slate-950 px-3 text-[9px] font-extrabold text-white"><Send size={13}/>发布</button>}{selected.status === "published" && canPublish && <button onClick={()=>void transition("withdraw")} disabled={busy} className="h-9 rounded-full bg-rose-50 px-3 text-[9px] font-extrabold text-rose-700 ring-1 ring-rose-100">撤回线上版本</button>}{["archived","withdrawn"].includes(selected.status) && canManage && <button onClick={()=>void transition("restore")} disabled={busy} className="flex h-9 items-center gap-1.5 rounded-full bg-cyan-50 px-3 text-[9px] font-extrabold text-cyan-800"><RotateCcw size={13}/>恢复为新草稿</button>}</div>
              {preview && <MarketExperiencePreview items={previewItems} label={selected.label}/>}
            </> : <div className="flex flex-col items-center justify-center py-16 text-center"><Clock3 size={24} className="text-slate-300"/><p className="mt-3 text-[12px] font-extrabold text-slate-800">选择版本或创建第一份草稿</p></div>}
            <label className="mt-4 block text-[9px] font-bold text-slate-500">操作原因<input value={reason} onChange={event=>setReason(event.target.value)} maxLength={500} className="mt-1 h-10 w-full rounded-[12px] bg-slate-50 px-3 text-[10px] outline-none ring-1 ring-slate-200"/></label>
          </div>
        </section>

        <section className="mt-3 rounded-[20px] bg-white p-4 ring-1 ring-slate-100"><div className="flex items-center justify-between"><div><p className="text-[12px] font-extrabold text-slate-900">最近审计记录</p><p className="mt-1 text-[9px] text-slate-400">创建、发布、撤回与恢复均只追加记录</p></div><ShieldCheck size={16} className="text-emerald-600"/></div><div className="mt-3 space-y-2">{events.slice(0,8).map(event=><div key={event.id} className="flex items-start justify-between gap-3 rounded-[13px] bg-slate-50 px-3 py-2.5"><div className="min-w-0"><p className="truncate text-[9px] font-extrabold text-slate-800">{event.action}</p><p className="mt-1 truncate text-[8px] text-slate-400">{event.reason}</p></div><time className="flex-shrink-0 text-[8px] text-slate-400">{new Date(event.created_at).toLocaleString("zh-CN")}</time></div>)}{!events.length && <p className="py-5 text-center text-[9px] font-bold text-slate-400">暂无市场运营审计记录</p>}</div></section>
      </div>
    </div>
  );
}
