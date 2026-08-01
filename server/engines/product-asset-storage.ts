import type { ProductAssetStorage } from "../context/product-assets.ts";

export function createProductAssetStorage(environment:NodeJS.ProcessEnv=process.env):ProductAssetStorage{
  const endpoint=String(environment.SUPABASE_URL||"").replace(/\/$/u,""),secret=String(environment.SUPABASE_SECRET_KEY||environment.SUPABASE_SERVICE_ROLE_KEY||""),bucket=String(environment.PRODUCT_ASSET_BUCKET||"product-assets"),configured=Boolean(endpoint&&secret&&bucket);
  return{
    configured,
    provider:configured?"supabase-storage":"unconfigured",
    async store(input){
      if(!configured)throw Object.assign(new Error("商品对象存储尚未配置"),{statusCode:503,code:"OBJECT_STORAGE_NOT_CONFIGURED",retryable:false,expose:true});
      const response=await fetch(`${endpoint}/storage/v1/object/${encodeURIComponent(bucket)}/${input.key}`,{method:"POST",headers:{apikey:secret,Authorization:`Bearer ${secret}`,"Content-Type":input.contentType,"Cache-Control":"3600","x-upsert":"false"},body:Uint8Array.from(input.bytes)});
      if(!response.ok)throw Object.assign(new Error(`商品图片上传失败 (${response.status})`),{statusCode:response.status>=500?503:response.status,code:"OBJECT_STORAGE_UPLOAD_FAILED",retryable:response.status>=500,expose:true});
      return{path:input.key,url:`${endpoint}/storage/v1/object/public/${encodeURIComponent(bucket)}/${input.key}`};
    },
  };
}
