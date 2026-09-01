import { describe,expect,it } from "vitest";

import type { IdentityPrincipal } from "../../server/context/account.ts";
import { createProductGovernanceService } from "../../server/orchestration/product-governance-service.ts";
import { createMemoryProductGovernanceRepository } from "../../server/storage/memory/product-governance-repository.ts";

const merchant:IdentityPrincipal={accountId:"f1000000-0000-4000-8000-000000000001",subject:"f1",issuer:"https://identity.test",email:null,displayName:"商家",avatarUrl:null,role:"merchant",assuranceLevel:"aal1",authenticationMethods:[]};
const store={id:"f2000000-0000-4000-8000-000000000002",owner_id:merchant.accountId,name:"测试店",status:"active" as const};

describe("product governance service",()=>{
  it("keeps product create idempotent and locks a pending review snapshot",async()=>{
    const service=createProductGovernanceService(createMemoryProductGovernanceRepository({stores:[store]}));
    const body={name:"测试商品",category:"配饰",base_price:99,description:"用于测试的定制商品",cover_url:"https://example.test/p.webp",status:"pending_review",idempotency_key:"f3000000-0000-4000-8000-000000000003"};
    const created=await service.createProduct(merchant,body);expect((await service.createProduct(merchant,body)).id).toBe(created.id);expect(created.current_review_version_id).toBeTruthy();
    await expect(service.updateProduct(merchant,created.id,{name:"审核中修改",status:"pending_review",expected_updated_at:created.updated_at,idempotency_key:"f4000000-0000-4000-8000-000000000004"})).rejects.toMatchObject({statusCode:409,code:"PRODUCT_REVIEW_LOCKED"});
  });

  it("normalizes brand and license identifiers into the immutable mutation fingerprint",async()=>{
    const service=createProductGovernanceService(createMemoryProductGovernanceRepository({stores:[store]}));
    const body={name:"授权商品",category:"配饰",base_price:99,description:"用于验证授权绑定",status:"draft",brand_id:"F7000000-0000-4000-8000-000000000007",ip_license_id:"F8000000-0000-4000-8000-000000000008",idempotency_key:"f9000000-0000-4000-8000-000000000009"};
    const created=await service.createProduct(merchant,body);
    expect(created).toMatchObject({brand_id:body.brand_id.toLowerCase(),ip_license_id:body.ip_license_id.toLowerCase()});
    await expect(service.createProduct(merchant,{...body,ip_license_id:null})).rejects.toMatchObject({code:"PRODUCT_MUTATION_IDEMPOTENCY_CONFLICT"});
    await expect(service.createProduct(merchant,{...body,idempotency_key:"fd000000-0000-4000-8000-00000000000d",brand_id:"not-a-uuid"})).rejects.toMatchObject({code:"PRODUCT_ID_INVALID"});
  });

  it("records low-stock movements in the memory contract",async()=>{
    const repository=createMemoryProductGovernanceRepository({stores:[store]});const service=createProductGovernanceService(repository);
    const product=await service.createProduct(merchant,{name:"库存商品",category:"配饰",base_price:88,description:"库存流水测试商品",status:"draft",idempotency_key:"f5000000-0000-4000-8000-000000000005"});
    const variant=await service.createVariant(merchant,product.id,{name:"默认",price:88,stock:1,low_stock_threshold:5,idempotency_key:"f6000000-0000-4000-8000-000000000006"});
    expect(variant.stock).toBe(1);expect((await service.listInventoryMovements(merchant,10)).items).toHaveLength(1);
  });

  it("generates variant combinations idempotently and skips existing attributes",async()=>{
    const repository=createMemoryProductGovernanceRepository({stores:[store]});const service=createProductGovernanceService(repository);
    const product=await service.createProduct(merchant,{name:"组合商品",category:"配饰",base_price:88,description:"用于规格组合测试",status:"draft",idempotency_key:"fa000000-0000-4000-8000-00000000000a"});
    const body={axes:[{key:"color",label:"颜色",values:["黑色","白色"]}],sku_prefix:"COMBO",price:88,stock:2,low_stock_threshold:5,idempotency_key:"fb000000-0000-4000-8000-00000000000b"};
    const created=await service.generateVariants(merchant,product.id,body);expect(created).toMatchObject({skipped:0});expect(created.items).toHaveLength(2);expect((await service.generateVariants(merchant,product.id,body)).items.map(item=>item.id)).toEqual(created.items.map(item=>item.id));
    const second=await service.generateVariants(merchant,product.id,{...body,idempotency_key:"fc000000-0000-4000-8000-00000000000c"});expect(second).toMatchObject({items:[],skipped:2});
  });
});
