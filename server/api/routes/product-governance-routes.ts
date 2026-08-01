import type { IncomingMessage,ServerResponse } from "node:http";
interface Context{readonly req:IncomingMessage;readonly res:ServerResponse;readonly url:URL}
interface Service<P>{
  listMerchantProducts(principal:P):Promise<unknown>;createProduct(principal:P,body:unknown):Promise<unknown>;updateProduct(principal:P,id:string,body:unknown):Promise<unknown>;
  listVariants(principal:P,id:string):Promise<unknown>;createVariant(principal:P,id:string,body:unknown):Promise<unknown>;generateVariants(principal:P,id:string,body:unknown):Promise<unknown>;updateVariant(principal:P,id:string,variantId:string,body:unknown):Promise<unknown>;deleteVariant(principal:P,id:string,variantId:string,body:unknown):Promise<unknown>;
  listInventoryAlerts(principal:P):Promise<unknown>;listInventoryMovements(principal:P,limit:string|null):Promise<unknown>;
  listReviewQueue(principal:P,status:string|null,limit:string|null):Promise<unknown>;reviewProduct(principal:P,id:string,body:unknown):Promise<unknown>;reviewProductsBatch(principal:P,body:unknown):Promise<unknown>;
}
interface Dependencies<P>{readonly service:Service<P>;authenticate(req:IncomingMessage):Promise<P>;readJsonBody(req:IncomingMessage):Promise<unknown>;send(res:ServerResponse,status:number,payload:unknown):void}
function bodyWithKey(req:IncomingMessage,body:unknown):unknown{if(!body||typeof body!=="object"||Array.isArray(body))return body;const value=body as Record<string,unknown>;if(value.idempotency_key)return value;const header=req.headers["idempotency-key"];return{...value,idempotency_key:Array.isArray(header)?header[0]:header};}
function decode(value:string|undefined):string{return decodeURIComponent(value||"");}
export function createProductGovernanceRoutes<P>({service,authenticate,readJsonBody,send}:Dependencies<P>){return async({req,res,url}:Context):Promise<boolean>=>{
  if(url.pathname==="/api/merchant/inventory-alerts"&&req.method==="GET"){send(res,200,await service.listInventoryAlerts(await authenticate(req)));return true;}
  if(url.pathname==="/api/merchant/inventory-movements"&&req.method==="GET"){send(res,200,await service.listInventoryMovements(await authenticate(req),url.searchParams.get("limit")));return true;}
  if(url.pathname==="/api/merchant/products"&&req.method==="GET"){send(res,200,await service.listMerchantProducts(await authenticate(req)));return true;}
  if(url.pathname==="/api/products"&&req.method==="POST"){send(res,201,await service.createProduct(await authenticate(req),bodyWithKey(req,await readJsonBody(req))));return true;}
  if(url.pathname==="/api/admin/product-reviews"&&req.method==="GET"){send(res,200,await service.listReviewQueue(await authenticate(req),url.searchParams.get("status"),url.searchParams.get("limit")));return true;}
  if(url.pathname==="/api/admin/product-reviews/batch"&&req.method==="POST"){send(res,200,await service.reviewProductsBatch(await authenticate(req),bodyWithKey(req,await readJsonBody(req))));return true;}
  const review=url.pathname.match(/^\/api\/admin\/product-reviews\/([^/]+)$/u);if(review&&req.method==="PATCH"){send(res,200,await service.reviewProduct(await authenticate(req),decode(review[1]),bodyWithKey(req,await readJsonBody(req))));return true;}
  const variants=url.pathname.match(/^\/api\/merchant\/products\/([^/]+)\/variants(?:\/([^/]+))?$/u);if(variants){const productId=decode(variants[1]),variantId=variants[2]?decode(variants[2]):null;
    if(req.method==="GET"&&!variantId){send(res,200,await service.listVariants(await authenticate(req),productId));return true;}
    if(req.method==="POST"&&variantId==="generate"){send(res,201,await service.generateVariants(await authenticate(req),productId,bodyWithKey(req,await readJsonBody(req))));return true;}
    if(req.method==="POST"&&!variantId){send(res,201,await service.createVariant(await authenticate(req),productId,bodyWithKey(req,await readJsonBody(req))));return true;}
    if(req.method==="PATCH"&&variantId){send(res,200,await service.updateVariant(await authenticate(req),productId,variantId,bodyWithKey(req,await readJsonBody(req))));return true;}
    if(req.method==="DELETE"&&variantId){send(res,200,await service.deleteVariant(await authenticate(req),productId,variantId,bodyWithKey(req,await readJsonBody(req))));return true;}
  }
  const product=url.pathname.match(/^\/api\/merchant\/products\/([^/]+)$/u);if(product&&req.method==="PATCH"){send(res,200,await service.updateProduct(await authenticate(req),decode(product[1]),bodyWithKey(req,await readJsonBody(req))));return true;}
  return false;
};}
