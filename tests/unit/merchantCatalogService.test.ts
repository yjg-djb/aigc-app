import { describe,expect,it } from "vitest";

import type { IdentityPrincipal } from "../../server/context/account.ts";
import type { PlatformGovernanceRepository } from "../../server/context/platform-governance.ts";
import { createMerchantCatalogService } from "../../server/orchestration/merchant-catalog-service.ts";
import { createMemoryMerchantCatalogRepository } from "../../server/storage/memory/merchant-catalog-repository.ts";

const base: IdentityPrincipal={ accountId:"d1000000-0000-4000-8000-000000000001",subject:"d1",issuer:"https://identity.test",email:null,displayName:"商家",avatarUrl:null,role:"merchant",assuranceLevel:"aal1",authenticationMethods:[] };
const admin: IdentityPrincipal={ ...base,accountId:"d2000000-0000-4000-8000-000000000002",subject:"d2",role:"admin",assuranceLevel:"aal2" };
function platform(permissions:readonly string[]=["platform.merchant.read","platform.merchant.review","platform.merchant.govern"]):PlatformGovernanceRepository{return{ensurePrincipal:async()=>undefined,access:async(userId:string)=>({userId,roles:[],permissions,source:"postgres"})} as unknown as PlatformGovernanceRepository;}

