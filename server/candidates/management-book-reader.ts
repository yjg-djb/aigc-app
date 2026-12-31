export { managementRequestDomain } from "../engines/management-identity.ts";
import {managementOperation,storeOperations} from "./management-store-operations.ts";
import {onboardingRepository} from "./management-onboarding.ts";
import {createManagementAccountService} from "../orchestration/management-account-service.ts";
import {createManagementAccountRoutes} from "../api/routes/management-account-routes.ts";
import {createPostgresManagementAccountRepository} from "../storage/postgres/management-account-repository.ts";
import {createStoreOnboardingService} from "../orchestration/store-onboarding-service.ts";
import {createStoreOnboardingRoutes} from "../api/routes/store-onboarding-routes.ts";
import {createMerchantCatalogRoutes} from "../api/routes/merchant-catalog-routes.ts";
import {createProductGovernanceRoutes} from "../api/routes/product-governance-routes.ts";
import {createProductGovernanceService} from "../orchestration/product-governance-service.ts";
import {createPostgresProductGovernanceRepository} from "../storage/postgres/product-governance-repository.ts";
import {variantOperations} from "./management-variant-operations.ts";
import {productCreation} from "./management-product-creation.ts";
import {productChanges} from "./management-product-changes.ts";
import {managementCrowdfunding} from "./management-crowdfunding.ts";
import {managementUserLimits} from "./management-user-limits.ts";
import {managementDirectoryWrites} from "./management-directory-writes.ts";
import {caseOperations} from "./management-content-cases.ts";
import {managementAiCases} from "./management-ai-cases.ts";
import {managementObservation,readObservationContext} from "./management-observation.ts";
import {createRefundInventoryRoutes} from "../api/routes/after-sales-routes.ts";
import {refundInventoryWrites} from "./management-refund-inventory.ts";
import {createRefundInventoryOperations} from "../orchestration/after-sales-service.ts";
import {createPostgresAfterSalesRepository} from "../storage/postgres/after-sales-repository.ts";
import {createExperiencePolicyService} from "../orchestration/ai-experience-policy-service.ts";
import {createExperiencePolicyRoutes} from "../api/routes/ai-experience-policy-routes.ts";
import {readManagementExperiencePolicy,writeManagementExperiencePolicy} from "./management-experience-policy.ts";
import {createObservabilityManagementRoutes} from "../api/routes/observability-routes.ts";
import {createAiManagementRoutes} from "../api/routes/ai-generation-routes.ts";
import {managementAiOperations} from "./management-ai-operations.ts";
import {createAiOperationsRoutes} from "../api/routes/ai-operations-routes.ts";
import {createAiOperationsService} from "../orchestration/ai-operations-service.ts";
import {aiOperationsEnabled} from "./ai-operations-configuration.ts";
import {createCrowdfundingService} from "../orchestration/crowdfunding-service.ts";
import {createCrowdfundingRoutes} from "../api/routes/crowdfunding-routes.ts";
import {createPlatformAuthorizer} from "../orchestration/platform-authorizer.ts";
import {publicationOperations} from "./management-publications.ts";
import {categoryOperations} from "./management-categories.ts";
import {orderOperations} from "./management-order-operations.ts";
import {fulfillmentOperations} from "./management-fulfillment.ts";
import {policyOperations} from "./management-policy.ts";
import {createPlatformGovernanceRoutes} from "../api/routes/platform-governance-routes.ts";
import {createCategoryGovernanceService} from "../orchestration/category-governance-service.ts";
import {createCategoryGovernanceRoutes} from "../api/routes/category-governance-routes.ts";
import {createContentCommunityRoutes} from "../api/routes/content-community-routes.ts";
import {createContentCommunityService} from "../orchestration/content-community-service.ts";
import {createPostgresContentRepository} from "../storage/postgres/content-community-repository.ts";
import {createPlatformSupervisionRoutes} from "../api/routes/platform-supervision-routes.ts";
import {createPlatformSupervisionService} from "../orchestration/platform-supervision-service.ts";
import {createPostgresPlatformSupervisionRepository} from "../storage/postgres/platform-supervision-repository.ts";
import {createPostgresManagementDashboardRepository} from "../storage/postgres/management-dashboard-repository.ts";
import {createPlatformGovernanceService} from "../orchestration/platform-governance-service.ts";
import {createManagementDashboardService} from "../orchestration/management-dashboard-service.ts";
import type { IncomingMessage, ServerResponse } from "node:http";
import type { Database, QueryExecutor } from "../core/database.ts";
import type { IdentityPrincipal } from "../context/account.ts";
import { permissionsFor, type PlatformRole } from "../context/platform-governance.ts";
import type { IdentityProvider } from "../engines/identity-provider.ts";
import { authenticateManagementIdentity, managementRequestDomain } from "../engines/management-identity.ts";
import { createCommerceRoutes } from "../api/routes/commerce-routes.ts";
import { createOrderReviewsRoutes } from "../api/routes/order-reviews-routes.ts";
import { createStoreInboxRoutes } from "../api/routes/store-inbox-routes.ts";
import { createSettlementRoutes } from "../api/routes/settlement-routes.ts";
import { createCommerceService } from "../orchestration/commerce-service.ts";
import { createOrderReviewsService } from "../orchestration/order-reviews-service.ts";
import { createStoreInboxService } from "../orchestration/store-inbox-service.ts";
import { createSettlementService } from "../orchestration/settlement-service.ts";
import { createPostgresCommerceRepository } from "../storage/postgres/commerce-repository.ts";
import { createPostgresOrderReviewsRepository } from "../storage/postgres/order-reviews-repository.ts";
import { createPostgresStoreInboxRepository } from "../storage/postgres/store-inbox-repository.ts";
import { createPostgresPlatformGovernanceRepository } from "../storage/postgres/platform-governance-repository.ts";
import { createPostgresSettlementRepository } from "../storage/postgres/settlement-repository.ts";
import { createPostgresTrustGovernanceRepository } from "../storage/postgres/trust-governance-repository.ts";
import { createTrustGovernanceService } from "../orchestration/trust-governance-service.ts";
import { createTrustGovernanceRoutes } from "../api/routes/trust-governance-routes.ts";
import { createPostgresProductLinkGovernanceRepository } from "../storage/postgres/product-link-governance-repository.ts";
import { createProductLinkGovernanceService } from "../orchestration/product-link-governance-service.ts";
import { createProductLinkGovernanceRoutes } from "../api/routes/product-link-governance-routes.ts";
import { readJsonBody, send } from "../api/http.mjs";
import { managementAfterSaleRead, readManagementAfterSales } from "./management-after-sale-reads.ts";
import {managementAfterSaleAction,managementAfterSaleCollab,handleAfterSaleReview,handleAfterSaleCollab} from "./management-after-sale-actions.ts";

