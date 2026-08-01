import { afterAll,beforeAll,describe,expect,it } from "vitest";

import type { IdentityPrincipal } from "../../server/context/account.ts";
import type { Database } from "../../server/core/database.ts";
import { createProductGovernanceService } from "../../server/orchestration/product-governance-service.ts";
import { createPostgresDatabase } from "../../server/storage/postgres/database.ts";
import { createPostgresProductGovernanceRepository } from "../../server/storage/postgres/product-governance-repository.ts";
import { applyPostgresMigrations } from "../../server/storage/postgres/migrations.ts";
import { postgresSchemaMigrations } from "../../server/storage/postgres/schema-migrations.ts";

const databaseUrl=process.env.TEST_DATABASE_URL;const suite=databaseUrl?describe:describe.skip;const seconds=Math.floor(Date.now()/1000);
const merchant:IdentityPrincipal={accountId:"e1000000-0000-4000-8000-000000000001",subject:"e1",issuer:"https://identity.test",email:"catalog@example.test",displayName:"目录商家",avatarUrl:null,role:"merchant",assuranceLevel:"aal1",authenticationMethods:[{method:"password",timestamp:seconds}]};
const admin:IdentityPrincipal={...merchant,accountId:"e2000000-0000-4000-8000-000000000002",subject:"e2",email:"review@example.test",displayName:"审核管理员",role:"admin",assuranceLevel:"aal2"};
const storeId="e3000000-0000-4000-8000-000000000003";

