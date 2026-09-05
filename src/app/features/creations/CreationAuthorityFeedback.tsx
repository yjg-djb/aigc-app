import { PublicReadFailureDetails } from "../../components/PublicReadFailureDetails";
import type { CreationMutationStatus } from "./useCreations";

export function CreationAuthorityFeedback({status,onRetry}:{readonly status:CreationMutationStatus|null;readonly onRetry:()=>void}){
  if(!status)return null;
  if(status.status==="busy")return <div role="status" aria-live="polite" aria-atomic="true" className="rounded-xl bg-slate-950/94 px-3 py-2 text-[11px] font-bold text-white shadow-lg backdrop-blur-xl">正在保存草稿并读取服务端权威作品…</div>;
  if(status.status==="failed"&&status.failure)return <div role="alert" className="space-y-2 rounded-xl bg-rose-50/98 p-3 text-[11px] text-rose-900 shadow-lg"><p className="font-extrabold">草稿尚未获得权威确认，本地作品列表未改变。</p><PublicReadFailureDetails failure={status.failure}/><button type="button" onClick={onRetry} className="min-h-11 rounded-full bg-rose-900 px-4 font-extrabold text-white transition-transform active:scale-[0.98]">使用同一草稿幂等意图重试</button></div>;
  if(status.status==="succeeded"&&status.receipt&&status.authorityRequestId)return <details className="rounded-xl bg-white/98 p-3 text-[10px] text-slate-700 shadow-lg backdrop-blur-xl"><summary className="min-h-11 cursor-pointer content-center font-extrabold">草稿已获服务端权威确认</summary><div className="mt-2 space-y-1.5"><p className="break-all font-mono">写入 Request ID：{status.receipt.requestId}</p><p className="break-all font-mono">权威 GET Request ID：{status.authorityRequestId}</p><p>幂等回放：{status.receipt.replayed?"是":"否"}</p></div></details>;
  return null;
}
