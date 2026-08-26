import type { IncomingMessage,ServerResponse } from "node:http";

interface Context{readonly req:IncomingMessage;readonly res:ServerResponse;readonly url:URL}
interface Service<P>{
  operations(principal:P):Promise<unknown>;operateManualTask(principal:P,taskId:string,body:unknown):Promise<unknown>;budget(principal:P,kind:unknown):Promise<unknown>;
  recentTemplates(principal:P,limit:unknown):Promise<unknown>;recordTemplate(principal:P,body:unknown):Promise<unknown>;previewDesignContext(principal:P,body:unknown):Promise<unknown>;
  createDesignSession(principal:P,body:unknown):Promise<unknown>;analyzeIntent(principal:P,id:string,body:unknown):Promise<unknown>;createStrategies(principal:P,id:string):Promise<unknown>;
  generateDesign(principal:P,id:string,body:unknown):Promise<unknown>;retryDesign(principal:P,id:string,body:unknown):Promise<unknown>;cancelDesign(principal:P,id:string):Promise<unknown>;
  applyDesign(principal:P,id:string,body:unknown):Promise<unknown>;resetDesign(principal:P,id:string):Promise<unknown>;designSession(principal:P,id:string):Promise<unknown>;
  createDisplaySession(principal:P,body:unknown):Promise<unknown>;latestDisplaySession(principal:P,workKey:unknown):Promise<unknown>;queueDisplayAngle(principal:P,id:string,angle:"front"|"side"|"back"):Promise<unknown>;
  cancelDisplaySession(principal:P,id:string):Promise<unknown>;displaySession(principal:P,id:string):Promise<unknown>;cancelGeneration(principal:P,id:string):Promise<unknown>;
  generation(principal:P,id:string):Promise<unknown>;guide(principal:P,body:unknown):Promise<unknown>;generate(principal:P,kind:"product"|"scene",body:unknown):Promise<unknown>;
}
interface Dependencies<P>{readonly service:Service<P>;readonly realUserTrafficAllowed?:boolean;authenticate(req:IncomingMessage):Promise<P>;readJsonBody(req:IncomingMessage):Promise<unknown>;send(res:ServerResponse,status:number,payload:unknown):void}
function bodyWithKey(req:IncomingMessage,body:unknown):unknown{if(!body||typeof body!=="object"||Array.isArray(body))return body;const input=body as Record<string,unknown>;if(input.idempotency_key)return input;const header=req.headers["idempotency-key"];return{...input,idempotency_key:Array.isArray(header)?header[0]:header};}
function decode(value:string|undefined):string{return decodeURIComponent(value||"");}
export function createAiGenerationRoutes<P>({service,realUserTrafficAllowed=true,authenticate,readJsonBody,send}:Dependencies<P>){return async({req,res,url}:Context):Promise<boolean>=>{
  if(url.pathname==="/api/admin/operations/ai"&&req.method==="GET"){send(res,200,await service.operations(await authenticate(req)));return true;}
  const manual=url.pathname.match(/^\/api\/admin\/operations\/ai\/tasks\/([^/]+)$/u);if(manual&&req.method==="PATCH"){send(res,200,await service.operateManualTask(await authenticate(req),decode(manual[1]),bodyWithKey(req,await readJsonBody(req))));return true;}
  if(!url.pathname.startsWith("/api/ai/"))return false;
  if(!realUserTrafficAllowed){send(res,503,{code:"AI_REAL_USER_TRAFFIC_DISABLED",message:"真实用户 AI 流量尚未开放",retryable:false});return true;}
  if(url.pathname==="/api/ai/budget"&&req.method==="GET"){send(res,200,await service.budget(await authenticate(req),url.searchParams.get("kind")||"product"));return true;}
  if(url.pathname==="/api/ai/templates/recent"&&req.method==="GET"){send(res,200,await service.recentTemplates(await authenticate(req),url.searchParams.get("limit")));return true;}
  if(url.pathname==="/api/ai/templates/recent"&&req.method==="POST"){send(res,200,await service.recordTemplate(await authenticate(req),await readJsonBody(req)));return true;}
  if(url.pathname==="/api/ai/design/context"&&req.method==="POST"){send(res,200,await service.previewDesignContext(await authenticate(req),await readJsonBody(req)));return true;}
  if(url.pathname==="/api/ai/design/sessions"&&req.method==="POST"){send(res,201,await service.createDesignSession(await authenticate(req),await readJsonBody(req)));return true;}
  const designAction=url.pathname.match(/^\/api\/ai\/design\/sessions\/([^/]+)\/(intent|strategies|generate|retry|cancel|apply|reset)$/u);if(designAction&&req.method==="POST"){const principal=await authenticate(req),id=decode(designAction[1]),action=designAction[2];if(action==="intent")send(res,200,await service.analyzeIntent(principal,id,await readJsonBody(req)));else if(action==="strategies")send(res,200,await service.createStrategies(principal,id));else if(action==="generate")send(res,202,await service.generateDesign(principal,id,bodyWithKey(req,await readJsonBody(req))));else if(action==="retry")send(res,202,await service.retryDesign(principal,id,await readJsonBody(req)));else if(action==="cancel")send(res,200,await service.cancelDesign(principal,id));else if(action==="apply")send(res,200,await service.applyDesign(principal,id,await readJsonBody(req)));else send(res,200,await service.resetDesign(principal,id));return true;}
  const design=url.pathname.match(/^\/api\/ai\/design\/sessions\/([^/]+)$/u);if(design&&req.method==="GET"){send(res,200,await service.designSession(await authenticate(req),decode(design[1])));return true;}
  if(url.pathname==="/api/ai/display/sessions"&&req.method==="POST"){send(res,202,await service.createDisplaySession(await authenticate(req),bodyWithKey(req,await readJsonBody(req))));return true;}
  if(url.pathname==="/api/ai/display/sessions/latest"&&req.method==="GET"){send(res,200,await service.latestDisplaySession(await authenticate(req),url.searchParams.get("workKey")));return true;}
  const displayAngle=url.pathname.match(/^\/api\/ai\/display\/sessions\/([^/]+)\/angles\/(front|side|back)$/u);if(displayAngle&&req.method==="POST"){send(res,202,await service.queueDisplayAngle(await authenticate(req),decode(displayAngle[1]),displayAngle[2] as "front"|"side"|"back"));return true;}
  const displayCancel=url.pathname.match(/^\/api\/ai\/display\/sessions\/([^/]+)\/cancel$/u);if(displayCancel&&req.method==="POST"){send(res,200,await service.cancelDisplaySession(await authenticate(req),decode(displayCancel[1])));return true;}
  const display=url.pathname.match(/^\/api\/ai\/display\/sessions\/([^/]+)$/u);if(display&&req.method==="GET"){send(res,200,await service.displaySession(await authenticate(req),decode(display[1])));return true;}
  const generationCancel=url.pathname.match(/^\/api\/ai\/generations\/([^/]+)\/cancel$/u);if(generationCancel&&req.method==="POST"){send(res,200,await service.cancelGeneration(await authenticate(req),decode(generationCancel[1])));return true;}
  const generation=url.pathname.match(/^\/api\/ai\/generations\/([^/]+)$/u);if(generation&&req.method==="GET"){send(res,200,await service.generation(await authenticate(req),decode(generation[1])));return true;}
  if(url.pathname==="/api/ai/orchestrate"&&req.method==="POST"){const principal=await authenticate(req),body=await readJsonBody(req),source=body&&typeof body==="object"&&!Array.isArray(body)?body as Record<string,unknown>:{};if(source.task==="guide"){send(res,200,await service.guide(principal,source.input));return true;}const kind=source.task==="product-generation"?"product":source.task==="display-generation"?"scene":null;if(!kind)throw Object.assign(new Error("不支持的 AI 任务类型"),{statusCode:400,code:"AI_TASK_UNSUPPORTED"});send(res,202,await service.generate(principal,kind,bodyWithKey(req,source.input)));return true;}
  if(url.pathname==="/api/ai/generations"&&req.method==="POST"){send(res,202,await service.generate(await authenticate(req),"product",bodyWithKey(req,await readJsonBody(req))));return true;}
  if(url.pathname==="/api/ai/scenes"&&req.method==="POST"){send(res,202,await service.generate(await authenticate(req),"scene",bodyWithKey(req,await readJsonBody(req))));return true;}
  return false;
};}
