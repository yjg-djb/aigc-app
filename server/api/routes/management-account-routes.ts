import type { IncomingMessage, ServerResponse } from "node:http";
interface Service<P>{list(p:P,q:URLSearchParams):Promise<unknown>;register(p:P,b:unknown,k:unknown):Promise<unknown>;setStatus(p:P,id:string,b:unknown,k:unknown):Promise<unknown>}
export function createManagementAccountRoutes<P>({service,authenticate,readJsonBody,send}:{service:Service<P>;authenticate(req:IncomingMessage):Promise<P>;readJsonBody(req:IncomingMessage):Promise<unknown>;send(res:ServerResponse,status:number,body:unknown):void}){
  return async({req,res,url}:{req:IncomingMessage;res:ServerResponse;url:URL})=>{
    if(url.pathname==="/api/admin/management-accounts"){
      if(req.method==="GET"){send(res,200,await service.list(await authenticate(req),url.searchParams));return true;}
      if(req.method==="POST"){send(res,201,await service.register(await authenticate(req),await readJsonBody(req),req.headers["idempotency-key"]));return true;}
    }
    const match=url.pathname.match(/^\/api\/admin\/management-accounts\/([^/]+)$/u);
    if(match&&req.method==="PATCH"){send(res,200,await service.setStatus(await authenticate(req),match[1]!,await readJsonBody(req),req.headers["idempotency-key"]));return true;}
    return false;
  };
}
