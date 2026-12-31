import { useCallback,useEffect,useRef,useState } from "react";
import { useInRouterContext,useLocation } from "react-router";
import { ApiRequestError } from "../services/httpClient";
import { ChevronLeft,ShieldCheck } from "lucide-react";

import { getStoreGovernanceDetail,listStoreApplications,listStoreGovernanceHistory,reviewStoreApplication,updateStoreQualification } from "../features/merchant/api";
import { StoreGovernanceDetailSections,StoreGovernanceHistorySection,StoreGovernanceQueueSection,StoreRenewalReviewSection } from "../features/merchant/StoreGovernanceSections";
import { qualificationExpiry, qualificationTerm } from "../features/management/storeQualification";
import { ManagementSplitView } from "../features/management/ManagementSplitView";
import { listAdminStoreRenewals,reviewAdminStoreRenewal,type StoreQualificationRenewalRecord } from "../features/management/trustApi";
import type { StoreApplication,StoreGovernanceEvent,StoreGovernanceQueueItem,StoreGovernanceQueueStatus,StoreQualificationFilter } from "../features/merchant/types";

type Notice={readonly kind:"status"|"error";readonly message:string};
type Intent={readonly signature:string;readonly key:string};
type PlatformStoreReviewPageProps={onBack:()=>void;canReview?:boolean;canGovern?:boolean;layout?:"panel"|"console"};

const VALID_STATUSES: readonly StoreGovernanceQueueStatus[] = ["pending", "active", "disabled", "rejected"];
const VALID_QUALIFICATIONS: readonly StoreQualificationFilter[] = ["all", "renewal_pending", "current", "expiring", "expired", "missing"];

export function parseStoreReviewSearchParams(search: string): {
  status: StoreGovernanceQueueStatus;
  qualification: StoreQualificationFilter;
  q: string;
} {
  const params = new URLSearchParams(search);
  const rawStatus = params.get("status")?.trim() || "";
  const rawQual = params.get("qualification")?.trim() || "";
  const q = params.get("q")?.trim() || "";
  const qualification: StoreQualificationFilter = VALID_QUALIFICATIONS.includes(rawQual as StoreQualificationFilter)
    ? (rawQual as StoreQualificationFilter)
    : "all";
  let status: StoreGovernanceQueueStatus = VALID_STATUSES.includes(rawStatus as StoreGovernanceQueueStatus)
    ? (rawStatus as StoreGovernanceQueueStatus)
    : "pending";
  if (!VALID_STATUSES.includes(rawStatus as StoreGovernanceQueueStatus) && (qualification !== "all" || q.length > 0)) {
    status = "active";
  }
  return {
    status,
    qualification: status === "active" ? qualification : "all",
    q,
  };
}

/** layout="console" renders the store queue and the open store side by side; the default "panel" is the in-app layout. */
export function PlatformStoreReviewPage(props: PlatformStoreReviewPageProps) {
  const inRouter = useInRouterContext();
  if (inRouter) return <PlatformStoreReviewPageWithRouter {...props} />;
  return <PlatformStoreReviewPageInner {...props} urlSearch={typeof window !== "undefined" ? window.location.search : ""} />;
}

function PlatformStoreReviewPageWithRouter(props: PlatformStoreReviewPageProps) {
  const location = useLocation();
  return <PlatformStoreReviewPageInner {...props} urlSearch={location.search} />;
}

