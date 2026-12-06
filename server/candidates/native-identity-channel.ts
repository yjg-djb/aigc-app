import { checkPrivateSocket,privateText,readLimited } from "./private-local-channel.ts";
export {privateText,readLimited} from "./private-local-channel.ts";
import { request, type IncomingMessage, type ServerResponse } from "node:http";
import { isIP } from "node:net";
import { isAbsolute } from "node:path";
import { requestClientAddress } from "../api/request-security.ts";
import type { Database } from "../core/database.ts";
import { externalDeletionAvailable, verifyDeletionLogin, type DeletionBinding, type DeletionEnvironment } from "./account-deletion-process-binding.ts";

export function identityChannel(env:DeletionEnvironment, caller:"WEB"|"WORKER") {
  const path=env["NATIVE_IDENTITY_"+caller+"_SOCKET"] ?? "";
  if (!isAbsolute(path) || !/^\/[a-zA-Z0-9_./-]{1,98}\.sock$/u.test(path) || path.split("/").some(p=>p==="." || p===".."))
    throw Error("IDENTITY_SOCKET_INVALID");
  const token=privateText(env["NATIVE_IDENTITY_"+caller+"_TOKEN_FILE"] ?? "",128);
  if (!/^[a-zA-Z0-9_-]{43,86}$/u.test(token)) throw Error("IDENTITY_CHANNEL_TOKEN_INVALID");
  return {path,token};
}
type Channel=ReturnType<typeof identityChannel>;
export function socketCall(channel:Channel,method:"GET"|"POST",path:string, body?:Buffer,contentType?:string,network?:string,onSent?:()=>void) {
  return new Promise<{status:number;body:Buffer}>((resolve,reject)=>{
    // Authenticate the server endpoint as well as the caller. Each peer sees a privately mounted,
    // identity-owned directory that it cannot modify, even if it can read its own channel token.
    checkPrivateSocket(channel.path);
    const req=request({socketPath:channel.path,path,method,headers:{"x-ido-channel":channel.token,
      ...(contentType?{"content-type":contentType}:{}),...(network?{"x-ido-network":network}:{})}},
      async res=>{
        try{
          if (!/^application\/json(?:\s*;|$)/iu.test(res.headers["content-type"] ?? "")) throw Error("IDENTITY_PROTOCOL_INVALID");
          resolve({status:res.statusCode ?? 503,body:await readLimited(res,32768)});
        }catch(error){reject(error);}
      });
    const timer=setTimeout(()=>req.destroy(Error("IDENTITY_CHANNEL_TIMEOUT")),path==="/remove-due"?25000:16000);
    if(onSent)req.once("finish",onSent);
    req.once("close",()=>clearTimeout(timer));req.once("error",reject);req.end(body);
  });
}
export async function identityReady(channel:Channel,expected:DeletionBinding) {
  const res=await socketCall(channel,"GET","/ready");
  const data=JSON.parse(res.body.toString()) as Record<string,unknown>;
  if (res.status!==200 || data.release!==expected.release || data.issuer!==expected.issuer || data.database!==expected.database)
    throw Error("IDENTITY_CHANNEL_BINDING_MISMATCH");
}
export function sendPrivateJson(res:ServerResponse,status:number,payload:unknown) {
  res.writeHead(status,{"content-type":"application/json","cache-control":"no-store","pragma":"no-cache","x-content-type-options":"nosniff",
    ...(status===429?{"retry-after":"60"}:{})});
  res.end(JSON.stringify(payload));
}
const base="/api/mobile-auth";
const paths=new Set([base+"/sms",base+"/challenge",base+"/password-reset"]);
export async function createExternalMobileAuth(env:DeletionEnvironment,db:Database,expected:DeletionBinding,trustedProxyHops:number) {
  if (!Number.isInteger(trustedProxyHops) || trustedProxyHops<1) throw Error("MOBILE_NATIVE_AUTH_CLIENT_ADDRESS_REQUIRED");
  const channel=identityChannel(env,"WEB");
  await verifyDeletionLogin(db,expected,false);
  await identityReady(channel,expected);
  return {
    startRetention(){ /* Owned by the isolated identity process. */ },
    async stop(){ /* Each request owns its local socket. */ },
    deletionAvailable:()=>externalDeletionAvailable(db,expected),
    snapshot:()=>({configured:true,deletion:{mode:"external"}}),
    async dispatch({req,res,url}:{req:IncomingMessage;res:ServerResponse;url:URL}) {
      if(url.pathname!==base && !url.pathname.startsWith(base+"/")) return false;
      let submitted=false;
      try {
        const isAvailability=req.method==="GET" && url.pathname===base+"/availability";
        if (url.search || !(isAvailability || req.method==="POST" && paths.has(url.pathname))) {
          sendPrivateJson(res,404,{code:"NOT_FOUND",error:"not_found"}); return true;
        }
        if(req.headers.authorization || req.headers.cookie || req.headers.origin) {
          sendPrivateJson(res,400,{code:"INVALID_REQUEST",error:"invalid_request"}); return true;
        }
        const network=requestClientAddress(req,trustedProxyHops);
        if(!isIP(network)) throw Error("IDENTITY_MISSING_NETWORK");
        const body=isAvailability?undefined:await readLimited(req,32768);
        const response=await socketCall(channel,isAvailability?"GET":"POST",url.pathname,body,req.headers["content-type"],network,()=>{submitted=true;});
        sendPrivateJson(res,response.status,JSON.parse(response.body.toString()));
      }catch(error){
        const tooLarge=error instanceof Error && error.message==="IDENTITY_MESSAGE_TOO_LARGE";
        if(!res.destroyed) {
          if(submitted && url.pathname===base+"/password-reset") {
            // A response lost after the reset reached the identity service cannot prove the password stayed unchanged.
            sendPrivateJson(res,503,{code:"PASSWORD_RESET_OUTCOME_UNKNOWN",error:"password_reset_outcome_unknown",details:{confirmationRequired:true,outcome:"unknown"}});
          }else sendPrivateJson(res,tooLarge?413:503,tooLarge?{code:"INVALID_REQUEST",error:"invalid_request"}:
            {code:"TEMPORARILY_UNAVAILABLE",error:"temporarily_unavailable"});
        }
      }
      return true;
    },
  };
}
