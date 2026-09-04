import { PublicReadFailureDetails } from "../../components/PublicReadFailureDetails";
import type { AddressMutationStatus,AddressReadStatus } from "./useAddresses";

export function AddressAuthorityStatus({readStatus,mutation,onRetryRead}:{readonly readStatus:AddressReadStatus;readonly mutation:AddressMutationStatus|null;readonly onRetryRead:()=>void}){
  if(mutation?.status==="failed"&&mutation.failure)return <div role="alert" className="mb-3 space-y-2 rounded-xl bg-rose-50 p-3 text-[11px] text-rose-900"><p className="font-extrabold">地址尚未获得权威确认，表单与结算地址均未改变。</p><PublicReadFailureDetails failure={mutation.failure}/><p className="font-bold">请保持当前表单内容，再次点击“使用同一意图重试”。</p></div>;
  if(readStatus.failure)return <div role="alert" className="mb-3 space-y-2 rounded-xl bg-rose-50 p-3 text-[11px] text-rose-900"><p className="font-extrabold">账号地址未获得服务端权威读取，不能据此判断地址为空。</p><PublicReadFailureDetails failure={readStatus.failure}/><button type="button" onClick={onRetryRead} className="min-h-11 rounded-full bg-rose-900 px-4 font-extrabold text-white transition-transform active:scale-[0.98]">重新读取收货地址</button></div>;
  if(mutation?.status==="busy")return <div role="status" aria-live="polite" aria-atomic="true" className="mb-3 rounded-xl bg-slate-950 px-3 py-2 text-[11px] font-bold text-white">正在提交地址并读取服务端权威状态…</div>;
  if(readStatus.busy)return <div role="status" aria-live="polite" aria-atomic="true" className="mb-3 rounded-xl bg-slate-100 px-3 py-2 text-[11px] font-bold text-slate-600">正在读取账号收货地址…</div>;
  if(mutation?.status==="succeeded"&&mutation.receipt&&mutation.authorityRequestId)return <details className="mb-3 rounded-xl bg-slate-50 p-3 text-[10px] text-slate-700"><summary className="min-h-11 cursor-pointer content-center font-extrabold">地址已获服务端权威确认</summary><div className="mt-2 space-y-1.5"><p className="break-all font-mono">写入 Request ID：{mutation.receipt.requestId}</p><p className="break-all font-mono">权威 GET Request ID：{mutation.authorityRequestId}</p><p>幂等回放：{mutation.receipt.replayed?"是":"否"}</p></div></details>;
  return null;
}
