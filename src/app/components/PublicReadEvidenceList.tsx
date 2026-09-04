import type { PublicReadEvidence } from "../features/public-read/presentation";

export function PublicReadEvidenceList({
  evidence,
  label,
}:{
  readonly evidence:readonly PublicReadEvidence[];
  readonly label:string;
}){
  if(evidence.length===0)return null;
  return(
    <details className="rounded-xl bg-slate-50 px-3 text-[10px] font-semibold leading-relaxed text-slate-500 ring-1 ring-slate-200">
      <summary className="flex min-h-11 cursor-pointer items-center py-2 font-bold text-slate-600">
        {label} GET 读取证据 · {evidence.length} 页
      </summary>
      <ol className="space-y-1 border-t border-slate-200 py-2">
        {evidence.map((item,index)=><li key={`${item.requestId}:${index}`} aria-label={`${label}第 ${index+1} 页 GET Request ID ${item.requestId}`}>
          第 {index+1} 页 Request ID：<span className="font-mono [overflow-wrap:anywhere]">{item.requestId}</span>
        </li>)}
      </ol>
    </details>
  );
}
