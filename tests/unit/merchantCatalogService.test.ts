import { describe,expect,it } from "vitest";

import type { IdentityPrincipal } from "../../server/context/account.ts";
import type { PlatformGovernanceRepository } from "../../server/context/platform-governance.ts";
import { createMerchantCatalogService } from "../../server/orchestration/merchant-catalog-service.ts";
import { createMemoryMerchantCatalogRepository } from "../../server/storage/memory/merchant-catalog-repository.ts";

const base: IdentityPrincipal={ accountId:"d1000000-0000-4000-8000-000000000001",subject:"d1",issuer:"https://identity.test",email:null,displayName:"商家",avatarUrl:null,role:"merchant",assuranceLevel:"aal1",authenticationMethods:[] };
const admin: IdentityPrincipal={ ...base,accountId:"d2000000-0000-4000-8000-000000000002",subject:"d2",role:"admin",assuranceLevel:"aal2" };
function platform(permissions:readonly string[]=["platform.merchant.read","platform.merchant.review","platform.merchant.govern"]):PlatformGovernanceRepository{return{ensurePrincipal:async()=>undefined,access:async(userId:string)=>({userId,roles:[],permissions,source:"postgres"})} as unknown as PlatformGovernanceRepository;}

describe("merchant catalog service",()=>{
  it("requires qualification before approval and isolates store ownership",async()=>{
    const repository=createMemoryMerchantCatalogRepository();const service=createMerchantCatalogService(repository,platform());
    const application=await service.submitStoreApplication(base,{ name:"测试店铺",store_type:"merchant",description:"提供小批量数字制造",entity_type:"company",entity_name:"测试制造有限公司",contact_name:"张工",contact_phone:"13800000000",product_categories:["配饰"],accept_agreement:true });
    await expect(service.transitionStore(admin,application.id,{ decision:"approve",idempotency_key:"d3000000-0000-4000-8000-000000000003" },"d3000000-0000-4000-8000-000000000003")).rejects.toMatchObject({ statusCode:409,code:"STORE_QUALIFICATION_REQUIRED" });
    await service.updateStoreQualification(admin,application.id,{ qualification_type:"营业执照",qualification_number:"TEST-2026-001",qualification_expires_at:new Date(Date.now()+90*86_400_000).toISOString(),reason:"核验材料完整",idempotency_key:"d4000000-0000-4000-8000-000000000004" },"d4000000-0000-4000-8000-000000000004");
    await expect(service.transitionStore(admin,application.id,{ decision:"approve",idempotency_key:"d5000000-0000-4000-8000-000000000005" },"d5000000-0000-4000-8000-000000000005")).resolves.toMatchObject({ item:{ status:"active" },key:"d5000000-0000-4000-8000-000000000005",replayed:false });
    await expect(service.getMerchantStore(base)).resolves.toMatchObject({ store:{ id:application.id } });
  });

  it("validates active manufacturing profiles",async()=>{
    const repository=createMemoryMerchantCatalogRepository();const service=createMerchantCatalogService(repository,platform());
    const application=await service.submitStoreApplication(base,{ name:"测试店铺",store_type:"merchant",description:"提供小批量数字制造",entity_type:"company",entity_name:"测试制造有限公司",contact_name:"张工",contact_phone:"13800000000",product_categories:["配饰"],accept_agreement:true });
    await service.updateStoreQualification(admin,application.id,{ qualification_type:"营业执照",qualification_number:"TEST-2026-002",qualification_expires_at:new Date(Date.now()+90*86_400_000).toISOString(),reason:"核验材料完整",idempotency_key:"d6000000-0000-4000-8000-000000000006" },"d6000000-0000-4000-8000-000000000006");
    await service.transitionStore(admin,application.id,{ decision:"approve",idempotency_key:"d7000000-0000-4000-8000-000000000007" },"d7000000-0000-4000-8000-000000000007");
    await expect(service.saveManufacturingProfile(base,{ equipment:[],materials:[],process:[],limitations:[],quality_checks:[],status:"active" })).rejects.toMatchObject({ statusCode:400,code:"MERCHANT_LIST_INVALID" });
  });

  it("uses database merchant permissions instead of trusting a broad identity-provider admin",async()=>{
    const repository=createMemoryMerchantCatalogRepository(),readOnly=createMerchantCatalogService(repository,platform(["platform.merchant.read"]));
    const application=await readOnly.submitStoreApplication(base,{ name:"权限测试店",store_type:"merchant",description:"验证平台角色是服务端权威",entity_type:"company",entity_name:"权限测试有限公司",contact_name:"审核员",contact_phone:"13800000001",product_categories:["配饰"],accept_agreement:true });
    await expect(readOnly.listStoreApplications(admin,{status:"pending"})).resolves.toMatchObject({items:[{id:application.id}]});
    const key="da000000-0000-4000-8000-000000000010";
    await expect(readOnly.transitionStore(admin,application.id,{decision:"reject",reason:"只读角色不能审核",idempotency_key:key},key)).rejects.toMatchObject({statusCode:403,code:"PLATFORM_PERMISSION_DENIED"});
    await expect(createMerchantCatalogService(repository,platform([])).listStoreApplications(admin,{status:"pending"})).rejects.toMatchObject({statusCode:403,code:"PLATFORM_PERMISSION_DENIED"});
    await expect(createMerchantCatalogService(repository).listStoreApplications(admin,{status:"pending"})).rejects.toMatchObject({statusCode:503,code:"MERCHANT_PLATFORM_AUTHORIZER_UNAVAILABLE"});
  });
});
