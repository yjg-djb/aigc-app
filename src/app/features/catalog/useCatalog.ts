import { useCallback,useEffect,useRef,useState } from "react";
import { apiProductToItem,initialCatalog } from "../marketplace/model";
import {
  PublicReadProtocolError,
  publicReadFailure,
  type PublicReadEvidence,
  type PublicReadFailure,
} from "../public-read/presentation";
import { listProducts,type PublicProductPage } from "./api";
import type { ProductItem } from "./viewModel";

export const PUBLIC_PRODUCT_PAGE_LIMIT=50;
export const PUBLIC_PRODUCT_RETAIN_LIMIT=100;

type CatalogOptions={
  catalogStorageKey:string;
  enabled:boolean;
  onNotice:(message:string)=>void;
  presentationDemo:boolean;
};

function assertProductPage(page:unknown,limit:number,traceId:string):asserts page is PublicProductPage{
  const value=page&&typeof page==="object"&&!Array.isArray(page)?page as Partial<PublicProductPage>:null;
  const items=value?.items;
  const ids=Array.isArray(items)?items.map(item=>item?.id):[];
  const cursor=value?.next_cursor;
  if(!Array.isArray(items)||items.length>limit||ids.some(id=>typeof id!=="string"||!id.trim())
    ||new Set(ids).size!==ids.length||(cursor!==null&&(typeof cursor!=="string"||!cursor.trim()))
    ||(typeof cursor==="string"&&items.length!==limit)){
    throw new PublicReadProtocolError(
      "PUBLIC_PRODUCT_PAGE_PROTOCOL_INVALID",
      "公开商品列表分页协议无效，请重新加载",
      traceId,
    );
  }
}

export function mergeProductPages(
  current:readonly ProductItem[],
  page:PublicProductPage,
  requestedCursor:string,
  traceId:string,
):{readonly products:ProductItem[];readonly nextCursor:string|null;readonly capped:boolean}{
  assertProductPage(page,PUBLIC_PRODUCT_PAGE_LIMIT,traceId);
  const existing=new Set(current.map(item=>item.remoteId).filter((id):id is string=>Boolean(id)));
  if(page.next_cursor===requestedCursor||page.items.some(item=>existing.has(item.id))){
    throw new PublicReadProtocolError(
      "PUBLIC_PRODUCT_CONTINUATION_INVALID",
      "公开商品列表续页未连续推进，请重新加载",
      traceId,
    );
  }
  const products=[...current,...page.items.map(apiProductToItem)].slice(0,PUBLIC_PRODUCT_RETAIN_LIMIT);
  const capped=products.length>=PUBLIC_PRODUCT_RETAIN_LIMIT&&page.next_cursor!==null;
  return{products,nextCursor:capped?null:page.next_cursor,capped};
}

export function useCatalog({catalogStorageKey,enabled,onNotice,presentationDemo}:CatalogOptions){
  const [products,setProducts]=useState<ProductItem[]>(()=>initialCatalog(presentationDemo,catalogStorageKey));
  const [loading,setLoading]=useState(enabled);
  const [failure,setFailure]=useState<PublicReadFailure|null>(null);
  const [nextCursor,setNextCursor]=useState<string|null>(null);
  const [pageBusy,setPageBusy]=useState(false);
  const [pageFailure,setPageFailure]=useState<PublicReadFailure|null>(null);
  const [evidence,setEvidence]=useState<readonly PublicReadEvidence<"none","public-product-page">[]>([]);
  const [capped,setCapped]=useState(false);
  const request=useRef(0);
  const productsRef=useRef(products);
  const pageBusyRef=useRef(false);
  const mounted=useRef(true);

  useEffect(()=>()=>{mounted.current=false;},[]);

  const load=useCallback(async()=>{
    if(!enabled)return;
    const version=++request.current;
    setLoading(true);setFailure(null);setPageFailure(null);setPageBusy(false);pageBusyRef.current=false;setEvidence([]);setCapped(false);
    try{
      const result=await listProducts({limit:PUBLIC_PRODUCT_PAGE_LIMIT});
      assertProductPage(result.value,PUBLIC_PRODUCT_PAGE_LIMIT,result.evidence.requestId);
      if(!mounted.current||request.current!==version)return;
      const remoteProducts=result.value.items.map(apiProductToItem);
      productsRef.current=remoteProducts;
      setProducts(remoteProducts);setNextCursor(result.value.next_cursor);setEvidence([result.evidence]);
      if(!presentationDemo)window.localStorage.setItem(catalogStorageKey,JSON.stringify(remoteProducts));
    }catch(cause){
      if(!mounted.current||request.current!==version)return;
      const nextFailure=publicReadFailure(cause,"PUBLIC_PRODUCT_PAGE_READ_FAILED","商品目录加载失败");
      setFailure(nextFailure);setNextCursor(null);
      if(!presentationDemo)onNotice("商品目录加载失败，未使用演示商品替代");
    }finally{
      if(mounted.current&&request.current===version)setLoading(false);
    }
  },[catalogStorageKey,enabled,onNotice,presentationDemo]);

  const loadMore=useCallback(async()=>{
    if(!nextCursor||pageBusyRef.current)return false;
    const version=request.current,cursor=nextCursor;
    pageBusyRef.current=true;setPageBusy(true);setPageFailure(null);
    try{
      const result=await listProducts({cursor,limit:PUBLIC_PRODUCT_PAGE_LIMIT});
      if(!mounted.current||request.current!==version)return false;
      const accepted=mergeProductPages(productsRef.current,result.value,cursor,result.evidence.requestId);
      productsRef.current=accepted.products;
      setProducts(accepted.products);
      setNextCursor(accepted.nextCursor);setCapped(accepted.capped);
      setEvidence(current=>[...current,result.evidence]);
      if(!presentationDemo)window.localStorage.setItem(catalogStorageKey,JSON.stringify(accepted.products));
      return true;
    }catch(cause){
      if(mounted.current&&request.current===version){
        setPageFailure(publicReadFailure(cause,"PUBLIC_PRODUCT_CONTINUATION_READ_FAILED","更多商品暂时无法加载"));
      }
      return false;
    }finally{
      if(mounted.current&&request.current===version){pageBusyRef.current=false;setPageBusy(false);}
    }
  },[catalogStorageKey,nextCursor,presentationDemo]);

  useEffect(()=>{if(enabled)queueMicrotask(()=>void load());},[enabled,load]);

  return{
    products,loading,error:failure?.message||"",failure,load,
    nextCursor,pageBusy,pageFailure,loadMore,evidence,capped,
  } as const;
}
