export function ProductDetailRequestEvidence({label,requestId}:{readonly label:string;readonly requestId:string}){
  return(
    <p className="text-[10px] font-semibold leading-relaxed text-slate-500" aria-label={`${label} GET Request ID ${requestId}`}>
      <span>{label} GET Request ID：</span>
      <span className="font-mono [overflow-wrap:anywhere]">{requestId}</span>
    </p>
  );
}
