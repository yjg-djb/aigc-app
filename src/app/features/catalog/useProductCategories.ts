import { useCallback,useEffect,useRef,useState } from "react";

import { listProductCategorySchemas } from "./api";
import type { ProductCategorySchema } from "./types";

export function useProductCategories(){
  const [items,setItems]=useState<ProductCategorySchema[]>([]),[loading,setLoading]=useState(true),[loadingMore,setLoadingMore]=useState(false);
  const [nextCursor,setNextCursor]=useState<string|null>(null),[hasMore,setHasMore]=useState(false),[error,setError]=useState(""),[continuationError,setContinuationError]=useState("");
  const revision=useRef(0);
  const load=useCallback(async(cursor:string|null=null,append=false)=>{
    const request=++revision.current;if(append)setLoadingMore(true);else setLoading(true);if(append)setContinuationError("");else setError("");
    try{
      const page=await listProductCategorySchemas({cursor:cursor||undefined,limit:20});if(request!==revision.current)return;
      setItems(current=>append?[...new Map([...current,...page.items].map(item=>[item.id,item])).values()]:page.items);setNextCursor(page.next_cursor);setHasMore(page.has_more);
    }catch(reason){if(request!==revision.current)return;const message=reason instanceof Error?reason.message:"无法读取平台商品分类";if(append)setContinuationError(message);else{setItems([]);setNextCursor(null);setHasMore(false);setError(message);}}
    finally{if(request===revision.current){if(append)setLoadingMore(false);else setLoading(false);}}
  },[]);
  useEffect(()=>{queueMicrotask(()=>void load());return()=>{revision.current+=1;};},[load]);
  return{items,loading,loadingMore,hasMore,error,continuationError,retry:()=>load(),loadMore:()=>nextCursor&&!loadingMore?load(nextCursor,true):Promise.resolve()};
}
