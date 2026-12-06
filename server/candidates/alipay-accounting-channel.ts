import {readAfterSaleActionBody} from "../api/routes/after-sales-routes.ts";
import {readJsonBody,send} from "../api/http.mjs";
import {AsyncLocalStorage} from "node:async_hooks";
import {isAbsolute} from "node:path";
import {setInterval,clearInterval} from "node:timers";
import {request,type IncomingMessage,type ServerResponse} from "node:http";
import type {QueryExecutor} from "../core/database.ts";
import type {AfterSaleRefundActions} from "../orchestration/after-sales-service.ts";
import {paymentError} from "../context/payment.ts";
import {privateText,checkPrivateSocket,readLimited} from "./private-local-channel.ts";

const scheduleHeartbeat: (callback:()=>void,periodMs:number)=>NodeJS.Timeout=setInterval;

export type PayEnvironment=Readonly<Record<string,string|undefined>>;
const common=["PAYMENT_RUNTIME_DATABASE","PAYMENT_RUNTIME_DB_ROLE","PAYMENT_RUNTIME_SOCKET","PAYMENT_RUNTIME_TOKEN_FILE"];
export const paymentRuntimeKeys=["PAYMENT_RUNTIME_MODE",...common,"PAYMENT_RUNTIME_DATABASE_URL_FILE"];
const denied=()=>Error("PAYMENT_RUNTIME_CONFIGURATION_INVALID");
/** Static validation is shared by the captured startup profile and the process that opens the channel. */
export function accountingConfiguration(env:PayEnvironment,expected:"external"|"accounting") {
  const mode=env.PAYMENT_RUNTIME_MODE;
  if(mode===undefined || mode==="legacy"){
    if(expected==="accounting" || [...common,"PAYMENT_RUNTIME_DATABASE_URL_FILE"].some(k=>env[k]!==undefined))throw denied();
    return null;
  }
  if(mode!==expected || common.some(k=>!env[k]) || !/^[A-Za-z0-9_]{1,63}$/u.test(env.PAYMENT_RUNTIME_DATABASE!) ||
     !/^[a-z][a-z0-9_]{0,62}$/u.test(env.PAYMENT_RUNTIME_DB_ROLE!) || !/^[a-f0-9]{40}$/u.test(env.APP_RELEASE_SHA ?? ""))throw denied();
  if(expected==="external" ? env.ALIPAY_SERVER_CONFIG_PATH!==undefined || env.PAYMENT_RUNTIME_DATABASE_URL_FILE!==undefined ||
     env.STRIPE_SECRET_KEY!==undefined || env.STRIPE_WEBHOOK_SECRET!==undefined :
     !env.ALIPAY_SERVER_CONFIG_PATH || !env.PAYMENT_RUNTIME_DATABASE_URL_FILE || env.DATABASE_URL!==undefined ||
     ["MOBILE_NATIVE_AUTH_CONFIG_PATH","NATIVE_IDENTITY_DATABASE_URL_FILE","ACCOUNT_DELETION_WORKER_DATABASE_URL_FILE","ACCOUNT_DELETION_WORKER_IDENTITY_FILE","ACCOUNT_DELETION_JOURNAL_KEY_PATH","NATIVE_IDENTITY_WORKER_TOKEN_FILE","NATIVE_IDENTITY_WEB_TOKEN_FILE"].some(key=>env[key]!==undefined))throw denied();
  const path=env.PAYMENT_RUNTIME_SOCKET!,tokenFile=env.PAYMENT_RUNTIME_TOKEN_FILE!;
  if(!/^\/[a-zA-Z0-9_./-]{1,98}\.sock$/u.test(path) || path.startsWith("//") || path.split("/").some(p=>p==="."||p==="..")
    || !isAbsolute(tokenFile) || tokenFile!==tokenFile.trim() || tokenFile.startsWith("//") || tokenFile.startsWith("\\\\"))throw denied();
  return {path,tokenFile,role:env.PAYMENT_RUNTIME_DB_ROLE!,database:env.PAYMENT_RUNTIME_DATABASE!,release:env.APP_RELEASE_SHA!};
}
export function accountingMode(env:PayEnvironment,expected:"external"|"accounting") {
  const config=accountingConfiguration(env,expected);
  if(!config)return null;
  const {tokenFile,...binding}=config;
  const token=privateText(tokenFile,128);
  if(!/^[A-Za-z0-9_-]{43,86}$/u.test(token))throw denied();
  return {...binding,token};
}
export type PayBinding=NonNullable<ReturnType<typeof accountingMode>>;
export async function verifyExternalPaymentLogin(db:QueryExecutor,binding:PayBinding){
  const {rows}=await db.query<{allowed:boolean}>(`select current_database()=$1 and session_user=current_user and current_user<>$2
    and not(rolsuper or rolbypassrls or rolcreaterole or rolcreatedb or rolreplication)
    and not pg_has_role(current_user,$2::text,'MEMBER')
    and exists(select 1 from pg_proc p join pg_namespace n on n.oid=p.pronamespace where n.nspname='ido_alipay_runtime' and p.proname='post_collected_payment')
    and exists(select 1 from pg_proc p join pg_namespace n on n.oid=p.pronamespace where n.nspname='ido_finance_runtime' and p.proname='materialize_completed_sales')
    and not exists(select 1 from pg_proc p join pg_namespace n on n.oid=p.pronamespace
      where n.nspname in ('ido_alipay_runtime','ido_finance_runtime') and has_function_privilege(current_user,p.oid,'EXECUTE'))
    and not has_any_column_privilege(current_user,'public.payment_provider_events','INSERT,UPDATE')
    and not has_any_column_privilege(current_user,'public.payments','INSERT,UPDATE')
    and not has_any_column_privilege(current_user,'public.payment_refund_events','INSERT,UPDATE')
    and not has_any_column_privilege(current_user,'public.store_settlement_entries','INSERT,UPDATE')
    as allowed from pg_roles where rolname=current_user`,[binding.database,binding.role]);
  if(rows[0]?.allowed!==true)throw Error("PAYMENT_RUNTIME_WEB_PRIVILEGES_INVALID");
}
const uuid="[0-9a-f-]{36}";
const order=new RegExp("^/api/orders/"+uuid+"/(payment|payment/refresh|payment-intents|payment-intents/by-idempotency/"+uuid+"(?:/alipay-app-action)?)$","u");
const manager=new RegExp("^/api/admin/(?:alipay-refunds(?:/"+uuid+"(?:/recheck)?)?|after-sales/"+uuid+"/alipay-refund|payment-anomalies(?:/(?:summary|"+uuid+"))?|payment-operations/(?:summary|orphans|query-backlog|query-jobs))$","u");
export const genericRefundPath=new RegExp("^/api/admin/after-sales/("+uuid+")/actions$","u");
export const genericRefundReadPath=new RegExp("^/api/admin/after-sales/("+uuid+")(?:"+
  "/action-receipts/("+uuid+"))?$","u");
