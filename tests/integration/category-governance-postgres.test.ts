import { afterAll,beforeAll,describe,expect,it } from "vitest";
import { randomUUID } from "node:crypto";

import type { IdentityPrincipal } from "../../server/context/account.ts";
import type { Database } from "../../server/core/database.ts";
import { createCategoryGovernanceService } from "../../server/orchestration/category-governance-service.ts";
import { createPostgresCatalogReadRepository } from "../../server/storage/postgres/catalog-read-repository.ts";
import { createPostgresCategoryGovernanceRepository } from "../../server/storage/postgres/category-governance-repository.ts";
import { createPostgresDatabase } from "../../server/storage/postgres/database.ts";
import { applyPostgresMigrations } from "../../server/storage/postgres/migrations.ts";
import { createPostgresPlatformGovernanceRepository } from "../../server/storage/postgres/platform-governance-repository.ts";
import { postgresSchemaMigrations } from "../../server/storage/postgres/schema-migrations.ts";

const databaseUrl=process.env.TEST_DATABASE_URL;const suite=databaseUrl?describe:describe.skip;
const base:IdentityPrincipal={accountId:randomUUID(),subject:`category-operator-${randomUUID()}`,issuer:"test",email:null,displayName:"Category Operator",avatarUrl:null,role:"admin",assuranceLevel:"aal2",authenticationMethods:[]};
const operator=base,reviewer={...base,accountId:randomUUID(),subject:`category-reviewer-${randomUUID()}`,displayName:"Catalog Reviewer"},weak={...operator,assuranceLevel:"aal1" as const};
let database:Database;let service:ReturnType<typeof createCategoryGovernanceService>;
const send=async<T>(work:(key:string)=>Promise<T>)=>{const key=randomUUID();return work(key);};

suite.sequential("platform product category governance on PostgreSQL",()=>{
  beforeAll(async()=>{
    database=createPostgresDatabase({connectionString:databaseUrl||"",applicationName:"category-governance-contract",maxConnections:4});
    await applyPostgresMigrations(database,postgresSchemaMigrations);
    const platform=createPostgresPlatformGovernanceRepository(database);service=createCategoryGovernanceService(createPostgresCategoryGovernanceRepository(database),platform);
    for(const principal of [operator,reviewer])await platform.ensurePrincipal(principal);
    await database.query("insert into platform_admin_role_assignments(user_id,role,status,assigned_by,reason) values($1::uuid,'catalog_operator','active',$1::uuid,'Category governance contract'),($2::uuid,'catalog_reviewer','active',$1::uuid,'Category governance read-only')",[operator.accountId,reviewer.accountId]);
  });
  afterAll(async()=>{await database?.close();});

  it("creates an audited category once per key, and only catalog managers with AAL2 may change categories",async()=>{
    const key=randomUUID(),body={name:"  测试 分类 ",slug:`test-${key.slice(0,8)}`,sort_order:5,reason:"新增测试分类",idempotency_key:key};
    const created=await service.create(operator,body,key),replay=await service.create(operator,body,key);
    expect(created).toMatchObject({name:"测试 分类",status:"active",allows_products:true,sort_order:5,product_count:0});expect(replay).toEqual(created);
    await expect(service.create(operator,{...body,name:"另一个"},key)).rejects.toMatchObject({code:"CATEGORY_IDEMPOTENCY_CONFLICT",statusCode:409});
    await expect(send(k=>service.create(operator,{...body,slug:`other-${k.slice(0,8)}`,idempotency_key:k},k))).rejects.toMatchObject({code:"CATEGORY_UNIQUE_CONFLICT"});
    await expect(send(k=>service.create(reviewer,{name:"无权限",reason:"测试越权",idempotency_key:k},k))).rejects.toMatchObject({statusCode:403});
    await expect(send(k=>service.create(weak,{name:"弱认证",reason:"测试认证",idempotency_key:k},k))).rejects.toMatchObject({code:"AAL2_REQUIRED"});
    expect((await service.list(reviewer)).items.map(item=>item.id)).toContain(created.id); // Readers may list.
    const audit=(await database.query<{action:string;permission:string}>("select action,permission from platform_admin_audit_events where source_event_key=$1",[`category:${key}`])).rows;
    expect(audit).toEqual([{action:"product_category.create",permission:"platform.catalog.manage"}]);
  });

  it("refuses renaming a used category and asks for confirmation before hiding live products",async()=>{
    const created=await send(k=>service.create(operator,{name:"在用分类",reason:"新增在用分类",idempotency_key:k},k));
    const store=randomUUID(),owner=operator.accountId,product=randomUUID();
    await database.query("insert into stores(id,owner_id,name,slug,store_type,status,qualification_expires_at) values($1::uuid,$2::uuid,'分类测试店',$3,'merchant','active',now()+interval '1 year')",[store,owner,`category-store-${store}`]);
    await database.query("insert into products(id,store_id,sku,name,category,category_id,base_price,price_version,status) values($1::uuid,$2::uuid,$3,'分类商品','在用分类',$4::uuid,10,gen_random_uuid(),'active')",[product,store,`CAT-${product}`,created.id]);
    const listed=(await service.list(operator)).items.find(item=>item.id===created.id)!;expect(listed).toMatchObject({product_count:1,live_product_count:1});
    await expect(send(k=>service.update(operator,created.id,{name:"改名",expected_updated_at:listed.updated_at,reason:"尝试改名",idempotency_key:k},k))).rejects.toMatchObject({code:"CATEGORY_RENAME_IN_USE"});
    await expect(send(k=>service.update(operator,created.id,{status:"disabled",expected_updated_at:listed.updated_at,reason:"停用分类",idempotency_key:k},k))).rejects.toMatchObject({code:"CATEGORY_HIDES_LIVE_PRODUCTS",message:expect.stringContaining("1 件在售商品")});
    const sorted=await send(k=>service.update(operator,created.id,{sort_order:9,expected_updated_at:listed.updated_at,reason:"调整排序",idempotency_key:k},k));expect(sorted.sort_order).toBe(9);
    await expect(send(k=>service.update(operator,created.id,{sort_order:1,expected_updated_at:listed.updated_at,reason:"过期版本",idempotency_key:k},k))).rejects.toMatchObject({code:"CATEGORY_STATE_CONFLICT"});
    const disabled=await send(k=>service.update(operator,created.id,{status:"disabled",confirm_hides_live_products:true,expected_updated_at:sorted.updated_at,reason:"确认停用分类",idempotency_key:k},k));
    expect(disabled.status).toBe("disabled");
    const catalog=createPostgresCatalogReadRepository(database);
    expect((await catalog.listProducts(null,100)).items.some(item=>item.id===product)).toBe(false);
  });
});
