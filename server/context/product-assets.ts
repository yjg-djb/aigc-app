export interface ProductAssetInput{readonly contentType:"image/jpeg"|"image/png"|"image/webp";readonly extension:"jpg"|"png"|"webp";readonly bytes:Buffer}
export interface ProductAssetStorage{readonly configured:boolean;readonly provider:string;store(input:{readonly key:string;readonly contentType:string;readonly bytes:Buffer}):Promise<{readonly path:string;readonly url:string}>;
  /** Exact public base emitted by platform photo uploads, including the reverse-proxy prefix. */
  readonly publicPhotoBaseUrl?: string;
  /** Present when photos are served through the platform API (private storage); absent for a public bucket/CDN. */
  read?(key:string,signal:AbortSignal):Promise<{readonly bytes:Buffer;readonly contentType:string;readonly lastModified:Date|null}|null>}

function productAssetError(message:string,statusCode=400,code="PRODUCT_ASSET_INVALID"):Error{return Object.assign(new Error(message),{statusCode,code,expose:true});}

export function normalizeProductAsset(value:unknown):ProductAssetInput{
  if(!value||typeof value!=="object"||Array.isArray(value))throw productAssetError("商品图片请求格式无效");
  const input=value as Record<string,unknown>,contentType=String(input.contentType||"") as ProductAssetInput["contentType"];
  if(!["image/jpeg","image/png","image/webp"].includes(contentType))throw productAssetError("仅支持 JPG、PNG 或 WebP 图片");
  const encoded=String(input.dataBase64||"").trim();
  if(!encoded||encoded.length>8_388_608)throw productAssetError("商品图片不能为空且不能超过 6 MB",413,"PRODUCT_ASSET_TOO_LARGE");
  const bytes=Buffer.from(encoded,"base64");
  if(!bytes.length||bytes.length>6*1024*1024)throw productAssetError("商品图片不能为空且不能超过 6 MB",413,"PRODUCT_ASSET_TOO_LARGE");
  const valid=contentType==="image/jpeg"?(bytes[0]===0xff&&bytes[1]===0xd8):contentType==="image/png"?(bytes.subarray(0,8).toString("hex")==="89504e470d0a1a0a"):(bytes.subarray(0,4).toString("ascii")==="RIFF"&&bytes.subarray(8,12).toString("ascii")==="WEBP");
  if(!valid)throw productAssetError("商品图片内容与文件类型不一致");
  return{contentType,extension:contentType==="image/jpeg"?"jpg":contentType==="image/png"?"png":"webp",bytes};
}

/**
 * Platform-hosted store product photos: content-addressed under the private bucket prefix the existing access key may
 * write (creation-materials/), served at /api/store-product-photos/<store>/<sha256>.<ext> on the platform origin, which is
 * what design zones and the image engine accept.
 */
export const PRODUCT_PHOTO_PREFIX="creation-materials/store-product-photos";
const TYPES={jpg:"image/jpeg",png:"image/png",webp:"image/webp"} as const;
const UUID=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/u;
export type ProductPhotoAddress={readonly storeId:string;readonly sha256:string;readonly extension:keyof typeof TYPES;readonly contentType:(typeof TYPES)[keyof typeof TYPES]};
function address(storeId:string,sha256:string,extension:string):ProductPhotoAddress|null{
  if(!UUID.test(storeId)||!/^[a-f0-9]{64}$/u.test(sha256)||!Object.hasOwn(TYPES,extension))return null;
  const ext=extension as keyof typeof TYPES;return{storeId,sha256,extension:ext,contentType:TYPES[ext]};
}
export function productPhotoKey(storeId:string,sha256:string,extension:string):string{
  const value=address(storeId,sha256,extension);if(!value)throw productAssetError("商品图片地址无效");
  return `${PRODUCT_PHOTO_PREFIX}/${value.storeId}/${value.sha256}.${value.extension}`;
}
export function productPhotoPath(storeId:string,sha256:string,extension:string):string{return `/api/store-product-photos/${storeId}/${sha256}.${extension}`;}
export function parseProductPhotoKey(key:string):ProductPhotoAddress|null{
  const match=/^creation-materials\/store-product-photos\/([^/]+)\/([^/.]+)\.([a-z]+)$/u.exec(key);return match?address(match[1]!,match[2]!,match[3]!):null;
}
export function parseProductPhotoPath(pathname:string):ProductPhotoAddress|null{
  const match=/^\/api\/store-product-photos\/([^/]+)\/([^/.]+)\.([a-z]+)$/u.exec(pathname);return match?address(match[1]!,match[2]!,match[3]!):null;
}

/** Pixel size from the image header (PNG IHDR, JPEG SOF, WebP VP8/VP8L/VP8X); null when the header is not understood. */
export function imageDimensions(bytes:Buffer,contentType:string):{readonly width:number;readonly height:number}|null{
  if(contentType==="image/png"&&bytes.length>=24&&bytes.toString("ascii",12,16)==="IHDR")return{width:bytes.readUInt32BE(16),height:bytes.readUInt32BE(20)};
  if(contentType==="image/jpeg"){
    let offset=2;
    while(offset+9<bytes.length){
      if(bytes[offset]!==0xff){offset+=1;continue;}
      const marker=bytes[offset+1]!,length=bytes.readUInt16BE(offset+2);
      if(marker>=0xc0&&marker<=0xcf&&![0xc4,0xc8,0xcc].includes(marker))return{width:bytes.readUInt16BE(offset+7),height:bytes.readUInt16BE(offset+5)};
      offset+=2+length;
    }
    return null;
  }
  if(contentType==="image/webp"&&bytes.length>=30){
    const chunk=bytes.toString("ascii",12,16);
    if(chunk==="VP8X")return{width:1+bytes.readUIntLE(24,3),height:1+bytes.readUIntLE(27,3)};
    if(chunk==="VP8L"){const bits=bytes.readUInt32LE(21);return{width:(bits&0x3fff)+1,height:((bits>>14)&0x3fff)+1};}
    if(chunk==="VP8 ")return{width:bytes.readUInt16LE(26)&0x3fff,height:bytes.readUInt16LE(28)&0x3fff};
  }
  return null;
}
