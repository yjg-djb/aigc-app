import { createHash } from "node:crypto";
import { captureAgentPrivateBinding,type AgentPrivateArtifactPort } from "../context/creative-agent-private-result.ts";
import { requireAgentScope } from "../context/creative-agent-submission.ts";
import { requireJsonTree } from "../context/creative-agent-task.ts";
import { AI_PRIVATE_RESULT_MAX_BYTES,privateResultError,privateResultId,validatePrivateResult } from "../context/ai-private-result.ts";

const invalid=()=>privateResultError("AI_AGENT_ARTIFACT_BINDING_INVALID",502);
function object(value:unknown):Record<string,unknown>{if(!value||typeof value!=="object"||Array.isArray(value))throw invalid();return value as Record<string,unknown>;}
const INLINE_PREFIX="data:image/jpeg;base64,";
/** Composition results arrive inline: the engine composed them from the store photo, no vendor URL exists. */
function inlineComposition(output:Record<string,unknown>,url:unknown):Buffer|null {
  const receipt=output.composition;
  if(receipt===undefined||receipt===null)return null;
  if(object(receipt).format!=="ido-composition-v1"||typeof url!=="string"||!url.startsWith(INLINE_PREFIX))throw invalid();
  const encoded=url.slice(INLINE_PREFIX.length);
  if(encoded.length>Math.ceil(AI_PRIVATE_RESULT_MAX_BYTES/3)*4||!/^[A-Za-z0-9+/]+={0,2}$/u.test(encoded))throw invalid();
  const bytes=Buffer.from(encoded,"base64");
  if(bytes.toString("base64")!==encoded)throw invalid();
  return bytes;
}
function imageUrl(value:unknown):URL {
  if(typeof value!=="string"||value.length>8192)throw invalid();
  let url:URL;try{url=new URL(value);}catch{throw invalid();}
  if(url.protocol!=="https:"||url.username||url.password||url.hash)throw invalid();return url;
}

/** Original Agent's single-design output -> exact reviewed bytes. Safety moderation
 * remains the separate AgentPrivateReviewPort; design quality cannot replace it. */
