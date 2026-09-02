import { Upload } from "lucide-react";
import { useRef,useState } from "react";

import { importProducts,preflightProductImport } from "./api";
import type { ProductCreateInput } from "./types";
import { useMutationIntent } from "./useMutationIntent";
import { useMerchantCatalogTasks } from "../merchant/useMerchantCatalogTasks";

function parseCatalogImport(text:string):ProductCreateInput[]{
  const trimmed=text.trim();if(!trimmed)return[];
  if(trimmed.startsWith("[")||trimmed.startsWith("{")){const parsed=JSON.parse(trimmed) as unknown,rows=Array.isArray(parsed)?parsed:parsed&&typeof parsed==="object"&&!Array.isArray(parsed)?(parsed as Record<string,unknown>).items:null;if(!Array.isArray(rows))throw new Error("JSON 需要是商品数组，或包含 items 数组");return rows as ProductCreateInput[];}
  const lines=trimmed.split(/\r?\n/u).filter(Boolean);if(lines.length<2)throw new Error("CSV 至少需要表头和一行商品");const headers=lines[0]!.split(",").map(item=>item.trim());
  return lines.slice(1).map((line):ProductCreateInput=>{const values=line.split(",").map(item=>item.trim()),row=Object.fromEntries(headers.map((header,index)=>[header,values[index]??""]));return{sku:row.sku||undefined,name:row.name||"",category:row.category||"",category_id:row.category_id||null,resource_type:"product",description:row.description||"",cover_url:row.cover_url||"",gallery:[],base_price:Number(row.base_price||0),currency:"CNY",customizable:row.customizable!=="false",customization_schema:{},status:row.status==="pending_review"?"pending_review":"draft",metadata:{material:row.material||"可选材质",size:row.size||"多规格",label:row.label||(row.status==="pending_review"?"待审核":"草稿")}} as ProductCreateInput;});
}

function taskStatus(status:string):string{return({queued:"排队中",running:"执行中",retry_wait:"等待重试",completed:"已完成",partial:"部分完成",failed:"失败",rolled_back:"已回滚"} as Record<string,string>)[status]||status;}
function itemStatus(status:string):string{return({pending:"等待处理",processing:"处理中",succeeded:"成功",failed:"失败",rolled_back:"已回滚",rollback_failed:"回滚失败"} as Record<string,string>)[status]||status;}

