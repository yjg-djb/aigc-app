import { requirePlatformAdmin,type IdentityPrincipal } from "../context/account.ts";
import { normalizeAdjustment,normalizeAdjustmentAction,normalizeReconciliation,normalizeSettlementAction,normalizeSettlementBatch,settlementFingerprint,type SettlementRepository } from "../context/settlement.ts";

export function createSettlementService(repository:SettlementRepository){const prepare=(principal:IdentityPrincipal)=>repository.ensurePrincipal(principal);return{
  async merchantReport(principal:IdentityPrincipal){await prepare(principal);if(principal.role!=="merchant"&&principal.role!=="admin")throw Object.assign(new Error("当前账号没有商家权限"),{statusCode:403,code:"MERCHANT_REQUIRED",expose:true});return repository.merchantReport(principal.accountId);},
  async listBatches(principal:IdentityPrincipal,status:unknown){await prepare(principal);requirePlatformAdmin(principal);const value=String(status||"all");if(!["all","draft","approved","paid","failed"].includes(value))throw Object.assign(new Error("结算状态筛选无效"),{statusCode:400,code:"SETTLEMENT_STATUS_INVALID",expose:true});return{items:await repository.listBatches(value)};},
  async createBatch(principal:IdentityPrincipal,body:unknown){await prepare(principal);requirePlatformAdmin(principal);const input=normalizeSettlementBatch(body);return repository.createBatch(principal.accountId,input,settlementFingerprint(input));},
  async transitionBatch(principal:IdentityPrincipal,id:string,body:unknown){await prepare(principal);requirePlatformAdmin(principal);const input=normalizeSettlementAction(body);return repository.transitionBatch(principal.accountId,id,input,settlementFingerprint({id,...input}));},
  async listReconciliations(principal:IdentityPrincipal){await prepare(principal);requirePlatformAdmin(principal);return{items:await repository.listReconciliations()};},
  async importReconciliation(principal:IdentityPrincipal,body:unknown){await prepare(principal);requirePlatformAdmin(principal);const input=normalizeReconciliation(body);return repository.importReconciliation(principal.accountId,input,settlementFingerprint(input));},
  async exportReconciliation(principal:IdentityPrincipal,importId:string|null){await prepare(principal);requirePlatformAdmin(principal);return repository.exportReconciliation(importId);},
  async listAdjustments(principal:IdentityPrincipal){await prepare(principal);requirePlatformAdmin(principal);return{items:await repository.listAdjustments()};},
  async createAdjustment(principal:IdentityPrincipal,body:unknown){await prepare(principal);requirePlatformAdmin(principal);const input=normalizeAdjustment(body);return repository.createAdjustment(principal.accountId,input,settlementFingerprint(input));},
  async transitionAdjustment(principal:IdentityPrincipal,id:string,body:unknown){await prepare(principal);requirePlatformAdmin(principal);const input=normalizeAdjustmentAction(body);return repository.transitionAdjustment(principal.accountId,id,input,settlementFingerprint({id,...input}));},
};}
export type SettlementService=ReturnType<typeof createSettlementService>;
