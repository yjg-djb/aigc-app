import { useMemo, useState } from "react";
import { CatalogImage } from "../../components/CatalogImage";
import { AlertTriangle,Ban,CheckCircle2,Clock3,FileCheck2,Loader2,RefreshCw,RotateCcw,Search,Store,Wrench,XCircle } from "lucide-react";
import { OPEN_ENDED_TERM, isOpenEndedExpiry, qualificationTerm } from "../management/storeQualification";
import { managementLabel } from "../management/managementLabels";
import { PrivateTrustImage } from "../management/PrivateTrustImage";
import type { StoreQualificationRenewalRecord } from "../management/trustApi";

import type { StoreApplication,StoreGovernanceEvent,StoreGovernanceQueueItem,StoreGovernanceQueueStatus,StoreQualificationFilter,StoreQualificationState } from "./types";

export type StoreManufacturingProfileSummary = {
  status: "draft" | "active";
  process: string[];
  materials: string[];
  equipment: string[];
  limitations: string[];
  quality_checks: string[];
};

type StoreDetailWithProfile = StoreApplication & {
  manufacturing_profile?: StoreManufacturingProfileSummary | null;
};

const STORE_STATUS_LABELS:Record<StoreGovernanceQueueStatus,string>={pending:"待审核",active:"营业中",rejected:"已驳回",disabled:"已停用"};
const QUEUES:ReadonlyArray<{value:StoreGovernanceQueueStatus;label:string}>=[{value:"pending",label:"待审核"},{value:"active",label:"营业中"},{value:"disabled",label:"已停用"},{value:"rejected",label:"已驳回"}];
const QUALIFICATIONS:ReadonlyArray<{value:StoreQualificationFilter;label:string}>=[{value:"all",label:"全部资质"},{value:"renewal_pending",label:"待审续期"},{value:"current",label:"有效"},{value:"expiring",label:"即将到期"},{value:"expired",label:"已过期"},{value:"missing",label:"未登记"}];

function isLongTermExpiry(value?: string | null): boolean {
  if (!value) return false;
  const trimmed = value.trim();
  return trimmed.startsWith("9999-") || isOpenEndedExpiry(trimmed);
}
function formatDate(value?:string|null){if(!value)return"--";return new Intl.DateTimeFormat("zh-CN",{timeZone:"Asia/Shanghai",year:"numeric",month:"2-digit",day:"2-digit",hour:"2-digit",minute:"2-digit"}).format(new Date(value));}
function formatShanghaiDate(value?:string|null){if(!value)return"--";if(isLongTermExpiry(value))return "长期有效";return new Intl.DateTimeFormat("zh-CN",{timeZone:"Asia/Shanghai",year:"numeric",month:"2-digit",day:"2-digit"}).format(new Date(value));}
function qualificationLabel(state: StoreQualificationState, item: Pick<StoreApplication, "status" | "qualification_expires_at">) {
  if (state === "current") return isLongTermExpiry(item.qualification_expires_at) ? "长期有效" : "资质有效";
  if (state === "expiring") return "30 天内到期";
  if (state === "expired") return "资质已过期";
  return item.status === "pending" ? "待平台核验" : "未登记";
}
function qualificationTone(state:StoreQualificationState){return state==="current"?"bg-emerald-50 text-emerald-700":state==="expiring"?"bg-amber-50 text-amber-800":"bg-rose-50 text-rose-700";}
function qualificationState(item:Pick<StoreApplication,"qualification_state"|"qualification_expires_at">):StoreQualificationState{if(item.qualification_state)return item.qualification_state;const expiry=Date.parse(String(item.qualification_expires_at||""));if(!Number.isFinite(expiry))return"missing";if(expiry<=Date.now())return"expired";return expiry-Date.now()<=30*86_400_000?"expiring":"current";}

