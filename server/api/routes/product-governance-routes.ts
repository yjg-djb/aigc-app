import type { IncomingMessage,ServerResponse } from "node:http";
interface Context{readonly req:IncomingMessage;readonly res:ServerResponse;readonly url:URL}
interface ReviewMutation{readonly item:unknown;readonly key:string;readonly replayed:boolean}
interface Service<P>{
  listMerchantProducts(principal:P,status:string|null,cursor:string|null,limit:string|null,query?:string|null):Promise<unknown>;createProductMutation(principal:P,body:unknown,key:unknown):Promise<ReviewMutation>;updateProductMutation(principal:P,id:string,body:unknown,key:unknown):Promise<ReviewMutation>;
  listVariants(principal:P,id:string,cursor:string|null,limit:string|null):Promise<unknown>;createVariantMutation(principal:P,id:string,body:unknown,key:unknown):Promise<ReviewMutation>;generateVariantsMutation(principal:P,id:string,body:unknown,key:unknown):Promise<ReviewMutation>;updateVariantMutation(principal:P,id:string,variantId:string,body:unknown,key:unknown):Promise<ReviewMutation>;deleteVariantMutation(principal:P,id:string,variantId:string,body:unknown,key:unknown):Promise<ReviewMutation>;
  listInventoryAlerts(principal:P,cursor:string|null,limit:string|null):Promise<unknown>;listInventoryMovements(principal:P,cursor:string|null,limit:string|null):Promise<unknown>;
  listReviewQueue(principal:P,status:string|null,cursor:string|null,limit:string|null,q?:string|null,storeId?:string|null):Promise<unknown>;reviewProduct(principal:P,id:string,body:unknown,key:unknown):Promise<ReviewMutation>;reviewProductsBatch(principal:P,body:unknown,key:unknown):Promise<ReviewMutation>;
}
interface AssetService<P>{storeProductAsset(principal:P,body:unknown,req?:IncomingMessage):Promise<unknown>;
  readPublicPhoto?(pathname:string,signal:AbortSignal):Promise<{readonly bytes:Buffer;readonly contentType:string;readonly sha256:string}|null>}
