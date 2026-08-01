import { useCallback, useMemo, useRef, useState } from "react";
import { BadgeCheck, ChevronLeft, FileKey2, Loader2, Plus, RefreshCw, ShieldAlert, Tags } from "lucide-react";

import { useAsyncLoad } from "../hooks/useAsyncLoad";
import {
  createPolicyGovernanceResource,
  getPolicyGovernanceSummary,
  listPolicyGovernanceResources,
  transitionPolicyGovernanceResource,
  type BrandRegistryRecord,
  type IpLicenseGrant,
  type PolicyGovernanceResource,
  type PolicyGovernanceScope,
  type PolicyGovernanceSummary,
  type SensitiveTermRule,
} from "../services/api";
import { describeApiError, formatApiErrorMessage } from "../services/api/errors";

type Tab = "brands" | "licenses" | "rules";
type Records = { brands:BrandRegistryRecord[];licenses:IpLicenseGrant[];rules:SensitiveTermRule[] };
type ListMeta = { loading:boolean;loaded:boolean;error:string;hasMore:boolean;nextCursor:string | null;checkedAt:string | null };
type ListMetaMap = Record<Tab,ListMeta>;
type ScopeMap = { brands:PolicyGovernanceScope;licenses:PolicyGovernanceScope;rules:PolicyGovernanceScope };

const DEMO_STORE_ID = "21000000-0000-4000-8000-000000000001";
const DEMO_CHECKED_AT = "2026-07-31T08:00:00.000Z";
const DEMO_RECORDS: Records = {
  brands:[
    {id:"51000000-0000-4000-8000-000000000001",name:"IDO",aliases:["享你所想"],owner_entity_name:"上海享你所想科技有限公司",owner_store_id:DEMO_STORE_ID,status:"active",verification_note:"主体与品牌材料核验通过",created_at:"2026-07-10T08:00:00.000Z",updated_at:"2026-07-28T08:00:00.000Z"},
    {id:"51000000-0000-4000-8000-000000000002",name:"ARC 联名系列",aliases:["ARC"],owner_entity_name:"弧线品牌管理有限公司",owner_store_id:"21000000-0000-4000-8000-000000000002",status:"pending",verification_note:"等待补充品牌权属链路",created_at:"2026-07-27T08:00:00.000Z",updated_at:"2026-07-28T08:00:00.000Z"},
  ],
  licenses:[
    {id:"52000000-0000-4000-8000-000000000001",brand_id:"51000000-0000-4000-8000-000000000001",ip_name:"IDO 城市机能系列",licensor_name:"上海享你所想科技有限公司",licensee_store_id:DEMO_STORE_ID,territories:["中国大陆"],channels:["IDO APP"],category_ids:[],starts_at:"2026-01-01T00:00:00.000Z",expires_at:"2027-01-01T00:00:00.000Z",status:"active",evidence_attached:true,license_reference:"IDO-LIC-2026-001",review_note:"授权范围与主体一致",created_at:"2026-01-01T00:00:00.000Z",updated_at:"2026-07-28T08:00:00.000Z"},
  ],
  rules:[
    {id:"53000000-0000-4000-8000-000000000001",term:"一比一复刻",match_mode:"contains",scopes:["product","content","ai"],decision:"block",status:"active",note:"疑似仿冒商品或生成请求",version:3,created_at:"2026-07-20T08:00:00.000Z",updated_at:"2026-07-28T08:00:00.000Z"},
    {id:"53000000-0000-4000-8000-000000000002",term:"外部品牌 Logo",match_mode:"contains",scopes:["product","ai"],decision:"review",status:"active",note:"需要人工核对授权链路",version:2,created_at:"2026-07-20T08:00:00.000Z",updated_at:"2026-07-28T08:00:00.000Z"},
  ],
};
const DEMO_SUMMARY: PolicyGovernanceSummary = {checkedAt:DEMO_CHECKED_AT,activeBrands:1,pendingBrands:1,activeLicenses:1,expiringLicenses:0,activeRules:2};
const EMPTY_META: ListMeta = {loading:false,loaded:false,error:"",hasMore:false,nextCursor:null,checkedAt:null};
const STATUS_LABEL: Record<string,string> = {pending:"待核验",active:"生效中",suspended:"已暂停",rejected:"已驳回",draft:"草稿",expired:"已到期",revoked:"已撤销",disabled:"已停用"};
const INPUT_CLASS = "mt-1 h-10 w-full rounded-[12px] bg-slate-50 px-3 text-[11px] outline-none ring-1 ring-slate-200";
const SCOPE_OPTIONS:Record<Tab,ReadonlyArray<{value:PolicyGovernanceScope;label:string}>> = {
  brands:[{value:"all",label:"全部"},{value:"pending",label:"待核验"},{value:"active",label:"生效"},{value:"suspended",label:"暂停"},{value:"rejected",label:"驳回"}],
  licenses:[{value:"all",label:"全部"},{value:"effective",label:"有效"},{value:"expiring",label:"30 天到期"},{value:"expired",label:"已到期"},{value:"pending",label:"待核验"},{value:"revoked",label:"已撤销"}],
  rules:[{value:"all",label:"全部"},{value:"active",label:"启用"},{value:"disabled",label:"停用"}],
};