export function StoreGovernanceQueueSection({status,qualification,search:controlledSearch,onSearchChange,selectedId,items,loading,loadingMore,listError,continuationError,hasMore,onStatusChange,onQualificationChange,onOpen,onRetry,onLoadMore}:{status:StoreGovernanceQueueStatus;qualification:StoreQualificationFilter;search?:string;onSearchChange?:(value:string)=>void;selectedId?:string|null;items:StoreGovernanceQueueItem[];loading:boolean;loadingMore:boolean;listError:string;continuationError:string;hasMore:boolean;onStatusChange:(value:StoreGovernanceQueueStatus)=>void;onQualificationChange:(value:StoreQualificationFilter)=>void;onOpen:(item:StoreGovernanceQueueItem)=>void;onRetry:()=>void;onLoadMore:()=>void}){
  const [localSearch,setLocalSearch]=useState("");
  const search = controlledSearch !== undefined ? controlledSearch : localSearch;
  const setSearch = (value: string) => {
    if (onSearchChange) onSearchChange(value);
    else setLocalSearch(value);
  };
  const visible=useMemo(()=>{const q=search.trim().toLowerCase();return q?items.filter(item=>item.name.toLowerCase().includes(q)||(item.application_entity_name||"").toLowerCase().includes(q)):items;},[items,search]);
  return <div className="space-y-4">
    <div className="flex flex-wrap items-center justify-between gap-3">
      <div role="group" aria-label="店铺状态筛选" className="inline-flex flex-wrap gap-1 rounded-xl border border-slate-200 bg-white p-1">{QUEUES.map(item=><button type="button" key={item.value} aria-pressed={status===item.value} onClick={()=>onStatusChange(item.value)} className={`h-8 rounded-lg px-3.5 text-[12px] font-semibold transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-slate-500 ${status===item.value?"bg-slate-900 text-white":"text-slate-600 hover:bg-slate-100"}`}>{item.label}</button>)}</div>
      <div className="flex flex-wrap items-center gap-2">
        <div className="relative">
          <Search size={14} aria-hidden="true" className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" />
          <input value={search} onChange={e=>setSearch(e.target.value)} aria-label="筛选已加载店铺" placeholder="筛选店铺名或主体…" className="h-9 w-48 rounded-lg border border-slate-200 bg-white pl-8 pr-3 text-[12px] outline-none focus:border-slate-400" />
        </div>
        <button type="button" onClick={onRetry} disabled={loading} className="inline-flex h-9 items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 text-[12px] font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-50"><RefreshCw size={13} aria-hidden="true" className={loading?"animate-spin":""} />刷新</button>
      </div>
    </div>
    {status==="active"&&<div role="group" aria-label="店铺资质筛选" className="flex flex-wrap gap-1.5">{QUALIFICATIONS.map(item=><button type="button" key={item.value} aria-pressed={qualification===item.value} onClick={()=>onQualificationChange(item.value)} className={`h-8 rounded-md px-3 text-[12px] font-semibold focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-slate-500 ${qualification===item.value?"bg-slate-900 text-white":"bg-white text-slate-600 ring-1 ring-slate-200 hover:bg-slate-50"}`}>{item.label}</button>)}</div>}
    <section aria-label="店铺治理队列" aria-busy={loading||loadingMore}>
      {loading?<div role="status" aria-live="polite" className="flex items-center justify-center gap-2 rounded-xl border border-slate-200 bg-white py-16 text-xs font-semibold text-slate-500"><Loader2 aria-hidden="true" size={17} className="animate-spin"/>正在读取治理队列</div>:listError?<div role="alert" className="rounded-xl border border-rose-200 bg-white px-4 py-10 text-center"><p className="text-xs font-semibold text-rose-700">{listError}</p><button type="button" onClick={onRetry} className="mt-4 h-9 rounded-lg bg-slate-900 px-4 text-xs font-semibold text-white">重试读取治理队列</button></div>:visible.length===0?<div className="rounded-xl border border-slate-200 bg-white py-14 text-center"><Store aria-hidden="true" size={28} className="mx-auto mb-3 text-slate-300"/><p className="text-sm font-semibold text-slate-700">{search.trim()?`没有匹配「${search.trim()}」的店铺`:`当前没有${STORE_STATUS_LABELS[status]}店铺`}</p></div>:<div className="divide-y divide-slate-100 overflow-hidden rounded-xl border border-slate-200 bg-white">{visible.map(item=><button type="button" key={item.id} onClick={()=>onOpen(item)} className={`flex w-full items-start justify-between gap-4 px-5 py-4 text-left transition hover:bg-slate-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-slate-500 ${selectedId===item.id?"bg-blue-50/60":""}`}><div className="flex min-w-0 items-center gap-3.5"><div className="flex h-10 w-10 shrink-0 items-center justify-center overflow-hidden rounded-lg bg-slate-100">{item.logo_url?<CatalogImage src={item.logo_url} alt="" className="h-full w-full object-cover"/>:<Store size={18} className="text-slate-400" aria-hidden="true"/>}</div><div className="min-w-0"><div className="flex flex-wrap items-center gap-2"><h2 className="truncate text-[14px] font-bold text-slate-900">{item.name}</h2><span className="rounded-md bg-slate-100 px-2 py-0.5 text-[11px] font-semibold text-slate-600">{STORE_STATUS_LABELS[item.status]}</span><span className={`rounded-md px-2 py-0.5 text-[11px] font-semibold ${qualificationTone(item.qualification_state)}`}>{qualificationLabel(item.qualification_state, item)}</span>{item.pending_renewal_count&&item.pending_renewal_count>0?<span className="rounded-md bg-amber-100 px-2 py-0.5 text-[11px] font-semibold text-amber-900">待审续期 {item.pending_renewal_count}</span>:null}</div><p className="mt-1 truncate text-xs text-slate-500">{item.application_entity_name||"待补充主体信息"} · {formatDate(item.submitted_at||item.updated_at)}{item.active_products!==undefined&&` · 在售 ${item.active_products} 件`}</p>{item.description&&<p className="mt-1 line-clamp-1 text-xs text-slate-500">{item.description}</p>}</div></div></button>)}</div>}
      {!loading&&!listError&&items.length>0&&<div className="mt-4 space-y-2 text-center">{continuationError?<div role="alert" className="rounded-xl border border-rose-200 bg-rose-50 p-3 text-xs font-semibold text-rose-700"><p>{continuationError}</p><button type="button" onClick={onLoadMore} className="mt-2 h-9 rounded-lg bg-white px-4 ring-1 ring-rose-200">重试加载下一页</button></div>:hasMore&&<button type="button" disabled={loadingMore} aria-busy={loadingMore} onClick={onLoadMore} className="h-9 w-full rounded-lg border border-slate-200 bg-white text-xs font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-50">{loadingMore?"正在加载更多店铺...":"加载更多店铺"}</button>}<p role="status" aria-live="polite" aria-atomic="true" className="text-xs text-slate-500">{loadingMore?"正在加载下一页":hasMore?`已加载 ${items.length} 家，可继续加载`:`已加载全部 ${items.length} 家`}</p></div>}
    </section>
  </div>;
}

