import { useCallback,useEffect,useLayoutEffect,useRef,useState } from "react";
import { ApiRequestError } from "../../services/httpClient";
import { getProductCommerceDetail } from "./api";
import type { ProductCommerceDetail } from "./types";

export const PRODUCT_DETAIL_VARIANT_PAGE_LIMIT=20;
export const PRODUCT_DETAIL_REVIEW_PAGE_LIMIT=6;

export type ProductDetailLoadState="idle"|"loading"|"ready"|"error";
export type ProductDetailPageState="idle"|"loading"|"error";
export type ProductDetailFailure={readonly code:string;readonly message:string;readonly traceId:string|null};

type VariantPage=ProductCommerceDetail["variants"];
type ReviewPage=ProductCommerceDetail["reviews"];
type VariantHistoryEntry={readonly page:VariantPage;readonly requestId:string};
type ReviewHistoryEntry={readonly page:ReviewPage;readonly requestId:string};

class ProductDetailProtocolError extends Error{
  readonly code:string;
  readonly traceId:string|null;
  constructor(code:string,message:string,traceId:string|null=null){super(message);this.name="ProductDetailProtocolError";this.code=code;this.traceId=traceId;}
}

function canonical(value:unknown):string{
  if(value===null||typeof value!=="object")return JSON.stringify(value)??"undefined";
  if(Array.isArray(value))return `[${value.map(canonical).join(",")}]`;
  const record=value as Readonly<Record<string,unknown>>;
  return `{${Object.keys(record).sort().map(key=>`${JSON.stringify(key)}:${canonical(record[key])}`).join(",")}}`;
}

export function productCommerceAuthority(detail:ProductCommerceDetail):string{
  return canonical({
    product:detail.product,
    variantTotal:detail.variants.total,
    commerce:{
      delivery_min_days:detail.commerce.delivery_min_days,
      delivery_max_days:detail.commerce.delivery_max_days,
      after_sales_summary:detail.commerce.after_sales_summary,
      shipping_method:detail.commerce.shipping_method,
      shipping_fee:detail.commerce.shipping_fee,
      price_version:detail.commerce.price_version,
      price_updated_at:detail.commerce.price_updated_at,
    },
    reviewAverage:detail.reviews.average,
    reviewTotal:detail.reviews.total,
  });
}

function withoutTraceSuffix(message:string,traceId:string|null):string{
  if(!traceId)return message;
  const suffix=`（Trace ID：${traceId}）`;
  return message.endsWith(suffix)?message.slice(0,-suffix.length):message;
}

function failureDetails(cause:unknown,fallbackCode:string,fallbackMessage:string):ProductDetailFailure{
  if(cause instanceof ProductDetailProtocolError)return{code:cause.code,message:cause.message,traceId:cause.traceId};
  if(cause instanceof ApiRequestError){
    return{
      code:cause.code?.trim()||fallbackCode,
      message:withoutTraceSuffix(cause.message.trim()||fallbackMessage,cause.traceId),
      traceId:cause.traceId,
    };
  }
  return{
    code:fallbackCode,
    message:cause instanceof Error&&cause.message.trim()?cause.message:fallbackMessage,
    traceId:null,
  };
}

function validateProtocol<T>(traceId:string,validate:()=>T):T{
  try{return validate();}
  catch(cause){
    if(cause instanceof ProductDetailProtocolError&&!cause.traceId){
      throw new ProductDetailProtocolError(cause.code,cause.message,traceId);
    }
    throw cause;
  }
}

function assertTarget(detail:ProductCommerceDetail,productId:string):void{
  if(detail.product.id!==productId){
    throw new ProductDetailProtocolError("PUBLIC_PRODUCT_DETAIL_TARGET_MISMATCH","商品详情目标与当前页面不一致，请重新读取详情");
  }
}

