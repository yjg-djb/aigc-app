import { PutObjectCommand,S3Client } from "@aws-sdk/client-s3";
import type { ProductAssetStorage } from "../context/product-assets.ts";
import { loadAgentAppResourceConfiguration } from "../candidates/agent-app-resource-configuration.ts";
import { createOssPrivateResultStorage } from "./oss-private-result-storage.ts";
import { createProductPhotoOssStorage } from "./product-photo-oss-storage.ts";

/**
 * Without a dedicated public product bucket, photos go to the platform's existing private OSS (the one creation materials
 * use) and are served through the platform API at AGENT_APP_MEDIA_ORIGIN + AGENT_APP_MEDIA_PATH_PREFIX. Null when that
 * storage is not configured (local development keeps its own adapter).
 */
function platformPhotoStorage(environment:NodeJS.ProcessEnv):ProductAssetStorage|null{
  let storage;
  try{storage=loadAgentAppResourceConfiguration(environment).storage;}catch{return null;}
  if(storage.provider!=="aliyun-oss"||environment.CREATIVE_MATERIALS_ENABLED!=="true")return null;
  let origin:URL;
  try{origin=new URL(String(environment.AGENT_APP_MEDIA_ORIGIN||""));}catch{return null;}
  const prefix=String(environment.AGENT_APP_MEDIA_PATH_PREFIX||"");
  if(origin.protocol!=="https:"||origin.pathname!=="/"||!/^(?:\/[a-z0-9-]+)*$/u.test(prefix))return null;
  const privacy=createOssPrivateResultStorage(storage);
  return createProductPhotoOssStorage(storage,origin.origin+prefix,signal=>privacy.preflight(signal));
}

function trimTrailingSlash(value:string):string{return value.replace(/\/+$/u,"");}
function encodeObjectKey(value:string):string{return value.split("/").map(encodeURIComponent).join("/");}

export function createProductAssetStorage(environment:NodeJS.ProcessEnv=process.env):ProductAssetStorage{
  const endpoint=trimTrailingSlash(String(environment.S3_ENDPOINT||""));
  const region=String(environment.S3_REGION||"us-east-1").trim();
  const accessKeyId=String(environment.S3_ACCESS_KEY_ID||"").trim();
  const secretAccessKey=String(environment.S3_SECRET_ACCESS_KEY||"").trim();
  const bucket=String(environment.PRODUCT_ASSET_BUCKET||"product-assets").trim();
  const publicBaseUrl=trimTrailingSlash(String(environment.S3_PUBLIC_BASE_URL||`${endpoint}/${bucket}`));
  const forcePathStyle=String(environment.S3_FORCE_PATH_STYLE||"true").toLowerCase()!=="false";
  const configured=Boolean(endpoint&&region&&accessKeyId&&secretAccessKey&&bucket&&publicBaseUrl);
  if(!configured){const platform=platformPhotoStorage(environment);if(platform)return platform;}
  const client=configured?new S3Client({endpoint,region,forcePathStyle,credentials:{accessKeyId,secretAccessKey}}):null;

  return{
    configured,
    provider:configured?"s3":"unconfigured",
    async store(input){
      if(!client)throw Object.assign(new Error("商品对象存储尚未配置"),{statusCode:503,code:"OBJECT_STORAGE_NOT_CONFIGURED",retryable:false,expose:true});
      try{
        await client.send(new PutObjectCommand({
          Bucket:bucket,
          Key:input.key,
          Body:input.bytes,
          ContentType:input.contentType,
          CacheControl:"public, max-age=31536000, immutable",
        }));
      }catch(cause){
        throw Object.assign(new Error("商品图片上传失败",{cause}),{statusCode:503,code:"OBJECT_STORAGE_UPLOAD_FAILED",retryable:true,expose:true});
      }
      return{path:input.key,url:`${publicBaseUrl}/${encodeObjectKey(input.key)}`};
    },
  };
}
