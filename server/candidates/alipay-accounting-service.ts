import {timingSafeEqual} from "node:crypto";
import type {IncomingMessage} from "node:http";
import {Client} from "pg";
import {send,sendError,readJsonBody,initializeRequestContext} from "../api/http.mjs";
import {createRequestIdentityResolver} from "../api/request-identity.ts";
import {createManagementOperationsAuthorization} from "../api/routes/management-operations-authorization.ts";
import {createJwtIdentityProvider} from "../engines/identity-provider.ts";
import {createManagementIdentityProvider,managementRequestDomain,authenticateManagementIdentity} from "../engines/management-identity.ts";
import {createPlatformAuthorizer} from "../orchestration/platform-authorizer.ts";
import {createPostgresPlatformGovernanceRepository} from "../storage/postgres/platform-governance-repository.ts";
import {readIsolatedAlipayAction} from "../storage/postgres/alipay-refund-business-repository.ts";
import {createPostgresCommerceRepository} from "../storage/postgres/commerce-repository.ts";
import {createPostgresDatabase} from "../storage/postgres/database.ts";
import type {IdentityPrincipal} from "../context/account.ts";
import {paymentError} from "../context/payment.ts";
import {normalizeAfterSaleAction,requireAfterSaleUuid} from "../context/after-sales.ts";
import {bindPrivate,privateText} from "./private-local-channel.ts";
import {accountingMode,alipayPublicRoute,genericRefundPath,genericRefundReadPath,type PayEnvironment} from "./alipay-accounting-channel.ts";
import {loadAlipayServerConfiguration} from "./alipay-server-configuration.ts";
import {createAlipayServerRuntime} from "./alipay-server-runtime.ts";

