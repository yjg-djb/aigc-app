import type { IncomingMessage,ServerResponse } from "node:http";

interface RouteContext{readonly req:IncomingMessage;readonly res:ServerResponse;readonly url:URL;}
interface Principal{readonly accountId:string;readonly subject:string;readonly issuer:string;readonly email:string|null;readonly displayName:string;readonly avatarUrl:string|null;readonly role:"consumer"|"merchant"|"admin";readonly assuranceLevel:"aal1"|"aal2"|null;readonly authenticationMethods:readonly {readonly method:string;readonly timestamp:number}[];}
interface Mutation{readonly status:200|201;readonly item:unknown;readonly replayed:boolean;}
interface Service{authority(principal:Principal,orderId:unknown):Promise<unknown>;createIntent(principal:Principal,orderId:unknown,body:unknown,key:unknown):Promise<Mutation>;intentByIdempotencyKey(principal:Principal,orderId:unknown,key:unknown):Promise<unknown>;refresh(principal:Principal,orderId:unknown):Promise<unknown>;anomalySummary(principal:Principal,windowDays:unknown):Promise<unknown>;anomalies(principal:Principal,query:{readonly outcome:unknown;readonly cursor:unknown;readonly limit:unknown}):Promise<unknown>;anomalyDetail(principal:Principal,orderId:unknown):Promise<unknown>;webhook(provider:unknown,rawBody:Buffer,headers:Readonly<Record<string,string|readonly string[]|undefined>>):Promise<unknown>;}
interface Dependencies{readonly service:Service;authenticate(req:IncomingMessage):Promise<Principal>;readJsonBody(req:IncomingMessage):Promise<unknown>;send(res:ServerResponse,status:number,payload:unknown):void;}
function routeError(message:string,statusCode:number,code:string):Error{return Object.assign(new Error(message),{statusCode,code,expose:true});}
async function rawBody(req:IncomingMessage):Promise<Buffer>{const chunks:Buffer[]=[];let size=0;for await(const chunk of req){const value=Buffer.isBuffer(chunk)?chunk:Buffer.from(chunk);size+=value.length;if(size>1_048_576)throw routeError("支付回调内容过大",413,"PAYMENT_WEBHOOK_TOO_LARGE");chunks.push(value);}return Buffer.concat(chunks);}
function decoded(value:string):string{return decodeURIComponent(value);}
function receipt(res:ServerResponse,send:Dependencies["send"],key:unknown,result:Mutation):void{const normalized=String(key??"").trim();res.setHeader("X-Idempotency-Key",normalized);res.setHeader("X-Idempotency-Replayed",result.replayed?"true":"false");send(res,result.status,result.item);}

export function createPaymentRoutes({service,authenticate,readJsonBody,send}:Dependencies){return async({req,res,url}:RouteContext):Promise<boolean>=>{
  if(url.pathname==="/api/admin/payment-anomalies/summary"&&req.method==="GET"){send(res,200,await service.anomalySummary(await authenticate(req),url.searchParams.get("window_days")));return true;}
  if(url.pathname==="/api/admin/payment-anomalies"&&req.method==="GET"){send(res,200,await service.anomalies(await authenticate(req),{outcome:url.searchParams.get("outcome"),cursor:url.searchParams.get("cursor"),limit:url.searchParams.get("limit")}));return true;}
  const anomalyDetail=url.pathname.match(/^\/api\/admin\/payment-anomalies\/([^/]+)$/u);if(anomalyDetail&&req.method==="GET"){send(res,200,await service.anomalyDetail(await authenticate(req),decoded(anomalyDetail[1]!)));return true;}
  const recovery=url.pathname.match(/^\/api\/orders\/([^/]+)\/payment-intents\/by-idempotency\/([^/]+)$/u);if(recovery&&req.method==="GET"){send(res,200,await service.intentByIdempotencyKey(await authenticate(req),decoded(recovery[1]!),decoded(recovery[2]!)));return true;}
  const intents=url.pathname.match(/^\/api\/orders\/([^/]+)\/payment-intents$/u);if(intents&&req.method==="POST"){const key=req.headers["idempotency-key"],result=await service.createIntent(await authenticate(req),decoded(intents[1]!),await readJsonBody(req),key);receipt(res,send,key,result);return true;}
  const refresh=url.pathname.match(/^\/api\/orders\/([^/]+)\/payment\/refresh$/u);if(refresh&&req.method==="POST"){send(res,200,await service.refresh(await authenticate(req),decoded(refresh[1]!)));return true;}
  const authority=url.pathname.match(/^\/api\/orders\/([^/]+)\/payment$/u);if(authority&&req.method==="GET"){send(res,200,await service.authority(await authenticate(req),decoded(authority[1]!)));return true;}
  const webhook=url.pathname.match(/^\/api\/payments\/provider-events\/([^/]+)$/u);if(webhook&&req.method==="POST"){send(res,200,await service.webhook(decoded(webhook[1]!),await rawBody(req),req.headers));return true;}
  return false;
};}
