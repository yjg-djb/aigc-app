import * as Files from "expo-file-system/legacy";
import { MobileApiError } from "./apiError.ts";
import { assertNotAborted } from "./assertNotAborted.ts";
import type { AlbumFile } from "../media/materials/albumPicker.ts";

export type SignedMaterialUpload={readonly url:string;readonly method:"PUT";readonly headers:Readonly<Record<string,string>>;readonly expiresAt:string};
const fail=()=>new MobileApiError({kind:"protocol",code:"MATERIAL_UPLOAD_INVALID",message:"上传地址已失效，请重试"});
export function assertMaterialUpload(upload:SignedMaterialUpload,file:AlbumFile){
  const url=new URL(upload.url);
  const allowed=new Set(["authorization","content-type","content-length","content-md5","cache-control","x-oss-date",
    "x-oss-content-sha256","x-oss-security-token","x-oss-object-acl","x-oss-server-side-encryption","x-oss-forbid-overwrite"]);
  if(Object.keys(upload.headers).some(name=>!allowed.has(name))
    ||Object.values(upload.headers).some(value=>/[\r\n]/u.test(value))
    ||!/^OSS4-HMAC-SHA256 Credential=[A-Za-z0-9.]+\/[0-9]{8}\/cn-shenzhen\/oss\/aliyun_v4_request,/u.test(upload.headers.authorization??"")
    ||upload.headers["cache-control"]!=="private, no-store"
    ||Date.parse(upload.expiresAt)>Date.now()+310000)throw fail();
  if(url.protocol!=="https:"||url.username||url.password||url.search||url.hash
    ||!/^[-a-z0-9]+\.oss-cn-shenzhen\.aliyuncs\.com$/u.test(url.hostname)
    ||!/^\/creation-materials\/[a-f0-9-]{36}\/[a-f0-9-]{36}\.(jpg|png|webp|mp4|mov)$/u.test(url.pathname)
    ||upload.method!=="PUT"||!Number.isFinite(Date.parse(upload.expiresAt))||Date.parse(upload.expiresAt)<=Date.now()
    ||upload.headers["content-type"]!==file.contentType||upload.headers["content-length"]!==String(file.byteLength)
    ||upload.headers["x-oss-forbid-overwrite"]!=="true"||upload.headers["x-oss-object-acl"]!=="private"
    ||upload.headers["x-oss-server-side-encryption"]!=="AES256")throw fail();
}
/** File URI stays on the native side; the app session token never goes to object storage. */
export async function uploadMaterialFile(file:AlbumFile,upload:SignedMaterialUpload,signal:AbortSignal,onProgress:(value:number)=>void){
  assertMaterialUpload(upload,file);assertNotAborted(signal);let last=0;
  const task=Files.createUploadTask(upload.url,file.uri,{httpMethod:"PUT",headers:{...upload.headers},
    uploadType:Files.FileSystemUploadType.BINARY_CONTENT,sessionType:Files.FileSystemSessionType.FOREGROUND},event=>{
      const now=Date.now();if(now-last<200)return;last=now;onProgress(Math.min(0.99,event.totalBytesSent/file.byteLength));
    });
  let cancelFailure:unknown=null;
  const cancel=()=>{void task.cancelAsync().catch(cause=>{cancelFailure=cause;});};
  signal.addEventListener("abort",cancel,{once:true});
  try{
    const result=await task.uploadAsync();assertNotAborted(signal);
    if(cancelFailure)throw cancelFailure;
    // An existing immutable object still needs server verification; never infer success from 409.
    if(!result||![200,409].includes(result.status))throw new MobileApiError({kind:"network",code:"MATERIAL_UPLOAD_FAILED",message:"上传未完成，点击重试可继续"});
  }finally{signal.removeEventListener("abort",cancel);}
}
