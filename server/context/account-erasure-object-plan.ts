import { AccountErasureError } from "./account-erasure.ts";
import { captureDesignerDeliveryCopy,type DesignerDeliveryCopy } from "./designer-delivery-copy.ts";

export interface AccountErasureObjectSnapshot {
 readonly kind:"photo_original"|"photo_quarantine"|"material"|"private_result"|"display_object"|"purchase_copy"|"retained_copy";
 readonly resourceId:string;readonly objectKey:string;readonly storageIdentity:string;readonly sourceSha256:string;
 readonly copy?:DesignerDeliveryCopy;readonly retainUntil?:string;
}
const fail=()=>new AccountErasureError("ACCOUNT_ERASURE_JOURNAL_OBJECT_BINDING_INVALID");
/** Exact owned namespaces only. A signed manifest is never an arbitrary-key deletion grant. */
export function captureErasureObject(value:AccountErasureObjectSnapshot,owner:string):AccountErasureObjectSnapshot{
 const id=/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/u;
 if(!value||!id.test(owner)||!id.test(value.resourceId)||typeof value.objectKey!=="string"||!value.objectKey.length||value.objectKey.length>1024||!/^(oss|s3)-v1:[a-f0-9]{64}$/u.test(value.storageIdentity)||!/^[a-f0-9]{64}$/u.test(value.sourceSha256))throw fail();
 const fields=["kind","resourceId","objectKey","storageIdentity","sourceSha256",...(value.copy===undefined?[]:["copy"]),...(value.retainUntil===undefined?[]:["retainUntil"])];
 if(Object.keys(value).length!==fields.length||Object.keys(value).some(k=>!fields.includes(k)))throw fail();
 if(value.kind==="purchase_copy"||value.kind==="retained_copy"){
  if(!value.copy)throw fail();const copy=captureDesignerDeliveryCopy(value.copy);
  if(Object.keys(value.copy).length!==Object.keys(copy).length||Object.entries(copy).some(([k,v])=>Reflect.get(value.copy!,k)!==v)||copy.userId!==owner||copy.designVersionId!==value.resourceId||copy.objectKey!==value.objectKey||copy.storageIdentity!==value.storageIdentity||copy.sourceSha256!==value.sourceSha256)throw fail();
  if(value.kind==="retained_copy"){
   if(typeof value.retainUntil!=="string"||!Number.isFinite(Date.parse(value.retainUntil))||new Date(value.retainUntil).toISOString()!==value.retainUntil)throw fail();
  }else if(value.retainUntil!==undefined)throw fail();
 }else {
  if(value.copy!==undefined||value.retainUntil!==undefined)throw fail();
  const prefix=value.kind==="photo_original"?"personal-models":value.kind==="photo_quarantine"?"personal-model-quarantine":value.kind==="material"?"creation-materials":["private_result","display_object"].includes(value.kind)?"ai-private-results":null;
  if(!prefix)throw fail();
  const path=value.kind==="material"?`${prefix}/${owner}/${value.resourceId}\\.(png|jpg|webp|mp4|mov)`:`${prefix}/${owner}/[a-f0-9-]{36}/[a-f0-9]{64}\\.(png|jpg|webp)`;
  if(!new RegExp("^"+path+"$","u").test(value.objectKey))throw fail();
  if(value.kind.startsWith("photo_")&&!value.objectKey.startsWith(`${prefix}/${owner}/${value.resourceId}/`))throw fail();
  if(value.kind==="private_result"&&!value.objectKey.startsWith(`${prefix}/${owner}/${value.resourceId}/`))throw fail();
 }
 return Object.freeze({kind:value.kind,resourceId:value.resourceId,objectKey:value.objectKey,storageIdentity:value.storageIdentity,sourceSha256:value.sourceSha256,...(value.copy?{copy:captureDesignerDeliveryCopy(value.copy)}:{}),...(value.retainUntil===undefined?{}:{retainUntil:value.retainUntil})});
}
