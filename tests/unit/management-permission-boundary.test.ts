import { randomUUID } from "node:crypto";
import { describe, expect, it, vi } from "vitest";
import type { IdentityPrincipal } from "../../server/context/account.ts";
import type { Database } from "../../server/core/database.ts";
import { permissionsFor, type PlatformRole } from "../../server/context/platform-governance.ts";
import { createPostgresPlatformGovernanceRepository } from "../../server/storage/postgres/platform-governance-repository.ts";
import { createPostgresSettlementRepository } from "../../server/storage/postgres/settlement-repository.ts";
import { createPlatformAuthorizer } from "../../server/orchestration/platform-authorizer.ts";
import { createSettlementService, type SettlementService } from "../../server/orchestration/settlement-service.ts";
const id = randomUUID(), principal: IdentityPrincipal = { accountId:id,subject:id,issuer:"test",email:null,displayName:"Test",avatarUrl:null,role:"admin",assuranceLevel:"aal2",authenticationMethods:[] };
function database() {
  const query = vi.fn(async (_statement:string, _parameters?:readonly unknown[]) => ({rows:[],rowCount:0}));
  const db:Database = {query,run:operation=>operation({query}),health:async()=>({configured:true,reachable:true,database:"unit",latencyMs:0}),close:async()=>{}};
  return {db,query};
}
function fixture(roles:PlatformRole[] = []) {
  const {db,query} = database();
  const repository = {...createPostgresSettlementRepository(db),ensurePrincipal:vi.fn(async()=>{}),listBatches:vi.fn(async()=>({items:[],nextCursor:null})),transitionBatch:vi.fn(async()=>({status:"approved"}))};
  const access = vi.fn(async (userId:string) => ({userId,roles,permissions:permissionsFor(roles),source:"postgres" as const}));
  return {repository,access,query,service:createSettlementService(repository,{access})};
}
const readQuery={cursor:null,limit:20}, batchQuery={...readQuery,status:"all"};
const operations:ReadonlyArray<[string,(service:SettlementService,p:IdentityPrincipal)=>Promise<unknown>]> = [
  ["listBatches",(s,p)=>s.listBatches(p,batchQuery)], ["createBatch",(s,p)=>s.createBatch(p,{})],
  ["transitionBatch",(s,p)=>s.transitionBatch(p,id,{})], ["listReconciliations",(s,p)=>s.listReconciliations(p,readQuery)],
  ["listReconciliationItems",(s,p)=>s.listReconciliationItems(p,id,readQuery)], ["importReconciliation",(s,p)=>s.importReconciliation(p,{})],
  ["exportReconciliation",(s,p)=>s.exportReconciliation(p,id)], ["listAdjustments",(s,p)=>s.listAdjustments(p,batchQuery)],
  ["createAdjustment",(s,p)=>s.createAdjustment(p,{})], ["transitionAdjustment",(s,p)=>s.transitionAdjustment(p,id,{})],
];
describe("management permission boundaries",()=>{
  it("never provisions a platform role from login, including an empty role store",async()=>{
    const {db,query}=database(),repository=createPostgresPlatformGovernanceRepository(db);
    await repository.ensurePrincipal(principal);
    expect(await repository.access(id)).toMatchObject({roles:[],permissions:[]});
    expect(query.mock.calls.some(([sql])=>/^insert into profiles/i.test(String(sql)))).toBe(true);
    expect(query.mock.calls.some(([sql])=>/insert into platform_admin_role_assignments/i.test(String(sql)))).toBe(false);
  });
  it.each(operations)("%s rejects an identity admin without a financial grant before business access",async(_name,operation)=>{
    const f=fixture(["order_operator"]);
    await expect(operation(f.service,principal)).rejects.toMatchObject({statusCode:403,code:"PLATFORM_PERMISSION_DENIED"});
    expect(f.repository.ensurePrincipal).not.toHaveBeenCalled();expect(f.query).not.toHaveBeenCalled();
    expect(f.repository.listBatches).not.toHaveBeenCalled();expect(f.repository.transitionBatch).not.toHaveBeenCalled();
  });
  it("requires an available, matching authorization store and AAL2",async()=>{
    const f=fixture(["super_admin"]);
    await expect(createSettlementService(f.repository).listBatches(principal,batchQuery)).rejects.toMatchObject({statusCode:503,code:"SETTLEMENT_AUTHORIZATION_REQUIRED"});
    f.access.mockImplementationOnce(async()=>({userId:randomUUID(),roles:[],permissions:["*"],source:"postgres"}));
    await expect(f.service.listBatches(principal,batchQuery)).rejects.toMatchObject({statusCode:403});
    await expect(f.service.listBatches({...principal,assuranceLevel:"aal1"},batchQuery)).rejects.toMatchObject({code:"AAL2_REQUIRED"});
    expect(f.repository.listBatches).not.toHaveBeenCalled();expect(f.repository.ensurePrincipal).not.toHaveBeenCalled();
  });
  it("keeps auditors read-only and observes revocation before an idempotent replay",async()=>{
    const f=fixture(["auditor"]),input={action:"approve",note:"Verified receipt",idempotency_key:randomUUID()};
    await expect(f.service.listBatches(principal,batchQuery)).resolves.toEqual({items:[],next_cursor:null});
    await expect(f.service.transitionBatch(principal,id,input)).rejects.toMatchObject({statusCode:403});
    const roles:PlatformRole[]=["finance_operator"],g=fixture(roles);
    await g.service.transitionBatch(principal,id,input);roles.splice(0);
    await expect(g.service.transitionBatch(principal,id,input)).rejects.toMatchObject({statusCode:403});
    expect(g.repository.transitionBatch).toHaveBeenCalledTimes(1);
  });
  it("propagates authorization outages without accessing business records",async()=>{
    const f=fixture(["finance_operator"]);f.access.mockRejectedValueOnce(new Error("Permissions unavailable"));
    await expect(f.service.listBatches(principal,batchQuery)).rejects.toThrow("Permissions unavailable");
    expect(f.repository.ensurePrincipal).not.toHaveBeenCalled();expect(f.repository.listBatches).not.toHaveBeenCalled();
  });
  it("validates AAL2 before profile sync and binds general platform access to the actor",async()=>{
    const {db}=database(),ensurePrincipal=vi.fn(async()=>{}),access=vi.fn(async()=>({userId:randomUUID(),roles:[],permissions:["*"],source:"postgres" as const}));
    const authorizer=createPlatformAuthorizer({...createPostgresPlatformGovernanceRepository(db),ensurePrincipal,access});
    await expect(authorizer.authorize({...principal,assuranceLevel:"aal1"},"platform.roles.manage")).rejects.toMatchObject({code:"AAL2_REQUIRED"});
    expect(ensurePrincipal).not.toHaveBeenCalled();expect(access).not.toHaveBeenCalled();
    await expect(authorizer.authorize(principal,"platform.roles.manage")).rejects.toMatchObject({code:"PLATFORM_PERMISSION_DENIED"});
  });
});
