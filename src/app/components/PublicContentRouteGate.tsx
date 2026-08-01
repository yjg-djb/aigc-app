import { ChevronLeft,ImageOff,RefreshCw } from "lucide-react";
import type { PublicContentDetailReadStatus } from "../hooks/usePublicContentDetailReadModel";

export function PublicContentRouteGate({ onBack,onRetry,status }:{ onBack:()=>void;onRetry:()=>Promise<void>;status:Exclude<PublicContentDetailReadStatus,"idle"|"ready"> }) {
  const loading=status === "loading";
  const unavailable=status === "unavailable";
  return <div className="flex h-full flex-col bg-[#F7F8FB] px-5 pb-8 pt-11" aria-live="polite"><button type="button" onClick={onBack} className="flex h-11 w-11 items-center justify-center rounded-full bg-white text-slate-700 shadow-sm ring-1 ring-slate-200" aria-label="返回消息中心"><ChevronLeft size={20}/></button><div className="flex flex-1 flex-col items-center justify-center px-5 text-center"><div className="mb-5 flex h-16 w-16 items-center justify-center rounded-[22px] bg-white text-slate-700 shadow-sm ring-1 ring-slate-200">{loading?<RefreshCw size={26} className="animate-spin text-blue-600"/>:<ImageOff size={27}/>}</div><h1 className="text-[20px] font-extrabold text-slate-950">{loading?"正在读取互动作品":unavailable?"作品暂时无法读取":"作品已停止公开展示"}</h1><p className="mt-2 max-w-[280px] text-[13px] font-medium leading-6 text-slate-500">{loading?"正在恢复通知对应的公开作品。":unavailable?"请检查网络后重试；系统不会使用过期缓存替代。":"作品可能已删除、下架或被平台隐藏。"}</p>{!loading&&unavailable&&<button type="button" onClick={()=>void onRetry()} className="mt-6 min-h-11 rounded-full bg-slate-950 px-6 text-[13px] font-extrabold text-white">重新读取作品</button>}</div></div>;
}
