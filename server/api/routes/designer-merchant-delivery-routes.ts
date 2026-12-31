import type { IncomingMessage,ServerResponse } from "node:http";
import { pipeline } from "node:stream/promises";
import { send } from "../http.mjs";

const MERCHANT_DESIGN_CONTENT_PATH=/^\/api\/merchant\/order-items\/([0-9a-f-]+)\/design-content$/u;
const ADMIN_DESIGN_CONTENT_PATH=/^\/api\/admin\/order-items\/([0-9a-f-]+)\/design-content$/u;

export function createDesignerMerchantDeliveryRoutes<Principal>(options:{
  authenticate(req:IncomingMessage):Promise<Principal>;
  read(principal:Principal,itemId:string,signal:AbortSignal,req:IncomingMessage):Promise<{bytes:Uint8Array;contentType:string}>;
  readAdmin?(principal:Principal,itemId:string,signal:AbortSignal,req:IncomingMessage):Promise<{bytes:Uint8Array;contentType:string}>;
}) {
  return async({req,res,url}:{req:IncomingMessage;res:ServerResponse;url:URL})=>{
    const merchantMatch=url.pathname.match(MERCHANT_DESIGN_CONTENT_PATH);
    const adminMatch=merchantMatch?null:url.pathname.match(ADMIN_DESIGN_CONTENT_PATH);
    const isAdminRoute=Boolean(adminMatch);
    const itemId=merchantMatch?.[1]??adminMatch?.[1];
    if(!itemId)return false;
    res.setHeader("Cache-Control","private, no-store");res.setHeader("X-Content-Type-Options","nosniff");
    if(req.method!=="GET"){send(res,405,{code:"METHOD_NOT_ALLOWED"});return true;}
    const stop=new AbortController(),abort=()=>stop.abort();req.on("aborted",abort);res.on("close",abort);
    let authenticated=false;
    try {
      const principal=await options.authenticate(req);authenticated=true;
      const domain=(principal as {accountDomain?:unknown}|null)?.accountDomain;
      if(isAdminRoute&&domain!=="platform"){
        throw Object.assign(new Error("当前账号无权通过平台入口读取订单设计资料。"),{statusCode:403,code:"PLATFORM_PERMISSION_DENIED"});
      }
      if(!isAdminRoute&&domain==="platform"){
        throw Object.assign(new Error("订单设计资料暂不可读取。"),{statusCode:404,code:"DESIGNER_MERCHANT_DELIVERY_UNAVAILABLE"});
      }
      const result=isAdminRoute&&options.readAdmin
        ?await options.readAdmin(principal,itemId,stop.signal,req)
        :await options.read(principal,itemId,stop.signal,req);
      stop.signal.throwIfAborted();
      res.setHeader("Content-Type",result.contentType);res.setHeader("Content-Length",result.bytes.byteLength);
      res.setHeader("Content-Disposition","attachment; filename=\"order-design\"");
      // Bytes have passed the digest and final permission check. Stream with backpressure,
      // without a second full-size copy or a public/signed URL.
      function* chunks(bytes:Uint8Array) {
        const size=64*1024;
        for(let offset=0;offset<bytes.length;offset+=size)yield bytes.subarray(offset,offset+size);
      }
      await pipeline(chunks(result.bytes),res,{signal:stop.signal});
    }catch(error){
      if(res.headersSent && !res.writableEnded){res.destroy();return true;}
      if(!res.destroyed&&!res.writableEnded){
        const status=(error as {statusCode?:unknown}|null)?.statusCode;
        const code=(error as {code?:unknown}|null)?.code;
        const auth=!authenticated&&(status===401||status===403);
        const platformDenied=isAdminRoute&&status===403&&(code==="PLATFORM_PERMISSION_DENIED"||code==="AAL2_REQUIRED");
        send(
          res,
          auth?status:platformDenied?403:code==="DESIGNER_MERCHANT_DELIVERY_UNAVAILABLE"?404:503,
          {
            code:auth?"DESIGNER_MERCHANT_AUTH_REQUIRED":platformDenied?String(code):"DESIGNER_MERCHANT_DELIVERY_UNAVAILABLE",
            message:platformDenied&&error instanceof Error&&error.message?error.message:"订单设计资料暂不可读取。",
          },
        );
      }
    }finally{req.removeListener("aborted",abort);res.removeListener("close",abort);}
    return true;
  };
}
