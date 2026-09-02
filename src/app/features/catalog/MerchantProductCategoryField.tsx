import { useEffect,useMemo } from "react";

import { useProductCategories } from "./useProductCategories";

export function MerchantProductCategoryField({categoryId,categoryName,disabled=false,onChange,onAuthorityChange}:{categoryId:string|null;categoryName:string;disabled?:boolean;onChange:(selection:{categoryId:string;categoryName:string})=>void;onAuthorityChange:(ready:boolean)=>void}){
  const categories=useProductCategories(),selected=useMemo(()=>categories.items.find(item=>item.id===categoryId)||null,[categories.items,categoryId]);
  useEffect(()=>onAuthorityChange(Boolean(selected)),[onAuthorityChange,selected]);
  if(categories.loading)return <div role="status" aria-live="polite" className="col-span-2 flex min-h-11 items-center rounded-[14px] bg-slate-50 px-3 text-[11px] font-bold text-slate-500">正在读取平台商品分类</div>;
  if(categories.error)return <div role="alert" className="col-span-2 rounded-[14px] bg-rose-50 p-3 text-[11px] font-bold text-rose-700"><p>{categories.error}</p><button type="button" onClick={()=>void categories.retry()} className="mt-2 h-11 rounded-[13px] bg-white px-4 font-extrabold ring-1 ring-rose-200">重试读取商品分类</button></div>;
  return <div className="col-span-2 space-y-2">
    <label htmlFor="merchant-product-category" className="block text-[11px] font-extrabold text-slate-700">平台商品分类 *</label>
    <select id="merchant-product-category" value={categoryId||""} disabled={disabled} aria-describedby="merchant-product-category-status" onChange={event=>{const category=categories.items.find(item=>item.id===event.target.value);if(category)onChange({categoryId:category.id,categoryName:category.name});}} className="h-11 w-full rounded-[14px] bg-slate-50 px-3 text-[13px] outline-none ring-1 ring-slate-200 disabled:opacity-50">
      <option value="">请选择平台分类</option>
      {categoryId&&!selected&&<option value={categoryId} disabled>{categoryName||"原分类"}（待重新核对）</option>}
      {categories.items.map(category=><option key={category.id} value={category.id}>{category.name}</option>)}
    </select>
    {categoryId&&!selected&&<p role="alert" className="rounded-[12px] bg-amber-50 px-3 py-2 text-[10px] font-bold text-amber-700">当前绑定尚未出现在已加载分类中。请继续加载或重新选择，核对前不能提交审核。</p>}
    {categories.continuationError?<div role="alert" className="rounded-[12px] bg-rose-50 px-3 py-2 text-[10px] font-bold text-rose-700"><p>{categories.continuationError}</p><button type="button" onClick={()=>void categories.loadMore()} className="mt-2 h-11 rounded-[12px] bg-white px-4 font-extrabold ring-1 ring-rose-200">重试加载更多分类</button></div>:categories.hasMore&&<button type="button" disabled={categories.loadingMore} onClick={()=>void categories.loadMore()} className="h-11 w-full rounded-[13px] bg-white text-[11px] font-extrabold text-slate-700 ring-1 ring-slate-200 disabled:opacity-50">{categories.loadingMore?"正在加载更多分类...":"加载更多平台分类"}</button>}
    <p id="merchant-product-category-status" role="status" aria-live="polite" aria-atomic="true" className="text-[10px] font-bold text-slate-400">{categories.loadingMore?"正在加载下一页平台分类":categories.hasMore?`已加载 ${categories.items.length} 个平台分类，可继续加载`:`已加载全部 ${categories.items.length} 个平台分类`}</p>
  </div>;
}
