import { useCallback,useEffect,useRef,useState } from "react";

import { listMerchantCatalogTaskItems,listMerchantCatalogTasks } from "./api";
import type { MerchantCatalogTask,MerchantCatalogTaskItem } from "./types";

function message(error:unknown,fallback:string):string{return error instanceof Error?error.message:fallback;}

export function useMerchantCatalogTasks(enabled:boolean){
  const [tasks,setTasks]=useState<MerchantCatalogTask[]>([]),[loading,setLoading]=useState(false),[loadingMore,setLoadingMore]=useState(false),[error,setError]=useState(""),[continuationError,setContinuationError]=useState(""),[nextCursor,setNextCursor]=useState<string|null>(null),[hasMore,setHasMore]=useState(false);
  const [selectedTask,setSelectedTask]=useState<MerchantCatalogTask|null>(null),[items,setItems]=useState<MerchantCatalogTaskItem[]>([]),[itemsLoading,setItemsLoading]=useState(false),[itemsLoadingMore,setItemsLoadingMore]=useState(false),[itemsError,setItemsError]=useState(""),[itemsContinuationError,setItemsContinuationError]=useState(""),[itemsNextCursor,setItemsNextCursor]=useState<string|null>(null),[itemsHasMore,setItemsHasMore]=useState(false);
  const taskRevision=useRef(0),itemRevision=useRef(0);

  const loadTasks=useCallback(async({cursor=null,append=false}:{cursor?:string|null;append?:boolean}={})=>{
    const revision=++taskRevision.current;if(append)setLoadingMore(true);else setLoading(true);if(append)setContinuationError("");else{setError("");setContinuationError("");}
    try{const page=await listMerchantCatalogTasks({cursor:cursor||undefined,limit:20});if(revision!==taskRevision.current)return false;setTasks(current=>append?[...new Map([...current,...page.items].map(item=>[item.id,item])).values()]:page.items);setNextCursor(page.next_cursor);setHasMore(page.has_more);return true;}
    catch(caught){if(revision!==taskRevision.current)return false;const text=message(caught,"无法读取目录任务");if(append)setContinuationError(text);else{setTasks([]);setError(text);setNextCursor(null);setHasMore(false);}return false;}
    finally{if(revision===taskRevision.current){if(append)setLoadingMore(false);else setLoading(false);}}
  },[]);

  const loadItems=useCallback(async(task:MerchantCatalogTask,{cursor=null,append=false}:{cursor?:string|null;append?:boolean}={})=>{
    const revision=++itemRevision.current;if(append)setItemsLoadingMore(true);else setItemsLoading(true);if(append)setItemsContinuationError("");else{setItemsError("");setItemsContinuationError("");}
    try{const page=await listMerchantCatalogTaskItems(task.id,{cursor:cursor||undefined,limit:20});if(revision!==itemRevision.current)return false;setSelectedTask(task);setItems(current=>append?[...new Map([...current,...page.items].map(item=>[item.id,item])).values()]:page.items);setItemsNextCursor(page.next_cursor);setItemsHasMore(page.has_more);return true;}
    catch(caught){if(revision!==itemRevision.current)return false;const text=message(caught,"无法读取目录任务结果");if(append)setItemsContinuationError(text);else{setSelectedTask(task);setItems([]);setItemsError(text);setItemsNextCursor(null);setItemsHasMore(false);}return false;}
    finally{if(revision===itemRevision.current){if(append)setItemsLoadingMore(false);else setItemsLoading(false);}}
  },[]);

  useEffect(()=>{if(!enabled){taskRevision.current+=1;itemRevision.current+=1;return;}let active=true;queueMicrotask(()=>{if(active)void loadTasks();});return()=>{active=false;taskRevision.current+=1;itemRevision.current+=1;};},[enabled,loadTasks]);

  const selectTask=useCallback((task:MerchantCatalogTask)=>loadItems(task),[loadItems]);
  const refreshAfterWrite=useCallback(async(task:MerchantCatalogTask)=>{if(!await loadTasks())return false;return loadItems(task);},[loadItems,loadTasks]);
  return{tasks,loading,loadingMore,error,continuationError,hasMore,selectedTask,items,itemsLoading,itemsLoadingMore,itemsError,itemsContinuationError,itemsHasMore,
    reload:()=>loadTasks(),loadMore:()=>nextCursor&&!loadingMore?loadTasks({cursor:nextCursor,append:true}):Promise.resolve(false),selectTask,
    retryItems:()=>selectedTask?loadItems(selectedTask):Promise.resolve(false),loadMoreItems:()=>selectedTask&&itemsNextCursor&&!itemsLoadingMore?loadItems(selectedTask,{cursor:itemsNextCursor,append:true}):Promise.resolve(false),refreshAfterWrite};
}
