import { timingSafeEqual } from "node:crypto";
import { bindPrivate } from "./private-local-channel.ts";
import type { IncomingMessage,ServerResponse } from "node:http";
import { isIP } from "node:net";
import { dirname } from "node:path";
import { createPostgresDatabase } from "../storage/postgres/database.ts";
import { createKeycloakAccountRemoval } from "../integrations/keycloak-native-accounts.ts";
import type { MobileAuthRetentionResult } from "../context/mobile-auth-retention.ts";
import { createMobileNativeAuthRuntime,loadMobileNativeAuthConfiguration } from "./mobile-native-auth-runtime.ts";
import { identityDeletionBinding,type DeletionEnvironment } from "./account-deletion-process-binding.ts";
import { identityChannel,privateText,readLimited,sendPrivateJson } from "./native-identity-channel.ts";

type RuntimeOptions=Parameters<typeof createMobileNativeAuthRuntime>[0];
const uuid=/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/u;
const permits=(actual:unknown,secret:string)=> typeof actual==="string" && Buffer.byteLength(actual)===Buffer.byteLength(secret)
  && timingSafeEqual(Buffer.from(actual),Buffer.from(secret));
/** Only this process receives the native OAuth gateway, SMS delivery and consumer account-management credentials. */
export async function startNativeIdentityService(env:DeletionEnvironment,
  testing:Pick<RuntimeOptions,"fetch"|"delivery">={}) {
  const expected=identityDeletionBinding(env);
  const web=identityChannel(env,"WEB"), worker=identityChannel(env,"WORKER");
  if(web.path===worker.path || dirname(web.path)===dirname(worker.path) || web.token===worker.token) throw Error("IDENTITY_CHANNELS_NOT_SEPARATED");
  privateText(env.MOBILE_NATIVE_AUTH_CONFIG_PATH!,16384);
  const configuration=loadMobileNativeAuthConfiguration(env);
  if(!configuration || configuration.accountsClientId!==expected.removalClientId) throw Error("IDENTITY_ADMIN_CLIENT_MISMATCH");
  if(!configuration.sms) throw Error("IDENTITY_SMS_CONFIGURATION_REQUIRED");
  const dbUrl=privateText(env.NATIVE_IDENTITY_DATABASE_URL_FILE!,8192), target=new URL(dbUrl);
  if(!["postgres:","postgresql:"].includes(target.protocol) || decodeURIComponent(target.username)!==expected.identityRole ||
    decodeURIComponent(target.pathname)!=="/"+expected.database) throw Error("IDENTITY_DATABASE_MISMATCH");
  const db=createPostgresDatabase({connectionString:dbUrl,applicationName:"ido-private-native-identity",maxConnections:8});
  let browserStop:(()=>Promise<void>)|undefined,workerStop:(()=>Promise<void>)|undefined;
  let runtime:Awaited<ReturnType<typeof createMobileNativeAuthRuntime>>|undefined;
  try{
    const access=await db.query<{ok:boolean}>(`select current_database()=$1 and current_user=$2 and session_user=current_user and
      not (r.rolsuper or r.rolbypassrls or r.rolcreaterole or r.rolcreatedb or r.rolreplication) and
      not pg_has_role(current_user,$3::text,'MEMBER') and not pg_has_role(current_user,$4::text,'MEMBER') and
      not has_schema_privilege(current_user,'public','CREATE') and
      has_function_privilege(current_user,'account_deletion_runtime.identity_for_removal(uuid,uuid)','EXECUTE') and
      has_function_privilege(current_user,'account_deletion_runtime.identity_removed(uuid,uuid,text)','EXECUTE') and
      has_function_privilege(current_user,'account_deletion_runtime.prune_auth()','EXECUTE') and
      not has_function_privilege(current_user,'account_deletion_runtime.claim()','EXECUTE') and
      not has_function_privilege(current_user,'account_deletion_runtime.erase(uuid,uuid)','EXECUTE') and
      not has_table_privilege(current_user,'public.account_deletion_requests','SELECT,INSERT,UPDATE,DELETE') as ok
      from pg_catalog.pg_roles r where r.rolname=current_user`,[expected.database,expected.identityRole,expected.webRole,expected.workerRole]);
    if(access.rows[0]?.ok!==true) throw Error("IDENTITY_DATABASE_GRANTS_INVALID");
    const issuer=new URL(expected.issuer),marker=issuer.pathname.lastIndexOf("/realms/");
    const baseUrl=env.MOBILE_NATIVE_ACCOUNTS_URL ?? issuer.origin+issuer.pathname.slice(0,marker);
    const removal=createKeycloakAccountRemoval({baseUrl,realm:issuer.pathname.slice(marker+8),clientId:configuration.accountsClientId,
      clientSecret:configuration.accountsSecret,...(testing.fetch?{transport:testing.fetch}:{})});
    runtime=await createMobileNativeAuthRuntime({configuration,database:db,issuer:expected.issuer,accountsBaseUrl:baseUrl,trustedProxyHops:1,
      send:sendPrivateJson,reportDeletion:()=>{},reportRetention:event=>console.log(JSON.stringify({code:event.code})),...testing,
      identityService:{networkIdentity(req){
        const address=req.headers["x-ido-network"];return typeof address==="string" && isIP(address)?address:null;
      },async prune(){
        const result=await db.query<{fact:MobileAuthRetentionResult}>("select account_deletion_runtime.prune_auth() fact");
        if(!result.rows[0]?.fact)throw Error("IDENTITY_RETENTION_UNAVAILABLE");return result.rows[0].fact;
      }}});
    const ready=async(res:ServerResponse)=>{
      await db.query("select 1");
      sendPrivateJson(res,200,{database:expected.database,release:expected.release,issuer:expected.issuer});
    };
    const protect=(token:string,run:(req:IncomingMessage,res:ServerResponse)=>Promise<void>)=>async(req:IncomingMessage,res:ServerResponse)=>{
      if(!permits(req.headers["x-ido-channel"],token)){sendPrivateJson(res,403,{error:"forbidden"});return;}
      if(req.method==="GET" && req.url==="/ready"){await ready(res);return;}
      await run(req,res);
    };
    browserStop=await bindPrivate(web.path,protect(web.token,async(req,res)=>{
      if(!["/api/mobile-auth/availability","/api/mobile-auth/challenge","/api/mobile-auth/sms","/api/mobile-auth/password-reset"].includes(req.url ?? "") ||
         !await runtime!.dispatch({req,res,url:new URL(req.url!,"http://localhost")}))sendPrivateJson(res,404,{error:"not_found"});
    }));
    workerStop=await bindPrivate(worker.path,protect(worker.token,async(req,res)=>{
      if(req.url!=="/remove-due" || req.method!=="POST"){sendPrivateJson(res,404,{error:"not_found"});return;}
      const value=JSON.parse((await readLimited(req,256)).toString()) as Record<string,unknown>|null;
      if(!value || Object.keys(value).sort().join(",")!=="requestId,userId" || typeof value.requestId!=="string" ||
          typeof value.userId!=="string" || !uuid.test(value.requestId) || !uuid.test(value.userId)){
        sendPrivateJson(res,400,{error:"invalid_request"});return;
      }
      const ids=[value.requestId,value.userId];
      const outcome=await db.run(async tx=>{
        await tx.query("set local lock_timeout='3s'");
        const {rows}=await tx.query<{issuer:string|null;subject:string|null}>(
          "select issuer,subject from account_deletion_runtime.identity_for_removal($1::uuid,$2::uuid)",ids);
        if(rows.length!==1) throw Error("IDENTITY_REQUEST_NOT_APPROVED");
        const item=rows[0]!;
        let result:"removed"|"absent"|"unlinked";
        if(item.issuer===null && item.subject===null)result="unlinked";
        else if(item.issuer===expected.issuer && typeof item.subject==="string" && uuid.test(item.subject))result=await removal.removeUser(item.subject);
        else throw Error("IDENTITY_TARGET_MISMATCH");
        await tx.query("select account_deletion_runtime.identity_removed($1::uuid,$2::uuid,$3)",[...ids,result]);
        return result;
      });
      sendPrivateJson(res,200,{outcome});
    }));
    runtime.startRetention();
    return {async stop(){
      try {await Promise.all([browserStop!(),workerStop!()]);} finally {try{await runtime!.stop();}finally{await db.close();}}
    }};
  }catch(error){
    try{await Promise.all([browserStop?.(),workerStop?.(),runtime?.stop()]);}finally{await db.close();}
    throw error;
  }
}
