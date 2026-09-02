import { describe,expect,it,vi } from "vitest";

import type { IdentityPrincipal } from "../../server/context/account.ts";
import { createProductGovernanceService } from "../../server/orchestration/product-governance-service.ts";
import { createMemoryProductGovernanceRepository } from "../../server/storage/memory/product-governance-repository.ts";

const merchant:IdentityPrincipal={accountId:"f1000000-0000-4000-8000-000000000001",subject:"f1",issuer:"https://identity.test",email:null,displayName:"商家",avatarUrl:null,role:"merchant",assuranceLevel:"aal1",authenticationMethods:[]};
const admin:IdentityPrincipal={...merchant,accountId:"f9000000-0000-4000-8000-000000000009",subject:"f9",displayName:"管理员",role:"admin",assuranceLevel:"aal2"};
const store={id:"f2000000-0000-4000-8000-000000000002",owner_id:merchant.accountId,name:"测试店",status:"active" as const};
const category={id:"f2500000-0000-4000-8000-000000000002",name:"平台配饰",status:"active" as const,allows_products:true};
function platform(){return{ensurePrincipal:vi.fn(),access:vi.fn(async(userId:string)=>({userId,roles:["catalog_reviewer"],permissions:["platform.catalog.read","platform.catalog.review"],source:"postgres" as const}))};}

