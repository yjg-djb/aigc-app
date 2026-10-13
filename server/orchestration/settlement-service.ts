import { requirePlatformAdmin,type IdentityPrincipal } from "../context/account.ts";
import { assertPermission,governanceError,type PlatformGovernanceRepository } from "../context/platform-governance.ts";
import { normalizeAdjustment,normalizeAdjustmentAction,normalizeAdjustmentListQuery,normalizeMerchantSettlementListQuery,normalizeMerchantSettlementOverviewQuery,normalizeReconciliation,normalizeReconciliationExportImportId,normalizeReconciliationImportId,normalizeReconciliationImportListQuery,normalizeReconciliationItemListQuery,normalizeSettlementAction,normalizeSettlementBatch,normalizeSettlementBatchListQuery,settlementFingerprint,type SettlementRepository } from "../context/settlement.ts";

export function createSettlementService(repository:SettlementRepository,platform?:Pick<PlatformGovernanceRepository,"access">){const prepare=(principal:IdentityPrincipal)=>repository.ensurePrincipal(principal),requireMerchant=(principal:IdentityPrincipal)=>{if(principal.role!=="merchant"&&principal.role!=="admin")throw Object.assign(new Error("当前账号没有商家权限"),{statusCode:403,code:"MERCHANT_REQUIRED",expose:true});};
  async function finance(principal:IdentityPrincipal,action:"read"|"manage"){
    requirePlatformAdmin(principal);
    if(!platform)throw governanceError("结算财务权限服务尚未配置",503,"SETTLEMENT_AUTHORIZATION_REQUIRED");
    const access=await platform.access(principal.accountId);
    if(access.userId!==principal.accountId)throw governanceError("结算财务授权账号不匹配",403,"PLATFORM_PERMISSION_DENIED");
    assertPermission(access,`platform.finance.${action}`);
    await prepare(principal);
  }
  return{
  async merchantReport(principal:IdentityPrincipal,query:{readonly currency:unknown;readonly entryLimit:unknown;readonly batchLimit:unknown}){await prepare(principal);requireMerchant(principal);return repository.merchantReport(principal.accountId,normalizeMerchantSettlementOverviewQuery(query));},
  async listMerchantSettlementEntries(principal:IdentityPrincipal,query:{readonly currency:unknown;readonly cursor:unknown;readonly limit:unknown}){await prepare(principal);requireMerchant(principal);const page=await repository.listMerchantSettlementEntries(principal.accountId,normalizeMerchantSettlementListQuery(query));return{items:page.items,next_cursor:page.nextCursor};},
  async listMerchantSettlementBatches(principal:IdentityPrincipal,query:{readonly currency:unknown;readonly cursor:unknown;readonly limit:unknown}){await prepare(principal);requireMerchant(principal);const page=await repository.listMerchantSettlementBatches(principal.accountId,normalizeMerchantSettlementListQuery(query));return{items:page.items,next_cursor:page.nextCursor};},
  async listBatches(principal:IdentityPrincipal,query:{readonly status:unknown;readonly cursor:unknown;readonly limit:unknown}){await finance(principal,"read");const page=await repository.listBatches(principal.accountId,normalizeSettlementBatchListQuery(query,principal.accountId));return{items:page.items,next_cursor:page.nextCursor};},
  async createBatch(principal:IdentityPrincipal,body:unknown){await finance(principal,"manage");const input=normalizeSettlementBatch(body);return repository.createBatch(principal.accountId,input,settlementFingerprint(input));},
  async transitionBatch(principal:IdentityPrincipal,id:string,body:unknown){await finance(principal,"manage");const input=normalizeSettlementAction(body);return repository.transitionBatch(principal.accountId,id,input,settlementFingerprint({id,...input}));},
  async listReconciliations(principal:IdentityPrincipal,query:{readonly cursor:unknown;readonly limit:unknown}){await finance(principal,"read");const page=await repository.listReconciliations(principal.accountId,normalizeReconciliationImportListQuery(query,principal.accountId));return{items:page.items,next_cursor:page.nextCursor};},
  async listReconciliationItems(principal:IdentityPrincipal,importId:unknown,query:{readonly cursor:unknown;readonly limit:unknown}){await finance(principal,"read");const id=normalizeReconciliationImportId(importId),page=await repository.listReconciliationItems(principal.accountId,id,normalizeReconciliationItemListQuery(query,principal.accountId,id));return{items:page.items,next_cursor:page.nextCursor};},
  async importReconciliation(principal:IdentityPrincipal,body:unknown){await finance(principal,"manage");const input=normalizeReconciliation(body);return repository.importReconciliation(principal.accountId,input,settlementFingerprint(input));},
  async exportReconciliation(principal:IdentityPrincipal,importId:unknown){await finance(principal,"read");return repository.exportReconciliation(principal.accountId,normalizeReconciliationExportImportId(importId));},
  async listAdjustments(principal:IdentityPrincipal,query:{readonly status:unknown;readonly cursor:unknown;readonly limit:unknown}){await finance(principal,"read");const page=await repository.listAdjustments(principal.accountId,normalizeAdjustmentListQuery(query,principal.accountId));return{items:page.items,next_cursor:page.nextCursor};},
  async createAdjustment(principal:IdentityPrincipal,body:unknown){await finance(principal,"manage");const input=normalizeAdjustment(body);return repository.createAdjustment(principal.accountId,input,settlementFingerprint(input));},
  async transitionAdjustment(principal:IdentityPrincipal,id:string,body:unknown){await finance(principal,"manage");const input=normalizeAdjustmentAction(body);return repository.transitionAdjustment(principal.accountId,id,input,settlementFingerprint({id,...input}));},
};}
export type SettlementService=ReturnType<typeof createSettlementService>;