function assertBoundedInitialPage(page:{readonly total:number;readonly items:readonly {readonly id:string}[];readonly next_cursor:string|null},limit:number,label:string):void{
  const ids=page.items.map(item=>item.id);
  if(!Number.isInteger(page.total)||page.total<0||page.items.length>limit||new Set(ids).size!==ids.length
    ||page.total<page.items.length||(page.next_cursor===null&&page.total!==page.items.length)
    ||(page.next_cursor!==null&&(page.items.length!==limit||page.items.length>=page.total))){
    throw new ProductDetailProtocolError("PUBLIC_PRODUCT_DETAIL_INITIAL_PAGE_INVALID",`商品${label}首屏页不完整，请重新读取详情`);
  }
}

function assertInitialDetail(detail:ProductCommerceDetail,productId:string):void{
  assertTarget(detail,productId);
  if(detail.variants.total>500){
    throw new ProductDetailProtocolError("PUBLIC_PRODUCT_DETAIL_VARIANT_TOTAL_INVALID","商品规格总数超出治理上限，请重新读取详情");
  }
  assertBoundedInitialPage(detail.variants,PRODUCT_DETAIL_VARIANT_PAGE_LIMIT,"规格");
  assertBoundedInitialPage(detail.reviews,PRODUCT_DETAIL_REVIEW_PAGE_LIMIT,"评价");
}

function assertSameAuthority(page:ProductCommerceDetail,current:ProductCommerceDetail,productId:string,axis:"VARIANT"|"REVIEW",label:string):void{
  assertTarget(page,productId);
  if(productCommerceAuthority(page)!==productCommerceAuthority(current)){
    throw new ProductDetailProtocolError(`PUBLIC_PRODUCT_DETAIL_${axis}_SCOPE_CHANGED`,`商品${label}权威范围已变化，请重新读取详情`);
  }
}

function assertVariantContinuation(page:ProductCommerceDetail,current:ProductCommerceDetail,history:readonly VariantHistoryEntry[],productId:string,cursor:string):void{
  const loaded=new Set([
    ...history.flatMap(previous=>previous.page.items.map(variant=>variant.id)),
    ...current.variants.items.map(variant=>variant.id),
  ]);
  const pageIds=page.variants.items.map(variant=>variant.id);
  const retainedCount=history.reduce((count,previous)=>count+previous.page.items.length,0)
    +current.variants.items.length+page.variants.items.length;
  if(page.variants.items.length===0||page.variants.items.length>PRODUCT_DETAIL_VARIANT_PAGE_LIMIT
    ||new Set(pageIds).size!==pageIds.length
    ||page.variants.items.some(variant=>loaded.has(variant.id)||variant.product_id!==productId)
    ||(page.variants.next_cursor!==null&&page.variants.next_cursor===cursor)
    ||(page.variants.next_cursor!==null&&page.variants.items.length!==PRODUCT_DETAIL_VARIANT_PAGE_LIMIT)
    ||retainedCount>current.variants.total
    ||(page.variants.next_cursor!==null&&retainedCount>=current.variants.total)
    ||(page.variants.next_cursor===null&&retainedCount!==current.variants.total)){
    throw new ProductDetailProtocolError("PUBLIC_PRODUCT_DETAIL_VARIANT_CONTINUITY_INVALID","商品规格续页包含重复记录、数量矛盾或游标未推进");
  }
}

