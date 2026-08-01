export interface ProductAssetInput{readonly contentType:"image/jpeg"|"image/png"|"image/webp";readonly extension:"jpg"|"png"|"webp";readonly bytes:Buffer}
export interface ProductAssetStorage{readonly configured:boolean;readonly provider:string;store(input:{readonly key:string;readonly contentType:string;readonly bytes:Buffer}):Promise<{readonly path:string;readonly url:string}>}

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