function PlatformStoreReviewPageInner({onBack,canReview=true,canGovern,layout="panel",urlSearch}:PlatformStoreReviewPageProps & {urlSearch:string}){
  const effectiveCanGovern = canGovern ?? canReview;
  const initialQuery = parseStoreReviewSearchParams(urlSearch);
  const [status,setStatus]=useState<StoreGovernanceQueueStatus>(initialQuery.status);
  const [qualification,setQualification]=useState<StoreQualificationFilter>(initialQuery.qualification);
  const [search,setSearch]=useState<string>(initialQuery.q);
  const [items,setItems]=useState<StoreGovernanceQueueItem[]>([]);
  const [nextCursor,setNextCursor]=useState<string|null>(null);
  const [loading,setLoading]=useState(true);
  const [loadingMore,setLoadingMore]=useState(false);
  const [listError,setListError]=useState("");
  const [continuationError,setContinuationError]=useState("");
  const [selectedId,setSelectedId]=useState<string|null>(null);
  const [detail,setDetail]=useState<StoreApplication|null>(null);
  const [detailLoading,setDetailLoading]=useState(false);
  const [detailError,setDetailError]=useState("");
  const [history,setHistory]=useState<StoreGovernanceEvent[]>([]);
  const [historyCursor,setHistoryCursor]=useState<string|null>(null);
  const [historyLoading,setHistoryLoading]=useState(false);
  const [historyLoadingMore,setHistoryLoadingMore]=useState(false);
  const [historyError,setHistoryError]=useState("");
  const [historyContinuationError,setHistoryContinuationError]=useState("");
  const [reason,setReason]=useState("");
  const [qualificationType,setQualificationType]=useState("");
  const [qualificationNumber,setQualificationNumber]=useState("");
  const [qualificationExpiresAt,setQualificationExpiresAt]=useState("");
  const [qualificationReason,setQualificationReason]=useState("");
  const [busy,setBusy]=useState(false);
  const [notice,setNotice]=useState<Notice|null>(null);
  const [renewals,setRenewals]=useState<StoreQualificationRenewalRecord[]>([]);
  const [renewalsLoading,setRenewalsLoading]=useState(false);
  const [renewalsError,setRenewalsError]=useState("");
  const queueRevision=useRef(0),detailRevision=useRef(0),historyRevision=useRef(0),renewalRevision=useRef(0);
  const reviewIntent=useRef<Intent|null>(null),qualificationIntent=useRef<Intent|null>(null),renewalIntent=useRef<Intent|null>(null);
  const prevUrlSearchRef=useRef(urlSearch),autoOpenedSearchRef=useRef<string|null>(null);

  const loadQueue=useCallback(async({queueStatus,queueQualification,cursor=null,append=false}:{queueStatus:StoreGovernanceQueueStatus;queueQualification:StoreQualificationFilter;cursor?:string|null;append?:boolean})=>{
    const revision=++queueRevision.current;if(append)setLoadingMore(true);else setLoading(true);if(append)setContinuationError("");else{setListError("");setContinuationError("");}
    try{const page=await listStoreApplications({status:queueStatus,...(queueStatus==="active"&&queueQualification!=="all"?{qualification:queueQualification}:{}),cursor:cursor||undefined,limit:20});if(revision!==queueRevision.current)return false;setItems(current=>append?[...new Map([...current,...page.items].map(item=>[item.id,item])).values()]:page.items);setNextCursor(page.next_cursor);return true;}
    catch(error){if(revision!==queueRevision.current)return false;const message=error instanceof Error?error.message:"无法读取店铺治理队列";if(append)setContinuationError(message);else{setItems([]);setNextCursor(null);setListError(message);}return false;}
    finally{if(revision===queueRevision.current){if(append)setLoadingMore(false);else setLoading(false);}}
  },[]);

  useEffect(()=>{
    if(prevUrlSearchRef.current===urlSearch)return;
    prevUrlSearchRef.current=urlSearch;
    autoOpenedSearchRef.current=null;
    const parsed=parseStoreReviewSearchParams(urlSearch);
    setStatus(parsed.status);
    setQualification(parsed.qualification);
    setSearch(parsed.q);
    detailRevision.current+=1;historyRevision.current+=1;renewalRevision.current+=1;
    setSelectedId(null);setDetail(null);setHistory([]);setRenewals([]);setNotice(null);
  },[urlSearch]);

  useEffect(()=>{let active=true;queueMicrotask(()=>{if(active)void loadQueue({queueStatus:status,queueQualification:qualification});});return()=>{active=false;queueRevision.current+=1;};},[loadQueue,qualification,status]);

  const loadDetail=useCallback(async(storeId:string)=>{const revision=++detailRevision.current;setDetailLoading(true);setDetailError("");try{const item=await getStoreGovernanceDetail(storeId);if(revision!==detailRevision.current)return false;setDetail(item);setReason("");
    const application = item.status === "pending" ? item.application : undefined;
    const creditCode = application?.credit_code?.trim().toUpperCase() || "";
    const type = item.qualification_type || (application?.license_file_id || creditCode ? "营业执照" : "");
    setQualificationType(type);
    setQualificationNumber(item.qualification_number || (["营业执照", "business_license"].includes(type) ? creditCode : ""));
    setQualificationExpiresAt(qualificationTerm(item.qualification_expires_at));
    setQualificationReason("");return true;}catch(error){if(revision===detailRevision.current){setDetail(null);setDetailError(error instanceof Error?error.message:"无法读取店铺详情");}return false;}finally{if(revision===detailRevision.current)setDetailLoading(false);}},[]);

  const loadHistory=useCallback(async(storeId:string,cursor:string|null=null,append=false)=>{const revision=++historyRevision.current;if(append)setHistoryLoadingMore(true);else setHistoryLoading(true);if(append)setHistoryContinuationError("");else{setHistoryError("");setHistoryContinuationError("");}
    try{const page=await listStoreGovernanceHistory(storeId,{cursor:cursor||undefined,limit:20});if(revision!==historyRevision.current)return false;setHistory(current=>append?[...new Map([...current,...page.items].map(item=>[item.id,item])).values()]:page.items);setHistoryCursor(page.next_cursor);return true;}
    catch(error){if(revision!==historyRevision.current)return false;const message=error instanceof Error?error.message:"无法读取店铺治理记录";if(append)setHistoryContinuationError(message);else{setHistory([]);setHistoryCursor(null);setHistoryError(message);}return false;}
    finally{if(revision===historyRevision.current){if(append)setHistoryLoadingMore(false);else setHistoryLoading(false);}}
  },[]);

  const loadRenewals=useCallback(async(storeId:string)=>{const revision=++renewalRevision.current;setRenewalsLoading(true);setRenewalsError("");try{const list=await listAdminStoreRenewals(storeId);if(revision===renewalRevision.current)setRenewals(list);return true;}catch(error){if(revision===renewalRevision.current){setRenewals([]);setRenewalsError(error instanceof Error?error.message:"无法读取店铺续期申请");}return false;}finally{if(revision===renewalRevision.current)setRenewalsLoading(false);}},[]);

  const open=useCallback((item:StoreGovernanceQueueItem)=>{reviewIntent.current=null;qualificationIntent.current=null;renewalIntent.current=null;detailRevision.current+=1;historyRevision.current+=1;renewalRevision.current+=1;setSelectedId(item.id);setDetail(null);setHistory([]);setRenewals([]);setRenewalsError("");setHistoryCursor(null);setNotice(null);void loadDetail(item.id);void loadHistory(item.id);if(item.status==="active"||item.status==="disabled")void loadRenewals(item.id);},[loadDetail,loadHistory,loadRenewals]);
  const close=()=>{detailRevision.current+=1;historyRevision.current+=1;renewalRevision.current+=1;setSelectedId(null);setDetail(null);setHistory([]);setRenewals([]);setRenewalsError("");setDetailError("");setHistoryError("");reviewIntent.current=null;qualificationIntent.current=null;renewalIntent.current=null;};
  const intent=(holder:{current:Intent|null},signature:string)=>{if(holder.current?.signature!==signature)holder.current={signature,key:crypto.randomUUID()};return holder.current.key;};

  useEffect(()=>{
    const targetQ=parseStoreReviewSearchParams(urlSearch).q.toLowerCase();
    if(!targetQ||loading||items.length===0||selectedId||autoOpenedSearchRef.current===urlSearch)return;
    const exact=items.find(item=>item.name.toLowerCase()===targetQ);
    const filtered=items.filter(item=>item.name.toLowerCase().includes(targetQ)||(item.application_entity_name||"").toLowerCase().includes(targetQ));
    const match=exact||(filtered.length===1?filtered[0]:null);
    if(match){
      autoOpenedSearchRef.current=urlSearch;
      queueMicrotask(()=>open(match));
    }
  },[items,loading,open,selectedId,urlSearch]);

  const reviewRenewal=async(renewalId:string,decision:"approve"|"reject",renewalReason:string)=>{if(!selectedId||busy||!effectiveCanGovern)return;const storeId=selectedId,normalizedReason=renewalReason.trim(),signature=JSON.stringify({storeId,renewalId,decision,reason:normalizedReason}),key=intent(renewalIntent,signature);setBusy(true);setNotice({kind:"status",message:"正在提交店铺续期审核"});try{await reviewAdminStoreRenewal(storeId,renewalId,{decision,reason:normalizedReason,idempotency_key:key});renewalIntent.current=null;const [detailReady,historyReady]=await Promise.all([loadDetail(storeId),loadHistory(storeId),loadRenewals(storeId),loadQueue({queueStatus:status,queueQualification:qualification})]);setNotice({kind:detailReady&&historyReady?"status":"error",message:decision==="approve"?"续期申请已通过，店铺资质有效期已自动更新":"已驳回该店铺资质续期申请"});}catch(error){setNotice({kind:"error",message:error instanceof Error?error.message:"续期审核失败，请重试"});}finally{setBusy(false);}};

  const review=async(decision:"approve"|"reject"|"disable"|"restore")=>{if(!detail||busy||!detail.review_revision)return;const normalizedReason=reason.trim(),signature=JSON.stringify({storeId:detail.id,decision,reason:normalizedReason,revision:detail.review_revision}),key=intent(reviewIntent,signature);setBusy(true);setNotice({kind:"status",message:"正在提交店铺治理决定"});try{await reviewStoreApplication(detail.id,decision,normalizedReason,key,detail.review_revision);reviewIntent.current=null;const receipt=decision==="approve"?"店铺入驻已通过":decision==="restore"?"店铺已恢复营业":decision==="disable"?"店铺已停用":"店铺申请已退回";close();const refreshed=await loadQueue({queueStatus:status,queueQualification:qualification});setNotice({kind:refreshed?"status":"error",message:refreshed?`${receipt}，列表已刷新`:`${receipt}，但列表刷新失败，请点击刷新重试`});}catch(error){if(error instanceof ApiRequestError && error.code==="STORE_GOVERNANCE_REVISION_CONFLICT")close();setNotice({kind:"error",message:error instanceof Error?error.message:"操作失败，请稍后重试"});}finally{setBusy(false);}};

  const saveQualification=async()=>{if(!detail||busy||!detail.review_revision)return;const expiry = qualificationExpiry(qualificationExpiresAt);if(!expiry || Date.parse(expiry)<=Date.now()){setNotice({kind:"error",message:"请核对有效期，选择尚未到期的日期或勾选长期有效。"});return;}const input={qualification_type:qualificationType.trim(),qualification_number:qualificationNumber.trim(),qualification_expires_at:expiry,reason:qualificationReason.trim()},signature=JSON.stringify({storeId:detail.id,...input,revision:detail.review_revision}),key=intent(qualificationIntent,signature),storeId=detail.id;setBusy(true);setNotice({kind:"status",message:"正在提交商家资质"});try{await updateStoreQualification(storeId,input,key,detail.review_revision);qualificationIntent.current=null;const [detailReady,historyReady]=await Promise.all([loadDetail(storeId),loadHistory(storeId),loadQueue({queueStatus:status,queueQualification:qualification})]);setNotice({kind:detailReady&&historyReady?"status":"error",message:detailReady&&historyReady?"商家资质已保存，详情与记录已刷新":"商家资质已保存，但详情或记录刷新失败，请点击重试读取"});}catch(error){if(error instanceof ApiRequestError && error.code==="STORE_GOVERNANCE_REVISION_CONFLICT")close();setNotice({kind:"error",message:error instanceof Error?error.message:"资质保存失败，请稍后重试"});}finally{setBusy(false);}};

  const queue=<StoreGovernanceQueueSection status={status} qualification={qualification} search={search} onSearchChange={setSearch} selectedId={selectedId} items={items} loading={loading} loadingMore={loadingMore} listError={listError} continuationError={continuationError} hasMore={Boolean(nextCursor)} onStatusChange={value=>{setNotice(null);setQualification("all");setStatus(value);}} onQualificationChange={value=>{setNotice(null);setQualification(value);}} onOpen={open} onRetry={()=>void loadQueue({queueStatus:status,queueQualification:qualification})} onLoadMore={()=>{if(nextCursor&&!loadingMore)void loadQueue({queueStatus:status,queueQualification:qualification,cursor:nextCursor,append:true});}}/>,detailSections=selectedId?<><StoreGovernanceDetailSections item={detail} loading={detailLoading} error={detailError} busy={busy} canReview={canReview} canGovern={effectiveCanGovern} reason={reason} qualificationType={qualificationType} qualificationNumber={qualificationNumber} qualificationExpiresAt={qualificationExpiresAt} qualificationReason={qualificationReason} onRetry={()=>void loadDetail(selectedId)} onReasonChange={setReason} onQualificationTypeChange={setQualificationType} onQualificationNumberChange={setQualificationNumber} onQualificationExpiresAtChange={setQualificationExpiresAt} onQualificationReasonChange={setQualificationReason} onReview={decision=>void review(decision)} onSaveQualification={()=>void saveQualification()}/><StoreRenewalReviewSection key={selectedId} items={renewals} loading={renewalsLoading} error={renewalsError} busy={busy} canReview={effectiveCanGovern} onRetry={()=>void loadRenewals(selectedId)} onReview={(renewalId,decision,renewalReason)=>void reviewRenewal(renewalId,decision,renewalReason)}/><StoreGovernanceHistorySection items={history} loading={historyLoading} loadingMore={historyLoadingMore} error={historyError} continuationError={historyContinuationError} hasMore={Boolean(historyCursor)} onRetry={()=>void loadHistory(selectedId)} onLoadMore={()=>{if(historyCursor&&!historyLoadingMore)void loadHistory(selectedId,historyCursor,true);}}/></>:null;
  if(layout==="console")return <ManagementSplitView list={queue} detail={detailSections} detailKey={selectedId} detailTitle="店铺治理详情" onCloseDetail={close} notice={notice}/>;

  return <div className="flex h-full flex-col overflow-hidden bg-[#F7F8FB]"><header className="flex flex-shrink-0 items-center justify-between px-5 pb-3 pt-11"><button type="button" onClick={selectedId?close:onBack} className="flex h-11 w-11 items-center justify-center rounded-lg bg-white ring-1 ring-slate-200 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-slate-500" aria-label={selectedId?"返回店铺列表":"返回市场"}><ChevronLeft aria-hidden="true" size={18}/></button><div className="text-center"><h1 className="text-lg font-extrabold text-slate-950">平台店铺治理</h1><p className="text-[11px] text-slate-500">审核、资质与营业状态</p></div><div aria-hidden="true" className="flex h-11 w-11 items-center justify-center rounded-lg bg-indigo-50 text-indigo-600"><ShieldCheck size={17}/></div></header><main aria-busy={loading||loadingMore||detailLoading||historyLoading||historyLoadingMore||busy} className="min-h-0 flex-1 space-y-4 overflow-y-auto px-5 pb-8 scrollbar-hide">{!selectedId?queue:detailSections}{notice&&<p role={notice.kind==="error"?"alert":"status"} aria-live={notice.kind==="status"?"polite":undefined} className={`rounded-[14px] px-3 py-3 text-center text-xs font-bold ${notice.kind==="error"?"bg-rose-50 text-rose-700 ring-1 ring-rose-100":"bg-slate-950 text-white"}`}>{notice.message}</p>}</main></div>;
}