function assertReviewContinuation(page:ProductCommerceDetail,current:ProductCommerceDetail,history:readonly ReviewHistoryEntry[],cursor:string):void{
  const loaded=new Set([
    ...history.flatMap(previous=>previous.page.items.map(review=>review.id)),
    ...current.reviews.items.map(review=>review.id),
  ]);
  const pageIds=page.reviews.items.map(review=>review.id);
  const retainedCount=history.reduce((count,previous)=>count+previous.page.items.length,0)
    +current.reviews.items.length+page.reviews.items.length;
  if(page.reviews.items.length===0||page.reviews.items.length>PRODUCT_DETAIL_REVIEW_PAGE_LIMIT
    ||new Set(pageIds).size!==pageIds.length||page.reviews.items.some(review=>loaded.has(review.id))
    ||(page.reviews.next_cursor!==null&&page.reviews.next_cursor===cursor)
    ||(page.reviews.next_cursor!==null&&page.reviews.items.length!==PRODUCT_DETAIL_REVIEW_PAGE_LIMIT)
    ||retainedCount>current.reviews.total
    ||(page.reviews.next_cursor!==null&&retainedCount>=current.reviews.total)
    ||(page.reviews.next_cursor===null&&retainedCount!==current.reviews.total)){
    throw new ProductDetailProtocolError("PUBLIC_PRODUCT_DETAIL_REVIEW_CONTINUITY_INVALID","商品评价续页包含重复记录、数量矛盾或游标未推进");
  }
}

