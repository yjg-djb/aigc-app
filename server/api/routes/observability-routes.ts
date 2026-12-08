import type { IncomingMessage,ServerResponse } from "node:http";

interface Context{readonly req:IncomingMessage;readonly res:ServerResponse;readonly url:URL;}
interface Principal{readonly accountId:string;readonly subject:string;readonly issuer:string;readonly email:string|null;readonly displayName:string;readonly avatarUrl:string|null;readonly role:"consumer"|"merchant"|"admin";readonly assuranceLevel:"aal1"|"aal2"|null;readonly authenticationMethods:readonly {readonly method:string;readonly timestamp:number}[];}
interface ReceiptResult{readonly accepted:number;readonly idempotencyKey:string;readonly replayed:boolean;}
interface RequeueResult{readonly item:unknown;readonly idempotencyKey:string;readonly replayed:boolean;}
interface Service{telemetry(body:unknown,requestId:string|null,idempotencyKey:unknown):Promise<ReceiptResult>;funnelIngest(principal:Principal,body:unknown,idempotencyKey:unknown):Promise<ReceiptResult>;experience(principal:Principal):Promise<unknown>;funnel(principal:Principal,days:unknown):Promise<unknown>;alertJobs(principal:Principal,query:{scope:unknown;cursor:unknown;limit:unknown}):Promise<unknown>;alertJob(principal:Principal,id:unknown,query:{cursor:unknown;limit:unknown}):Promise<unknown>;requeue(principal:Principal,id:unknown,body:unknown,idempotencyKey:unknown):Promise<RequeueResult>;}
interface Dependencies{readonly service:Service;authenticate(req:IncomingMessage):Promise<Principal>;readJsonBody(req:IncomingMessage,max?:number):Promise<unknown>;send(res:ServerResponse,status:number,payload:unknown):void;}
function requireJson(req:IncomingMessage):void{if(!String(req.headers["content-type"]||"").toLowerCase().startsWith("application/json"))throw Object.assign(new Error("遥测事件必须使用 JSON 提交"),{statusCode:415,code:"TELEMETRY_CONTENT_TYPE_INVALID",expose:true});}
type ManagementService=Pick<Service,"experience"|"funnel"|"alertJobs"|"alertJob"|"requeue">;
export function createObservabilityManagementRoutes({service,authenticate,readJsonBody,send}:Omit<Dependencies,"service"> & {service:ManagementService}){
 return async({req,res,url}:Context):Promise<boolean>=>{const path=url.pathname;
  if(req.method==="GET"&&path==="/api/admin/operations/experience"){send(res,200,await service.experience(await authenticate(req)));return true;}
  if(req.method==="GET"&&path==="/api/admin/operations/funnel"){send(res,200,await service.funnel(await authenticate(req),url.searchParams.get("windowDays")));return true;}
  if(req.method==="GET"&&path==="/api/admin/operations/alert-delivery"){send(res,200,await service.alertJobs(await authenticate(req),{scope:url.searchParams.get("scope"),cursor:url.searchParams.get("cursor"),limit:url.searchParams.get("limit")}));return true;}
  const detail=path.match(/^\/api\/admin\/operations\/alert-delivery\/jobs\/([^/]+)$/u);if(detail&&req.method==="GET"){send(res,200,await service.alertJob(await authenticate(req),decodeURIComponent(detail[1]||""),{cursor:url.searchParams.get("cursor"),limit:url.searchParams.get("limit")}));return true;}
  const requeue=path.match(/^\/api\/admin\/operations\/alert-delivery\/jobs\/([^/]+)\/requeue$/u);if(requeue&&req.method==="POST"){const result=await service.requeue(await authenticate(req),decodeURIComponent(requeue[1]||""),await readJsonBody(req,16*1024),req.headers["idempotency-key"]);res.setHeader("X-Idempotency-Key",result.idempotencyKey);res.setHeader("X-Idempotency-Replayed",result.replayed?"true":"false");send(res,200,result.item);return true;}
  return false;
 };
}
export function createObservabilityRoutes({service,authenticate,readJsonBody,send}:Dependencies){
 const management=createObservabilityManagementRoutes({service,authenticate,readJsonBody,send});
 return async({req,res,url}:Context):Promise<boolean>=>{const path=url.pathname;
  if(req.method==="POST"&&path==="/api/telemetry/client"){requireJson(req);const result=await service.telemetry(await readJsonBody(req,24*1024),String((req as IncomingMessage&{requestId?:string}).requestId||"")||null,req.headers["idempotency-key"]);res.setHeader("X-Idempotency-Key",result.idempotencyKey);res.setHeader("X-Idempotency-Replayed",result.replayed?"true":"false");send(res,202,{accepted:result.accepted});return true;}
  if(req.method==="POST"&&path==="/api/telemetry/funnel"){requireJson(req);const result=await service.funnelIngest(await authenticate(req),await readJsonBody(req,24*1024),req.headers["idempotency-key"]);res.setHeader("X-Idempotency-Key",result.idempotencyKey);res.setHeader("X-Idempotency-Replayed",result.replayed?"true":"false");send(res,202,{accepted:result.accepted});return true;}
  return management({req,res,url});
};}
