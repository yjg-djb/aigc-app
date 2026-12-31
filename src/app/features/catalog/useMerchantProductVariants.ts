import { useCallback,useEffect,useRef,useState } from "react";

import {
  createMerchantProductVariant,
  deleteMerchantProductVariant,
  generateMerchantProductVariants,
  listMerchantProductVariants,
  updateMerchantProductVariant,
} from "./api";
import type { ProductVariant,ProductVariantGenerationInput,ProductVariantGenerationResult,ProductVariantInput } from "./types";
import { useMutationIntent } from "./useMutationIntent";

function message(error:unknown,fallback:string):string{return error instanceof Error?error.message:fallback;}

export function useMerchantProductVariants(productId:string,onChanged:()=>Promise<void>){
  const [items,setItems]=useState<ProductVariant[]>([]);
  const [loading,setLoading]=useState(true);
  const [loadingMore,setLoadingMore]=useState(false);
  const [error,setError]=useState("");
  const [continuationError,setContinuationError]=useState("");
  const [nextCursor,setNextCursor]=useState<string|null>(null);
  const [hasMore,setHasMore]=useState(false);
  const [busy,setBusy]=useState(false);
  const [notice,setNotice]=useState<{kind:"status"|"alert";text:string}|null>(null);
  const requestRevision=useRef(0),actionRevision=useRef(0),readFailure=useRef(""),busyRef=useRef(false);
  const {keyFor,clear}=useMutationIntent();

  const load=useCallback(async({cursor=null,append=false}:{cursor?:string|null;append?:boolean}={})=>{
    const revision=++requestRevision.current;readFailure.current="";
    if(append)setLoadingMore(true);else setLoading(true);
    if(append)setContinuationError("");else{setError("");setContinuationError("");}
    try{
      const page=await listMerchantProductVariants(productId,{cursor:cursor||undefined,limit:20});
      if(revision!==requestRevision.current)return false;
      setItems(current=>append?[...new Map([...current,...page.items].map(item=>[item.id,item])).values()]:page.items);
      setNextCursor(page.next_cursor);setHasMore(page.has_more);return true;
    }catch(caught){
      if(revision!==requestRevision.current)return false;const text=message(caught,"无法读取商品规格");readFailure.current=text;
      if(append)setContinuationError(text);else{setItems([]);setNextCursor(null);setHasMore(false);setError(text);}return false;
    }finally{if(revision===requestRevision.current){if(append)setLoadingMore(false);else setLoading(false);}}
  },[productId]);

  useEffect(()=>{let active=true;queueMicrotask(()=>{if(active)void load();});return()=>{active=false;requestRevision.current+=1;actionRevision.current+=1;};},[load]);

  const execute=useCallback(async<T,>(signature:string,write:(key:string)=>Promise<T>,success:(result:T)=>string):Promise<boolean>=>{
    if(busyRef.current)return false;busyRef.current=true;const revision=actionRevision.current,key=keyFor(signature);setBusy(true);setNotice(null);
    try{
      const result=await write(key);
      if(revision!==actionRevision.current)return false;
      if(!await load())throw new Error(`规格写入回执已确认，但权威规格列表重读失败；请保持同一操作重试${readFailure.current?`：${readFailure.current}`:""}`);
      await onChanged();if(revision!==actionRevision.current)return false;
      clear(signature);setNotice({kind:"status",text:success(result)});return true;
    }catch(caught){
      if(revision!==actionRevision.current)return false;const text=message(caught,"规格操作失败，请稍后重试");
      await load();if(revision===actionRevision.current)setNotice({kind:"alert",text});return false;
    }finally{busyRef.current=false;if(revision===actionRevision.current)setBusy(false);}
  },[clear,keyFor,load,onChanged]);

  const create=useCallback((input:ProductVariantInput)=>{
    const signature=JSON.stringify({operation:"create",productId,input});
    return execute(signature,key=>createMerchantProductVariant(productId,input,key),result=>result.review_status==="pending_review"?"新规格已提交平台审核，审核通过后自动生效上架，期间原在售商品与规格不受影响":"新规格已添加，权威列表已更新");
  },[execute,productId]);
  const update=useCallback((variant:ProductVariant,input:ProductVariantInput)=>{
    if(!variant.updated_at){setNotice({kind:"alert",text:"规格版本缺失，请刷新列表后重试"});return Promise.resolve(false);}
    const signature=JSON.stringify({operation:"update",productId,variantId:variant.id,expectedUpdatedAt:variant.updated_at,input});
    return execute(signature,key=>updateMerchantProductVariant(productId,variant.id,input,variant.updated_at!,key),()=>"规格与库存已更新，权威列表已确认");
  },[execute,productId]);
  const remove=useCallback((variant:ProductVariant)=>{
    if(!variant.updated_at){setNotice({kind:"alert",text:"规格版本缺失，请刷新列表后重试"});return Promise.resolve(false);}
    const signature=JSON.stringify({operation:"delete",productId,variantId:variant.id,expectedUpdatedAt:variant.updated_at});
    return execute(signature,key=>deleteMerchantProductVariant(productId,variant.id,variant.updated_at!,key),()=>"规格已删除，权威列表已确认");
  },[execute,productId]);
  const generate=useCallback((input:ProductVariantGenerationInput)=>{
    const signature=JSON.stringify({operation:"generate",productId,input});
    return execute<ProductVariantGenerationResult>(signature,key=>generateMerchantProductVariants(productId,input,key),result=>result.review_status==="pending_review"?`已提交 ${result.items.length} 个新规格组合进入平台审核${result.skipped?`，跳过 ${result.skipped} 个已有组合`:""}；审核通过后自动生效上架`:`已生成 ${result.items.length} 个规格组合${result.skipped?`，跳过 ${result.skipped} 个已有组合`:""}；权威列表已更新`);
  },[execute,productId]);

  const batchUpdateImages=useCallback(async(targets:readonly ProductVariant[],imageUrl:string|null,groupLabel:string):Promise<boolean>=>{
    if(busyRef.current)return false;
    const cleanUrl=imageUrl?.trim()||null;
    const pending=targets.filter(item=>(item.image_url||null)!==cleanUrl);
    if(!pending.length){setNotice({kind:"status",text:`「${groupLabel}」内全部规格已使用该实拍图，无需重复更新`});return true;}
    if(pending.some(item=>!item.updated_at)){setNotice({kind:"alert",text:"部分规格版本缺失，请刷新列表后重试"});return false;}
    busyRef.current=true;const revision=actionRevision.current;setBusy(true);setNotice(null);
    let updated=0;
    try{
      for(const variant of pending){
        const payload:ProductVariantInput={
          name:variant.name,
          sku:variant.sku||null,
          barcode:variant.barcode||null,
          image_url:cleanUrl,
          price:Number(variant.price),
          stock:Number(variant.stock),
          low_stock_threshold:Number(variant.low_stock_threshold??5),
          weight_grams:variant.weight_grams??null,
          attributes:variant.attributes||{},
          manufacturing_spec:variant.manufacturing_spec||{},
        };
        const signature=JSON.stringify({operation:"batch-image",productId,variantId:variant.id,expectedUpdatedAt:variant.updated_at,imageUrl:cleanUrl});
        const key=keyFor(signature);
        await updateMerchantProductVariant(productId,variant.id,payload,variant.updated_at!,key);
        clear(signature);
        updated+=1;
      }
      if(revision!==actionRevision.current)return false;
      if(!await load())throw new Error(`已同步 ${updated} 个规格图片，但权威规格列表重读失败；请刷新后核对${readFailure.current?`：${readFailure.current}`:""}`);
      await onChanged();if(revision!==actionRevision.current)return false;
      setNotice({kind:"status",text:cleanUrl?`已将实拍图同步到「${groupLabel}」的 ${updated} 个规格，权威列表已确认`:`已清除「${groupLabel}」的 ${updated} 个规格实拍图`});
      return true;
    }catch(caught){
      if(revision!==actionRevision.current)return false;
      const text=message(caught,"批量同步规格图失败，请稍后重试");
      await load();
      if(revision===actionRevision.current)setNotice({kind:"alert",text:updated>0?`已更新 ${updated}/${pending.length} 个规格，其余失败：${text}`:text});
      return false;
    }finally{busyRef.current=false;if(revision===actionRevision.current)setBusy(false);}
  },[clear,keyFor,load,onChanged,productId]);

  const batchUpdatePriceOrStock=useCallback(async(targets:readonly ProductVariant[],patch:{price?:number;stock?:number},label:string):Promise<boolean>=>{
    if(busyRef.current)return false;
    const pending=targets.filter(item=>(patch.price!==undefined&&Number(item.price)!==patch.price)||(patch.stock!==undefined&&Number(item.stock)!==patch.stock));
    if(!pending.length){setNotice({kind:"status",text:`当前已加载规格已全部符合「${label}」，无需重复更新`});return true;}
    if(pending.some(item=>!item.updated_at)){setNotice({kind:"alert",text:"部分规格版本缺失，请刷新列表后重试"});return false;}
    busyRef.current=true;const revision=actionRevision.current;setBusy(true);setNotice(null);
    let updated=0;
    try{
      for(const variant of pending){
        const payload:ProductVariantInput={
          name:variant.name,
          sku:variant.sku||null,
          barcode:variant.barcode||null,
          image_url:variant.image_url||null,
          price:patch.price!==undefined?patch.price:Number(variant.price),
          stock:patch.stock!==undefined?patch.stock:Number(variant.stock),
          low_stock_threshold:Number(variant.low_stock_threshold??5),
          weight_grams:variant.weight_grams??null,
          attributes:variant.attributes||{},
          manufacturing_spec:variant.manufacturing_spec||{},
        };
        const signature=JSON.stringify({operation:"batch-values",productId,variantId:variant.id,expectedUpdatedAt:variant.updated_at,patch});
        const key=keyFor(signature);
        await updateMerchantProductVariant(productId,variant.id,payload,variant.updated_at!,key);
        clear(signature);
        updated+=1;
      }
      if(revision!==actionRevision.current)return false;
      if(!await load())throw new Error(`已更新 ${updated} 个规格，但权威规格列表重读失败；请刷新后核对${readFailure.current?`：${readFailure.current}`:""}`);
      await onChanged();if(revision!==actionRevision.current)return false;
      setNotice({kind:"status",text:`已将「${label}」应用到 ${updated} 个规格，权威列表已确认`});
      return true;
    }catch(caught){
      if(revision!==actionRevision.current)return false;
      const text=message(caught,"批量更新规格失败，请稍后重试");
      await load();
      if(revision===actionRevision.current)setNotice({kind:"alert",text:updated>0?`已更新 ${updated}/${pending.length} 个规格，其余失败：${text}`:text});
      return false;
    }finally{busyRef.current=false;if(revision===actionRevision.current)setBusy(false);}
  },[clear,keyFor,load,onChanged,productId]);

  return{
    items,loading,loadingMore,error,continuationError,nextCursor,hasMore,busy,notice,
    reload:()=>load(),loadMore:()=>nextCursor&&!loadingMore?load({cursor:nextCursor,append:true}):Promise.resolve(false),
    create,update,remove,generate,batchUpdateImages,batchUpdatePriceOrStock,clearNotice:()=>setNotice(null),reportError:(text:string)=>setNotice({kind:"alert",text}),
  };
}
