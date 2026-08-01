import { describe,expect,it } from "vitest";

import type { IdentityPrincipal } from "../../server/context/account.ts";
import { createMerchantCatalogService } from "../../server/orchestration/merchant-catalog-service.ts";
import { createMemoryMerchantCatalogRepository } from "../../server/storage/memory/merchant-catalog-repository.ts";

const base: IdentityPrincipal={ accountId:"d1000000-0000-4000-8000-000000000001",subject:"d1",issuer:"https://identity.test",email:null,displayName:"商家",avatarUrl:null,role:"merchant",assuranceLevel:"aal1",authenticationMethods:[] };
const admin: IdentityPrincipal={ ...base,accountId:"d2000000-0000-4000-8000-000000000002",subject:"d2",role:"admin",assuranceLevel:"aal2" };

describe("merchant catalog service",()=>{
  it("requires qualification before approval and isolates store ownership",async()=>{
    const repository=createMemoryMerchantCatalogRepository();const service=createMerchantCatalogService(repository);
    const application=await service.submitStoreApplication(base,{ name:"测试店铺",store_type:"merchant",description:"提供小批量数字制造",entity_type:"company",entity_name:"测试制造有限公司",contact_name:"张工",contact_phone:"13800000000",product_categories:["配饰"],accept_agreement:true });
    await expect(service.transitionStore(admin,application.id,{ decision:"approve",idempotency_key:"d3000000-0000-4000-8000-000000000003" })).rejects.toMatchObject({ statusCode:409,code:"STORE_QUALIFICATION_REQUIRED" });
    await service.updateStoreQualification(admin,application.id,{ qualification_type:"营业执照",qualification_number:"TEST-2026-001",qualification_expires_at:new Date(Date.now()+90*86_400_000).toISOString(),reason:"核验材料完整",idempotency_key:"d4000000-0000-4000-8000-000000000004" });
    await expect(service.transitionStore(admin,application.id,{ decision:"approve",idempotency_key:"d5000000-0000-4000-8000-000000000005" })).resolves.toMatchObject({ status:"active" });
    await expect(service.getMerchantStore(base)).resolves.toMatchObject({ store:{ id:application.id } });
  });

  it("validates active manufacturing profiles",async()=>{
    const repository=createMemoryMerchantCatalogRepository();const service=createMerchantCatalogService(repository);
    const application=await service.submitStoreApplication(base,{ name:"测试店铺",store_type:"merchant",description:"提供小批量数字制造",entity_type:"company",entity_name:"测试制造有限公司",contact_name:"张工",contact_phone:"13800000000",product_categories:["配饰"],accept_agreement:true });
    await service.updateStoreQualification(admin,application.id,{ qualification_type:"营业执照",qualification_number:"TEST-2026-002",qualification_expires_at:new Date(Date.now()+90*86_400_000).toISOString(),reason:"核验材料完整",idempotency_key:"d6000000-0000-4000-8000-000000000006" });
    await service.transitionStore(admin,application.id,{ decision:"approve",idempotency_key:"d7000000-0000-4000-8000-000000000007" });
    await expect(service.saveManufacturingProfile(base,{ equipment:[],materials:[],process:[],limitations:[],quality_checks:[],status:"active" })).rejects.toMatchObject({ statusCode:400,code:"MERCHANT_LIST_INVALID" });
  });
});