export function createCreativeAgentArtifactAdapter(options:{
  readonly scopeHash:string;readonly allowedOrigins:readonly string[];readonly retentionMs:number;
  readonly timeoutMs?:number;readonly fetcher?:typeof fetch;
}):AgentPrivateArtifactPort {
  const scopeHash=requireAgentScope(options.scopeHash),retentionMs=options.retentionMs,timeoutMs=options.timeoutMs??15000;
  if(!Number.isSafeInteger(retentionMs)||retentionMs<60000||retentionMs>86400000
    ||!Number.isSafeInteger(timeoutMs)||timeoutMs<1||timeoutMs>30000)throw invalid();
  const origins=new Set(options.allowedOrigins.map(value=>{const url=imageUrl(value);if(url.pathname!=="/"||url.search)throw invalid();return url.origin;}));
  const fetcher=options.fetcher??fetch;
  return {scopeHash,async read(submission,task,signal){
    signal.throwIfAborted();const binding=captureAgentPrivateBinding(submission);
    if(binding.scopeHash!==scopeHash||task.taskId!==binding.taskId||task.status!=="completed"
      ||!Number.isSafeInteger(task.taskVersion)||!task.taskVersion||task.taskVersion<1)throw invalid();
    requireJsonTree(task.result);const serialized=JSON.stringify(task.result);if(Buffer.byteLength(serialized)>1048576)throw invalid();
    const output=object(object(JSON.parse(serialized)).image_agent),images=output.images,reviews=output.asset_reviews;
    // Creation currently requests one design image. Multi-candidate selection needs
    // a separate persisted selection, never an implicit first-image fallback.
    if(!Array.isArray(images)||images.length!==1||!Array.isArray(reviews)||reviews.length!==1)throw invalid();
    const asset=object(images[0]),review=object(reviews[0]),artifactId=privateResultId(asset.asset_id);
    const inline=inlineComposition(output,asset.url),url=inline?null:imageUrl(asset.url);
    if((url!==null&&!origins.has(url.origin))||(inline!==null&&asset.mime_type!=="image/jpeg")
      ||review.asset_id!==artifactId||review.content_sha256!==asset.content_sha256
      ||review.reference_sha256!==createHash("sha256").update(String(asset.url)).digest("hex")
      ||object(output.quality).passed!==true||object(review.quality).passed!==true
      ||object(review.visual_review).reviewed!==true||object(review.visual_review).passed!==true)throw invalid();
    privateResultId(review.review_id);
    const completedAt=task.updatedAt===null?NaN:Date.parse(task.updatedAt);
    if(!Number.isFinite(completedAt)||completedAt>Date.now()||completedAt+retentionMs<=Date.now())throw invalid();
    const descriptor=validatePrivateResult({...binding,sha256:typeof asset.content_sha256==="string"?asset.content_sha256:"",
      byteLength:typeof asset.byte_length==="number"?asset.byte_length:0,contentType:asset.mime_type as "image/png"|"image/jpeg"|"image/webp",
      expiresAt:new Date(completedAt+retentionMs).toISOString()});
    if(inline){
      // Same binding as a download: the exact reviewed bytes, by length and digest.
      if(inline.byteLength!==descriptor.byteLength||inline.byteLength>AI_PRIVATE_RESULT_MAX_BYTES
        ||createHash("sha256").update(inline).digest("hex")!==descriptor.sha256)throw invalid();
      signal.throwIfAborted();
      return {...binding,...descriptor,artifactId,providerRequestId:binding.taskId,bytes:inline};
    }
    const source=url!;
    const controller=new AbortController();let reader:ReadableStreamDefaultReader<Uint8Array>|undefined;
    let rejectStop!:(reason:unknown)=>void;
    const stopped=new Promise<never>((_resolve,reject)=>{rejectStop=reject;});
    const stop=(reason:unknown)=>{controller.abort(reason);rejectStop(reason);if(reader)void reader.cancel().catch(()=>undefined);};
    const onAbort=()=>stop(signal.reason);
    signal.addEventListener("abort",onAbort,{once:true});
    const timer=setTimeout(()=>stop(privateResultError("AI_AGENT_ARTIFACT_TIMEOUT",504)),timeoutMs);
    const downloading=(async()=>{
      const response=await fetcher(source.toString(),{signal:controller.signal,redirect:"error",credentials:"omit",cache:"no-store",headers:{Accept:descriptor.contentType}});
      if(controller.signal.aborted){void response.body?.cancel().catch(()=>undefined);controller.signal.throwIfAborted();}
      try{
        if(response.status!==200||response.redirected||response.headers.get("content-type")?.split(";")[0]?.trim()!==descriptor.contentType||!response.body)throw invalid();
        const length=response.headers.get("content-length");
        if(length!==null&&(!/^\d+$/u.test(length)||Number(length)!==descriptor.byteLength))throw invalid();
        reader=response.body.getReader();const chunks:Uint8Array[]=[];let bytes=0,count=0;
        while(true){
          controller.signal.throwIfAborted();const item=await reader.read();controller.signal.throwIfAborted();if(item.done)break;
          bytes+=item.value.byteLength;if(bytes>descriptor.byteLength||bytes>AI_PRIVATE_RESULT_MAX_BYTES||++count>4096)throw invalid();chunks.push(item.value);
        }
        const result=Buffer.concat(chunks,bytes);
        if(bytes!==descriptor.byteLength||createHash("sha256").update(result).digest("hex")!==descriptor.sha256)throw invalid();
        return result;
      }catch(error){if(reader)void reader.cancel().catch(()=>undefined);else void response.body?.cancel().catch(()=>undefined);throw error;}
      finally{reader?.releaseLock();reader=undefined;}
    })();
    try{
      const bytes=await Promise.race([downloading,stopped]);signal.throwIfAborted();
      return {...binding,...descriptor,artifactId,providerRequestId:binding.taskId,bytes};
    }finally{clearTimeout(timer);signal.removeEventListener("abort",onAbort);}
  }};
}