suite.sequential("product governance PostgreSQL contract",()=>{
  let database:Database;let service:ReturnType<typeof createProductGovernanceService>;let productId="";let updatedAt="";let reviewVersionId="";
  beforeAll(async()=>{database=createPostgresDatabase({connectionString:databaseUrl||"",applicationName:"product-governance-contract",maxConnections:5});await applyPostgresMigrations(database,postgresSchemaMigrations);const repository=createPostgresProductGovernanceRepository(database);await repository.ensurePrincipal(merchant);await repository.ensurePrincipal(admin);await database.query("insert into stores(id,owner_id,name,slug,store_type,status,qualification_expires_at) values($1::uuid,$2::uuid,'目录测试店','catalog-e3','merchant','active',now()+interval '1 year') on conflict(id) do nothing",[storeId,merchant.accountId]);service=createProductGovernanceService(repository);});
  afterAll(async()=>database.close());

  it("creates and replays product mutations while rejecting payload conflicts",async()=>{
    const key="e4000000-0000-4000-8000-000000000004";const body={name:"钛合金吊坠",category:"配饰",base_price:399,description:"可追溯材料的小批量定制吊坠",status:"draft",idempotency_key:key};
    const created=await service.createProduct(merchant,body);const replay=await service.createProduct(merchant,body);productId=created.id;updatedAt=created.updated_at;
    expect(replay.id).toBe(productId);
    await expect(service.createProduct(merchant,{...body,name:"不同商品"})).rejects.toMatchObject({statusCode:409,code:"PRODUCT_MUTATION_IDEMPOTENCY_CONFLICT"});
  });

  it("creates immutable review snapshots and rejects stale concurrent writes",async()=>{
    const submitted=await service.updateProduct(merchant,productId,{status:"pending_review",cover_url:"https://example.test/product.webp",expected_updated_at:updatedAt,idempotency_key:"e5000000-0000-4000-8000-000000000005"});
    expect(submitted.status).toBe("pending_review");reviewVersionId=submitted.current_review_version_id||"";
    expect(reviewVersionId).toMatch(/^[0-9a-f-]{36}$/u);
    await expect(service.updateProduct(merchant,productId,{status:"draft",expected_updated_at:updatedAt,idempotency_key:"e6000000-0000-4000-8000-000000000006"})).rejects.toMatchObject({statusCode:409,code:"PRODUCT_MUTATION_STATE_CONFLICT"});
    const reviewed=await service.reviewProduct(admin,productId,{decision:"approve",review_version_id:reviewVersionId,idempotency_key:"e7000000-0000-4000-8000-000000000007"});
    expect(reviewed).toMatchObject({status:"active",approved_review_version_id:reviewVersionId});updatedAt=reviewed.updated_at;
    const version=await database.query<{status:string;snapshot:Record<string,unknown>}>("select status,snapshot from product_review_versions where id=$1::uuid",[reviewVersionId]);
    expect(version.rows[0]).toMatchObject({status:"approved"});expect(version.rows[0]?.snapshot).toHaveProperty("product");
  });

  it("serializes optimistic product updates so only one concurrent writer wins",async()=>{
    const first=service.updateProduct(merchant,productId,{status:"pending_review",name:"钛合金吊坠 2026",expected_updated_at:updatedAt,idempotency_key:"e8000000-0000-4000-8000-000000000008"});
    const second=service.updateProduct(merchant,productId,{status:"pending_review",name:"冲突版本",expected_updated_at:updatedAt,idempotency_key:"e9000000-0000-4000-8000-000000000009"});
    const settled=await Promise.allSettled([first,second]);expect(settled.filter(item=>item.status==="fulfilled")).toHaveLength(1);expect(settled.filter(item=>item.status==="rejected")).toHaveLength(1);
    const winner=settled.find(item=>item.status==="fulfilled");if(winner?.status==="fulfilled"){reviewVersionId=winner.value.current_review_version_id||"";updatedAt=winner.value.updated_at;}
  });

  it("records variant inventory changes, produces alerts and keeps the ledger immutable",async()=>{
    await service.reviewProduct(admin,productId,{decision:"approve",review_version_id:reviewVersionId,idempotency_key:"ea000000-0000-4000-8000-00000000000a"});
    const created=await service.createVariant(merchant,productId,{name:"银色",sku:"PENDANT-SILVER",attributes:{颜色:"银色"},price:399,stock:3,low_stock_threshold:5,idempotency_key:"eb000000-0000-4000-8000-00000000000b"});
    const replay=await service.createVariant(merchant,productId,{name:"银色",sku:"PENDANT-SILVER",attributes:{颜色:"银色"},price:399,stock:3,low_stock_threshold:5,idempotency_key:"eb000000-0000-4000-8000-00000000000b"});expect(replay.id).toBe(created.id);
    await service.updateVariant(merchant,productId,created.id,{...created,stock:1,idempotency_key:"ec000000-0000-4000-8000-00000000000c"});
    const alerts=await service.listInventoryAlerts(merchant);expect(alerts).toMatchObject({summary:{total:1,critical:1},items:[{variant_id:created.id,stock:1}]});
    const movements=await service.listInventoryMovements(merchant,10);expect(movements.items.map(item=>item.delta)).toEqual([-2,3]);
    await expect(database.query("update inventory_movements set reason='tampered' where id=$1::uuid",[movements.items[0]?.id])).rejects.toThrow(/INVENTORY_MOVEMENT_IMMUTABLE/u);
  });

  it("generates variant combinations with replay and duplicate skipping",async()=>{
    const body={axes:[{key:"size",label:"尺寸",values:["S","M"]}],sku_prefix:"PG-COMBO",price:399,stock:4,low_stock_threshold:5,idempotency_key:"ed000000-0000-4000-8000-00000000000d"};
    const generated=await service.generateVariants(merchant,productId,body);expect(generated).toMatchObject({skipped:0});expect(generated.items).toHaveLength(2);
    const replay=await service.generateVariants(merchant,productId,body);expect(replay.items.map(item=>item.id)).toEqual(generated.items.map(item=>item.id));
    const skipped=await service.generateVariants(merchant,productId,{...body,idempotency_key:"ee000000-0000-4000-8000-00000000000e"});expect(skipped).toMatchObject({items:[],skipped:2});
  });
});
