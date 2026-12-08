import type { IncomingMessage,ServerResponse } from "node:http";
import { send } from "../http.mjs";

export function createDesignerMerchantDeliveryRoutes<Principal>(options:{
  authenticate(req:IncomingMessage):Promise<Principal>;
  read(principal:Principal,itemId:string,signal:AbortSignal,req:IncomingMessage):Promise<{bytes:Uint8Array;contentType:string}>;
}) {
  return async({req,res,url}:{req:IncomingMessage;res:ServerResponse;url:URL})=>{
    const match=url.pathname.match(/^\/api\/merchant\/order-items\/([0-9a-f-]+)\/design-content$/u);
    if(!match)return false;
    res.setHeader("Cache-Control","private, no-store");res.setHeader("X-Content-Type-Options","nosniff");
    if(req.method!=="GET"){send(res,405,{code:"METHOD_NOT_ALLOWED"});return true;}
    const stop=new AbortController(),abort=()=>stop.abort();req.on("aborted",abort);res.on("close",abort);
    let authenticated=false;
    try {
      const principal=await options.authenticate(req);authenticated=true;
      const result=await options.read(principal,match[1]!,stop.signal,req);stop.signal.throwIfAborted();
      res.setHeader("Content-Type",result.contentType);res.setHeader("Content-Length",result.bytes.byteLength);
      res.setHeader("Content-Disposition","attachment; filename=\"order-design\"");res.end(Buffer.from(result.bytes));
    }catch(error){
      if(!res.destroyed&&!res.writableEnded){
        const status=(error as {statusCode?:unknown}|null)?.statusCode;
        const code=(error as {code?:unknown}|null)?.code;
        const auth=!authenticated&&(status===401||status===403);
        send(res,auth?status:code==="DESIGNER_MERCHANT_DELIVERY_UNAVAILABLE"?404:503,{code:auth?"DESIGNER_MERCHANT_AUTH_REQUIRED":"DESIGNER_MERCHANT_DELIVERY_UNAVAILABLE",message:"订单设计资料暂不可读取。"});
      }
    }finally{req.removeListener("aborted",abort);res.removeListener("close",abort);}
    return true;
  };
}
