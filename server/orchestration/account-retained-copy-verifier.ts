import { createHash } from "node:crypto";
import { isUint8Array } from "node:util/types";
import { AccountErasureError } from "../context/account-erasure.ts";
import { captureDesignerDeliveryCopy,type DesignerDeliveryCopy } from "../context/designer-delivery-copy.ts";
import type { PrivateResultReader } from "../context/ai-private-result.ts";

export interface RetainedDesignerCopyProof {
 readonly outcome:"retained_copy_verified";
 readonly userId:string;readonly designVersionId:string;readonly sourceSha256:string;
 readonly storageIdentity:string;readonly objectKey:string;readonly sha256:string;
 readonly byteLength:number;readonly contentType:DesignerDeliveryCopy["contentType"];
}
type BoundReader=PrivateResultReader&{readonly storageIdentity?:string};
const fail=(s:string)=>new AccountErasureError("ACCOUNT_ERASURE_RETAINED_COPY_"+s);

/** Read-only, before erasing a private original. Uses the original native store's bounded
 * full-byte/privacy verification; a staging receipt, URL or successful HEAD alone is insufficient.
 * This proves the exact copy exists NOW, not indefinite retention, a legal basis or account deletion. */
export function createRetainedDesignerCopyVerifier(stores:ReadonlyMap<string,BoundReader>){
 const bound=new Map(stores);
 return {async verify(input:DesignerDeliveryCopy,external:AbortSignal):Promise<RetainedDesignerCopyProof>{
  try{
   external.throwIfAborted();const copy=captureDesignerDeliveryCopy(input);
   if(copy.objectKey!==input.objectKey)throw fail("BINDING_INVALID");
   const store=bound.get(copy.storageIdentity);
   if(!store||store.storageIdentity!==copy.storageIdentity)throw fail("ORIGINAL_STORE_REQUIRED");
   const signal=AbortSignal.any([external,AbortSignal.timeout(45_000)]);
   const bytes=await store.read(copy.objectKey,{storageIdentity:copy.storageIdentity,maxBytes:copy.byteLength,signal});
   signal.throwIfAborted();
   if(!isUint8Array(bytes)||bytes.byteLength!==copy.byteLength||createHash("sha256").update(bytes).digest("hex")!==copy.sha256)throw fail("CONTENT_UNCONFIRMED");
   return Object.freeze({...copy,outcome:"retained_copy_verified"});
  }catch(e){
   if(e instanceof AccountErasureError)throw e;
   if(external.aborted)throw fail("ABORTED");
   throw fail("CONTENT_UNCONFIRMED");
  }
 }};
}
