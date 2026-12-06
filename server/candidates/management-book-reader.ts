import type { IncomingMessage, ServerResponse } from "node:http";
import type { Database, QueryExecutor } from "../core/database.ts";
import type { IdentityPrincipal } from "../context/account.ts";
import { permissionsFor, type PlatformRole } from "../context/platform-governance.ts";
import type { IdentityProvider } from "../engines/identity-provider.ts";
import { authenticateManagementIdentity, managementRequestDomain } from "../engines/management-identity.ts";
import { createCommerceRoutes } from "../api/routes/commerce-routes.ts";
import { createOrderReviewsRoutes } from "../api/routes/order-reviews-routes.ts";
import { createSettlementRoutes } from "../api/routes/settlement-routes.ts";
import { createCommerceService } from "../orchestration/commerce-service.ts";
import { createOrderReviewsService } from "../orchestration/order-reviews-service.ts";
import { createSettlementService } from "../orchestration/settlement-service.ts";
import { createPostgresCommerceRepository } from "../storage/postgres/commerce-repository.ts";
import { createPostgresOrderReviewsRepository } from "../storage/postgres/order-reviews-repository.ts";
import { createPostgresPlatformGovernanceRepository } from "../storage/postgres/platform-governance-repository.ts";
import { createPostgresSettlementRepository } from "../storage/postgres/settlement-repository.ts";
import { readJsonBody, send } from "../api/http.mjs";
import { isPlatformAfterSaleRead, readPlatformAfterSales } from "./management-after-sale-reads.ts";

export function managementBookScope(method: string, path: string): string | null {
  if(isPlatformAfterSaleRead(method,path))return "platform.after_sales.read";
  if(method==="GET" && /^\/api\/merchant\/orders(?:\/[^/]+)?$/iu.test(path))return "store.orders";
  if(method==="GET" && /^\/api\/merchant\/(?:settlements|settlement-entries|settlement-batches)$/u.test(path))return "store.finance";
  if(method==="GET" && /^\/api\/admin\/orders(?:\/[^/]+)?$/iu.test(path))return "platform.orders.read";
  if(method==="GET" && /^\/api\/admin\/(?:settlement-batches|settlement-adjustments|settlement-reconciliations(?:\/(?:[^/]+\/items|export\.csv))?)$/iu.test(path))return "platform.finance.read";
  if(method==="GET" && path==="/api/admin/order-reviews")return "platform.content.read";
  if(method==="PATCH" && /^\/api\/admin\/order-reviews\/[^/]+$/iu.test(path))return "platform.content.moderate";
  return null;
}

const forbidden=()=>Object.assign(new Error("当前管理账号没有这项权限"),{statusCode:403,code:"PLATFORM_PERMISSION_DENIED",expose:true});

function scopedDatabase(base:Database,principal:IdentityPrincipal,scope:string) {
  const schema=scope.startsWith("store.") ? "ido_store_book" : "ido_platform_book";
  const run = <T>(operation:(tx:QueryExecutor)=>Promise<T>):Promise<T> => base.run(async tx=>{
    await tx.query(`set local search_path=pg_catalog,${schema},pg_temp`);
    await tx.query(`select set_config('ido.book.actor',$1,true),set_config('ido.book.domain',$2,true),set_config('ido.book.issuer',$3,true),
      set_config('ido.book.subject',$4,true),set_config('ido.book.assurance',$5,true),set_config('ido.book.scope',$6,true),set_config('app.account_id',$1,true)`,
      [principal.accountId,principal.accountDomain,principal.issuer,principal.subject,principal.assuranceLevel,scope]);
    if(!(await tx.query("select actor_id from ido_management_book.capability($1)",[scope])).rows.length)throw forbidden();
    return operation(tx);
  });
  const db:Database={run, query:<R extends object>(s:string,p?:readonly unknown[])=>run(tx=>tx.query<R>(s,p)),
    health:()=>base.health(), close:async()=>{}};
  const ensurePrincipal=async(p:IdentityPrincipal)=>{
    if(p!==principal)throw forbidden();
    await db.query("select 1");
  };
  const access=async(id:string)=>{
    if(id!==principal.accountId)throw forbidden();
    const result=await db.query<{roles:PlatformRole[]}>("select roles from ido_management_book.capability($1)",[scope]);
    const roles=result.rows[0]?.roles;
    if(!roles)throw forbidden();
    return {userId:id,roles,permissions:permissionsFor(roles),source:"postgres" as const};
  };
  return {db,ensurePrincipal,access};
}

export function createManagementBookHandler(database:Database,providers:{store:IdentityProvider|null;platform:IdentityProvider|null}) {
  return async(req:IncomingMessage,res:ServerResponse,url:URL)=>{
    const scope=managementBookScope(req.method??"",url.pathname);
    if(!scope)return false;
    const domain=managementRequestDomain(req.url,req.headers["x-ido-identity-scope"],req.method);
    if(!domain || domain!==(scope.startsWith("store.")?"store":"platform"))throw forbidden();
    const p=await authenticateManagementIdentity(providers[domain],req.headers.authorization);
    if(p.accountDomain!==domain || (domain==="store" ? p.role!=="merchant" : p.role!=="admin" || p.assuranceLevel!=="aal2"))throw forbidden();
    const {db,ensurePrincipal,access}=scopedDatabase(database,p,scope);
    if(scope==="platform.after_sales.read"){
      res.setHeader("Cache-Control","no-store");
      send(res,200,await readPlatformAfterSales(db,p.accountId,url));
      return true;
    }
    const governance={...createPostgresPlatformGovernanceRepository(db,true),ensurePrincipal,access};
    const common={authenticate:async()=>p,readJsonBody:(request:IncomingMessage)=>readJsonBody(request,65536),
      send};
    const context={req,res,url};
    if(scope.includes("content.")){
      const service=createOrderReviewsService(createPostgresOrderReviewsRepository(db,true),governance);
      return createOrderReviewsRoutes({...common,service})(context);
    }
    if(scope.includes("finance")){
      const service=createSettlementService({...createPostgresSettlementRepository(db,true,true),ensurePrincipal},governance);
      return createSettlementRoutes({...common,service})(context);
    }
    const service=createCommerceService({...createPostgresCommerceRepository(db,true),ensurePrincipal});
    return createCommerceRoutes({...common,service})(context);
  };
}