export function MerchantProductImportPanel({storeName,onImported}:{storeName:string;onImported:()=>Promise<boolean>}){
  const [text,setText]=useState(""),[busy,setBusy]=useState(false),[feedback,setFeedback]=useState<{kind:"status"|"alert";text:string}|null>(null),[rowErrors,setRowErrors]=useState<Array<{source_row:number;code:string;message:string}>>([]);
  const busyRef=useRef(false),actionRevision=useRef(0),{keyFor,clear}=useMutationIntent(),tasks=useMerchantCatalogTasks(true);
  const execute=async()=>{
    if(busyRef.current)return;let rows:ProductCreateInput[];
    try{rows=parseCatalogImport(text);if(!rows.length)throw new Error("请先提供至少一行商品");}catch(caught){setFeedback({kind:"alert",text:caught instanceof Error?caught.message:"导入文件格式不正确"});return;}
    const signature=JSON.stringify({operation:"product_import",rows}),key=keyFor(signature),revision=actionRevision.current;busyRef.current=true;setBusy(true);setFeedback(null);setRowErrors([]);
    try{
      const preflight=await preflightProductImport(rows,key);if(revision!==actionRevision.current)return;
      if(!preflight.valid){setRowErrors(preflight.errors);throw new Error(`导入预检发现 ${preflight.errors.length} 行问题，请修正后重试`);}
      const result=await importProducts(preflight.items,key);if(revision!==actionRevision.current)return;
      if(!await onImported())throw new Error("导入回执已确认，但权威商品列表重读失败；请保留原文并使用同一意图重试");
      if(!await tasks.refreshAfterWrite(result.task))throw new Error("导入回执已确认，但目录任务或结果权威重读失败；请保留原文并使用同一意图重试");
      clear(signature);setText("");setFeedback({kind:"status",text:`已导入 ${result.count} 个商品；商品列表与任务结果均已权威重读`});
    }catch(caught){if(revision===actionRevision.current)setFeedback({kind:"alert",text:caught instanceof Error?caught.message:"商品导入失败，请使用同一内容重试"});}
    finally{busyRef.current=false;if(revision===actionRevision.current)setBusy(false);}
  };
  return <div className="space-y-4">
    <section className="rounded-[22px] bg-white p-4 shadow-sm ring-1 ring-slate-100">
      <div className="mb-3 flex items-center justify-between gap-3"><div className="flex items-center gap-2"><Upload size={17}/><h2 className="text-[15px] font-extrabold">批量导入到本店</h2></div><label className="flex h-11 cursor-pointer items-center rounded-[13px] px-3 text-[11px] font-bold text-slate-600 ring-1 ring-slate-200">选择文件<input type="file" accept=".json,.csv" disabled={busy} className="hidden" onChange={event=>{const file=event.target.files?.[0];if(file)void file.text().then(setText).catch(()=>setFeedback({kind:"alert",text:"无法读取导入文件"}));event.currentTarget.value="";}}/></label></div>
      <p id="catalog-import-hint" className="mb-3 rounded-[13px] bg-slate-50 px-3 py-2 text-[10px] font-bold leading-4 text-slate-600">导入会绑定到 {storeName}。CSV 可填写 category_id，或使用唯一且当前有效的平台分类名称；服务端预检会返回规范 ID/名称并在写入事务中再次验证。待审核商品仍须平台审核。</p>
      <label htmlFor="catalog-import-source" className="mb-1 block text-[11px] font-extrabold text-slate-700">JSON 或 CSV 商品数据</label>
      <textarea id="catalog-import-source" aria-describedby="catalog-import-hint" value={text} disabled={busy} onChange={event=>{setText(event.target.value);setFeedback(null);setRowErrors([]);}} placeholder={'粘贴 JSON 数组，或 CSV：\nsku,name,category,category_id,base_price,cover_url,material,customizable,status'} className="h-44 w-full resize-none rounded-[16px] bg-slate-50 p-3 text-[11px] leading-5 outline-none ring-1 ring-slate-200 disabled:opacity-60"/>
      {rowErrors.length>0&&<div role="alert" className="mt-3 rounded-[14px] bg-rose-50 px-3 py-2.5 text-[10px] font-bold leading-4 text-rose-700"><p>预检未通过：</p><ul className="mt-1 list-disc pl-4">{rowErrors.slice(0,10).map(error=><li key={`${error.source_row}:${error.code}`}>第 {error.source_row} 行：{error.message}</li>)}</ul>{rowErrors.length>10&&<p className="mt-1">另有 {rowErrors.length-10} 行问题</p>}</div>}
      <button disabled={busy||!text.trim()} onClick={()=>void execute()} className="mt-3 h-11 w-full rounded-[15px] bg-slate-950 text-[13px] font-extrabold text-white disabled:opacity-40">{busy?"正在预检并导入...":"预检并导入本店商品"}</button>
      {feedback&&<p role={feedback.kind} aria-live={feedback.kind==="alert"?"assertive":"polite"} aria-atomic="true" className={`mt-3 rounded-[14px] px-3 py-2.5 text-[11px] font-bold ${feedback.kind==="alert"?"bg-rose-50 text-rose-700":"bg-emerald-50 text-emerald-700"}`}>{feedback.text}</p>}
    </section>
    <section className="rounded-[22px] bg-white p-4 shadow-sm ring-1 ring-slate-100">
      <div className="flex items-center justify-between gap-3"><div><h2 className="text-[14px] font-extrabold text-slate-900">最近目录任务</h2><p className="mt-1 text-[10px] font-bold text-slate-500">仅展示最小状态摘要；逐行载荷和前后快照不会返回浏览器。</p></div><button disabled={tasks.loading} onClick={()=>void tasks.reload()} className="h-11 rounded-[13px] px-3 text-[11px] font-extrabold text-slate-700 ring-1 ring-slate-200 disabled:opacity-50">刷新</button></div>
      {tasks.loading?<p role="status" aria-live="polite" className="py-6 text-center text-[11px] font-bold text-slate-500">正在读取目录任务</p>:tasks.error?<div role="alert" className="mt-3 rounded-[14px] bg-rose-50 p-3 text-[11px] font-bold text-rose-700"><p>{tasks.error}</p><button onClick={()=>void tasks.reload()} className="mt-2 h-11 rounded-[13px] bg-white px-4 ring-1 ring-rose-200">重试读取任务</button></div>:tasks.tasks.length===0?<p className="py-6 text-center text-[11px] font-bold text-slate-400">暂无目录任务</p>:<div className="mt-3 space-y-2">{tasks.tasks.map(task=><button key={task.id} onClick={()=>void tasks.selectTask(task)} aria-pressed={tasks.selectedTask?.id===task.id} className="min-h-11 w-full rounded-[14px] bg-slate-50 px-3 py-2 text-left ring-1 ring-slate-100"><span className="block text-[11px] font-extrabold text-slate-800">{task.task_type==="product_import"?"商品导入":"目录批处理"} · {taskStatus(task.status)}</span><span className="mt-1 block text-[10px] font-bold text-slate-500">成功 {task.success_count} / {task.item_count}，失败 {task.failure_count}</span></button>)}</div>}
      {tasks.continuationError?<div role="alert" className="mt-3 text-[10px] font-bold text-rose-700"><p>{tasks.continuationError}</p><button onClick={()=>void tasks.loadMore()} className="mt-2 h-11 rounded-[13px] px-4 ring-1 ring-rose-200">重试加载更多任务</button></div>:tasks.hasMore&&<button disabled={tasks.loadingMore} onClick={()=>void tasks.loadMore()} className="mt-3 h-11 w-full rounded-[13px] text-[11px] font-extrabold text-slate-700 ring-1 ring-slate-200 disabled:opacity-50">{tasks.loadingMore?"正在加载更多任务...":"加载更多任务"}</button>}
      {tasks.selectedTask&&<div className="mt-4 border-t border-slate-100 pt-4"><h3 className="text-[12px] font-extrabold text-slate-800">任务逐行结果</h3>{tasks.itemsLoading?<p role="status" className="py-4 text-[10px] font-bold text-slate-500">正在读取任务结果</p>:tasks.itemsError?<div role="alert" className="mt-2 text-[10px] font-bold text-rose-700"><p>{tasks.itemsError}</p><button onClick={()=>void tasks.retryItems()} className="mt-2 h-11 rounded-[13px] px-4 ring-1 ring-rose-200">重试读取结果</button></div>:<div className="mt-2 space-y-1.5">{tasks.items.map(item=><p key={item.id} className="rounded-[12px] bg-slate-50 px-3 py-2 text-[10px] font-bold text-slate-600">第 {item.source_row??"?"} 行 · {itemStatus(item.status)}{item.error_message?` · ${item.error_message}`:""}</p>)}</div>}{tasks.itemsContinuationError?<div role="alert" className="mt-2 text-[10px] font-bold text-rose-700"><p>{tasks.itemsContinuationError}</p><button onClick={()=>void tasks.loadMoreItems()} className="mt-2 h-11 rounded-[13px] px-4 ring-1 ring-rose-200">重试加载更多结果</button></div>:tasks.itemsHasMore&&<button disabled={tasks.itemsLoadingMore} onClick={()=>void tasks.loadMoreItems()} className="mt-2 h-11 w-full rounded-[13px] text-[10px] font-extrabold text-slate-700 ring-1 ring-slate-200 disabled:opacity-50">{tasks.itemsLoadingMore?"正在加载更多结果...":"加载更多结果"}</button>}</div>}
    </section>
  </div>;
}
