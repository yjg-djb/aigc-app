import * as merchantApi from "../features/merchant/api";
import { useCallback,useEffect,useRef,useState } from "react";
import { ChevronLeft,RefreshCw,ShieldCheck } from "lucide-react";

import { listProductReviews,reviewProduct,reviewProductsBatch } from "../features/catalog/api";
import type { ProductReviewQueueItem,ProductReviewQueuePage,ProductReviewStatus } from "../features/catalog/types";
import { ProductReviewBatchPanel,ProductReviewDetail,ProductReviewQueueList,ProductReviewStatusTabs } from "../features/catalog/ProductReviewQueueSections";
import { ManagementSplitView } from "../features/management/ManagementSplitView";

type Notice={readonly kind:"status"|"error";readonly message:string};
type WriteIntent={readonly signature:string;readonly idempotencyKey:string};

/** layout="console" renders the queue and the open product side by side; the default "panel" is the in-app layout. */
export function PlatformProductReviewPage({onBack,onChanged,canReview=true,layout="panel"}:{onBack:()=>void;onChanged:()=>Promise<void>;canReview?:boolean;layout?:"panel"|"console"}){
  const [status,setStatus]=useState<ProductReviewStatus>("pending_review");
  // Name / SKU search and one store, both applied on the server (F6).
  const [search,setSearch]=useState(""),[filters,setFilters]=useState<{q:string;storeId:string}>({q:"",storeId:""}),[stores,setStores]=useState<{id:string;name:string}[]>([]);
  const [items,setItems]=useState<ProductReviewQueueItem[]>([]);
  const [counts,setCounts]=useState<ProductReviewQueuePage["counts"]>(undefined);
  const [selected,setSelected]=useState<ProductReviewQueueItem|null>(null);
  const [selectedIds,setSelectedIds]=useState<Set<string>>(new Set());
  const [detailReason,setDetailReason]=useState("");
  const [batchReason,setBatchReason]=useState("");
  const [loading,setLoading]=useState(true);
  const [loadingMore,setLoadingMore]=useState(false);
  const [busy,setBusy]=useState(false);
  const [nextCursor,setNextCursor]=useState<string|null>(null);
  const [hasMore,setHasMore]=useState(false);
  const [listError,setListError]=useState("");
  const [continuationError,setContinuationError]=useState("");
  const [notice,setNotice]=useState<Notice|null>(null);
  const requestRevision=useRef(0);
  const singleIntent=useRef<WriteIntent|null>(null);
  const batchIntent=useRef<WriteIntent|null>(null);

  const load=useCallback(async({queueStatus,cursor=null,append=false}:{queueStatus:ProductReviewStatus;cursor?:string|null;append?:boolean})=>{
    const revision=++requestRevision.current;
    if(append)setLoadingMore(true);else setLoading(true);
    if(append)setContinuationError("");else{setListError("");setContinuationError("");}
    try{
      const page=await listProductReviews({status:queueStatus,cursor:cursor||undefined,limit:20,...(filters.q?{q:filters.q}:{}),...(filters.storeId?{storeId:filters.storeId}:{})});
      if(revision!==requestRevision.current)return false;
      if(page.counts)setCounts(page.counts);
      setItems(current=>append?[...new Map([...current,...page.items].map(item=>[item.id,item])).values()]:page.items);
      if(!append){setSelectedIds(new Set());setSelected(null);}
      setNextCursor(page.next_cursor);setHasMore(page.has_more);return true;
    }catch(error){
      if(revision!==requestRevision.current)return false;
      const message=error instanceof Error?error.message:"无法读取商品审核队列";
      if(append)setContinuationError(message);else{setItems([]);setSelectedIds(new Set());setSelected(null);setNextCursor(null);setHasMore(false);setListError(message);}return false;
    }finally{
      if(revision===requestRevision.current){if(append)setLoadingMore(false);else setLoading(false);}
    }
  },[filters]);

  useEffect(()=>{let active=true;queueMicrotask(()=>{if(active)void load({queueStatus:status});});return()=>{active=false;requestRevision.current+=1;};},[load,status]);
  useEffect(()=>{let active=true;const loadStores=(()=>{try{const fn=(merchantApi as Record<string,unknown>).listActiveStoreOptions;if(typeof fn==="function")return (fn as typeof merchantApi.listActiveStoreOptions)();}catch{/* mocked merchant api in unit tests */}return merchantApi.listStoreApplications({status:"active",limit:50});})();void loadStores.then(page=>{if(active)setStores(page.items.map(item=>({id:item.id,name:item.name})));}).catch(()=>undefined);return()=>{active=false;};},[]);
  const filterBar=<form role="search" onSubmit={event=>{event.preventDefault();setFilters(current=>({...current,q:search.trim()}));}} className="flex flex-wrap items-center gap-2">
    <input aria-label="搜索商品名称或 SKU" value={search} maxLength={80} onChange={event=>{setSearch(event.target.value);if(!event.target.value)setFilters(current=>({...current,q:""}));}} placeholder="搜索商品名称或 SKU，回车搜索" className="h-9 min-w-0 flex-1 rounded-lg border border-slate-200 bg-white px-3 text-[13px] outline-none focus:border-slate-400"/>
    <select aria-label="按店铺筛选" value={filters.storeId} onChange={event=>setFilters(current=>({...current,storeId:event.target.value}))} className="h-9 rounded-lg border border-slate-200 bg-white px-3 text-[13px]"><option value="">全部店铺</option>{stores.map(store=><option key={store.id} value={store.id}>{store.name}</option>)}</select>
    <button type="button" onClick={()=>void load({queueStatus:status})} disabled={loading} className="inline-flex h-9 items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 text-[12px] font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-50"><RefreshCw size={13} aria-hidden="true" className={loading?"animate-spin":""}/>刷新</button>
  </form>;

  const loadMore=useCallback(()=>{if(nextCursor&&!loadingMore)void load({queueStatus:status,cursor:nextCursor,append:true});},[load,loadingMore,nextCursor,status]);
  const intent=(holder:{current:WriteIntent|null},signature:string)=>{if(holder.current?.signature!==signature)holder.current={signature,idempotencyKey:crypto.randomUUID()};return holder.current.idempotencyKey;};
  const refreshAfterReceipt=async(message:string)=>{
    setSelected(null);setDetailReason("");setBatchReason("");setSelectedIds(new Set());
    const queueRefreshed=await load({queueStatus:status});
    let relatedError="";try{await onChanged();}catch(error){relatedError=error instanceof Error?error.message:"关联市场视图刷新失败";}
    if(!queueRefreshed)setNotice({kind:"error",message:`${message}，但权威队列重读失败；请重试读取审核队列。`});
    else if(relatedError)setNotice({kind:"error",message:`${message}，权威队列已重读；关联市场视图刷新失败：${relatedError}`});
    else setNotice({kind:"status",message:`${message}，权威队列已重读`});
  };

  const review=async(decision:"approve"|"reject")=>{
    const versionId=selected?.current_review_version_id;if(!selected||!versionId||busy)return;
    const normalizedReason=detailReason.trim();if(decision==="reject"&&normalizedReason.length<4){setNotice({kind:"error",message:"驳回时请填写至少 4 个字符的具体修改要求"});return;}
    const signature=JSON.stringify({productId:selected.id,versionId,decision,reason:normalizedReason}),key=intent(singleIntent,signature);
    setBusy(true);setNotice({kind:"status",message:decision==="approve"?"正在提交商品通过决定":"正在提交商品驳回决定"});
    try{await reviewProduct(selected.id,decision,normalizedReason,versionId,key);singleIntent.current=null;await refreshAfterReceipt(decision==="approve"?"商品审核回执已确认":"商品驳回回执已确认");}
    catch(error){setNotice({kind:"error",message:error instanceof Error?error.message:"审核操作失败；同一意图重试将保留原幂等键"});}
    finally{setBusy(false);}
  };

  const batchReview=async(decision:"approve"|"reject")=>{
    const selectedItems=items.filter(item=>selectedIds.has(item.id)&&item.current_review_version_id).map(item=>({product_id:item.id,review_version_id:item.current_review_version_id!}));
    const normalizedReason=batchReason.trim();if(!selectedItems.length||busy)return;if(decision==="reject"&&normalizedReason.length<4){setNotice({kind:"error",message:"批量驳回时请填写至少 4 个字符的统一修改要求"});return;}
    if(!window.confirm(`确认批量${decision==="approve"?"通过":"驳回"} ${selectedItems.length} 件商品吗？`))return;
    const signature=JSON.stringify({items:selectedItems,decision,reason:normalizedReason}),key=intent(batchIntent,signature);
    setBusy(true);setNotice({kind:"status",message:`正在提交 ${selectedItems.length} 件商品的批量审核`});
    try{const result=await reviewProductsBatch(selectedItems,decision,normalizedReason,key);batchIntent.current=null;const failedReasons=result.items.filter(i=>i.status==="failed"&&i.error_message).slice(0,2).map(i=>i.error_message).join("；");const suffix=failedReasons?`（失败原因：${failedReasons}）`:"";await refreshAfterReceipt(`批量审核回执已确认：成功 ${result.batch.succeeded_count} 件，失败 ${result.batch.failed_count} 件${suffix}`);}
    catch(error){setNotice({kind:"error",message:error instanceof Error?error.message:"批量审核失败；同一意图重试将保留原幂等键"});}
    finally{setBusy(false);}
  };

  const tabs=<ProductReviewStatusTabs status={status} counts={counts} onChange={value=>{setNotice(null);setStatus(value);}}/>,batch=<>{canReview&&status==="pending_review"&&items.length>0&&<ProductReviewBatchPanel items={items} selectedIds={selectedIds} reason={batchReason} busy={busy} onReasonChange={setBatchReason} onSelectedIdsChange={setSelectedIds} onReview={decision=>void batchReview(decision)}/>}</>,queue=<ProductReviewQueueList status={status} selectedId={selected?.id} items={items} selectedIds={selectedIds} canReview={canReview} loading={loading} loadingMore={loadingMore} listError={listError} continuationError={continuationError} hasMore={hasMore} onSelect={item=>{setSelected(item);setDetailReason("");setNotice(null);}} onSelectedIdsChange={setSelectedIds} onRetry={()=>void load({queueStatus:status})} onLoadMore={loadMore}/>,detail=<>{selected&&<ProductReviewDetail item={selected} reason={detailReason} busy={busy} canReview={canReview} onReasonChange={setDetailReason} onReview={decision=>void review(decision)}/>}</>;
  if(layout==="console")return <ManagementSplitView list={<>{filterBar}{tabs}{batch}{queue}</>} detail={selected?detail:null} detailKey={selected?.id||null} detailTitle="商品审核详情" onCloseDetail={()=>setSelected(null)} notice={notice}/>;

  return <div className="flex h-full flex-col overflow-hidden bg-[#F7F8FB]">
    <header className="flex flex-shrink-0 items-center justify-between px-5 pb-3 pt-11">
      <button onClick={selected?()=>setSelected(null):onBack} className="flex h-11 w-11 items-center justify-center rounded-full bg-white ring-1 ring-slate-200" aria-label={selected?"返回商品审核列表":"返回市场"}><ChevronLeft size={18}/></button>
      <div className="text-center"><h1 className="text-[18px] font-extrabold text-slate-950">平台商品审核</h1><p className="text-[10px] text-slate-400">平台管理员专用 · 店主不能自行上架</p></div>
      <div aria-hidden="true" className="flex h-11 w-11 items-center justify-center rounded-full bg-indigo-50 text-indigo-600"><ShieldCheck size={17}/></div>
    </header>
    <main className="min-h-0 flex-1 space-y-4 overflow-y-auto px-5 pb-8 scrollbar-hide" aria-busy={loading||loadingMore||busy}>
      {!selected&&<>
        {filterBar}
        {tabs}
        {batch}
        {queue}
      </>}
      {detail}
      {notice&&<p role={notice.kind==="error"?"alert":"status"} aria-live={notice.kind==="status"?"polite":undefined} className={`rounded-[14px] px-3 py-3 text-center text-[11px] font-bold ${notice.kind==="error"?"bg-rose-50 text-rose-700 ring-1 ring-rose-100":"bg-slate-900 text-white"}`}>{notice.message}</p>}
    </main>
  </div>;
}