export function StoreGovernanceDetailSections({item,loading,error,busy,canReview=true,canGovern,reason,qualificationType,qualificationNumber,qualificationExpiresAt,qualificationReason,onRetry,onReasonChange,onQualificationTypeChange,onQualificationNumberChange,onQualificationExpiresAtChange,onQualificationReasonChange,onReview,onSaveQualification}:{item:StoreDetailWithProfile|null;loading:boolean;error:string;busy:boolean;canReview?:boolean;canGovern?:boolean;reason:string;qualificationType:string;qualificationNumber:string;qualificationExpiresAt:string;qualificationReason:string;onRetry:()=>void;onReasonChange:(value:string)=>void;onQualificationTypeChange:(value:string)=>void;onQualificationNumberChange:(value:string)=>void;onQualificationExpiresAtChange:(value:string)=>void;onQualificationReasonChange:(value:string)=>void;onReview:(decision:"approve"|"reject"|"disable"|"restore")=>void;onSaveQualification:()=>void}){
  const effectiveCanGovern = canGovern ?? canReview;
  if(loading)return <div role="status" aria-live="polite" className="flex items-center justify-center gap-2 py-20 text-xs font-semibold text-slate-500"><Loader2 aria-hidden="true" size={17} className="animate-spin"/>正在读取店铺详情</div>;
  if(error||!item)return <div role="alert" className="rounded-xl border border-rose-200 bg-white px-4 py-10 text-center"><p className="text-xs font-semibold text-rose-700">{error||"店铺详情暂不可用"}</p><button type="button" onClick={onRetry} className="mt-4 h-9 rounded-lg bg-slate-900 px-4 text-xs font-semibold text-white">重试读取店铺详情</button></div>;
  const state=qualificationState(item);
  const permanent = qualificationExpiresAt === OPEN_ENDED_TERM || qualificationExpiresAt.trim().startsWith("9999-");
  const hasEdits = qualificationExpiresAt !== qualificationTerm(item.qualification_expires_at)
    || qualificationType.trim() !== (item.qualification_type || "")
    || qualificationNumber.trim() !== (item.qualification_number || "");
  const qualOk = ["current","expiring"].includes(state);
  const canEditQualification = item.status === "pending" ? (canReview || effectiveCanGovern) : effectiveCanGovern;
  const canDecideCurrent = item.status === "pending" ? canReview : effectiveCanGovern;
  const returnAddress = item.return_address || item.application?.return_address || null;
  const manufacturingProfile = item.manufacturing_profile ?? null;
  return <>
    <section className="rounded-xl border border-slate-200 bg-white p-4"><div className="flex items-center justify-between gap-3"><h2 className="text-base font-bold text-slate-950">{item.name}</h2><span className="shrink-0 rounded-md bg-slate-100 px-2.5 py-0.5 text-[11px] font-semibold text-slate-700">{STORE_STATUS_LABELS[item.status as StoreGovernanceQueueStatus]}</span></div><p className="mt-1 text-xs text-slate-500">{managementLabel(item.store_type || "merchant")}</p>{item.description&&<p className="mt-2.5 text-xs leading-5 text-slate-700">{item.description}</p>}</section>
    <section className="rounded-xl border border-slate-200 bg-white p-4 text-xs leading-6 text-slate-700">
      <h3 className="mb-2 text-sm font-bold text-slate-900">申请资料</h3>
      <p><strong>主体：</strong>{item.application?.entity_type ? `${managementLabel(item.application.entity_type)} · ` : ""}{item.application?.entity_name||"--"}</p>
      {item.application?.credit_code && <p><strong>统一社会信用代码：</strong><span className="font-mono">{item.application.credit_code}</span></p>}
      {item.application?.legal_rep_name && <p><strong>法定代表人 / 经营者：</strong>{item.application.legal_rep_name}</p>}
      <p><strong>联系人：</strong>{item.application?.contact_name||"--"} / {item.application?.contact_phone||"--"}</p>
      <p><strong>主营品类：</strong>{item.application?.product_categories?.join("、")||"--"}</p>
      {returnAddress ? (
        <p><strong>默认退货地址：</strong>{returnAddress.recipient}（{returnAddress.phone}）{returnAddress.province}{returnAddress.city}{returnAddress.district}{returnAddress.detail}</p>
      ) : (
        <p role="note" className="my-1.5 flex items-center gap-1.5 rounded-lg border border-amber-200 bg-amber-50 px-2.5 py-1.5 text-xs font-medium text-amber-900">
          <AlertTriangle size={13} aria-hidden="true" className="shrink-0 text-amber-700" />
          未填写默认退货地址（可能影响售后退货履约）
        </p>
      )}
      <p><strong>提交时间：</strong>{formatDate(item.submitted_at)}</p>
      {item.application?.license_file_id && (
        <div className="mt-2.5">
          <PrivateTrustImage path={`/api/admin/trust/license-files/${item.application.license_file_id}/content`} label="入驻营业执照" />
        </div>
      )}
    </section>
    <section aria-label="店铺制造能力库" className="space-y-2.5 rounded-xl border border-slate-200 bg-white p-4 text-xs leading-5 text-slate-600">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 className="flex items-center gap-1.5 text-sm font-bold text-slate-900">
          <Wrench size={14} aria-hidden="true" className="text-slate-500" />
          店铺制造能力库
        </h3>
        <span className={`rounded-md px-2 py-0.5 text-[11px] font-semibold ${
          manufacturingProfile?.status === "active"
            ? "bg-emerald-50 text-emerald-700"
            : manufacturingProfile
              ? "bg-amber-50 text-amber-800"
              : "bg-slate-100 text-slate-600"
        }`}>
          {manufacturingProfile?.status === "active" ? "已启用" : manufacturingProfile ? "草稿（未启用）" : "未配置"}
        </span>
      </div>
      {manufacturingProfile ? (
        <div className="space-y-2">
          <div>
            <p className="font-semibold text-slate-800">支持工艺</p>
            {manufacturingProfile.process.length > 0 ? (
              <div className="mt-1 flex flex-wrap gap-1.5">
                {manufacturingProfile.process.map(proc => (
                  <span key={proc} className="rounded-md border border-slate-200 bg-slate-50 px-2 py-0.5 text-[11px] font-medium text-slate-800">
                    {proc}
                  </span>
                ))}
              </div>
            ) : (
              <p className="mt-0.5 text-slate-400">未登记工艺</p>
            )}
          </div>
          <div>
            <p className="font-semibold text-slate-800">可用材料</p>
            {manufacturingProfile.materials.length > 0 ? (
              <div className="mt-1 flex flex-wrap gap-1.5">
                {manufacturingProfile.materials.map(mat => (
                  <span key={mat} className="rounded-md border border-slate-200 bg-slate-50 px-2 py-0.5 text-[11px] font-medium text-slate-700">
                    {mat}
                  </span>
                ))}
              </div>
            ) : (
              <p className="mt-0.5 text-slate-400">未登记材料</p>
            )}
          </div>
          {manufacturingProfile.equipment.length > 0 && (
            <p><strong className="text-slate-800">生产设备：</strong>{manufacturingProfile.equipment.join("、")}</p>
          )}
          {manufacturingProfile.limitations.length > 0 && (
            <p><strong className="text-slate-800">生产限制：</strong>{manufacturingProfile.limitations.join("；")}</p>
          )}
          {manufacturingProfile.quality_checks.length > 0 && (
            <p><strong className="text-slate-800">质检标准：</strong>{manufacturingProfile.quality_checks.join("、")}</p>
          )}
        </div>
      ) : (
        <p className="text-slate-500">该店铺尚未配置制造能力档案（定制商品 AI 约束将回退至平台品类默认配置）。</p>
      )}
    </section>
    <section className="space-y-3 rounded-xl border border-slate-200 bg-white p-4"><div className="flex items-center justify-between"><h3 className="text-sm font-bold text-slate-900">商家资质</h3><span className={`rounded-md px-2.5 py-0.5 text-[11px] font-semibold ${qualificationTone(state)}`}>{qualificationLabel(state, item)}</span></div>
    {canEditQualification?<>
      {item.status === "pending" && state === "missing" && item.application?.license_file_id && (
        <p className="text-xs leading-5 text-slate-600">营业执照已上传。请对照上方原件核实统一社会信用代码和营业期限，填写核验依据后保存。</p>
      )}
      <label className="flex flex-col gap-1 text-xs font-semibold text-slate-700">资质类型<input value={qualificationType} onChange={event=>onQualificationTypeChange(event.target.value)} placeholder="如：营业执照、个体工商户执照" className="h-9 w-full rounded-lg border border-slate-200 bg-slate-50 px-3 text-xs outline-none focus:border-slate-400 focus:bg-white"/></label><label className="flex flex-col gap-1 text-xs font-semibold text-slate-700">资质编号<input placeholder="营业执照请填写统一社会信用代码" value={qualificationNumber} onChange={event=>onQualificationNumberChange(event.target.value)} className="h-9 w-full rounded-lg border border-slate-200 bg-slate-50 px-3 text-xs outline-none focus:border-slate-400 focus:bg-white"/></label>
      <div className="space-y-1.5">
        <div className="flex items-center justify-between text-xs font-semibold text-slate-700">
          <label htmlFor="store-qualification-expiry">有效期</label>
          <label className="inline-flex items-center gap-1.5">
            <input type="checkbox" checked={permanent} disabled={busy}
              onChange={event=>onQualificationExpiresAtChange(event.target.checked ? OPEN_ENDED_TERM : "")} />
            长期有效
          </label>
        </div>
        {!permanent && <input id="store-qualification-expiry" type="date" value={qualificationExpiresAt}
          onChange={event=>onQualificationExpiresAtChange(event.target.value)}
          className="h-9 w-full rounded-lg border border-slate-200 bg-slate-50 px-3 text-xs outline-none focus:border-slate-400 focus:bg-white" />}
      </div>
      <label className="flex flex-col gap-1 text-xs font-semibold text-slate-700">核验依据<textarea placeholder="请填写实际核验情况，至少 4 个字" value={qualificationReason} onChange={event=>onQualificationReasonChange(event.target.value)} className="min-h-16 w-full resize-y rounded-lg border border-slate-200 bg-slate-50 p-2.5 text-xs outline-none focus:border-slate-400 focus:bg-white"/></label><button type="button" disabled={busy||qualificationType.trim().length<2||qualificationNumber.trim().length<4||!qualificationExpiresAt||qualificationReason.trim().length<4} onClick={onSaveQualification} className="h-9 w-full rounded-lg bg-slate-900 text-xs font-semibold text-white hover:bg-slate-800 disabled:opacity-35">保存资质</button></>:<div className="space-y-1 text-xs text-slate-600"><p><strong>资质类型：</strong>{item.qualification_type ? managementLabel(item.qualification_type) : "--"}</p><p><strong>资质编号：</strong>{item.qualification_number||"--"}</p><p><strong>有效期：</strong>{item.qualification_expires_at?formatShanghaiDate(item.qualification_expires_at):"--"}</p></div>}</section>
    {item.status!=="rejected"&&<section className="rounded-xl border border-slate-200 bg-white p-4"><h3 className="mb-2 text-sm font-bold text-slate-900">治理决定</h3>{!canDecideCurrent?<p className="rounded-lg bg-slate-50 px-3 py-2 text-xs font-medium text-slate-600">{item.status==="pending"?"当前账号仅可查看店铺档案与治理记录，无入驻审核权限。":"当前账号无营业状态治理权限（需具备店铺治理权限）。"}</p>:<>{item.status==="pending"&&<p className="mb-2.5 text-xs leading-5 text-slate-600">{qualOk ? (canEditQualification && hasEdits ? "资质有未保存的修改，请先保存或恢复原值。" : "审核通过后将开通店铺管理权限。") : "请先核验并保存商家资质，再审核入驻申请。"}</p>}{!qualOk&&item.status==="disabled"&&<p className="mb-2.5 rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-900">请先核验并保存商家资质，再恢复营业。</p>}<label className="flex flex-col gap-1 text-xs font-semibold text-slate-700">治理说明<textarea value={reason} onChange={event=>onReasonChange(event.target.value)} aria-describedby="store-governance-reason-hint" placeholder="退回修改 / 停用 / 恢复时必填（至少 4 字）" className="min-h-20 w-full resize-y rounded-lg border border-slate-200 bg-slate-50 p-2.5 text-xs leading-5 outline-none focus:border-slate-400 focus:bg-white"/></label><p id="store-governance-reason-hint" className={`mt-1.5 text-[11px] leading-5 ${reason.trim().length<4?"text-amber-700":"text-slate-500"}`}>{reason.trim().length<4?(item.status==="pending"?`退回修改需至少 4 字说明（已填 ${reason.trim().length} 字）；审核通过可选填`:`请填写至少 4 字治理说明（已填 ${reason.trim().length} 字）`):"治理说明将记录在审核日志中"}</p>{item.status==="pending"&&<div className="mt-3 grid grid-cols-2 gap-2"><button type="button" disabled={busy||reason.trim().length<4} onClick={()=>onReview("reject")} className="flex h-9 items-center justify-center gap-1.5 rounded-lg border border-rose-200 bg-rose-50 text-xs font-semibold text-rose-700 hover:bg-rose-100 disabled:opacity-35"><XCircle aria-hidden="true" size={14}/>退回修改</button><button type="button" disabled={busy||!qualOk||(canEditQualification&&hasEdits)} onClick={()=>onReview("approve")} className="flex h-9 items-center justify-center gap-1.5 rounded-lg bg-emerald-600 text-xs font-semibold text-white hover:bg-emerald-700 disabled:opacity-35"><CheckCircle2 aria-hidden="true" size={14}/>审核通过</button></div>}{item.status==="active"&&<button type="button" disabled={busy||reason.trim().length<4} onClick={()=>onReview("disable")} className="mt-3 flex h-9 w-full items-center justify-center gap-1.5 rounded-lg border border-rose-200 bg-rose-50 text-xs font-semibold text-rose-700 hover:bg-rose-100 disabled:opacity-35"><Ban aria-hidden="true" size={14}/>停用店铺</button>}{item.status==="disabled"&&<button type="button" disabled={busy||reason.trim().length<4||!qualOk||hasEdits} onClick={()=>onReview("restore")} className="mt-3 flex h-9 w-full items-center justify-center gap-1.5 rounded-lg bg-emerald-600 text-xs font-semibold text-white hover:bg-emerald-700 disabled:opacity-35"><RotateCcw aria-hidden="true" size={14}/>恢复营业</button>}</>}</section>}
  </>;
}

