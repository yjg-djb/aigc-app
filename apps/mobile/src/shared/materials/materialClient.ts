import type { MobileApiClient } from "../../platform/network/apiClient.ts";
import { MobileApiError } from "../../platform/network/apiError.ts";
import type { AlbumFile } from "../../platform/media/materials/albumPicker.ts";
import { mobileApiConfiguration } from "../config/mobileRuntime.ts";
export type CreativeMaterial={readonly id:string;readonly name:string;readonly contentType:string;readonly byteLength:number;readonly previewUrl:string;readonly previewExpiresAt:string;readonly publicUrl:string};
export type MaterialChoice={readonly id:string;readonly title:string;readonly category?:string};
const uuid=/^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/u;
const bad=()=>new MobileApiError({kind:"protocol",code:"MATERIAL_RESPONSE_INVALID",message:"素材信息不完整，请重试"});
function record(v:unknown):Record<string,unknown>{if(!v||typeof v!=="object"||Array.isArray(v))throw bad();return v as Record<string,unknown>;}
export function decodeMaterial(value:unknown):CreativeMaterial{
  const v=record(value),base=mobileApiConfiguration.status==="configured"?mobileApiConfiguration.baseUrl:"";
  if(!base||typeof v.id!=="string"||!uuid.test(v.id)||typeof v.name!=="string"||typeof v.contentType!=="string"
    ||!["image/jpeg","image/png","image/webp","video/mp4","video/quicktime"].includes(v.contentType)
    ||typeof v.byteLength!=="number"||!Number.isSafeInteger(v.byteLength)||v.byteLength<16||v.byteLength>(v.contentType.startsWith("image/")?8:50)*1024*1024
    ||typeof v.previewUrl!=="string"||!v.previewUrl.startsWith(base+"/api/ai/materials/preview?token=")
    ||!/^[-A-Za-z0-9_]{43}$/u.test(v.previewUrl.split("?token=")[1]??"")
    ||typeof v.previewExpiresAt!=="string"||Date.parse(v.previewExpiresAt)<=Date.now()||!Number.isFinite(Date.parse(v.previewExpiresAt))
    ||v.publicUrl!==base+"/api/ai/materials/"+v.id+"/public")throw bad();
  return v as CreativeMaterial;
}
export function createMaterialClient(api:MobileApiClient){
  const path=(id:string)=>{if(!uuid.test(id))throw bad();return "/api/ai/materials/"+id;};
  return {
    async reserve(file:AlbumFile,key:string){
      const body={name:file.name,contentType:file.contentType,byteLength:file.byteLength,md5:file.md5};
      const v=record(await api.request<unknown>("/api/ai/materials/uploads",{method:"POST",auth:"required",idempotencyKey:key,body}));
      if(typeof v.id!=="string"||!uuid.test(v.id))throw bad();
      if(v.state==="ready"){const material=decodeMaterial(v.material);if(material.id!==v.id)throw bad();return {id:v.id,material} as const;}
      const u=record(v.upload);if(v.state!=="reserved"||u.method!=="PUT"||typeof u.url!=="string"||typeof u.expiresAt!=="string")throw bad();
      const headers=record(u.headers);if(Object.values(headers).some(value=>typeof value!=="string"))throw bad();
      return {id:v.id,upload:{url:u.url,method:"PUT",expiresAt:u.expiresAt,headers:headers as Record<string,string>}} as const;
    },
    async complete(id:string){return decodeMaterial(await api.request(path(id)+"/complete",{method:"POST",auth:"required",timeoutMs:60000}));},
    async preview(id:string){return decodeMaterial(await api.request(path(id)+"/preview",{auth:"required"}));},
    async list(kind:"ip"|"works"){
      const v=record(await api.request("/api/ai/materials/"+kind,{auth:"required"}));
      if(!Array.isArray(v.items)||v.items.length>100)throw bad();
      return v.items.map(item=>{const r=record(item);if(typeof r.id!=="string"||!uuid.test(r.id)||typeof r.title!=="string")throw bad();
        return {id:r.id,title:r.title,...(typeof r.category==="string"?{category:r.category}:{})};});
    },
    async importWork(id:string,key:string){path(id);return decodeMaterial(await api.request("/api/ai/materials/works/"+id,{method:"POST",auth:"required",idempotencyKey:key,timeoutMs:60000}));},
  };
}