export function alipayPublicRoute(path:string){return path==="/api/payments/provider-events/alipay" || order.test(path) || manager.test(path);}
export function paymentIpc(binding:PayBinding,path:string,method:string,headers:Record<string,string>,body?:Buffer) {
  return new Promise<{status:number;body:Buffer;headers:Record<string,string>}>((resolve,reject)=>{
    checkPrivateSocket(binding.path);
    const req=request({socketPath:binding.path,path,method,headers:{...headers,"x-ido-accounting-channel":binding.token,"x-ido-accounting-release":binding.release,"x-ido-accounting-database":binding.database,"x-ido-accounting-role":binding.role}},
      async res=>{
        try{
          const out:Record<string,string>={};
          for(const key of ["content-type","cache-control","pragma","x-idempotency-key","x-idempotency-replayed","retry-after"]){
            if(typeof res.headers[key]==="string")out[key]=res.headers[key];
          }
          resolve({status:res.statusCode ?? 503,headers:out,body:await readLimited(res,4*1024*1024)});
        }catch(error){reject(error);}
      });
    const timer=setTimeout(()=>req.destroy(Error("PAYMENT_RUNTIME_TIMEOUT")),20000);
    req.once("close",()=>clearTimeout(timer));req.once("error",reject);req.end(body);
  });
}
const unavailable=()=>paymentError("支付宝服务暂不可用，请查询原订单状态",503,"ALIPAY_RUNTIME_UNAVAILABLE");
function forwardHeaders(req:IncomingMessage) {
  const headers:Record<string,string>={};
  for(const k of ["content-type","authorization","idempotency-key","x-ido-identity-scope"]){
    const v=req.headers[k];if(Array.isArray(v))throw unavailable();if(typeof v==="string")headers[k]=v;
  }
  return headers;
}
export function createExternalAlipayRuntime(binding:PayBinding) {
  const context=new AsyncLocalStorage<IncomingMessage>();
  const otherChannel=new WeakSet<IncomingMessage>();
  let workerReady=false,stopping=false,lastSeen=0,poll:Promise<void>|undefined,timer:NodeJS.Timeout|undefined;
  function probe(){
    if(poll||stopping)return;
    poll=paymentIpc(binding,"/ready","GET",{}).then(reply=>{
      const data=JSON.parse(reply.body.toString());
      if(data.release!==binding.release || data.database!==binding.database || data.role!==binding.role)throw unavailable();
      workerReady=reply.status===200&&data.workerReady===true;lastSeen=Date.now();
    }).catch(()=>{workerReady=false;}).finally(()=>{poll=undefined;});
  }
  const refundActions:AfterSaleRefundActions={async prepare(_principal,id,input){
    const req=context.getStore(),match=genericRefundPath.exec(new URL(req?.url ?? "/","http://localhost").pathname);
    if(req && otherChannel.has(req) && match?.[1]===id && req.method==="POST" &&
      String(req.headers["idempotency-key"] ?? "").trim().toLowerCase()===input.idempotencyKey)return false;
    throw unavailable();
  }};
  return {
    refundActions,
    async dispatchAfterSaleAction({req,res,url}:{req:IncomingMessage;res:ServerResponse;url:URL}){
      const write=req.method==="POST" ? genericRefundPath.exec(url.pathname) : null;
      const read=req.method==="GET" ? genericRefundReadPath.exec(url.pathname) : null;
      if(!write && !read)return false;
      let original:Buffer|undefined;
      if(write){
        const body=await readAfterSaleActionBody(req,readJsonBody);
        const action=body && typeof body==="object" && "action" in body ? String(body.action).trim() : "";
        if(action!=="prepare_refund" && action!=="retry_refund")return false;
        if(req.headers["content-encoding"])throw paymentError("不支持压缩的退款请求",400,"REFUND_COMMAND_ACTION_INVALID");
        original=Buffer.from(JSON.stringify(body));
        if(original.length>65536)throw paymentError("退款操作请求内容过长",413,"REFUND_COMMAND_ACTION_INVALID");
      }
      let response:Awaited<ReturnType<typeof paymentIpc>>;
      try{response=await paymentIpc(binding,url.pathname,req.method!,forwardHeaders(req),original);}
      catch{throw unavailable();}
      if(response.status!==200){res.writeHead(response.status,response.headers);res.end(response.body);return true;}
      const result=JSON.parse(response.body.toString());
      if(result.handled===false){if(write)otherChannel.add(req);return false;}
      const id=(write??read)![1]!.toLowerCase(),key=read?.[2]?.toLowerCase();
      if(result.handled!==true || !result.item)throw unavailable();
      if(key ? result.item.request_id!==id || result.item.idempotency_key!==key : result.item.id!==id)throw unavailable();
      send(res,200,result.item);return true;
    },
    withAfterSaleRequest<T>(req:IncomingMessage,action:()=>T){return context.run(req,action);},
    startWorkers(){if(!timer){probe();timer=scheduleHeartbeat(probe,5000);timer.unref();}},
    async stop(){stopping=true;if(timer)clearInterval(timer);await poll;},
    snapshot(){return {configured:true,provider:"alipay",contract:"alipay-server-v1",workerReady:!stopping&&workerReady&&Date.now()-lastSeen<=15000,stopping};},
    async dispatch({req,res,url}:{req:IncomingMessage;res:ServerResponse;url:URL}){
      if(!alipayPublicRoute(url.pathname))return false;
      if(!["GET","POST"].includes(req.method ?? ""))return false;
      if(req.headers["content-encoding"])throw paymentError("不支持压缩的支付宝请求",400,"ALIPAY_NOTIFICATION_INVALID");
      const headers=forwardHeaders(req);
      let original:Buffer|undefined;
      if(req.method==="POST")try{original=await readLimited(req,65536);}catch(error){
        if(error instanceof Error && error.message==="IDENTITY_MESSAGE_TOO_LARGE")throw paymentError("请求内容超长",400,"ALIPAY_NOTIFICATION_INVALID");
        throw error;
      }
      let result:Awaited<ReturnType<typeof paymentIpc>>;
      try{result=await paymentIpc(binding,url.pathname+url.search,req.method!,headers,original);}catch{throw unavailable();}
      const isWebhook=url.pathname==="/api/payments/provider-events/alipay";
      if(isWebhook && result.status===200 && (result.body.toString()!=="success" || !result.headers["content-type"]?.startsWith("text/plain")))throw unavailable();
      res.writeHead(result.status,result.headers);res.end(result.body);return true;
    },
  };
}
