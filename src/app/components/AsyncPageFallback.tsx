import { RefreshCw } from "lucide-react";

export function AsyncPageFallback({label="正在载入页面"}:{readonly label?:string}){
  return(
    <div role="status" aria-live="polite" className="flex h-full items-center justify-center bg-[#F7F8FB]">
      <div className="flex min-h-11 items-center gap-2 rounded-full bg-white px-4 py-2.5 text-[12px] font-extrabold text-slate-500 shadow-sm ring-1 ring-slate-100">
        <RefreshCw aria-hidden="true" size={14} className="animate-spin motion-reduce:animate-none text-teal-500"/> {label}
      </div>
    </div>
  );
}