export function useProductCommerceDetail(productId:string|undefined){
  const activeProductId=useRef(productId);
  const detailRef=useRef<ProductCommerceDetail|null>(null);
  const initialRequest=useRef(0);
  const variantRequest=useRef(0);
  const reviewRequest=useRef(0);
  const mounted=useRef(true);
  const [detail,setDetail]=useState<ProductCommerceDetail|null>(null);
  const [detailRequestId,setDetailRequestId]=useState<string|null>(null);
  const [variantRequestId,setVariantRequestId]=useState<string|null>(null);
  const [reviewRequestId,setReviewRequestId]=useState<string|null>(null);
  const [loadState,setLoadState]=useState<ProductDetailLoadState>(()=>productId?"loading":"idle");
  const [loadError,setLoadError]=useState<ProductDetailFailure|null>(null);
  const [revision,setRevision]=useState(0);
  const [variantPageState,setVariantPageState]=useState<ProductDetailPageState>("idle");
  const [variantPageError,setVariantPageError]=useState<ProductDetailFailure|null>(null);
  const [variantHistory,setVariantHistory]=useState<VariantHistoryEntry[]>([]);
  const [reviewPageState,setReviewPageState]=useState<ProductDetailPageState>("idle");
  const [reviewPageError,setReviewPageError]=useState<ProductDetailFailure|null>(null);
  const [reviewHistory,setReviewHistory]=useState<ReviewHistoryEntry[]>([]);

  useLayoutEffect(()=>{activeProductId.current=productId;},[productId]);

  useEffect(()=>{
    mounted.current=true;
    return()=>{
      mounted.current=false;
      initialRequest.current+=1;
      variantRequest.current+=1;
      reviewRequest.current+=1;
    };
  },[]);

  const replaceDetail=useCallback((next:ProductCommerceDetail|null)=>{
    detailRef.current=next;
    setDetail(next);
  },[]);

  const resetPaging=useCallback(()=>{
    variantRequest.current+=1;
    reviewRequest.current+=1;
    setDetailRequestId(null);
    setVariantRequestId(null);
    setReviewRequestId(null);
    setVariantHistory([]);
    setReviewHistory([]);
    setVariantPageState("idle");
    setReviewPageState("idle");
    setVariantPageError(null);
    setReviewPageError(null);
  },[]);

  useEffect(()=>{
    const expectedProductId=productId;
    const request=++initialRequest.current;
    let active=true;
    queueMicrotask(()=>{
      if(!active||!mounted.current||initialRequest.current!==request)return;
      replaceDetail(null);
      resetPaging();
      setLoadError(null);
      setLoadState(expectedProductId?"loading":"idle");
    });
    if(!expectedProductId)return()=>{active=false;};
    void getProductCommerceDetail(expectedProductId,{
      variantLimit:PRODUCT_DETAIL_VARIANT_PAGE_LIMIT,
      reviewLimit:PRODUCT_DETAIL_REVIEW_PAGE_LIMIT,
    }).then(result=>{
      if(!active||!mounted.current||activeProductId.current!==expectedProductId||initialRequest.current!==request)return;
      validateProtocol(result.requestId,()=>assertInitialDetail(result.value,expectedProductId));
      replaceDetail(result.value);
      setDetailRequestId(result.requestId);
      setVariantRequestId(result.requestId);
      setReviewRequestId(result.requestId);
      setLoadState("ready");
    }).catch(cause=>{
      if(!active||!mounted.current||activeProductId.current!==expectedProductId||initialRequest.current!==request)return;
      replaceDetail(null);
      setLoadState("error");
      setLoadError(failureDetails(cause,"PUBLIC_PRODUCT_DETAIL_READ_FAILED","商品实时信息暂时无法加载"));
    });
    return()=>{active=false;};
  },[productId,replaceDetail,resetPaging,revision]);

  const currentDetail=detail?.product.id===productId?detail:null;

  const retry=useCallback(()=>{
    replaceDetail(null);
    resetPaging();
    setLoadError(null);
    setLoadState(productId?"loading":"idle");
    setRevision(value=>value+1);
  },[productId,replaceDetail,resetPaging]);

  const loadNextVariants=useCallback(()=>{
    const current=currentDetail;
    const cursor=current?.variants.next_cursor;
    const currentRequestId=variantRequestId;
    if(!productId||!current||!cursor||variantPageState==="loading")return;
    if(!currentRequestId){
      setVariantPageState("error");
      setVariantPageError({code:"PUBLIC_PRODUCT_DETAIL_VARIANT_EVIDENCE_MISSING",message:"当前商品规格页缺少匿名 GET 读取证据，请重新读取详情",traceId:null});
      return;
    }
    const expectedAuthority=productCommerceAuthority(current);
    const request=++variantRequest.current;
    setVariantPageState("loading");
    setVariantPageError(null);
    void getProductCommerceDetail(productId,{
      variantCursor:cursor,
      variantLimit:PRODUCT_DETAIL_VARIANT_PAGE_LIMIT,
      reviewLimit:PRODUCT_DETAIL_REVIEW_PAGE_LIMIT,
    }).then(result=>{
      if(!mounted.current||activeProductId.current!==productId||variantRequest.current!==request)return;
      const page=result.value;
      const latest=detailRef.current;
      const accepted=validateProtocol(result.requestId,()=>{
        if(!latest||latest.product.id!==productId||latest.variants.next_cursor!==cursor
          ||productCommerceAuthority(latest)!==expectedAuthority){
          throw new ProductDetailProtocolError("PUBLIC_PRODUCT_DETAIL_VARIANT_PAGE_SUPERSEDED","商品规格当前页已变化，请重新读取详情");
        }
        assertSameAuthority(page,current,productId,"VARIANT","规格");
        assertVariantContinuation(page,current,variantHistory,productId,cursor);
        return latest;
      });
      replaceDetail({...accepted,variants:{
        total:accepted.variants.total,
        items:page.variants.items,
        next_cursor:page.variants.next_cursor,
      }});
      setVariantHistory(history=>[...history,{page:current.variants,requestId:currentRequestId}]);
      setVariantRequestId(result.requestId);
      setVariantPageState("idle");
    }).catch(cause=>{
      if(!mounted.current||activeProductId.current!==productId||variantRequest.current!==request)return;
      setVariantPageState("error");
      setVariantPageError(failureDetails(cause,"PUBLIC_PRODUCT_DETAIL_VARIANT_READ_FAILED","商品规格续页暂时无法加载"));
    });
  },[currentDetail,productId,replaceDetail,variantHistory,variantPageState,variantRequestId]);

  const showPreviousVariants=useCallback(()=>{
    const previous=variantHistory.at(-1);
    const current=detailRef.current;
    if(!previous||!current||current.product.id!==productId||variantPageState==="loading")return;
    variantRequest.current+=1;
    replaceDetail({...current,variants:previous.page});
    setVariantRequestId(previous.requestId);
    setVariantHistory(history=>history.slice(0,-1));
    setVariantPageState("idle");
    setVariantPageError(null);
  },[productId,replaceDetail,variantHistory,variantPageState]);

  const loadNextReviews=useCallback(()=>{
    const current=currentDetail;
    const cursor=current?.reviews.next_cursor;
    const currentRequestId=reviewRequestId;
    if(!productId||!current||!cursor||reviewPageState==="loading")return;
    if(!currentRequestId){
      setReviewPageState("error");
      setReviewPageError({code:"PUBLIC_PRODUCT_DETAIL_REVIEW_EVIDENCE_MISSING",message:"当前商品评价页缺少匿名 GET 读取证据，请重新读取详情",traceId:null});
      return;
    }
    const expectedAuthority=productCommerceAuthority(current);
    const request=++reviewRequest.current;
    setReviewPageState("loading");
    setReviewPageError(null);
    void getProductCommerceDetail(productId,{
      variantLimit:PRODUCT_DETAIL_VARIANT_PAGE_LIMIT,
      reviewCursor:cursor,
      reviewLimit:PRODUCT_DETAIL_REVIEW_PAGE_LIMIT,
    }).then(result=>{
      if(!mounted.current||activeProductId.current!==productId||reviewRequest.current!==request)return;
      const page=result.value;
      const latest=detailRef.current;
      const accepted=validateProtocol(result.requestId,()=>{
        if(!latest||latest.product.id!==productId||latest.reviews.next_cursor!==cursor
          ||productCommerceAuthority(latest)!==expectedAuthority){
          throw new ProductDetailProtocolError("PUBLIC_PRODUCT_DETAIL_REVIEW_PAGE_SUPERSEDED","商品评价当前页已变化，请重新读取详情");
        }
        assertSameAuthority(page,current,productId,"REVIEW","评价");
        assertReviewContinuation(page,current,reviewHistory,cursor);
        return latest;
      });
      replaceDetail({...accepted,reviews:{
        average:accepted.reviews.average,
        total:accepted.reviews.total,
        items:page.reviews.items,
        next_cursor:page.reviews.next_cursor,
      }});
      setReviewHistory(history=>[...history,{page:current.reviews,requestId:currentRequestId}]);
      setReviewRequestId(result.requestId);
      setReviewPageState("idle");
    }).catch(cause=>{
      if(!mounted.current||activeProductId.current!==productId||reviewRequest.current!==request)return;
      setReviewPageState("error");
      setReviewPageError(failureDetails(cause,"PUBLIC_PRODUCT_DETAIL_REVIEW_READ_FAILED","商品评价续页暂时无法加载"));
    });
  },[currentDetail,productId,replaceDetail,reviewHistory,reviewPageState,reviewRequestId]);

  const showPreviousReviews=useCallback(()=>{
    const previous=reviewHistory.at(-1);
    const current=detailRef.current;
    if(!previous||!current||current.product.id!==productId||reviewPageState==="loading")return;
    reviewRequest.current+=1;
    replaceDetail({...current,reviews:previous.page});
    setReviewRequestId(previous.requestId);
    setReviewHistory(history=>history.slice(0,-1));
    setReviewPageState("idle");
    setReviewPageError(null);
  },[productId,replaceDetail,reviewHistory,reviewPageState]);

  return{
    currentDetail,loadState,loadError,retry,detailRequestId,
    variantPageState,variantPageError,variantRequestId,variantPageNumber:variantHistory.length+1,
    variantHasPrevious:variantHistory.length>0,variantHasNext:Boolean(currentDetail?.variants.next_cursor),
    loadNextVariants,showPreviousVariants,
    reviewPageState,reviewPageError,reviewRequestId,reviewPageNumber:reviewHistory.length+1,
    reviewHasPrevious:reviewHistory.length>0,reviewHasNext:Boolean(currentDetail?.reviews.next_cursor),
    loadNextReviews,showPreviousReviews,
  } as const;
}
