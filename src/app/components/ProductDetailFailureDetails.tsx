import type { ProductDetailFailure } from "../features/catalog/useProductCommerceDetail";

export function ProductDetailFailureDetails({failure}:{readonly failure:ProductDetailFailure}){
  return(
    <div className="space-y-1 text-[10px] font-semibold leading-relaxed text-rose-700">
      <p>{failure.message}</p>
      <p>错误码：<span className="font-mono [overflow-wrap:anywhere]">{failure.code}</span></p>
      {failure.traceId&&<p>Trace ID：<span className="font-mono [overflow-wrap:anywhere]">{failure.traceId}</span></p>}
    </div>
  );
}
