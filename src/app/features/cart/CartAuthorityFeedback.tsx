import { PublicReadFailureDetails } from "../../components/PublicReadFailureDetails";
import type { CartMutationStatus,CartReadStatus } from "./useCart";

const OPERATION_LABEL={add:"加入购物车",remove:"移出购物车",quantity:"修改购物车数量"} as const;

export function CartAuthorityFeedback({mutation,readStatus,onRetryMutation,onRetryRead}:{
  readonly mutation:CartMutationStatus|null;
  readonly readStatus:CartReadStatus;
  readonly onRetryMutation:()=>void;
  readonly onRetryRead:()=>void;
}){
  if(mutation?.status==="busy")return <div role="status" aria-live="polite" aria-atomic="true" className="rounded-xl bg-slate-950/94 px-3 py-2 text-[11px] font-bold text-white shadow-lg backdrop-blur-xl">正在提交“{OPERATION_LABEL[mutation.operation]}”并读取服务端权威状态…</div>;
  if(mutation?.status==="failed"&&mutation.failure)return <div role="alert" className="space-y-2 rounded-xl bg-rose-50/98 p-3 text-[11px] text-rose-900 shadow-lg"><p className="font-extrabold">“{OPERATION_LABEL[mutation.operation]}”尚未获得权威确认，本地购物车未改变。</p><PublicReadFailureDetails failure={mutation.failure}/><button type="button" onClick={onRetryMutation} className="min-h-11 rounded-full bg-rose-900 px-4 font-extrabold text-white transition-transform active:scale-[0.98]">使用同一幂等意图重试</button></div>;
  if(readStatus.failure)return <div role="alert" className="space-y-2 rounded-xl bg-rose-50/98 p-3 text-[11px] text-rose-900 shadow-lg"><p className="font-extrabold">账号购物车未获得服务端权威读取。</p><PublicReadFailureDetails failure={readStatus.failure}/><button type="button" onClick={onRetryRead} className="min-h-11 rounded-full bg-rose-900 px-4 font-extrabold text-white transition-transform active:scale-[0.98]">重新读取购物车</button></div>;
  if(readStatus.busy)return <div role="status" aria-live="polite" aria-atomic="true" className="rounded-xl bg-slate-950/94 px-3 py-2 text-[11px] font-bold text-white shadow-lg backdrop-blur-xl">正在读取账号购物车权威状态…</div>;
  if(mutation?.status==="succeeded"&&mutation.receipt&&mutation.authorityRequestId)return <details className="rounded-xl bg-white/98 p-3 text-[10px] text-slate-700 shadow-lg backdrop-blur-xl"><summary className="min-h-11 cursor-pointer content-center font-extrabold">“{OPERATION_LABEL[mutation.operation]}”已获服务端权威确认</summary><div className="mt-2 space-y-1.5"><p className="break-all font-mono">写入 Request ID：{mutation.receipt.requestId}</p><p className="break-all font-mono">权威读取 Request ID：{mutation.authorityRequestId}</p><p>幂等回放：{mutation.receipt.replayed?"是":"否"}</p></div></details>;
  return null;
}
