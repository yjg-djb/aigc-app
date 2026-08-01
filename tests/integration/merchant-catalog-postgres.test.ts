import { afterAll,beforeAll,describe,expect,it } from "vitest";

import type { IdentityPrincipal } from "../../server/context/account.ts";
import type { Database } from "../../server/core/database.ts";
import { createMerchantCatalogService } from "../../server/orchestration/merchant-catalog-service.ts";
import { createPostgresDatabase } from "../../server/storage/postgres/database.ts";
import { createPostgresMerchantCatalogRepository } from "../../server/storage/postgres/merchant-catalog-repository.ts";
import { applyPostgresMigrations } from "../../server/storage/postgres/migrations.ts";
import { postgresSchemaMigrations } from "../../server/storage/postgres/schema-migrations.ts";

const databaseUrl=process.env.TEST_DATABASE_URL;
const postgresSuite=databaseUrl?describe:describe.skip;
const now=Math.floor(Date.now()/1000);
const merchant: IdentityPrincipal={ accountId:"c1000000-0000-4000-8000-000000000001",subject:"merchant-c1",issuer:"https://identity.example.test",email:"merchant@example.test",displayName:"制造商家",avatarUrl:null,role:"merchant",assuranceLevel:"aal1",authenticationMethods:[{ method:"password",timestamp:now }] };
const otherMerchant: IdentityPrincipal={ ...merchant,accountId:"c2000000-0000-4000-8000-000000000002",subject:"merchant-c2",email:"merchant-2@example.test",displayName:"另一商家" };
const admin: IdentityPrincipal={ ...merchant,accountId:"c3000000-0000-4000-8000-000000000003",subject:"admin-c3",email:"admin@example.test",displayName:"平台管理员",role:"admin",assuranceLevel:"aal2",authenticationMethods:[{ method:"totp",timestamp:now }] };
const productId="c4000000-0000-4000-8000-000000000004";

postgresSuite.sequential("merchant catalog PostgreSQL contract",()=>{
  let database: Database;
  let service: ReturnType<typeof createMerchantCatalogService>;
  let storeId="";
  beforeAll(async()=>{
    database=createPostgresDatabase({ connectionString:databaseUrl || "",applicationName:"merchant-catalog-contract",maxConnections:4 });
    await applyPostgresMigrations(database,postgresSchemaMigrations);
    service=createMerchantCatalogService(createPostgresMerchantCatalogRepository(database));
  });
  afterAll(async()=>database.close());

  it("runs application, qualification and AAL2 governance without cross-store access",async()=>{
    const submitted=await service.submitStoreApplication(merchant,{ name:"星环制造",store_type:"merchant",description:"数字制造与小批量定制",entity_type:"company",entity_name:"星环制造有限公司",contact_name:"陈工",contact_phone:"13800001111",product_categories:["配饰"],accept_agreement:true });
    storeId=submitted.id;expect(submitted.status).toBe("pending");
    await service.submitStoreApplication(otherMerchant,{ name:"另一店铺",store_type:"creator",description:"独立设计和制造服务",entity_type:"individual",entity_name:"另一工作室",contact_name:"李工",contact_phone:"13800002222",product_categories:["家居"],accept_agreement:true });
    await service.updateStoreQualification(admin,storeId,{ qualification_type:"营业执照",qualification_number:"91310000TEST2026",qualification_expires_at:new Date(Date.now()+180*86_400_000).toISOString(),reason:"主体信息核验通过",idempotency_key:"c5000000-0000-4000-8000-000000000005" });
    const approved=await service.transitionStore(admin,storeId,{ decision:"approve",reason:"",idempotency_key:"c6000000-0000-4000-8000-000000000006" });
    expect(approved.status).toBe("active");
    expect((await service.getMerchantStore(merchant)).store?.id).toBe(storeId);
    expect((await service.getMerchantStore(otherMerchant)).store).toBeNull();
    await expect(service.listStoreApplications({ ...admin,assuranceLevel:"aal1" },{ status:"pending" })).rejects.toMatchObject({ statusCode:403,code:"AAL2_REQUIRED" });
  });

  it("activates a manufacturing profile and a compatible product template",async()=>{
    const saved=await service.saveManufacturingProfile(merchant,{ equipment:["激光切割机"],materials:["钛合金"],process:["激光切割"],limitations:["最大 300mm"],quality_checks:["尺寸复核"],status:"active" });
    expect(saved.profile.status).toBe("active");
    await database.query(`insert into products(id,store_id,name,category,base_price,customizable,status) values($1::uuid,$2::uuid,'星环吊坠','配饰',399,true,'active') on conflict(id) do nothing`,[productId,storeId]);
    const context=await service.saveProductTemplate(merchant,productId,{ title:"星环定制模板",base_model:"ORBIT-01",fixed_attributes:[{ label:"结构",value:"不可改变承力环" }],editable_attributes:[{ label:"颜色",options:["银色","黑色"] }],manufacturing_rules:{ allowed_processes:["激光切割"],required_materials:["钛合金"],forbidden_changes:["承力环"],quality_checks:["尺寸复核"] },status:"active" });
    expect(context.manufacturingBinding).toMatchObject({ status:"ready",issues:[] });
  });

  it("executes, replays and rolls back an import task transactionally",async()=>{
    const body={ items:[{ name:"批量商品 A",category:"配饰",base_price:129,cover_url:"https://example.test/a.webp",status:"draft" }],idempotency_key:"c7000000-0000-4000-8000-000000000007" };
    const created=await service.executeProductImport(merchant,body);
    expect(created.task).toMatchObject({ status:"completed",success_count:1 });
    const replay=await service.executeProductImport(merchant,body);
    expect(replay.task.id).toBe(created.task.id);
    await expect(service.executeProductImport(merchant,{ ...body,items:[{ name:"不同载荷",category:"配饰",base_price:130 }] })).rejects.toMatchObject({ statusCode:409,code:"CATALOG_TASK_IDEMPOTENCY_CONFLICT" });
    const rolledBack=await service.rollbackCatalogTask(merchant,created.task.id);
    expect(rolledBack.status).toBe("rolled_back");
    const imported=await database.query<{ count:string }>("select count(*)::text count from products where store_id=$1::uuid and name='批量商品 A'",[storeId]);
    expect(imported.rows[0]?.count).toBe("0");
  });
});