export function StoreRenewalReviewSection({
  items,
  loading = false,
  error = "",
  busy,
  canReview,
  onRetry,
  onReview,
}: {
  items: StoreQualificationRenewalRecord[];
  loading?: boolean;
  error?: string;
  busy: boolean;
  canReview: boolean;
  onRetry?: () => void;
  onReview: (renewalId: string, decision: "approve" | "reject", reason: string) => void;
}) {
  const [reasons, setReasons] = useState<Record<string, string>>({});
  if (loading) {
    return (
      <section aria-label="店铺自助续期申请" className="rounded-xl border border-slate-200 bg-white p-4">
        <p role="status" className="flex items-center gap-2 text-xs text-slate-500">
          <Loader2 size={14} className="animate-spin" aria-hidden="true" />
          正在读取店铺续期申请…
        </p>
      </section>
    );
  }
  if (error) {
    return (
      <section aria-label="店铺自助续期申请" role="alert" className="rounded-xl border border-rose-200 bg-rose-50 p-4 text-xs text-rose-800">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <span>{error}</span>
          {onRetry && (
            <button type="button" onClick={onRetry} className="h-8 rounded-lg bg-white px-3 font-semibold text-rose-700 ring-1 ring-rose-200 hover:bg-rose-50">
              重试读取
            </button>
          )}
        </div>
      </section>
    );
  }
  if (!items.length) return null;
  return (
    <section aria-label="店铺自助续期申请" className="space-y-3 rounded-xl border border-slate-200 bg-white p-4">
      <div className="flex items-center justify-between gap-2">
        <h3 className="flex items-center gap-1.5 text-sm font-bold text-slate-900">
          <FileCheck2 size={15} className="text-slate-600" aria-hidden="true" />
          店铺自助资质续期申请（{items.length}）
        </h3>
      </div>
      <div className="space-y-3">
        {items.map(renewal => {
          const text = (reasons[renewal.id] || "").trim();
          return (
            <div key={renewal.id} className="space-y-2 rounded-lg border border-slate-200 bg-slate-50/70 p-3 text-xs">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="font-bold text-slate-900">
                  {managementLabel(renewal.entity_type)} · {renewal.entity_name}
                </span>
                <span className={`rounded-md px-2 py-0.5 text-[11px] font-semibold ${renewal.status === "approved" ? "bg-emerald-50 text-emerald-700" : renewal.status === "rejected" ? "bg-rose-50 text-rose-700" : "bg-amber-50 text-amber-800"}`}>
                  {renewal.status === "approved" ? "已通过" : renewal.status === "rejected" ? "已驳回" : "待审核"}
                </span>
              </div>
              <p className="text-slate-700">
                <strong>统一社会信用代码：</strong><span className="font-mono">{renewal.credit_code}</span>
                {renewal.legal_rep_name ? ` · 法定代表人/经营者：${renewal.legal_rep_name}` : ""}
              </p>
              <p className="text-slate-600">
                <strong>申请有效期：</strong>{formatShanghaiDate(renewal.requested_expires_at)} · 提交于 {formatDate(renewal.created_at)}
              </p>
              {renewal.note && <p className="text-slate-600">商家说明：{renewal.note}</p>}
              {renewal.license_file_id && (
                <div className="pt-1">
                  <PrivateTrustImage path={`/api/admin/trust/license-files/${renewal.license_file_id}/content`} label="续期营业执照" />
                </div>
              )}
              {renewal.review_reason && <p className="text-slate-500">审核记录：{renewal.review_reason}</p>}
              {renewal.status === "pending" && !canReview && (
                <p className="rounded bg-slate-100 px-2.5 py-1.5 text-[11px] text-slate-600">当前账号无店铺治理审核权限，仅可查看续期材料。</p>
              )}
              {renewal.status === "pending" && canReview && (
                <div className="space-y-2 border-t border-slate-200/80 pt-2">
                  <input
                    aria-label="续期审核说明"
                    value={reasons[renewal.id] || ""}
                    disabled={busy}
                    maxLength={300}
                    onChange={e => setReasons(cur => ({ ...cur, [renewal.id]: e.target.value }))}
                    placeholder="审核说明（驳回必填至少 4 字；通过可选填）"
                    className="h-8 w-full rounded-lg border border-slate-200 bg-white px-2.5 text-xs outline-none focus:border-slate-400"
                  />
                  <div className="grid grid-cols-2 gap-2">
                    <button
                      type="button"
                      disabled={busy || text.length < 4}
                      onClick={() => onReview(renewal.id, "reject", text)}
                      className="flex h-8 items-center justify-center gap-1 rounded-lg border border-rose-200 bg-rose-50 text-xs font-semibold text-rose-700 hover:bg-rose-100 disabled:opacity-35"
                    >
                      <XCircle size={13} aria-hidden="true" />
                      驳回续期
                    </button>
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => onReview(renewal.id, "approve", text || "营业执照核验通过，自动续期店铺资质")}
                      className="flex h-8 items-center justify-center gap-1 rounded-lg bg-emerald-600 text-xs font-semibold text-white hover:bg-emerald-700 disabled:opacity-35"
                    >
                      <CheckCircle2 size={13} aria-hidden="true" />
                      通过并自动更新资质
                    </button>
                  </div>
                </div>
              )}
            </div>
          );
        })}
      </div>
    </section>
  );
}

