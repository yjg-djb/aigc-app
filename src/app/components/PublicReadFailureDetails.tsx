import type { PublicReadFailure } from "../features/public-read/presentation";

export function PublicReadFailureDetails({failure}:{readonly failure:PublicReadFailure}){
  return(
    <div className="space-y-1 leading-relaxed">
      <p>{failure.message}</p>
      <p>错误码：<span className="font-mono [overflow-wrap:anywhere]">{failure.code}</span></p>
      {failure.traceId&&<p>Trace ID：<span className="font-mono [overflow-wrap:anywhere]">{failure.traceId}</span></p>}
    </div>
  );
}
