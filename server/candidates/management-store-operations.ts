import { type Database, type QueryExecutor } from "../core/database.ts";
import type { IdentityPrincipal } from "../context/account.ts";
import type { PlatformGovernanceRepository } from "../context/platform-governance.ts";
import { evaluateManufacturingBinding, merchantCatalogError, type ManagedProduct } from "../context/merchant-catalog.ts";
import { createMerchantCatalogService } from "../orchestration/merchant-catalog-service.ts";
import { catalogImportOperations } from "./management-catalog-import.ts";
import { createPostgresMerchantCatalogRepository, mapManagedStore, mapManufacturingProfile, mapProductTemplate } from "../storage/postgres/merchant-catalog-repository.ts";

import {managementAfterSaleAction,managementAfterSaleCollab} from "./management-after-sale-actions.ts";
export function managementOperation(method:string, path:string):string|null {
  const review=managementAfterSaleAction(method,path);
  if(review)return review.role==="merchant"?"store.fulfillment.manage":"platform.orders.manage";
  const collab=managementAfterSaleCollab(method,path);
  if(collab)return collab.role==="merchant"?"store.fulfillment.manage":method==="GET"?"platform.after_sales.read":"platform.orders.manage";
  if(method==="GET" && path==="/api/admin/store-options")return "platform.store_options.read";
  if(method==="GET" && /^\/api\/admin\/refund-inventory\/(?:summary|effects(?:\/[^/]+(?:\/compensation-receipts\/[^/]+)?)?)$/u.test(path))return "platform.inventory.effects.read";
  if(method==="POST" && /^\/api\/admin\/refund-inventory\/(?:effects\/[^/]+\/compensations|compensations\/[^/]+\/actions)$/u.test(path))return "platform.inventory.effects.manage";
  if(method==="PATCH" && /^\/api\/admin\/orders\/[^/]+$/u.test(path))return "platform.orders.manage";
  if(method==="POST" && path==="/api/admin/ai-experience-policy")return "platform.ai.experience.edit";
  if(method==="GET" && path==="/api/admin/ai-experience-policy")return "platform.ai.experience.read";
  if(method==="GET" && /^\/api\/admin\/operations\/(?:experience|funnel|alert-delivery(?:\/jobs\/[^/]+)?)$/u.test(path))return "platform.observability.read";
  if(method==="POST" && /^\/api\/admin\/operations\/alert-delivery\/jobs\/[^/]+\/requeue$/u.test(path))return "platform.observability.manage";
  if(method==="GET" && /^\/api\/admin\/operations\/ai(?:\/(?:tasks(?:\/[^/]+(?:\/events)?)?|generations(?:\/[^/]+(?:\/evidence)?)?|workers(?:\/[^/]+)?|guides(?:\/[^/]+\/[^/]+)?))?$/u.test(path))return "platform.ai.tickets.read";
  if(method==="PATCH" && /^\/api\/admin\/operations\/ai\/tasks\/[^/]+$/u.test(path))return "platform.ai.tickets.manage";
  if(method==="GET" && (path==="/api/admin/content-cases" || /^\/api\/admin\/content-cases\/(creation|comment)\/[^/]+\/events$/u.test(path)))return "platform.cases.read";
  if(method==="PATCH" && /^\/api\/admin\/content-cases\/(creation|comment)\/[^/]+$/u.test(path))return "platform.cases.manage";
  if((path==="/api/admin/management-accounts" && method==="POST") ||
    (method==="PATCH" && /^\/api\/admin\/management-accounts\/[^/]+$/u.test(path)))return "platform.directory.manage";
  if(path==="/api/admin/roles" && method==="POST")return "platform.assignments.manage";
  if(path==="/api/admin/ai-operations" && (method==="GET" || method==="PATCH"))return method==="GET"?"platform.ai.read":"platform.ai.manage";
  if(method==="POST" && (path==="/api/products/import" || path==="/api/merchant/catalog-tasks"))return "store.catalog.import";
  if(method==="POST" && /^\/api\/merchant\/catalog-tasks\/[^/]+\/rollback$/u.test(path))return "store.catalog.rollback";
  if((method==="POST" && (path==="/api/merchant/crowdfunding" || /^\/api\/merchant\/crowdfunding\/[^/]+\/(?:submit|withdraw|end|price)$/u.test(path)))
    || (method==="PATCH" && /^\/api\/merchant\/crowdfunding\/[^/]+$/u.test(path)))return "store.crowdfunding.edit";
  if(method==="POST" && /^\/api\/admin\/crowdfunding\/[^/]+\/review$/u.test(path))return "platform.crowdfunding.review";
  if(method==="POST" && /^\/api\/admin\/crowdfunding\/[^/]+\/cancel$/u.test(path))return "platform.market.manage";
  if(method==="GET" && /^\/api\/admin\/users(?:\/[^/]+)?$/u.test(path))return "platform.users.read";
  if(method==="PATCH" && /^\/api\/admin\/users\/[^/]+$/u.test(path))return "platform.tasks.limit";
  if(method==="GET" && /^\/api\/merchant\/crowdfunding(?:\/[^/]+)?$/u.test(path))return "store.crowdfunding.read";
  if(method==="GET" && (path==="/api/admin/community-settings" || path==="/api/admin/crowdfunding/reviews"))return "platform.market.read";
  if(method==="PUT" && path==="/api/admin/community-settings")return "platform.market.manage";
  if(method==="GET" && path==="/api/admin/audit-events")return "platform.audit.read";
  if(method==="GET" && path==="/api/admin/roles")return "platform.assignments.read";
  if(method==="GET" && path==="/api/admin/management-accounts")return "platform.directory.read";
  if(method==="POST" && path==="/api/products")return "store.products.create";
  if(method==="PATCH" && /^\/api\/merchant\/products\/[^/]+$/u.test(path))return "store.products.edit";
  if(method==="PATCH" && /^\/api\/admin\/product-reviews\/[^/]+$/u.test(path))return "platform.catalog.review";
  if(method==="POST" && path==="/api/admin/product-reviews/batch")return "platform.catalog.review";
  if(path==="/api/merchant/onboarding" && (method==="GET" || method==="POST"))
    return method==="GET" ? "store.onboarding.read" : "store.onboarding.submit";
  if(method==="GET" && path==="/api/merchant/policy-options")return "store.policy.read";
  const collection=/^\/api\/admin\/policy-governance\/(brands|licenses|rules)$/u.test(path);
  if(method==="GET" && (path==="/api/admin/policy-governance" || collection))return "platform.policy.read";
  if((method==="POST" && collection) || (method==="PATCH" && /^\/api\/admin\/policy-governance\/(brands|licenses|rules)\/[^/]+\/status$/u.test(path)))return "platform.policy.manage";
  if(method==="PATCH" && /^\/api\/merchant\/orders\/[0-9a-f-]+$/iu.test(path))return "store.fulfillment.manage";
  if(method==="POST" && path==="/api/merchant/orders/batch/preflight")return "store.fulfillment.manage";
  if(path==="/api/admin/product-categories" && method==="GET")return "platform.catalog.read";
  if((path==="/api/admin/product-categories" && method==="POST") || (method==="PATCH" && /^\/api\/admin\/product-categories\/[^/]+$/u.test(path)))return "platform.catalog.manage";
  if (method==="GET" && (path==="/api/admin/content-publications" || path==="/api/admin/content-settings")) return "platform.publications.read";
  if (method==="PATCH" && path==="/api/admin/content-settings") return "platform.publications.configure";
  if (method==="PATCH" && /^\/api\/admin\/(?:content-publications|content-publication-appeals)\/[^/]+$/u.test(path)) return "platform.publications.review";
  if(method==="GET"){
    if(path==="/api/merchant/products" || /^\/api\/merchant\/products\/[^/]+\/variants$/u.test(path))return "store.products.read";
    if(path==="/api/merchant/inventory-alerts" || path==="/api/merchant/inventory-movements")return "store.inventory.read";
    if(path==="/api/admin/product-reviews")return "platform.catalog.read";
  }
  if(method==="POST" && /^\/api\/merchant\/products\/[^/]+\/variants(?:\/generate)?$/u.test(path))return "store.variants.manage";
  if((method==="PATCH" || method==="DELETE") && /^\/api\/merchant\/products\/[^/]+\/variants\/[^/]+$/u.test(path))return "store.variants.manage";
  if(/^\/api\/merchant\/products\/[^/]+\/template$/u.test(path)){
    if(method==="GET")return "store.template.read";
    if(method==="PUT")return "store.template.edit";
  }
  if(method==="GET" && /^\/api\/merchant\/catalog-tasks(?:\/[^/]+\/items)?$/u.test(path))return "store.catalog.read";
  if(method==="POST" && (path==="/api/merchant/catalog-tasks/preflight" || path==="/api/products/import/preflight"))return "store.catalog.preflight";
  if(method==="GET" && /^\/api\/admin\/store-applications(?:\/[^/]+(?:\/history)?)?$/u.test(path))return "platform.merchant.read";
  // review_store(qualification_update) requires govern, including pending stores.
  // The restricted merchant_reviewer role already carries both review and govern.
  if(method==="PATCH" && /^\/api\/admin\/store-applications\/[^/]+\/qualification$/u.test(path))return "platform.merchant.govern";
  if(method==="PATCH" && /^\/api\/admin\/store-applications\/[^/]+$/u.test(path))return "platform.merchant.review";
  if(path==="/api/merchant/store") {
    if(method==="GET") return "store.profile.read";
    if(method==="PATCH") return "store.profile.edit";
  }
  if(path==="/api/merchant/manufacturing-profile") {
    if(method==="GET") return "store.manufacturing.read";
    if(method==="PUT") return "store.manufacturing.edit";
  }
  if(method==="GET" && (path==="/api/merchant/inbox/conversations" || /^\/api\/merchant\/inbox\/conversations\/[^/]+\/messages$/u.test(path)))return "store.inbox.read";
  if(method==="POST" && (path==="/api/merchant/inbox/conversations/open-order" || /^\/api\/merchant\/inbox\/conversations\/[^/]+\/(?:messages|read)$/u.test(path)))return "store.inbox.write";
  if(method==="GET" && path==="/api/merchant/reviews")return "store.reviews.read";
  if(method==="POST" && /^\/api\/merchant\/reviews\/[^/]+\/reply$/u.test(path))return "store.reviews.reply";
  if(method==="POST" && path==="/api/merchant/qualification-files")return "store.onboarding.submit";
  if(method==="GET" && /^\/api\/merchant\/qualification-files\/[^/]+\/content$/u.test(path))return "store.onboarding.read";
  if(method==="GET" && path==="/api/merchant/store/qualification-renewals")return "store.profile.read";
  if(method==="POST" && path==="/api/merchant/store/qualification-renewals")return "store.profile.edit";
  if(method==="GET" && (path==="/api/merchant/store/product-links/settings" || path==="/api/merchant/store/product-links/authorizations" || path==="/api/merchant/store/product-links/creations"))return "store.profile.read";
  if((method==="PATCH" && (path==="/api/merchant/store/product-links/policy" || /^\/api\/merchant\/store\/product-links\/authorizations\/[^/]+$/u.test(path)))
    || (method==="PUT" && /^\/api\/merchant\/store\/product-links\/products\/[^/]+\/policy$/u.test(path))
    || (method==="POST" && /^\/api\/merchant\/store\/product-links\/creations\/[^/]+\/unlink$/u.test(path)))return "store.profile.edit";
  if(method==="GET" && (path==="/api/admin/trust/ai-quota" || path==="/api/admin/trust/ai-quota-alerts"))return "platform.ai.read";
  if(method==="PATCH" && (path==="/api/admin/trust/ai-quota" || /^\/api\/admin\/trust\/ai-quota-alerts\/[^/]+$/u.test(path)))return "platform.ai.manage";
  if(method==="GET" && (path==="/api/admin/trust/real-name-verifications" || path==="/api/admin/trust/creator-certifications" || /^\/api\/admin\/trust\/users\/[^/]+$/u.test(path)))return "platform.trust.read";
  if(method==="GET" && /^\/api\/admin\/trust\/identity-files\/[^/]+\/content$/u.test(path))return "platform.trust.review";
  if(method==="POST" && path==="/api/admin/trust/orphan-files/cleanup")return "platform.trust.review";
  if(method==="PATCH" && /^\/api\/admin\/trust\/(?:(?:real-name-verifications|creator-certifications)\/[^/]+|users\/[^/]+\/risk-controls)$/u.test(path))return "platform.trust.review";
  if(method==="GET" && (/^\/api\/admin\/trust\/license-files\/[^/]+\/content$/u.test(path) || /^\/api\/admin\/store-applications\/[^/]+\/qualification-renewals$/u.test(path)))return "platform.merchant.read";
  if(method==="PATCH" && /^\/api\/admin\/store-applications\/[^/]+\/qualification-renewals\/[^/]+$/u.test(path))return "platform.merchant.govern";
  return null;
}

