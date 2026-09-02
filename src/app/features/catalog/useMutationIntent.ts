import { useCallback,useRef } from "react";

export function useMutationIntent(){
  const intent=useRef<{signature:string;key:string}|null>(null);
  const keyFor=useCallback((signature:string)=>{
    if(intent.current?.signature!==signature)intent.current={signature,key:crypto.randomUUID()};
    return intent.current.key;
  },[]);
  const clear=useCallback((signature:string)=>{if(intent.current?.signature===signature)intent.current=null;},[]);
  return{keyFor,clear};
}
