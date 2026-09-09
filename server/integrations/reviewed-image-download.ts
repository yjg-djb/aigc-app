import { createHash } from "node:crypto";
import { AI_PRIVATE_RESULT_MAX_BYTES,type PrivateResultDescriptor } from "../context/ai-private-result.ts";
import { displayResultError } from "../context/display-agent-result.ts";

/** Caller checks the authorized origin. No credentials, redirects or unbounded bodies. */
export async function downloadReviewedImage(url:string,descriptor:PrivateResultDescriptor,signal:AbortSignal,fetcher:typeof fetch):Promise<Uint8Array>{
 signal.throwIfAborted();const controller=new AbortController();let reader:ReadableStreamDefaultReader<Uint8Array>|undefined;
 let rejectStop!:(reason:unknown)=>void;
 const stopped=new Promise<never>((_resolve,reject)=>{rejectStop=reject;});
 const stop=(reason:unknown)=>{controller.abort(reason);rejectStop(reason);if(reader)void reader.cancel().catch(()=>undefined);};
 const onAbort=()=>stop(signal.reason);signal.addEventListener("abort",onAbort,{once:true});
 const timer=setTimeout(()=>stop(displayResultError("AI_DISPLAY_ARTIFACT_TIMEOUT",504)),15000);
 const downloading=(async()=>{
  const response=await fetcher(url,{signal:controller.signal,redirect:"error",credentials:"omit",cache:"no-store",headers:{Accept:descriptor.contentType}});
  if(controller.signal.aborted){void response.body?.cancel().catch(()=>undefined);controller.signal.throwIfAborted();}
  try{
   if(response.status!==200||response.redirected||response.headers.get("content-type")?.split(";")[0]?.trim()!==descriptor.contentType||!response.body)throw displayResultError();
   const length=response.headers.get("content-length");if(length!==null&&(!/^\d+$/u.test(length)||Number(length)!==descriptor.byteLength))throw displayResultError();
   reader=response.body.getReader();const chunks:Uint8Array[]=[];let bytes=0,count=0;
   while(true){
    controller.signal.throwIfAborted();const item=await reader.read();controller.signal.throwIfAborted();if(item.done)break;
    bytes+=item.value.byteLength;if(bytes>descriptor.byteLength||bytes>AI_PRIVATE_RESULT_MAX_BYTES||++count>4096)throw displayResultError();chunks.push(item.value);
   }
   const result=Buffer.concat(chunks,bytes);
   const signature=descriptor.contentType==="image/png"?result.subarray(0,8).equals(Buffer.from([137,80,78,71,13,10,26,10])):
    descriptor.contentType==="image/jpeg"?result.subarray(0,3).equals(Buffer.from([255,216,255])):result.subarray(0,4).toString()==="RIFF"&&result.subarray(8,12).toString()==="WEBP";
   if(!signature||bytes!==descriptor.byteLength||createHash("sha256").update(result).digest("hex")!==descriptor.sha256)throw displayResultError();return result;
  }catch(error){if(reader)void reader.cancel().catch(()=>undefined);else void response.body?.cancel().catch(()=>undefined);throw error;}
  finally{reader?.releaseLock();reader=undefined;}
 })();
 try{return await Promise.race([downloading,stopped]);}finally{clearTimeout(timer);signal.removeEventListener("abort",onAbort);}
}