export function storeOperations(db:Database, ensurePrincipal:(p:IdentityPrincipal)=>Promise<void>,platform:PlatformGovernanceRepository,scope?:string) {
  async function templateContext(tx:QueryExecutor,storeId:string,productId:string) {
    const row=(await tx.query<{product:ManagedProduct;manufacturing:Record<string,unknown>|null;template:Record<string,unknown>|null}>(
      "select * from ido_management_ops.template_context($1)",[productId])).rows[0];
    if(!row || row.product.store_id!==storeId)return null;
    const manufacturingProfile=row.manufacturing?mapManufacturingProfile(row.manufacturing):null;
    const template=row.template?mapProductTemplate(row.template):null;
    return {product:row.product,template,manufacturingProfile,manufacturingBinding:evaluateManufacturingBinding(row.product,manufacturingProfile,template)};
  }
  async function govern(command:string,input:{idempotencyKey:string}) {
    const row=(await db.query<{outcome:string;store:Record<string,unknown>|null;replayed:boolean}>(
      "select * from ido_management_ops.review_store($1,$2)",[command,JSON.stringify(input)])).rows[0];
    if(row?.outcome==="ok" && row.store)return {item:mapManagedStore(row.store),idempotencyKey:input.idempotencyKey,replayed:row.replayed};
    const errors:Record<string,readonly [string,number,string]>={
      permission:["请确认当前管理账号的权限",403,"PLATFORM_PERMISSION_DENIED"],
      invalid:["请重新核对店铺资料和操作信息",400,"STORE_GOVERNANCE_INPUT_INVALID"],
      state:["店铺状态已变化，请刷新后重试",409,"STORE_GOVERNANCE_STATE_CONFLICT"],
      revision:["店铺资料已变化，请重新打开详情，核对后再操作。",409,"STORE_GOVERNANCE_REVISION_CONFLICT"],
      missing:["店铺申请不存在",404,"STORE_NOT_FOUND"],
      qualification:["请先核验本次申请的有效资质",409,"STORE_QUALIFICATION_REQUIRED"],
      conflict:["幂等键已用于其他治理操作",409,"STORE_GOVERNANCE_IDEMPOTENCY_CONFLICT"],
      audit:["店铺治理审计证据缺失或不一致",409,"STORE_GOVERNANCE_AUDIT_INVALID"],
      account_conflict:["请先处理管理账号的登记状态",409,"MANAGEMENT_ACCOUNT_DENIED"],
    };
    throw merchantCatalogError(...(errors[row?.outcome??""]??["店铺审核未完成",500,"STORE_GOVERNANCE_FAILED"] as const));
  }
  return createMerchantCatalogService({
    ...createPostgresMerchantCatalogRepository(db,true),
    ...catalogImportOperations(db),
    ensurePrincipal,
    async findStore(id) {
      const row=(await db.query("select * from ido_management_ops.stores where id=$1::uuid",[id])).rows[0];
      return row ? mapManagedStore(row) : null;
    },
    transitionStore(input){return govern(input.decision,input);},
    updateStoreQualification(input){return govern("qualification_update",input);},
    getProductTemplateContext(storeId,productId){return templateContext(db,storeId,productId);},
    saveProductTemplate(storeId,productId,input){
      return db.run(async tx=>{
        const outcome=(await tx.query<{result:string}>("select ido_management_ops.save_template($1,$2) result",[productId,input])).rows[0]?.result;
        if(outcome==="missing")throw merchantCatalogError("商品不属于当前店铺",404,"MERCHANT_PRODUCT_NOT_FOUND");
        if(outcome!=="ok")throw merchantCatalogError("商品或制造档案已变化，请重新打开模板",409,"PRODUCT_TEMPLATE_CONFLICT");
        const result=await templateContext(tx,storeId,productId);
        if(!result?.template)throw merchantCatalogError("商品模板保存失败",500,"PRODUCT_TEMPLATE_FAILED");
        return result;
      });
    },
    async findOwnedStore() {
      const row=(await db.query("select * from ido_management_ops.owned_store()")).rows[0];
      return row ? mapManagedStore(row) : null;
    },
    async updateStoreProfile(storeId,actor,patch) {
      const hasRet = patch.return_address !== undefined;
      const row=(await db.query(
        hasRet
          ? "select * from ido_management_ops.edit_profile($1,$2,$3,$4::jsonb,$5::boolean)"
          : "select * from ido_management_ops.edit_profile($1,$2,$3)",
        hasRet
          ? [patch.name,patch.description,patch.logo_url,patch.return_address ? JSON.stringify(patch.return_address) : null,true]
          : [patch.name,patch.description,patch.logo_url],
      )).rows[0];
      if(!row || row.id!==storeId) throw merchantCatalogError("店铺状态已变化，请刷新后重试",409,"STORE_PROFILE_CONFLICT");
      return mapManagedStore(row);
    },
    async getManufacturingProfile(storeId) {
      const query=scope==="platform.merchant.read"
        ? "select * from ido_management_ops.review_manufacturing where store_id=$1"
        : "select * from ido_management_ops.manufacturing() where store_id=$1";
      const row=(await db.query(query,[storeId])).rows[0];
      return row ? mapManufacturingProfile(row) : null;
    },
    async saveManufacturingProfile(storeId,input) {
      const row=(await db.query<{profile:Record<string,unknown>;deactivated:number}>(
        "select * from ido_management_ops.edit_manufacturing($1::jsonb)",[JSON.stringify(input)])).rows[0];
      if(!row || row.profile.store_id!==storeId) throw merchantCatalogError("制造档案保存失败",409,"MANUFACTURING_PROFILE_FAILED");
      return {profile:mapManufacturingProfile(row.profile),templatesDeactivated:row.deactivated};
    },
  },platform);
}