export function managementBookScope(method: string, path: string): string | null {
  const op=managementOperation(method,path);
  if(op) return op;
  if(method==="GET" && path==="/api/merchant/overview")return "store.dashboard";
  if(method==="GET" && (path==="/api/admin/overview" || path==="/api/admin/access"))return "platform.dashboard.read";
  const afterSale=managementAfterSaleRead(method,path);
  if(afterSale)return afterSale.role==="merchant" ? "store.orders" : "platform.after_sales.read";
  if(method==="GET" && /^\/api\/merchant\/orders(?:\/[^/]+)?$/iu.test(path))return "store.orders";
  if(method==="GET" && /^\/api\/merchant\/(?:settlements|settlement-entries|settlement-batches)$/u.test(path))return "store.finance";
  if(method==="GET" && /^\/api\/admin\/orders(?:\/[^/]+)?$/iu.test(path))return "platform.orders.read";
  if(method==="GET" && /^\/api\/admin\/(?:settlement-batches|settlement-adjustments|settlement-reconciliations(?:\/(?:[^/]+\/items|export\.csv))?)$/iu.test(path))return "platform.finance.read";
  if(method==="GET" && path==="/api/admin/order-reviews")return "platform.content.read";
  if(method==="PATCH" && /^\/api\/admin\/order-reviews\/[^/]+$/iu.test(path))return "platform.content.moderate";
  return null;
}