export function StoreGovernanceHistorySection({items,loading,loadingMore,error,continuationError,hasMore,onRetry,onLoadMore}:{items:StoreGovernanceEvent[];loading:boolean;loadingMore:boolean;error:string;continuationError:string;hasMore:boolean;onRetry:()=>void;onLoadMore:()=>void}){
  return <section aria-label="店铺治理记录" aria-busy={loading||loadingMore} className="rounded-xl border border-slate-200 bg-white p-4"><h3 className="mb-2 text-sm font-bold text-slate-900">治理记录</h3>{loading?<div role="status" aria-live="polite" className="flex items-center justify-center gap-2 py-8 text-xs text-slate-500"><Loader2 aria-hidden="true" size={15} className="animate-spin"/>正在读取治理记录</div>:error?<div role="alert" className="py-6 text-center text-xs font-semibold text-rose-700"><p>{error}</p><button type="button" onClick={onRetry} className="mt-3 h-9 rounded-lg bg-slate-900 px-4 text-white">重试读取治理记录</button></div>:items.length?<ol className="space-y-2">{items.map(event=><li key={event.id} className="flex items-start gap-2 text-xs leading-5 text-slate-600"><Clock3 aria-hidden="true" size={13} className="mt-1 shrink-0 text-slate-400"/><span>{formatDate(event.created_at)} · <strong className="text-slate-800">{managementLabel(event.action)}</strong> · {event.reason||"无备注"}</span></li>)}</ol>:<p className="py-4 text-xs text-slate-500">暂无治理记录</p>}{!loading&&!error&&items.length>0&&<div className="mt-3 space-y-2 text-center">{continuationError?<div role="alert" className="rounded-lg bg-rose-50 p-3 text-xs font-semibold text-rose-700"><p>{continuationError}</p><button type="button" onClick={onLoadMore} className="mt-2 h-9 rounded-lg bg-white px-4 ring-1 ring-rose-200">重试加载后续记录</button></div>:hasMore&&<button type="button" disabled={loadingMore} onClick={onLoadMore} className="h-9 w-full rounded-lg border border-slate-200 bg-slate-50 text-xs font-semibold text-slate-700 disabled:opacity-40">{loadingMore?"正在加载更多记录...":"加载更多治理记录"}</button>}<p role="status" aria-live="polite" className="text-xs text-slate-500">{loadingMore?"正在加载下一页":hasMore?`已加载 ${items.length} 条，可继续加载`:`已加载全部 ${items.length} 条`}</p></div>}</section>;
}