describe("merchant catalog service",()=>{
  it("checks snapshot and replay intent consistently in the memory repository",async()=>{
    const service=createMerchantCatalogService(createMemoryMerchantCatalogRepository(),platform());
    const application=await service.submitStoreApplication(base,{name:"版本测试店铺",store_type:"merchant",description:"版本校验测试说明",entity_type:"company",entity_name:"测试公司",contact_name:"联系人",contact_phone:"13800000000",product_categories:["配饰"],accept_agreement:true});
    const old=await service.getStoreApplicationDetail(admin,application.id),key=crypto.randomUUID();
    const qKey=crypto.randomUUID();
    await service.updateStoreQualification(admin,application.id,{qualification_type:"营业执照",qualification_number:"REVISION-001",qualification_expires_at:new Date(Date.now()+90*86400000).toISOString(),reason:"版本测试核验",idempotency_key:qKey},qKey);
    const request={decision:"approve",reason:"版本测试",idempotency_key:key,expected_revision:old.review_revision};
    await expect(service.transitionStore(admin,application.id,request,key)).rejects.toMatchObject({code:"STORE_GOVERNANCE_REVISION_CONFLICT"});
    const fresh=await service.getStoreApplicationDetail(admin,application.id),accepted={...request,expected_revision:fresh.review_revision};
    await service.transitionStore(admin,application.id,accepted,key);
    await expect(service.transitionStore(admin,application.id,accepted,key)).resolves.toMatchObject({replayed:true});
    await expect(service.transitionStore(admin,application.id,request,key)).rejects.toMatchObject({code:"STORE_GOVERNANCE_IDEMPOTENCY_CONFLICT"});
  });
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

  it("preflights authoritative import categories and binds the exact caller key",async()=>{
    const categoryId="db000000-0000-4000-8000-000000000011",repository=createMemoryMerchantCatalogRepository([],[{id:categoryId,name:"平台配饰"}]),service=createMerchantCatalogService(repository,platform());
    const application=await service.submitStoreApplication(base,{name:"导入测试店",store_type:"merchant",description:"验证批量导入分类与幂等权威",entity_type:"company",entity_name:"导入测试有限公司",contact_name:"导入员",contact_phone:"13800000002",product_categories:["平台配饰"],accept_agreement:true});
    await service.updateStoreQualification(admin,application.id,{qualification_type:"营业执照",qualification_number:"IMPORT-2026-001",qualification_expires_at:new Date(Date.now()+90*86_400_000).toISOString(),reason:"导入测试资质完整",idempotency_key:"dc000000-0000-4000-8000-000000000012"},"dc000000-0000-4000-8000-000000000012");await service.transitionStore(admin,application.id,{decision:"approve",idempotency_key:"dd000000-0000-4000-8000-000000000013"},"dd000000-0000-4000-8000-000000000013");
    const key="de000000-0000-4000-8000-000000000014",body={items:[{name:"权威导入商品",category:"平台配饰",base_price:99,status:"draft"}],idempotency_key:key},preflight=await service.preflightProductImport(base,body,key);expect(preflight).toMatchObject({valid:true,item_count:1,items:[{category:"平台配饰",category_id:categoryId}]});
    const created=await service.executeProductImport(base,{items:preflight.items,idempotency_key:key},key);expect(created).toMatchObject({item:{task:{status:"completed",success_count:1},count:1},key,replayed:false});const replay=await service.executeProductImport(base,{items:preflight.items,idempotency_key:key},key);expect(replay).toMatchObject({item:{task:{id:created.item.task.id}},key,replayed:true});
    await expect(service.preflightProductImport(base,body,"df000000-0000-4000-8000-000000000015")).rejects.toMatchObject({code:"CATALOG_TASK_IDEMPOTENCY_KEY_MISMATCH"});
    await expect(service.preflightProductImport(base,{items:[{name:"停用分类商品",category:"未知分类",base_price:1}],idempotency_key:key},key)).resolves.toMatchObject({valid:false,errors:[{code:"PRODUCT_IMPORT_CATEGORY_NOT_ACTIVE"}]});
    const unsafeKey="df000000-0000-4000-8000-000000000016";
    await expect(service.preflightCatalogTask(base,{task_type:"stock_adjust",items:[{target_type:"variant",target_id:categoryId,payload:{stock:0}}],idempotency_key:unsafeKey},unsafeKey)).rejects.toMatchObject({statusCode:409,code:"CATALOG_TASK_WRITE_NOT_AVAILABLE"});
    await expect(service.executeCatalogTask(base,{task_type:"status_change",items:[{target_id:categoryId,payload:{status:"active"}}],idempotency_key:unsafeKey},unsafeKey)).rejects.toMatchObject({statusCode:409,code:"CATALOG_TASK_WRITE_NOT_AVAILABLE"});
    await expect(service.executeProductImport(base,{deployment_scope:"preview",items:preflight.items,idempotency_key:unsafeKey},unsafeKey)).rejects.toMatchObject({statusCode:409,code:"CATALOG_TASK_PREVIEW_EXECUTION_NOT_AVAILABLE"});
  });

  it("allows platform.merchant.review to verify pending store qualification, requires govern for active stores, and attaches manufacturing_profile on detail", async () => {
    const repository = createMemoryMerchantCatalogRepository();
    const reviewOnly = createMerchantCatalogService(repository, platform(["platform.merchant.read", "platform.merchant.review"]));
    const fullGovern = createMerchantCatalogService(repository, platform(["platform.merchant.read", "platform.merchant.review", "platform.merchant.govern"]));
    const application = await reviewOnly.submitStoreApplication(base, {
      name: "权限分层工坊",
      store_type: "merchant",
      description: "测试入驻审核员核验资质与制造档案详情",
      entity_type: "company",
      entity_name: "权限分层科技有限公司",
      contact_name: "李工",
      contact_phone: "13800000099",
      product_categories: ["配饰"],
      accept_agreement: true,
    });
    const detailBefore = await reviewOnly.getStoreApplicationDetail(admin, application.id);
    expect(detailBefore.manufacturing_profile).toBeNull();

    // Pending store: platform.merchant.review CAN save qualification and approve!
    const qKey1 = crypto.randomUUID();
    await expect(
      reviewOnly.updateStoreQualification(
        admin,
        application.id,
        {
          qualification_type: "营业执照",
          qualification_number: "91440300REVIEW001",
          qualification_expires_at: new Date(Date.now() + 90 * 86_400_000).toISOString(),
          reason: "入驻审核核对营业执照通过",
          idempotency_key: qKey1,
        },
        qKey1,
      ),
    ).resolves.toMatchObject({ item: { qualification_number: "91440300REVIEW001" } });

    const approveKey = crypto.randomUUID();
    await reviewOnly.transitionStore(admin, application.id, { decision: "approve", reason: "", idempotency_key: approveKey }, approveKey);

    // Active store: platform.merchant.review CANNOT update qualification (requires platform.merchant.govern)!
    const qKey2 = crypto.randomUUID();
    await expect(
      reviewOnly.updateStoreQualification(
        admin,
        application.id,
        {
          qualification_type: "营业执照",
          qualification_number: "91440300ACTIVE002",
          qualification_expires_at: new Date(Date.now() + 180 * 86_400_000).toISOString(),
          reason: "尝试修改营业中店铺资质",
          idempotency_key: qKey2,
        },
        qKey2,
      ),
    ).rejects.toMatchObject({ statusCode: 403, code: "PLATFORM_PERMISSION_DENIED" });

    // Active store: platform.merchant.govern CAN update qualification, and detail includes manufacturing_profile!
    await fullGovern.saveManufacturingProfile(base, {
      equipment: ["光纤激光机"],
      materials: ["925 银", "胡桃木"],
      process: ["激光雕刻", "激光刻字"],
      limitations: ["单行最多 10 字"],
      quality_checks: ["刻字清晰度"],
      status: "active",
    });
    const detailAfter = await fullGovern.getStoreApplicationDetail(admin, application.id);
    expect(detailAfter.manufacturing_profile).toEqual({
      status: "active",
      process: ["激光雕刻", "激光刻字"],
      materials: ["925 银", "胡桃木"],
      equipment: ["光纤激光机"],
      limitations: ["单行最多 10 字"],
      quality_checks: ["刻字清晰度"],
    });
    await expect(
      fullGovern.updateStoreQualification(
        admin,
        application.id,
        {
          qualification_type: "营业执照",
          qualification_number: "91440300ACTIVE002",
          qualification_expires_at: new Date(Date.now() + 180 * 86_400_000).toISOString(),
          reason: "治理管理员续期核验通过",
          idempotency_key: qKey2,
        },
        qKey2,
      ),
    ).resolves.toMatchObject({ item: { qualification_number: "91440300ACTIVE002" } });
  });
});