function split(value:string) {
  return [...new Set(value.split(/[，,、\n]/u).map(item => item.trim()).filter(Boolean))];
}

function mergeUnique<T extends {id:string}>(current:T[],incoming:T[],append:boolean) {
  if (!append) return incoming;
  const merged=new Map(current.map(item => [item.id,item]));
  incoming.forEach(item => merged.set(item.id,item));
  return [...merged.values()];
}

function updateRecords(current:Records,tab:Tab,items:PolicyGovernanceResource[],append:boolean):Records {
  if (tab === "brands") return {...current,brands:mergeUnique(current.brands,items as BrandRegistryRecord[],append)};
  if (tab === "licenses") return {...current,licenses:mergeUnique(current.licenses,items as IpLicenseGrant[],append)};
  return {...current,rules:mergeUnique(current.rules,items as SensitiveTermRule[],append)};
}

function matchesDemoScope(tab:Tab,item:PolicyGovernanceResource,scope:PolicyGovernanceScope,checkedAt:string) {
  if (scope === "all") return true;
  if (tab !== "licenses") return item.status === scope;
  const license=item as IpLicenseGrant;
  const checked=Date.parse(checkedAt),starts=Date.parse(license.starts_at),expires=Date.parse(license.expires_at);
  if (scope === "effective") return license.status === "active" && starts <= checked && expires > checked;
  if (scope === "expiring") return license.status === "active" && expires > checked && expires <= checked + 30 * 86400000;
  if (scope === "expired") return license.status === "expired" || (license.status === "active" && expires <= checked);
  return license.status === scope;
}

