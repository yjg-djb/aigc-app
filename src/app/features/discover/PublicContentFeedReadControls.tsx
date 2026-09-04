import { PublicReadEvidenceList } from "../../components/PublicReadEvidenceList";
import { PublicReadFailureDetails } from "../../components/PublicReadFailureDetails";
import type { PublicReadEvidence,PublicReadFailure } from "../public-read/presentation";

export function PublicContentFeedReadControls({
  capped,evidence,failure,loading,nextCursor,onLoadMore,onReload,pageBusy,pageFailure,
}:{
  readonly capped:boolean;
  readonly evidence:readonly PublicReadEvidence<"optional","public-content-feed">[];
  readonly failure:PublicReadFailure|null;
  readonly loading:boolean;
  readonly nextCursor:string|null;
  readonly onLoadMore:()=>void;
  readonly onReload:()=>void;
  readonly pageBusy:boolean;
  readonly pageFailure:PublicReadFailure|null;
}){
  if(loading)return <div className="pointer-events-none absolute left-5 right-5 top-[88px] z-30 rounded-xl bg-black/55 px-3 py-2 text-[11px] font-bold text-white backdrop-blur-xl" aria-live="polite">正在读取真实内容流…</div>;
  if(failure)return <div className="pointer-events-auto absolute left-5 right-5 top-[88px] z-30 space-y-2 rounded-xl bg-white/96 p-3 text-[11px] text-slate-700 shadow-lg" role="alert"><PublicReadFailureDetails failure={failure}/><button type="button" onClick={onReload} className="min-h-11 rounded-full bg-slate-950 px-4 font-extrabold text-white">重试内容流首屏</button></div>;
  if(!evidence.length)return null;
  return <details className="pointer-events-auto absolute left-5 right-5 top-[88px] z-30 rounded-xl bg-white/92 px-3 text-[10px] font-semibold text-slate-600 shadow-sm backdrop-blur-xl">
    <summary className="flex min-h-11 cursor-pointer items-center justify-between gap-2 py-2 font-extrabold"><span>真实内容 GET 证据 · {evidence.length} 页</span><span>{nextCursor?"可继续":"已到末页"}</span></summary>
    <div className="space-y-2 border-t border-slate-200 py-2">
      <PublicReadEvidenceList evidence={evidence} label="可选登录内容流展示"/>
      {pageFailure&&<div className="space-y-2 rounded-xl bg-rose-50 p-3 text-rose-800" role="alert"><PublicReadFailureDetails failure={pageFailure}/><button type="button" onClick={onLoadMore} disabled={pageBusy} className="min-h-11 rounded-full bg-rose-900 px-4 font-extrabold text-white disabled:opacity-50">重试当前续页</button></div>}
      {!pageFailure&&nextCursor&&<button type="button" onClick={onLoadMore} disabled={pageBusy} aria-busy={pageBusy} className="min-h-11 w-full rounded-full bg-slate-950 px-4 font-extrabold text-white disabled:opacity-50">{pageBusy?"正在读取下一页…":"加载更多真实内容"}</button>}
      {capped&&<p className="rounded-lg bg-amber-50 p-2 text-amber-900" role="status">已达到本页 100 条保留上限，请调整筛选后继续。</p>}
    </div>
  </details>;
}