interface Dependencies<P>{readonly service:Service<P>;readonly assetService?:AssetService<P>;authenticate(req:IncomingMessage):Promise<P>;readJsonBody(req:IncomingMessage,maxBytes?:number):Promise<unknown>;send(res:ServerResponse,status:number,payload:unknown):void}
function decode(value:string|undefined):string{return decodeURIComponent(value||"");}
function sendMutation(res:ServerResponse,send:Dependencies<unknown>["send"],status:number,result:ReviewMutation):void{res.setHeader("X-Idempotency-Key",result.key);res.setHeader("X-Idempotency-Replayed",result.replayed?"true":"false");send(res,status,result.item);}
export function createProductGovernanceRoutes<P>({service,assetService,authenticate,readJsonBody,send}:Dependencies<P>){return async({req,res,url}:Context):Promise<boolean>=>{
  // Platform-hosted store product photos: anonymous, immutable (content-addressed), never a redirect or a listing.
  if(url.pathname.startsWith("/api/store-product-photos/")&&(req.method==="GET"||req.method==="HEAD")){
    const photo=!url.search&&assetService?.readPublicPhoto?await assetService.readPublicPhoto(url.pathname,AbortSignal.timeout(20000)):null;
    if(!photo){send(res,404,{error:"图片不存在",code:"PRODUCT_PHOTO_NOT_FOUND"});return true;}
    res.writeHead(200,{"Content-Type":photo.contentType,"Content-Length":String(photo.bytes.length),"Cache-Control":"public, max-age=31536000, immutable",
      "ETag":`"${photo.sha256}"`,"X-Content-Type-Options":"nosniff","Content-Security-Policy":"default-src 'none'; sandbox","Cross-Origin-Resource-Policy":"cross-origin"});
    res.end(req.method==="HEAD"?undefined:photo.bytes);return true;
  }
  if(url.pathname==="/api/products/assets"&&req.method==="POST"){if(!assetService)throw Object.assign(new Error("商品对象存储尚未配置"),{statusCode:503,code:"OBJECT_STORAGE_NOT_CONFIGURED"});send(res,201,await assetService.storeProductAsset(await authenticate(req),await readJsonBody(req,9*1024*1024),req));return true;}
  if(url.pathname==="/api/merchant/inventory-alerts"&&req.method==="GET"){send(res,200,await service.listInventoryAlerts(await authenticate(req),url.searchParams.get("cursor"),url.searchParams.get("limit")));return true;}
  if(url.pathname==="/api/merchant/inventory-movements"&&req.method==="GET"){send(res,200,await service.listInventoryMovements(await authenticate(req),url.searchParams.get("cursor"),url.searchParams.get("limit")));return true;}
  if(url.pathname==="/api/merchant/products"&&req.method==="GET"){send(res,200,await service.listMerchantProducts(await authenticate(req),url.searchParams.get("status"),url.searchParams.get("cursor"),url.searchParams.get("limit"),url.searchParams.get("q")));return true;}
  if(url.pathname==="/api/products"&&req.method==="POST"){const key=req.headers["idempotency-key"],result=await service.createProductMutation(await authenticate(req),await readJsonBody(req),key);sendMutation(res,send as never,201,result);return true;}
  if(url.pathname==="/api/admin/product-reviews"&&req.method==="GET"){send(res,200,await service.listReviewQueue(await authenticate(req),url.searchParams.get("status"),url.searchParams.get("cursor"),url.searchParams.get("limit"),url.searchParams.get("q"),url.searchParams.get("store_id")));return true;}
  if(url.pathname==="/api/admin/product-reviews/batch"&&req.method==="POST"){const key=req.headers["idempotency-key"],result=await service.reviewProductsBatch(await authenticate(req),await readJsonBody(req),key);sendMutation(res,send as never,200,result);return true;}
  const review=url.pathname.match(/^\/api\/admin\/product-reviews\/([^/]+)$/u);if(review&&req.method==="PATCH"){const key=req.headers["idempotency-key"],result=await service.reviewProduct(await authenticate(req),decode(review[1]),await readJsonBody(req),key);sendMutation(res,send as never,200,result);return true;}
  const variants=url.pathname.match(/^\/api\/merchant\/products\/([^/]+)\/variants(?:\/([^/]+))?$/u);if(variants){const productId=decode(variants[1]),variantId=variants[2]?decode(variants[2]):null;
    if(req.method==="GET"&&!variantId){send(res,200,await service.listVariants(await authenticate(req),productId,url.searchParams.get("cursor"),url.searchParams.get("limit")));return true;}
    if(req.method==="POST"&&variantId==="generate"){const key=req.headers["idempotency-key"],result=await service.generateVariantsMutation(await authenticate(req),productId,await readJsonBody(req),key);sendMutation(res,send as never,201,result);return true;}
    if(req.method==="POST"&&!variantId){const key=req.headers["idempotency-key"],result=await service.createVariantMutation(await authenticate(req),productId,await readJsonBody(req),key);sendMutation(res,send as never,201,result);return true;}
    if(req.method==="PATCH"&&variantId){const key=req.headers["idempotency-key"],result=await service.updateVariantMutation(await authenticate(req),productId,variantId,await readJsonBody(req),key);sendMutation(res,send as never,200,result);return true;}
    if(req.method==="DELETE"&&variantId){const key=req.headers["idempotency-key"],result=await service.deleteVariantMutation(await authenticate(req),productId,variantId,await readJsonBody(req),key);sendMutation(res,send as never,200,result);return true;}
  }
  const product=url.pathname.match(/^\/api\/merchant\/products\/([^/]+)$/u);if(product&&req.method==="PATCH"){const key=req.headers["idempotency-key"],result=await service.updateProductMutation(await authenticate(req),decode(product[1]),await readJsonBody(req),key);sendMutation(res,send as never,200,result);return true;}
  return false;
};}