export function PlatformPolicyGovernancePage({onBack,presentationDemo,canManage}:{onBack:()=>void;presentationDemo:boolean;canManage:boolean}) {
  const [tab,setTab] = useState<Tab>("brands");
  const [scopes,setScopes] = useState<ScopeMap>({brands:"all",licenses:"all",rules:"all"});
  const [records,setRecords] = useState<Records>(presentationDemo ? DEMO_RECORDS : {brands:[],licenses:[],rules:[]});
  const [meta,setMeta] = useState<ListMetaMap>({
    brands:{...EMPTY_META,loaded:presentationDemo,checkedAt:presentationDemo ? DEMO_CHECKED_AT : null},
    licenses:{...EMPTY_META,loaded:presentationDemo,checkedAt:presentationDemo ? DEMO_CHECKED_AT : null},
    rules:{...EMPTY_META,loaded:presentationDemo,checkedAt:presentationDemo ? DEMO_CHECKED_AT : null},
  });
  const [summary,setSummary] = useState<PolicyGovernanceSummary | null>(presentationDemo ? DEMO_SUMMARY : null);
  const [summaryLoading,setSummaryLoading] = useState(!presentationDemo), [summaryError,setSummaryError] = useState("");
  const [busy,setBusy] = useState(false), [actionError,setActionError] = useState("");
  const [notice,setNotice] = useState(""), [showForm,setShowForm] = useState(false);
  const [form,setForm] = useState<Record<string,string>>({});
  const listSequence=useRef<Record<Tab,number>>({brands:0,licenses:0,rules:0});
  const summarySequence=useRef(0);

  const loadSummary=useCallback(async (checkedAt?:string) => {
    const sequence=++summarySequence.current;
    setSummaryLoading(true); setSummaryError("");
    try {
      const next=presentationDemo ? DEMO_SUMMARY : await getPolicyGovernanceSummary(checkedAt);
      if (sequence === summarySequence.current) setSummary(next);
    } catch (loadError) {
      if (sequence === summarySequence.current) setSummaryError(formatApiErrorMessage(describeApiError(loadError,"治理汇总暂时无法载入")));
    } finally {
      if (sequence === summarySequence.current) setSummaryLoading(false);
    }
  },[presentationDemo]);

  const loadCollection=useCallback(async (target:Tab,scope:PolicyGovernanceScope,options:{append?:boolean;cursor?:string | null;checkedAt?:string | null}={}) => {
    const sequence=++listSequence.current[target];
    const append=Boolean(options.append);
    setMeta(current => ({...current,[target]:{...current[target],loading:true,error:""}}));
    try {
      const checkedAt=options.checkedAt || (presentationDemo ? DEMO_CHECKED_AT : undefined);
      const page=presentationDemo
        ? {items:DEMO_RECORDS[target].filter(item => matchesDemoScope(target,item,scope,DEMO_CHECKED_AT)),has_more:false,next_cursor:null,checked_at:DEMO_CHECKED_AT}
        : await listPolicyGovernanceResources(target,{scope,cursor:options.cursor,checkedAt,limit:20});
      if (sequence !== listSequence.current[target]) return;
      setRecords(current => updateRecords(current,target,page.items,append));
      setMeta(current => ({...current,[target]:{loading:false,loaded:true,error:"",hasMore:page.has_more,nextCursor:page.next_cursor,checkedAt:page.checked_at}}));
    } catch (loadError) {
      if (sequence !== listSequence.current[target]) return;
      setMeta(current => ({...current,[target]:{...current[target],loading:false,loaded:true,error:formatApiErrorMessage(describeApiError(loadError,"当前治理列表暂时无法载入"))}}));
    }
  },[presentationDemo]);

  const loadCurrent=useCallback(() => loadCollection(tab,scopes[tab]),[loadCollection,scopes,tab]);
  useAsyncLoad(loadSummary);
  useAsyncLoad(loadCurrent,true,`${tab}:${scopes[tab]}`);

  const items=records[tab];
  const currentMeta=meta[tab];
  const refreshing=summaryLoading || currentMeta.loading;
  const update = (key:string,value:string) => setForm(current => ({...current,[key]:value}));
  const summaryCards=useMemo(() => summary ? [
    ["生效品牌",summary.activeBrands],["待核验",summary.pendingBrands],["有效授权",summary.activeLicenses],["30 天到期",summary.expiringLicenses],["启用规则",summary.activeRules],
  ] as const : [],[summary]);

  const refreshAll=async () => {
    const checkedAt=new Date().toISOString();
    await Promise.allSettled([loadSummary(checkedAt),loadCollection(tab,scopes[tab],{checkedAt})]);
  };

  const changeScope=(scope:PolicyGovernanceScope) => {
    if (scope === scopes[tab]) return;
    listSequence.current[tab] += 1;
    setRecords(current => updateRecords(current,tab,[],false));
    setMeta(current => ({...current,[tab]:{...EMPTY_META}}));
    setScopes(current => ({...current,[tab]:scope}));
  };

  const create = async () => {
    if (busy || presentationDemo) { setNotice(presentationDemo ? "演示模式不写入真实治理数据。" : ""); return; }
    setBusy(true); setActionError(""); setNotice("");
    try {
      if (tab === "brands") await createPolicyGovernanceResource<BrandRegistryRecord>(tab,{name:form.name,owner_entity_name:form.owner,owner_store_id:form.store,aliases:split(form.aliases || ""),logo_url:form.logo,reason:form.reason});
      if (tab === "licenses") await createPolicyGovernanceResource<IpLicenseGrant>(tab,{ip_name:form.name,brand_id:form.brand,licensor_name:form.owner,licensee_store_id:form.store,license_reference:form.reference,territories:split(form.territories || ""),channels:split(form.channels || ""),starts_at:form.starts,expires_at:form.expires,evidence_object_path:form.evidence,reason:form.reason});
      if (tab === "rules") await createPolicyGovernanceResource<SensitiveTermRule>(tab,{term:form.name,match_mode:form.match || "contains",scopes:split(form.scopes || "product,content,ai"),decision:form.decision || "review",reason:form.reason});
      setShowForm(false); setForm({}); setNotice("治理记录已创建并写入审计链路。"); await refreshAll();
    } catch (createError) { setActionError(formatApiErrorMessage(describeApiError(createError,"治理记录创建失败"))); }
    finally { setBusy(false); }
  };

  const transition = async (item:PolicyGovernanceResource) => {
    if (!canManage || busy) return;
    if (presentationDemo) { setNotice("演示模式仅展示状态流转，不写入真实数据。"); return; }
    const next=tab === "rules" ? (item.status === "active" ? "disabled" : "active") : item.status === "active" ? (tab === "brands" ? "suspended" : "revoked") : "active";
    setBusy(true); setActionError(""); setNotice("");
    try { await transitionPolicyGovernanceResource(tab,item.id,next,"平台复核后执行状态调整"); setNotice("状态已更新，商品上架校验将立即使用新状态。"); await refreshAll(); }
    catch (transitionError) { setActionError(formatApiErrorMessage(describeApiError(transitionError,"治理状态更新失败"))); }
    finally { setBusy(false); }
  };

  return <div className="h-full overflow-y-auto bg-[#F7F8FB] p-4 sm:p-6 scrollbar-hide">
    <div className="mx-auto max-w-4xl">
      <header className="flex items-start justify-between gap-3">
        <div className="flex items-start gap-3"><button onClick={onBack} aria-label="返回平台总览" className="flex h-10 w-10 items-center justify-center rounded-full bg-white ring-1 ring-slate-200"><ChevronLeft size={18}/></button><div><p className="text-[10px] font-extrabold text-indigo-600">POLICY GOVERNANCE</p><h1 className="mt-1 text-[20px] font-extrabold text-slate-950">品牌、授权与规则中心</h1><p className="mt-1 text-[10px] text-slate-400">权属核验、私有凭证、到期失效与统一敏感规则</p></div></div>
        <button onClick={() => void refreshAll()} disabled={refreshing} aria-label="刷新治理数据" className="flex h-10 w-10 items-center justify-center rounded-full bg-white ring-1 ring-slate-200 disabled:opacity-50"><RefreshCw size={15} className={refreshing ? "animate-spin" : ""}/></button>
      </header>

      {summaryCards.length > 0 && <section className="mt-4 grid grid-cols-2 gap-2 sm:grid-cols-5">{summaryCards.map(([label,value]) => <div key={label} className="rounded-[16px] bg-white p-3 ring-1 ring-slate-100"><p className="text-[18px] font-extrabold text-slate-950">{value}</p><p className="mt-1 text-[9px] font-bold text-slate-400">{label}</p></div>)}</section>}
      {summaryError && <div className="mt-3 flex items-center justify-between gap-3 rounded-[14px] bg-amber-50 p-3 text-[10px] font-bold text-amber-800"><span>{summaryError}{summary ? "，已保留上次汇总。" : ""}</span><button onClick={() => void loadSummary()} className="shrink-0 text-indigo-700">重试汇总</button></div>}

      <section className="mt-4 rounded-[20px] bg-slate-950 p-4 text-white"><div className="flex items-start gap-3"><ShieldAlert size={18} className="mt-0.5 text-cyan-300"/><div><p className="text-[11px] font-extrabold">上架与生成双重拦截</p><p className="mt-1 text-[9px] leading-4 text-white/60">授权材料只保存于私有对象存储；列表仅返回“凭证是否归档”。授权暂停、撤销或到期后，服务端会阻止相关商品再次上架。</p></div></div></section>

      <div className="mt-4 flex gap-2">{([['brands','品牌库',Tags],['licenses','IP 授权',FileKey2],['rules','敏感规则',ShieldAlert]] as const).map(([id,label,Icon]) => <button key={id} onClick={() => {setTab(id);setShowForm(false);setActionError("");}} aria-pressed={tab === id} className={`flex h-10 flex-1 items-center justify-center gap-1 rounded-[12px] text-[10px] font-extrabold ${tab === id ? "bg-slate-950 text-white" : "bg-white text-slate-500 ring-1 ring-slate-200"}`}><Icon size={13}/>{label}</button>)}</div>

      <div className="mt-3 flex gap-2 overflow-x-auto pb-1 scrollbar-hide">{SCOPE_OPTIONS[tab].map(option => <button key={option.value} onClick={() => changeScope(option.value)} aria-pressed={scopes[tab] === option.value} className={`h-8 shrink-0 rounded-full px-3 text-[9px] font-extrabold ${scopes[tab] === option.value ? "bg-indigo-600 text-white" : "bg-white text-slate-500 ring-1 ring-slate-200"}`}>{option.label}</button>)}</div>

      <div className="mt-3 flex items-center justify-between"><p className="text-[10px] font-bold text-slate-400">当前已载入 {items.length} 条{currentMeta.loading && items.length ? " · 正在刷新" : ""}</p>{canManage && <button onClick={() => {setShowForm(value => !value);setForm({scopes:"product,content,ai",store:DEMO_STORE_ID});}} className="flex h-9 items-center gap-1 rounded-full bg-indigo-50 px-3 text-[10px] font-extrabold text-indigo-700"><Plus size={12}/>新增记录</button>}</div>

      {showForm && <section className="mt-3 rounded-[20px] bg-white p-4 ring-1 ring-indigo-100"><h2 className="text-[13px] font-extrabold">新增{tab === "brands" ? "品牌主体" : tab === "licenses" ? "授权记录" : "敏感规则"}</h2><div className="mt-3 grid gap-3 sm:grid-cols-2">
        <label className="text-[9px] font-bold text-slate-500">{tab === "rules" ? "规则词" : tab === "licenses" ? "IP / 联名名称" : "品牌名称"}<input value={form.name || ""} onChange={event => update("name",event.target.value)} className={INPUT_CLASS}/></label>
        {tab !== "rules" && <label className="text-[9px] font-bold text-slate-500">{tab === "brands" ? "品牌权利主体" : "授权方主体"}<input value={form.owner || ""} onChange={event => update("owner",event.target.value)} className={INPUT_CLASS}/></label>}
        {tab === "brands" && <><label className="text-[9px] font-bold text-slate-500">品牌权利店铺 ID<input value={form.store || ""} onChange={event => update("store",event.target.value)} className={INPUT_CLASS}/></label><label className="text-[9px] font-bold text-slate-500">品牌别名<input value={form.aliases || ""} onChange={event => update("aliases",event.target.value)} className={INPUT_CLASS}/></label><label className="text-[9px] font-bold text-slate-500 sm:col-span-2">Logo HTTPS 地址（可选）<input value={form.logo || ""} onChange={event => update("logo",event.target.value)} className={INPUT_CLASS}/></label></>}
        {tab === "licenses" && <><label className="text-[9px] font-bold text-slate-500">关联品牌<select value={form.brand || ""} onChange={event => update("brand",event.target.value)} className={INPUT_CLASS}><option value="">无</option>{records.brands.map(item => <option key={item.id} value={item.id}>{item.name}</option>)}</select></label><label className="text-[9px] font-bold text-slate-500">被授权店铺 ID<input value={form.store || ""} onChange={event => update("store",event.target.value)} className={INPUT_CLASS}/></label><label className="text-[9px] font-bold text-slate-500">授权编号<input value={form.reference || ""} onChange={event => update("reference",event.target.value)} className={INPUT_CLASS}/></label><label className="text-[9px] font-bold text-slate-500">区域 / 渠道<input value={form.territories || ""} onChange={event => update("territories",event.target.value)} placeholder="中国大陆" className={INPUT_CLASS}/></label><label className="text-[9px] font-bold text-slate-500">生效时间<input type="datetime-local" value={form.starts || ""} onChange={event => update("starts",event.target.value)} className={INPUT_CLASS}/></label><label className="text-[9px] font-bold text-slate-500">到期时间<input type="datetime-local" value={form.expires || ""} onChange={event => update("expires",event.target.value)} className={INPUT_CLASS}/></label><label className="text-[9px] font-bold text-slate-500 sm:col-span-2">私有材料对象路径（不接受公网 URL）<input value={form.evidence || ""} onChange={event => update("evidence",event.target.value)} placeholder="ip-license-evidence/授权ID/文件.pdf" className={INPUT_CLASS}/></label></>}
        {tab === "rules" && <><label className="text-[9px] font-bold text-slate-500">匹配方式<select value={form.match || "contains"} onChange={event => update("match",event.target.value)} className={INPUT_CLASS}><option value="contains">包含</option><option value="exact">完全匹配</option></select></label><label className="text-[9px] font-bold text-slate-500">处置<select value={form.decision || "review"} onChange={event => update("decision",event.target.value)} className={INPUT_CLASS}><option value="monitor">仅监控</option><option value="review">人工复核</option><option value="block">直接拦截</option></select></label><label className="text-[9px] font-bold text-slate-500 sm:col-span-2">适用范围<input value={form.scopes || ""} onChange={event => update("scopes",event.target.value)} className={INPUT_CLASS}/></label></>}
        <label className="text-[9px] font-bold text-slate-500 sm:col-span-2">创建与核验说明<input value={form.reason || ""} onChange={event => update("reason",event.target.value)} className={INPUT_CLASS}/></label>
      </div><button onClick={() => void create()} disabled={busy || !form.name?.trim() || !form.reason?.trim()} className="mt-4 h-11 w-full rounded-[14px] bg-slate-950 text-[11px] font-extrabold text-white disabled:opacity-35">{busy ? "正在写入治理链路" : "创建并记录审计"}</button></section>}

      {actionError && <p role="alert" className="mt-3 rounded-[14px] bg-rose-50 p-3 text-[10px] font-bold text-rose-700">{actionError}</p>}{notice && <p role="status" className="mt-3 rounded-[14px] bg-emerald-50 p-3 text-[10px] font-bold text-emerald-700">{notice}</p>}
      {currentMeta.error && <div role="alert" className="mt-3 flex items-center justify-between gap-3 rounded-[14px] bg-rose-50 p-3 text-[10px] font-bold text-rose-700"><span>{currentMeta.error}{items.length ? "，已保留当前列表。" : ""}</span><button onClick={() => void loadCollection(tab,scopes[tab])} className="shrink-0 text-indigo-700">重试本页</button></div>}
      {currentMeta.loading && !items.length ? <div className="flex justify-center gap-2 py-20 text-[11px] font-bold text-slate-400"><Loader2 size={15} className="animate-spin"/>正在读取当前治理列表</div> : <div className="mt-3 space-y-2">{items.map(item => {
        const title = 'name' in item ? item.name : 'ip_name' in item ? item.ip_name : item.term;
        const detail = 'owner_entity_name' in item ? item.owner_entity_name : 'licensor_name' in item ? `${item.licensor_name} · ${item.license_reference}` : `${item.match_mode === 'exact' ? '完全匹配' : '包含'} · ${item.scopes.join(' / ')} · V${item.version}`;
        return <article key={item.id} className="rounded-[18px] bg-white p-4 ring-1 ring-slate-100"><div className="flex items-start justify-between gap-3"><div className="min-w-0"><div className="flex items-center gap-2"><BadgeCheck size={14} className={item.status === 'active' ? "text-emerald-500" : "text-slate-300"}/><h3 className="truncate text-[12px] font-extrabold text-slate-950">{title}</h3></div><p className="mt-1 truncate text-[9px] text-slate-400">{detail}</p>{'expires_at' in item && <p className="mt-1 text-[9px] font-bold text-amber-600">有效期至 {new Date(item.expires_at).toLocaleDateString('zh-CN')} · {item.evidence_attached ? '私有凭证已归档' : '待归档凭证'}</p>}{'decision' in item && <p className="mt-1 text-[9px] font-bold text-indigo-600">处置：{item.decision === 'block' ? '拦截' : item.decision === 'review' ? '人工复核' : '监控'}</p>}</div><div className="flex flex-shrink-0 flex-col items-end gap-2"><span className="rounded-full bg-slate-100 px-2 py-1 text-[8px] font-extrabold text-slate-600">{STATUS_LABEL[item.status] || item.status}</span>{canManage && <button onClick={() => void transition(item)} disabled={busy} className="text-[9px] font-extrabold text-indigo-600 disabled:opacity-30">{item.status === 'active' ? '暂停 / 撤销' : '复核生效'}</button>}</div></div></article>;
      })}{currentMeta.loaded && !currentMeta.loading && !items.length && <p className="rounded-[18px] bg-white p-8 text-center text-[10px] text-slate-400 ring-1 ring-slate-100">当前筛选下还没有治理记录。</p>}{currentMeta.hasMore && <button onClick={() => void loadCollection(tab,scopes[tab],{append:true,cursor:currentMeta.nextCursor,checkedAt:currentMeta.checkedAt})} disabled={currentMeta.loading} className="h-10 w-full rounded-[14px] bg-white text-[10px] font-extrabold text-indigo-700 ring-1 ring-slate-200 disabled:opacity-50">{currentMeta.loading ? "正在加载" : "加载更多"}</button>}</div>}
    </div>
  </div>;
}
