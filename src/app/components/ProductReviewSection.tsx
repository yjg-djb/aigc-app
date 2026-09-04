import { LoaderCircle,MessageSquare,Star } from "lucide-react";
import type { ProductDetailFailure,ProductDetailLoadState,ProductDetailPageState } from "../features/catalog/useProductCommerceDetail";
import { ProductDetailFailureDetails } from "./ProductDetailFailureDetails";
import { ProductDetailRequestEvidence } from "./ProductDetailRequestEvidence";

export type DisplayProductReview={
  readonly id:string;
  readonly name:string;
  readonly score:number;
  readonly text:string;
  readonly date:string;
};

type ProductReviewSectionProps={
  readonly remote:boolean;
  readonly loadState:ProductDetailLoadState;
  readonly reviews:readonly DisplayProductReview[];
  readonly rating:number;
  readonly total:number;
  readonly pageState:ProductDetailPageState;
  readonly pageError:ProductDetailFailure|null;
  readonly requestId:string|null;
  readonly pageNumber:number;
  readonly hasPrevious:boolean;
  readonly hasNext:boolean;
  readonly onPrevious:()=>void;
  readonly onNext:()=>void;
};

export function ProductReviewSection({
  remote,loadState,reviews,rating,total,pageState,pageError,requestId,pageNumber,
  hasPrevious,hasNext,onPrevious,onNext,
}:ProductReviewSectionProps){
  const paginated=remote&&(hasPrevious||hasNext||pageState==="error");
  return(
    <section aria-labelledby="product-review-heading">
      <div className="mb-3 flex items-center justify-between">
        <div className="flex items-center gap-1.5"><MessageSquare size={13} className="text-blue-500" aria-hidden="true"/><h2 id="product-review-heading" className="text-[14px] font-bold">用户评价</h2></div>
        <div className="flex items-center gap-1.5" role="img" aria-label={`综合评分 ${rating} 分，共 ${total} 条评价`}>
          <div className="flex gap-0.5" aria-hidden="true">{Array.from({length:5}).map((_,index)=><Star key={index} size={10} fill={index<Math.floor(rating)?"#F59E0B":"#E5E7EB"} className={index<Math.floor(rating)?"text-amber-400":"text-gray-200"} aria-hidden="true"/>)}</div>
          <span className="text-[12px] font-bold">{rating}</span>
        </div>
      </div>
      {remote&&requestId&&<div className="mb-3 rounded-xl bg-slate-50 px-3 py-2"><ProductDetailRequestEvidence label="匿名评价页展示" requestId={requestId}/></div>}
      <div className="space-y-3" aria-busy={loadState==="loading"||pageState==="loading"}>
        {reviews.map(review=>(
          <article key={review.id} className="rounded-2xl border border-border bg-card p-3.5 shadow-sm">
            <div className="mb-2 flex items-center justify-between"><span className="text-[13px] font-semibold">{review.name}</span><div className="flex gap-0.5" aria-label={`${review.score} 星评价`}>{Array.from({length:review.score}).map((_,index)=><Star key={index} size={10} fill="#F59E0B" className="text-amber-400" aria-hidden="true"/>)}</div></div>
            <p className="text-[12px] leading-relaxed text-muted-foreground">{review.text}</p>
            <p className="mt-2 text-[10px] text-muted-foreground">{review.date}</p>
          </article>
        ))}
        {remote&&loadState==="loading"&&<div role="status" aria-live="polite" className="flex items-center justify-center gap-2 rounded-2xl border border-border bg-card p-4 text-[11px] font-bold text-slate-500"><LoaderCircle size={13} className="animate-spin motion-reduce:animate-none" aria-hidden="true"/>正在核验真实评价</div>}
        {loadState==="ready"&&reviews.length===0&&<div className="rounded-2xl border border-dashed border-slate-200 bg-slate-50 p-4 text-center text-[11px] font-bold text-slate-500">暂无已核验评价，评价数据不会使用虚构内容填充。</div>}
        {paginated&&(
          <div className="rounded-xl bg-slate-50 p-3" role={pageState==="error"?"alert":"status"} aria-live={pageState==="error"?"assertive":"polite"}>
            {pageState==="error"&&pageError
              ?<ProductDetailFailureDetails failure={pageError}/>
              :<p className="text-[10px] font-semibold text-slate-500">第 {pageNumber} 页 · 本页 {reviews.length} 条 / 共 {total} 条真实评价</p>}
            <div className="mt-2 grid grid-cols-2 gap-2">
              <button type="button" onClick={onPrevious} disabled={!hasPrevious||pageState==="loading"} aria-label="返回上一页商品评价" className="min-h-11 cursor-pointer rounded-xl border border-slate-200 bg-white px-3 text-[11px] font-extrabold text-slate-700 active:opacity-80 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-slate-500 focus-visible:ring-offset-2 disabled:cursor-not-allowed disabled:opacity-40">上一页评价</button>
              <button type="button" onClick={onNext} disabled={!hasNext||pageState==="loading"} aria-label={pageState==="error"?"重试当前商品评价页":"读取下一页商品评价"} className="flex min-h-11 cursor-pointer items-center justify-center gap-2 rounded-xl bg-slate-950 px-3 text-[11px] font-extrabold text-white active:opacity-80 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-slate-500 focus-visible:ring-offset-2 disabled:cursor-not-allowed disabled:opacity-50">
                {pageState==="loading"&&<LoaderCircle size={12} className="animate-spin motion-reduce:animate-none" aria-hidden="true"/>}
                {pageState==="error"?"重试当前评价页":pageState==="loading"?"正在读取…":"下一页评价"}
              </button>
            </div>
          </div>
        )}
      </div>
    </section>
  );
}
