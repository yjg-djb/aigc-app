import { request } from "node:http";
import type { IncomingMessage, ServerResponse } from "node:http";
import { checkPrivateSocket,readLimited } from "./private-local-channel.ts";
import { managementBookScope } from "./management-book-reader.ts";
import { observationContextHeader } from "./management-observation.ts";

export function managementSocketPath(value:string|undefined) {
  if(!value || !/^\/[a-zA-Z0-9_./-]{1,98}\.sock$/u.test(value) || value.split("/").some(v=>v==="."||v===".."))throw Error("MANAGEMENT_READ_SOCKET_REQUIRED");
  return value;
}

export function managementBookProxy(env:NodeJS.ProcessEnv) {
  return async({req,res,url}:{req:IncomingMessage;res:ServerResponse;url:URL},reviewBody?:Buffer)=>{
    if(!managementBookScope(req.method??"",url.pathname) || (!env.MANAGEMENT_READ_SOCKET && env.WEB_CONSUMER_IDENTITY_SYNC!=="restricted-v1"))return false;
    try {
      const socketPath=managementSocketPath(env.MANAGEMENT_READ_SOCKET);
      checkPrivateSocket(socketPath);
      const body=reviewBody??(["PATCH","PUT","POST","DELETE"].includes(req.method??"")?await readLimited(req,65536):undefined);
      const headers:Record<string,string>={};
      if(managementBookScope(req.method??"",url.pathname)?.startsWith("platform.observability.")){
        headers["x-ido-observation-runtime"]=observationContextHeader(env);
      }
      for(const name of ["authorization","x-ido-identity-scope","idempotency-key","content-type","x-request-id"]) {
        const value=req.headers[name];if(typeof value==="string")headers[name]=value;
      }
      if(body)headers["content-length"]=String(body.length);
      const response=await new Promise<IncomingMessage>((resolve,reject)=>{
        const upstream=request({socketPath,path:url.pathname+url.search,method:req.method,headers,timeout:12000},resolve);
        upstream.on("timeout",()=>upstream.destroy(Error("MANAGEMENT_READ_TIMEOUT")));
        upstream.on("error",reject);upstream.end(body);
      });
      const payload=await readLimited(response,8*1024*1024);
      if(response.statusCode===409 && response.headers["x-ido-unsupported-review"]==="1")return false;
      const allowed=["content-type","content-disposition","cache-control","x-trace-id","x-request-id","x-idempotency-key","x-idempotency-replayed","x-reconciliation-export-id","x-reconciliation-export-rows","x-reconciliation-export-max-rows","access-control-expose-headers"];
      for(const name of allowed){const value=response.headers[name];if(typeof value==="string")res.setHeader(name,value);}
      res.writeHead(response.statusCode??503);res.end(payload);
    } catch {
      throw Object.assign(Error("管理查询暂时不可用"),{statusCode:503,code:"MANAGEMENT_READ_UNAVAILABLE",expose:true});
    }
    return true;
  };
}