const forbidden=()=>Object.assign(new Error("当前管理账号没有这项权限"),{statusCode:403,code:"PLATFORM_PERMISSION_DENIED",expose:true});

function scopedDatabase(base:Database,principal:IdentityPrincipal,scope:string,operations=false,deployment?:string) {
  const authority=scope.startsWith("store.onboarding.") ? "ido_management_ops.applicant"
    : operations ? (scope.startsWith("platform.") ? "ido_management_ops.platform_actor" : "ido_management_ops.actor") : scope==="store.dashboard" || scope==="platform.dashboard.read" ? "ido_management_book.dashboard_actor" : "ido_management_book.capability";
  const catalogSchema=scope==="store.products.read" || scope==="store.products.edit" || scope==="store.inventory.read" || scope==="store.variants.manage" || scope==="store.policy.read" ? "ido_store_catalog"
    : scope==="platform.catalog.read" ? "ido_catalog_review_v2" : scope==="platform.cases.read" ? "ido_moderation_cases" : null;
  const schema=scope.startsWith("platform.inventory.effects.") ? "ido_refund_inventory" : scope.startsWith("platform.observability.") ? "ido_observation" : scope.startsWith("platform.ai.tickets.") ? "ido_ai_tasks" : operations ? catalogSchema ?? "ido_management_ops" : scope.startsWith("store.") ? "ido_store_book" : "ido_platform_book";
  const run = <T>(operation:(tx:QueryExecutor)=>Promise<T>):Promise<T> => base.run(async tx=>{
    await tx.query(`set local search_path=pg_catalog,${schema},pg_temp`);
    if(deployment)await tx.query("select set_config('ido.book.deployment',$1,true)",[deployment]);
    await tx.query(`select set_config('ido.book.actor',$1,true),set_config('ido.book.domain',$2,true),set_config('ido.book.issuer',$3,true),
      set_config('ido.book.subject',$4,true),set_config('ido.book.assurance',$5,true),set_config('ido.book.scope',$6,true),set_config('app.account_id',$1,true)`,
      [principal.accountId,principal.accountDomain,principal.issuer,principal.subject,principal.assuranceLevel,scope]);
    if(!(await tx.query(`select actor_id from ${authority}($1)`,[scope])).rows.length)throw forbidden();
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
    const result=await db.query<{roles:PlatformRole[]}>(`select roles from ${authority}($1)`,[scope]);
    const roles=result.rows[0]?.roles;
    if(!roles)throw forbidden();
    return {userId:id,roles,permissions:permissionsFor(roles),source:"postgres" as const};
  };
  return {db,ensurePrincipal,access};
}

export function createManagementBookHandler(database:Database,providers:{store:IdentityProvider|null;platform:IdentityProvider|null},operationsDb?:Database) {
  return async(req:IncomingMessage,res:ServerResponse,url:URL)=>{
    if(req.method==="GET" && url.pathname.startsWith("/internal/store-files/")){
      const platformItem=url.pathname.match(/^\/internal\/store-files\/platform-deliveries\/([0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12})$/u);
      if(platformItem && !url.search){
        res.setHeader("Cache-Control","private, no-store");
        const p=await authenticateManagementIdentity(providers.platform,req.headers.authorization);
        if(p.accountDomain!=="platform" || p.role!=="admin" || p.assuranceLevel!=="aal2")throw forbidden();
        const {db}=scopedDatabase(database,p,"platform.orders.read");
        const row=(await db.query<{store_id:string}>("select * from ido_management_book.platform_delivery($1)",[platformItem[1]])).rows[0];
        if(!row)throw Object.assign(Error("未找到订单设计资料"),{statusCode:404,code:"DESIGNER_MERCHANT_DELIVERY_UNAVAILABLE"});
        send(res,200,{actorId:p.accountId,storeId:row.store_id,item:row});
        return true;
      }
      const upload=url.pathname==="/internal/store-files/upload";
      const delivery=url.pathname.match(/^\/internal\/store-files\/deliveries\/([0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12})$/iu);
      if(url.search || (!upload && !delivery))return false;
      const p=await authenticateManagementIdentity(providers.store,req.headers.authorization);
      if(p.accountDomain!=="store" || p.role!=="merchant")throw forbidden();
      if(!operationsDb)throw Object.assign(Error("店铺文件权限服务暂不可用"),{statusCode:503});
      const scope=upload?"store.photo.upload":"store.delivery.read";
      const {db}=scopedDatabase(operationsDb,p,scope,true);
      const row=upload ? (await db.query<{store_id:string}>("select store_id from ido_management_ops.actor($1)",[scope])).rows[0]
        : (await db.query<{store_id:string}>("select * from ido_management_ops.store_delivery($1)",[delivery![1]])).rows[0];
      if(!row)throw Object.assign(Error("未找到本店的订单设计资料"),{statusCode:404,code:"DESIGNER_MERCHANT_DELIVERY_UNAVAILABLE"});
      res.setHeader("Cache-Control","private, no-store");
      send(res,200,{actorId:p.accountId,storeId:row.store_id,...(upload?{}:{item:row})});
      return true;
    }
    const scope=managementBookScope(req.method??"",url.pathname);
    if(!scope)return false;
    const domain=managementRequestDomain(req.url,req.headers["x-ido-identity-scope"],req.method);
    if(!domain || domain!==(scope.startsWith("store.")?"store":"platform"))throw forbidden();
    const p=await authenticateManagementIdentity(providers[domain],req.headers.authorization);
    if(p.accountDomain!==domain || (domain==="store" ? p.role!=="merchant" : p.role!=="admin" || p.assuranceLevel!=="aal2"))throw forbidden();
    const op=managementOperation(req.method??"",url.pathname);
    if(op && !operationsDb)throw Object.assign(new Error("管理业务服务暂不可用"),{statusCode:503,code:"MANAGEMENT_OPERATIONS_UNAVAILABLE"});
    const observation=op?.startsWith("platform.observability.") ? readObservationContext(req.headers["x-ido-observation-runtime"]) : null;
    const {db,ensurePrincipal,access}=scopedDatabase(op && operationsDb ? operationsDb : database,p,scope,!!op,observation?.deploymentScope);
    if(op){
      const afterSaleAction=managementAfterSaleAction(req.method??"",url.pathname);
      if(afterSaleAction)return handleAfterSaleReview(db,p,req,res,afterSaleAction);
      const afterSaleCollab=managementAfterSaleCollab(req.method??"",url.pathname);
      if(afterSaleCollab)return handleAfterSaleCollab(db,p,req,res,url,afterSaleCollab);
      if(op==="platform.store_options.read"){
        const rows=(await db.query<{id:string;name:string}>("select id, name from ido_management_ops.active_store_options()")).rows;
        res.setHeader("Cache-Control","no-store");
        send(res,200,{items:rows});
        return true;
      }
      if(op==="store.inbox.read" || op==="store.inbox.write"){
        const service=createStoreInboxService(createPostgresStoreInboxRepository(db,true));
        return createStoreInboxRoutes({service,authenticate:async()=>p,readJsonBody:request=>readJsonBody(request,65536),send})({req,res,url});
      }
      if(op==="store.reviews.read" || op==="store.reviews.reply"){
        const service=createOrderReviewsService(createPostgresOrderReviewsRepository(db,true));
        return createOrderReviewsRoutes({service,authenticate:async()=>p,readJsonBody:request=>readJsonBody(request,65536),send})({req,res,url});
      }
      if(url.pathname==="/api/merchant/qualification-files" || url.pathname.startsWith("/api/merchant/qualification-files/") || url.pathname==="/api/merchant/store/qualification-renewals" || url.pathname.startsWith("/api/admin/trust/") || /^\/api\/admin\/store-applications\/[^/]+\/qualification-renewals(?:\/[^/]+)?$/u.test(url.pathname)){
        const platformAuth={...createPostgresPlatformGovernanceRepository(db,true),ensurePrincipal,access};
        const service=createTrustGovernanceService(createPostgresTrustGovernanceRepository(db,true),platformAuth);
        return createTrustGovernanceRoutes({service,authenticate:async()=>p,readJsonBody:request=>readJsonBody(request,65536),send})({req,res,url});
      }
      if(url.pathname.startsWith("/api/merchant/store/product-links/")){
        const service=createProductLinkGovernanceService(createPostgresProductLinkGovernanceRepository(db,true));
        return createProductLinkGovernanceRoutes({service,authenticate:async()=>p,readJsonBody:request=>readJsonBody(request,65536),send})({req,res,url});
      }
      if(op.startsWith("store.onboarding.")){
        const service=createStoreOnboardingService(onboardingRepository(db));
        return createStoreOnboardingRoutes({authenticate:async()=>p,...service,send,
          readJsonBody:request=>readJsonBody(request,65536)})({req,res});
      }
      const platform={...createPostgresPlatformGovernanceRepository(db,true),ensurePrincipal,access};
      if(op.startsWith("platform.inventory.effects.")){
        const repo={...createPostgresAfterSalesRepository(db,true),...refundInventoryWrites(db),ensurePrincipal};
        const service=createRefundInventoryOperations(repo,platform);
        return createRefundInventoryRoutes({service,authenticate:async()=>p,readJsonBody,send})({req,res,url});
      }
      if(op.startsWith("platform.ai.experience.")){
        const service=createExperiencePolicyService({read:()=>readManagementExperiencePolicy(db),
          execute:(_actor,command)=>writeManagementExperiencePolicy(db,command)},platform);
        return createExperiencePolicyRoutes({service,authenticate:async()=>p,readJsonBody,send})({req,res,url});
      }
      if(observation){
        const service=managementObservation(db,platform,observation);
        return createObservabilityManagementRoutes({service,authenticate:async()=>p,readJsonBody,send})({req,res,url});
      }
      if(op.startsWith("platform.ai.tickets.")){
        const service=managementAiCases(db,ensurePrincipal);
        return createAiManagementRoutes({service,authenticate:async()=>p,readJsonBody:req=>readJsonBody(req,65536),send})({req,res,url});
      }
      if(op==="platform.cases.read" || op==="platform.cases.manage"){
        const repo={...createPostgresContentRepository(db),...caseOperations(db),ensurePrincipal};
        return createContentCommunityRoutes({service:createContentCommunityService(repo,platform),authenticate:async()=>p,
          optionalAuthenticate:async()=>p,readJsonBody:request=>readJsonBody(request,65536),send})({req,res,url});
      }
      if(op==="platform.ai.read" || op==="platform.ai.manage"){
        const service=createAiOperationsService(managementAiOperations(db),platform,aiOperationsEnabled(process.env));
        return createAiOperationsRoutes({service,authenticate:async()=>p,readJsonBody:req=>readJsonBody(req,65536),send})({req,res,url});
      }
      if(op==="platform.users.read" || op==="platform.tasks.limit"){
        const repo={...createPostgresPlatformSupervisionRepository(db),...managementUserLimits(db)};
        return createPlatformSupervisionRoutes({service:createPlatformSupervisionService(repo,platform,true),
          authenticate:async()=>p,readJsonBody:request=>readJsonBody(request,65536),send})({req,res,url});
      }
      if(op.startsWith("store.crowdfunding.") || op.startsWith("platform.market.") || op==="platform.crowdfunding.review"){
        const service=createCrowdfundingService(managementCrowdfunding(db),ensurePrincipal,createPlatformAuthorizer(platform),
          {publicPhotoBaseUrl:process.env.MANAGEMENT_PRODUCT_PHOTO_BASE});
        return createCrowdfundingRoutes({service,authenticate:async()=>p,optionalAuthenticate:async()=>p,readJsonBody:r=>readJsonBody(r,65536),send})({req,res,url});
      }
      if(op==="platform.directory.read" || op==="platform.directory.manage"){
        const repo={...createPostgresManagementAccountRepository(db),...managementDirectoryWrites(db).directory,
          async list(domain:"store"|"platform",cursor:string|null){
            const rows=(await db.query<{id:string;version:string}>("select * from ido_management_ops.directory_page($1,$2)",[domain,cursor])).rows;
            return {items:rows.slice(0,30).map(row=>({...row,version:Number(row.version)})),next_cursor:rows.length>30?rows[29]!.id:null};
          }};
        const svc=createManagementAccountService(repo,platform,{store:process.env.STORE_OIDC_ISSUER_URL??"",platform:process.env.PLATFORM_OIDC_ISSUER_URL??""});
        return createManagementAccountRoutes({service:svc,authenticate:async()=>p,readJsonBody:request=>readJsonBody(request,65536),send})({req,res,url});
      }
      if(op==="platform.audit.read" || op==="platform.assignments.read" || op==="platform.assignments.manage" || op==="store.policy.read" || op.startsWith("platform.policy.")){
        const service=createPlatformGovernanceService({...platform,...policyOperations(db),...managementDirectoryWrites(db).roles});
        return createPlatformGovernanceRoutes({service,authenticate:async()=>p,readJsonBody:request=>readJsonBody(request,65536),send})({req,res,url});
      }
      if(op==="store.fulfillment.manage" || op==="platform.orders.manage"){
        const repo={...createPostgresCommerceRepository(db,true),...orderOperations(db),...fulfillmentOperations(db),ensurePrincipal};
        return createCommerceRoutes({service:createCommerceService(repo),authenticate:async()=>p,
          readJsonBody:request=>readJsonBody(request,65536),send})({req,res,url});
      }
      if(url.pathname==="/api/admin/product-categories" || url.pathname.startsWith("/api/admin/product-categories/")){
        return createCategoryGovernanceRoutes({service:createCategoryGovernanceService(categoryOperations(db),platform),
          authenticate:async()=>p,readJsonBody:request=>readJsonBody(request,65536),send})({req,res,url});
      }
      if(op.startsWith("platform.publications.")){
        const handlers=publicationOperations(db);
        const common={authenticate:async()=>p,readJsonBody:(request:IncomingMessage)=>readJsonBody(request,65536),send};
        if(op==="platform.publications.review"){
          const repo={...createPostgresContentRepository(db),...handlers.reviews,ensurePrincipal};
          return createContentCommunityRoutes({...common,optionalAuthenticate:async()=>p,service:createContentCommunityService(repo,platform)})({req,res,url});
        }
        const repo={...createPostgresPlatformSupervisionRepository(db,true),...handlers.settings};
        return createPlatformSupervisionRoutes({...common,service:createPlatformSupervisionService(repo,platform)})({req,res,url});
      }
      if(op.startsWith("store.products.") || op==="store.inventory.read" || op==="store.variants.manage" || op==="platform.catalog.read" || op==="platform.catalog.review"){
        const repo={...createPostgresProductGovernanceRepository(db,true),...variantOperations(db),...productCreation(db),...productChanges(db),ensurePrincipal,
          async findActiveStore(accountId:string){
            if(accountId!==p.accountId)throw forbidden();
            const row=(await db.query<{id:string;owner_id:string;name:string}>(
              "select id,owner_id,name from ido_management_ops.owned_store()")).rows[0];
            return row ?? null;
          }};
        return createProductGovernanceRoutes({service:createProductGovernanceService(repo,platform),
          authenticate:async()=>p,readJsonBody:request=>readJsonBody(request,65536),send})({req,res,url});
      }
      return createMerchantCatalogRoutes({service:storeOperations(db,ensurePrincipal,platform,op),authenticate:async()=>p,
        readJsonBody:request=>readJsonBody(request,65536),send})({req,res,url});
    }
    const afterSale=managementAfterSaleRead(req.method??"",url.pathname);
    if(afterSale){
      res.setHeader("Cache-Control","no-store");
      send(res,200,await readManagementAfterSales(db,p.accountId,url,afterSale));
      return true;
    }
    const governance={...createPostgresPlatformGovernanceRepository(db,true),ensurePrincipal,access};
    if(scope==="store.dashboard"){
      const svc=createManagementDashboardService(createPostgresManagementDashboardRepository(db,true,true));
      send(res,200,await svc.merchant(p,url.searchParams.get("store_id")));return true;
    }
    if(scope==="platform.dashboard.read"){
      const svc=createPlatformGovernanceService({...createPostgresPlatformGovernanceRepository(db,true,true),ensurePrincipal,access});
      send(res,200,url.pathname==="/api/admin/access"?await svc.access(p):await svc.overview(p));return true;
    }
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