describe("product governance service",()=>{
  it("keeps product create idempotent and locks a pending review snapshot",async()=>{
    const service=createProductGovernanceService(createMemoryProductGovernanceRepository({stores:[store],categories:[category]}));
    const body={name:"测试商品",category:"客户端旧名称",category_id:category.id,base_price:99,description:"用于测试的定制商品",cover_url:"https://example.test/p.webp",status:"pending_review",idempotency_key:"f3000000-0000-4000-8000-000000000003"};
    const created=await service.createProduct(merchant,body);expect((await service.createProduct(merchant,body)).id).toBe(created.id);expect(created.current_review_version_id).toBeTruthy();
    expect(created).toMatchObject({category:"平台配饰",category_id:category.id});
    await expect(service.updateProduct(merchant,created.id,{name:"审核中修改",status:"pending_review",expected_updated_at:created.updated_at,idempotency_key:"f4000000-0000-4000-8000-000000000004"})).rejects.toMatchObject({statusCode:409,code:"PRODUCT_REVIEW_LOCKED"});
  });

  it("fails category-bound review writes closed when the platform category is missing or disabled",async()=>{
    const disabled={...category,status:"disabled" as const},service=createProductGovernanceService(createMemoryProductGovernanceRepository({stores:[store],categories:[disabled]}));
    await expect(service.createProduct(merchant,{name:"缺少分类",category:"文字猜测",base_price:99,description:"分类失败关闭合同",cover_url:"https://example.test/category.webp",status:"pending_review",idempotency_key:"f2600000-0000-4000-8000-000000000002"})).rejects.toMatchObject({code:"PRODUCT_CATEGORY_REQUIRED"});
    await expect(service.createProduct(merchant,{name:"停用分类",category:"客户端旧名称",category_id:category.id,base_price:99,description:"分类失败关闭合同",cover_url:"https://example.test/category.webp",status:"pending_review",idempotency_key:"f2700000-0000-4000-8000-000000000002"})).rejects.toMatchObject({code:"PRODUCT_CATEGORY_NOT_ACTIVE"});
  });

  it("normalizes brand and license identifiers into the immutable mutation fingerprint",async()=>{
    const service=createProductGovernanceService(createMemoryProductGovernanceRepository({stores:[store]}));
    const body={name:"授权商品",category:"配饰",base_price:99,description:"用于验证授权绑定",status:"draft",brand_id:"F7000000-0000-4000-8000-000000000007",ip_license_id:"F8000000-0000-4000-8000-000000000008",idempotency_key:"f9000000-0000-4000-8000-000000000009"};
    const created=await service.createProduct(merchant,body);
    expect(created).toMatchObject({brand_id:body.brand_id.toLowerCase(),ip_license_id:body.ip_license_id.toLowerCase()});
    await expect(service.createProduct(merchant,{...body,ip_license_id:null})).rejects.toMatchObject({code:"PRODUCT_MUTATION_IDEMPOTENCY_CONFLICT"});
    await expect(service.createProduct(merchant,{...body,idempotency_key:"fd000000-0000-4000-8000-00000000000d",brand_id:"not-a-uuid"})).rejects.toMatchObject({code:"PRODUCT_ID_INVALID"});
  });

  it("requires matching transport keys and reports product mutation replay",async()=>{
    const service=createProductGovernanceService(createMemoryProductGovernanceRepository({stores:[store]})),key="f3100000-0000-4000-8000-000000000003",body={name:"回执商品",category:"配饰",base_price:99,status:"draft",idempotency_key:key};
    const created=await service.createProductMutation(merchant,body,key),replay=await service.createProductMutation(merchant,body,key);
    expect(created).toMatchObject({key,replayed:false,item:{name:"回执商品"}});expect(replay).toMatchObject({key,replayed:true,item:{id:created.item.id}});
    await expect(service.createProductMutation(merchant,body,"f3200000-0000-4000-8000-000000000003")).rejects.toMatchObject({statusCode:400,code:"PRODUCT_MUTATION_IDEMPOTENCY_KEY_MISMATCH"});
  });

  it("records low-stock movements in the memory contract",async()=>{
    const repository=createMemoryProductGovernanceRepository({stores:[store]});const service=createProductGovernanceService(repository);
    const product=await service.createProduct(merchant,{name:"库存商品",category:"配饰",base_price:88,description:"库存流水测试商品",status:"draft",idempotency_key:"f5000000-0000-4000-8000-000000000005"});
    const variant=await service.createVariant(merchant,product.id,{name:"默认",price:88,stock:1,low_stock_threshold:5,idempotency_key:"f6000000-0000-4000-8000-000000000006"});
    await service.updateVariant(merchant,product.id,variant.id,{...variant,stock:2,expected_updated_at:variant.updated_at,idempotency_key:"f6100000-0000-4000-8000-000000000006"});const first=await service.listInventoryMovements(merchant,null,"1"),second=await service.listInventoryMovements(merchant,first.next_cursor,"1");
    expect(variant.stock).toBe(1);expect(first).toMatchObject({has_more:true});expect(first.items).toHaveLength(1);expect(second.items).toHaveLength(1);expect(second.items[0]?.id).not.toBe(first.items[0]?.id);expect(first.items[0]).not.toHaveProperty("metadata");await expect(service.listInventoryMovements(merchant,null,"51")).rejects.toMatchObject({code:"INVENTORY_MOVEMENT_PAGE_LIMIT_INVALID"});
  });

  it("generates variant combinations idempotently and skips existing attributes",async()=>{
    const repository=createMemoryProductGovernanceRepository({stores:[store]});const service=createProductGovernanceService(repository);
    const product=await service.createProduct(merchant,{name:"组合商品",category:"配饰",base_price:88,description:"用于规格组合测试",status:"draft",idempotency_key:"fa000000-0000-4000-8000-00000000000a"});
    const body={axes:[{key:"color",label:"颜色",values:["黑色","白色"]}],sku_prefix:"COMBO",price:88,stock:2,low_stock_threshold:5,idempotency_key:"fb000000-0000-4000-8000-00000000000b"};
    const created=await service.generateVariants(merchant,product.id,body);expect(created).toMatchObject({skipped:0});expect(created.items).toHaveLength(2);expect((await service.generateVariants(merchant,product.id,body)).items.map(item=>item.id)).toEqual(created.items.map(item=>item.id));
    const second=await service.generateVariants(merchant,product.id,{...body,idempotency_key:"fc000000-0000-4000-8000-00000000000c"});expect(second).toMatchObject({items:[],skipped:2});
  });

  it("binds variant pages and mutation receipts to the account, product, version, and caller intent",async()=>{
    const otherMerchant:IdentityPrincipal={...merchant,accountId:"f1100000-0000-4000-8000-000000000011",subject:"f11"},otherStore={id:"f2100000-0000-4000-8000-000000000012",owner_id:otherMerchant.accountId,name:"另一测试店",status:"active" as const};
    const repository=createMemoryProductGovernanceRepository({stores:[store,otherStore]}),service=createProductGovernanceService(repository),product=await service.createProduct(merchant,{name:"分页规格商品",category:"配饰",base_price:88,status:"draft",idempotency_key:"f3300000-0000-4000-8000-000000000003"});
    const variantBody={name:"规格 1",price:88,stock:2,low_stock_threshold:5,idempotency_key:"f3400000-0000-4000-8000-000000000004"};
    const created=await service.createVariantMutation(merchant,product.id,variantBody,variantBody.idempotency_key),replay=await service.createVariantMutation(merchant,product.id,variantBody,variantBody.idempotency_key);expect(created).toMatchObject({key:variantBody.idempotency_key,replayed:false,item:{name:"规格 1"}});expect(replay).toMatchObject({key:variantBody.idempotency_key,replayed:true,item:{id:created.item.id}});
    await expect(service.createVariantMutation(merchant,product.id,variantBody,"f3500000-0000-4000-8000-000000000005")).rejects.toMatchObject({code:"PRODUCT_VARIANT_IDEMPOTENCY_KEY_MISMATCH"});
    for(const index of [2,3]){const key=`f3600000-0000-4000-8000-${String(index).padStart(12,"0")}`;await service.createVariantMutation(merchant,product.id,{...variantBody,name:`规格 ${index}`,idempotency_key:key},key);}
    const first=await service.listVariants(merchant,product.id,null,"1"),second=await service.listVariants(merchant,product.id,first.next_cursor,"1");expect(first).toMatchObject({has_more:true});expect(first.items).toHaveLength(1);expect(second.items).toHaveLength(1);expect(second.items[0]?.id).not.toBe(first.items[0]?.id);
    await expect(service.listVariants(otherMerchant,product.id,first.next_cursor,"1")).rejects.toMatchObject({code:"PRODUCT_VARIANT_CURSOR_INVALID"});await expect(service.listVariants(merchant,product.id,null,"51")).rejects.toMatchObject({code:"PRODUCT_VARIANT_PAGE_LIMIT_INVALID"});
    const updateKey="f3700000-0000-4000-8000-000000000007",updated=await service.updateVariantMutation(merchant,product.id,created.item.id,{...variantBody,name:"规格 1 更新",stock:1,expected_updated_at:created.item.updated_at,idempotency_key:updateKey},updateKey);expect(updated).toMatchObject({key:updateKey,replayed:false,item:{name:"规格 1 更新",stock:1}});await expect(service.updateVariantMutation(merchant,product.id,created.item.id,{...variantBody,expected_updated_at:"2020-01-01T00:00:00.000000Z",idempotency_key:"f3800000-0000-4000-8000-000000000008"},"f3800000-0000-4000-8000-000000000008")).rejects.toMatchObject({code:"PRODUCT_VARIANT_STATE_CONFLICT"});
  });

  it("strictly pages merchant products and binds continuation to the status filter",async()=>{
    const repository=createMemoryProductGovernanceRepository({stores:[store],categories:[category]}),service=createProductGovernanceService(repository);
    for(const [index,status] of ["draft","draft","pending_review"].entries())await service.createProduct(merchant,{name:`分页商品 ${index}`,category:"配饰",category_id:category.id,base_price:80+index,description:"商家商品分页合同",cover_url:"https://example.test/page.webp",status,idempotency_key:`fd000000-0000-4000-8000-${String(index+1).padStart(12,"0")}`});
    const first=await service.listMerchantProducts(merchant,"draft",null,"1");expect(first).toMatchObject({has_more:true});expect(first.items).toHaveLength(1);expect(first.items[0]).not.toHaveProperty("product_variants");
    const second=await service.listMerchantProducts(merchant,"draft",first.next_cursor,"1");expect(second.items).toHaveLength(1);expect(second.items[0]?.id).not.toBe(first.items[0]?.id);
    await expect(service.listMerchantProducts(merchant,"pending_review",first.next_cursor,"1")).rejects.toMatchObject({statusCode:400,code:"MERCHANT_PRODUCT_CURSOR_INVALID"});
    await expect(service.listMerchantProducts(merchant,"all",null,"51")).rejects.toMatchObject({code:"MERCHANT_PRODUCT_PAGE_LIMIT_INVALID"});
    await expect(service.listMerchantProducts(merchant,"unknown",null,"20")).rejects.toMatchObject({code:"MERCHANT_PRODUCT_STATUS_INVALID"});
  });

  it("reads the owned product directly before a mutation instead of scanning the list",async()=>{
    const repository=createMemoryProductGovernanceRepository({stores:[store]}),service=createProductGovernanceService(repository),created=await service.createProduct(merchant,{name:"直接读取商品",category:"配饰",base_price:99,description:"按 ID 读取更新合同",status:"draft",idempotency_key:"fe000000-0000-4000-8000-000000000001"}),find=vi.spyOn(repository,"findMerchantProduct"),list=vi.spyOn(repository,"listMerchantProducts");
    await service.updateProduct(merchant,created.id,{status:"archived",expected_updated_at:created.updated_at,idempotency_key:"fe000000-0000-4000-8000-000000000002"});
    expect(find).toHaveBeenCalledWith(store.id,created.id);expect(list).not.toHaveBeenCalled();
  });

  it("strictly pages the admin review queue and binds its cursor to actor and status",async()=>{
    const repository=createMemoryProductGovernanceRepository({stores:[store],categories:[category]}),service=createProductGovernanceService(repository,platform() as never);
    for(const index of [1,2,3])await service.createProduct(merchant,{name:`待审核商品 ${index}`,category:"配饰",category_id:category.id,base_price:100+index,description:"管理员审核队列分页合同",cover_url:"https://example.test/review-page.webp",status:"pending_review",idempotency_key:`fa000000-0000-4000-8000-${String(index).padStart(12,"0")}`});
    const first=await service.listReviewQueue(admin,"pending_review",null,"1");expect(first).toMatchObject({has_more:true});expect(first.items).toHaveLength(1);expect(first.items[0]).toEqual(expect.objectContaining({store_name:"测试店",status:"pending_review"}));expect(first.items[0]).not.toHaveProperty("metadata");
    const second=await service.listReviewQueue(admin,"pending_review",first.next_cursor,"1");expect(second.items[0]?.id).not.toBe(first.items[0]?.id);
    await expect(service.listReviewQueue(admin,"active",first.next_cursor,"1")).rejects.toMatchObject({code:"PRODUCT_REVIEW_QUEUE_CURSOR_INVALID"});
    await expect(service.listReviewQueue({...admin,accountId:"fb000000-0000-4000-8000-00000000000b"},"pending_review",first.next_cursor,"1")).rejects.toMatchObject({code:"PRODUCT_REVIEW_QUEUE_CURSOR_INVALID"});
    await expect(service.listReviewQueue(admin,"pending_review",null,"51")).rejects.toMatchObject({code:"PRODUCT_REVIEW_QUEUE_PAGE_LIMIT_INVALID"});
    await expect(service.listReviewQueue(admin,"draft",null,"20")).rejects.toMatchObject({code:"PRODUCT_REVIEW_QUEUE_STATUS_INVALID"});
  });
});