type Testing={identityFetch?:typeof fetch;providerFetch?:typeof fetch;pollMs?:number};
export async function startAlipayAccountingService(env:PayEnvironment,onLockLoss:()=>void,testing:Testing={}) {
  const binding=accountingMode(env,"accounting")!, config=loadAlipayServerConfiguration(env);
  if(!config || !env.OIDC_ISSUER_URL || !env.OIDC_AUDIENCE || env.MANAGEMENT_ACCOUNTS_ENABLED!=="true")
    throw Error("PAYMENT_RUNTIME_IDENTITY_CONFIGURATION_REQUIRED");
  const consumer=createJwtIdentityProvider({issuer:env.OIDC_ISSUER_URL,audience:env.OIDC_AUDIENCE,
    ...(env.OIDC_JWKS_URL?{jwksUrl:env.OIDC_JWKS_URL}:{}),...(testing.identityFetch?{fetch:testing.identityFetch}:{})});
  const platformIdentity=createManagementIdentityProvider(env,"platform",testing.identityFetch);
  if(!platformIdentity)throw Error("PAYMENT_RUNTIME_PLATFORM_IDENTITY_REQUIRED");
  const connection=privateText(env.PAYMENT_RUNTIME_DATABASE_URL_FILE!,8192),url=new URL(connection);
  if(!["postgres:","postgresql:"].includes(url.protocol)||decodeURIComponent(url.username)!==binding.role ||
    decodeURIComponent(url.pathname)!=="/"+binding.database)throw Error("PAYMENT_RUNTIME_WRONG_DATABASE");
  const db=createPostgresDatabase({connectionString:connection,applicationName:"ido-alipay-accounting"});
  const lock=new Client({connectionString:connection,application_name:"ido-alipay-accounting-owner",connectionTimeoutMillis:5000});
  let expectedClose=false,connected=false,settlementHealthy=false,settlement:Promise<void>|undefined;
  let timer:ReturnType<typeof setInterval>|undefined,closeSocket:(()=>Promise<void>)|undefined;
  let runtime:ReturnType<typeof createAlipayServerRuntime>|undefined;
  lock.on("error",()=>{if(!expectedClose)onLockLoss();});
  async function existing(principal:IdentityPrincipal){
    if(!["consumer","platform"].includes(principal.accountDomain ?? "consumer"))throw paymentError("账号体系不适用于此操作",403,"PAYMENT_IDENTITY_DENIED");
    const result=await db.query<{allowed:boolean}>("select ido_alipay_runtime.assert_payment_principal($1::uuid,$2,$3,$4) allowed",
      [principal.accountId,principal.issuer,principal.subject,principal.accountDomain ?? "consumer"]);
    if(result.rows[0]?.allowed!==true)throw paymentError("账号未登记、已停用或身份信息不匹配",403,"PAYMENT_IDENTITY_DENIED");
  }
  const auth=createRequestIdentityResolver(async(req:IncomingMessage)=>{
    const domain=managementRequestDomain(req.url,req.headers["x-ido-identity-scope"],req.method);
    if(domain==="store")throw paymentError("此操作需要匹配的账号体系",403,"PAYMENT_IDENTITY_DENIED");
    const p=domain==="platform"?await authenticateManagementIdentity(platformIdentity,req.headers.authorization):await consumer.authenticate(req.headers.authorization);
    await existing(p);return p;
  });
  const rawPlatform=createPostgresPlatformGovernanceRepository(db,true);
  const authorize=createPlatformAuthorizer({...rawPlatform,ensurePrincipal:existing}).authorize;
  const guard=createManagementOperationsAuthorization({authenticate:auth.authenticate,authorize});
  async function close(){
    expectedClose=true;if(timer)clearInterval(timer);
    const socketResult=await Promise.allSettled([closeSocket?.()]);
    const workerResult=await Promise.allSettled([runtime?.stop(),settlement]);
    const poolResult=await Promise.allSettled([db.close()]);
    if(connected)await lock.end();
    for(const result of [...socketResult,...workerResult,...poolResult])if(result.status==="rejected")throw result.reason;
  }
  try{
    await lock.connect();connected=true;
    const {rows}=await lock.query(`select current_database()=$1 and current_user=$2 and current_user=session_user
      and not(rolsuper or rolbypassrls or rolcreatedb or rolcreaterole or rolreplication)
      and not exists(select 1 from pg_auth_members where member=r.oid)
      and not has_schema_privilege(current_user,'public','CREATE')
      and not has_any_column_privilege(current_user,'public.profiles','INSERT,UPDATE')
      and not has_any_column_privilege(current_user,'public.account_roles','INSERT,UPDATE')
      and has_function_privilege(current_user,'ido_alipay_runtime.assert_payment_principal(uuid,text,text,text)','EXECUTE')
      and has_function_privilege(current_user,'ido_finance_runtime.materialize_completed_sales()','EXECUTE') ok
      from pg_roles r where rolname=current_user`,[binding.database,binding.role]);
    if(rows[0]?.ok!==true)throw Error("PAYMENT_RUNTIME_DATABASE_PRIVILEGES_INVALID");
    const singleton=await lock.query("select pg_try_advisory_lock(hashtextextended('ido-private-alipay-accounting',0)) owned");
    if(singleton.rows[0]?.owned!==true)throw Error("PAYMENT_RUNTIME_ALREADY_ACTIVE");
    const commerce=createPostgresCommerceRepository(db,true);
    runtime=createAlipayServerRuntime({database:db,verifyPrincipal:existing,isolatedAccounting:true,merchant:{...config.options(),fetcher:testing.providerFetch ?? globalThis.fetch,timeoutMs:5000},
      alerts:{deploymentScope:env.DEPLOYMENT_SCOPE ?? "staging",providerCode:env.PAYMENT_RUNTIME_ALERT_PROVIDER ?? "unconfigured"},
      maintenance:{expirePendingOrders:(limit,userId)=>commerce.expirePendingOrders(limit,userId,true)},workerId:"alipay-"+process.pid,pollMs:testing.pollMs,
      authenticate:auth.authenticate,readJsonBody:req=>readJsonBody(req,65536),send});
    function materialize(){
      if(settlement||expectedClose)return;
      settlement=db.query<{changed:number}>("select ido_finance_runtime.materialize_completed_sales() changed")
        .then(({rows:result})=>{if(!Number.isInteger(result[0]?.changed) || result[0]!.changed<0)throw Error("INVALID");settlementHealthy=true;})
        .catch(()=>{settlementHealthy=false;console.warn(JSON.stringify({code:"PAYMENT_SETTLEMENT_MATERIALIZATION_FAILED"}));})
        .finally(()=>{settlement=undefined;});
    }
    closeSocket=await bindPrivate(binding.path,async(req,res)=>{
      initializeRequestContext(req,res);
      try{
        const token=req.headers["x-ido-accounting-channel"];
        if(typeof token!=="string" || Buffer.byteLength(token)!==Buffer.byteLength(binding.token) ||
           !timingSafeEqual(Buffer.from(token),Buffer.from(binding.token))){send(res,403,{code:"PAYMENT_INTERNAL_CHANNEL_DENIED"});return;}
        if(req.headers["x-ido-accounting-release"]!==binding.release || req.headers["x-ido-accounting-database"]!==binding.database || req.headers["x-ido-accounting-role"]!==binding.role){send(res,503,{code:"PAYMENT_RUNTIME_BINDING_MISMATCH"});return;}
        if(!req.url?.startsWith("/") || req.url.startsWith("//")){send(res,404,{code:"NOT_FOUND"});return;}
        const address=new URL(req.url,"http://localhost");
        if(req.method==="GET" && req.url==="/ready"){
          const ready=runtime!.snapshot().workerReady&&settlementHealthy&&!expectedClose;
          send(res,ready?200:503,{workerReady:ready,database:binding.database,release:binding.release,role:binding.role});return;
        }
        const action=req.method==="POST" && !address.search ? genericRefundPath.exec(address.pathname) : null;
        const read=req.method==="GET" && !address.search ? genericRefundReadPath.exec(address.pathname) : null;
        if(!alipayPublicRoute(address.pathname) && !action && !read){send(res,404,{code:"NOT_FOUND"});return;}
        await guard({req,url:address});
        if(read){
          const principal=await auth.authenticate(req);
          const saleId=requireAfterSaleUuid(read[1],"售后单"),key=read[2]?requireAfterSaleUuid(read[2],"操作幂等键"):null;
          const item=await readIsolatedAlipayAction(db,principal.accountId,saleId,key);
          send(res,200,item?{handled:true,item}:{handled:false});return;
        }
        if(action){
          const principal=await auth.authenticate(req),raw=await readJsonBody(req,65536);
          const command=normalizeAfterSaleAction(raw,req.headers["idempotency-key"]);
          if(!["prepare_refund","retry_refund"].includes(command.action))throw paymentError("不支持的退款操作",400,"REFUND_COMMAND_ACTION_INVALID");
          const result=await runtime!.prepareAfterSaleAction(principal,action[1]!,command);
          if(result===false){send(res,200,{handled:false});return;}
          if(!result.actionItem || result.actionItem.id!==result.afterSaleId)throw Error("REFUND_ACTION_RECEIPT_MISSING");
          send(res,200,{handled:true,item:result.actionItem});return;
        }
        if(!await runtime!.dispatch({req,res,url:address}))send(res,404,{code:"NOT_FOUND"});
      }catch(error){
        if(res.headersSent||res.destroyed)return;
        if(error instanceof SyntaxError || (error instanceof Error && "statusCode" in error && typeof error.statusCode==="number" && error.statusCode>=400 && error.statusCode<600))sendError(res,error);
        else{console.warn(JSON.stringify({code:"PAYMENT_ACCOUNTING_INTERNAL_FAILURE",reason:error instanceof Error && "code" in error && /^[A-Z0-9]{5}$/u.test(String(error.code))?String(error.code):"UNKNOWN",relation:error instanceof Error?/^permission denied for (?:table|sequence) ([a-z0-9_]{1,63})$/u.exec(error.message)?.[1]:undefined}));send(res,503,{code:"ALIPAY_RUNTIME_UNAVAILABLE",message:"支付服务暂不可用，请查询原订单状态"});}
      }
    });
    runtime.startWorkers();materialize();timer=setInterval(materialize,30000);timer.unref();
    return {stop:close};
  }catch(error){await close();throw error;}
}
