import { afterAll,beforeAll,describe,expect,it } from "vitest";

import type { IdentityPrincipal } from "../../server/context/account.ts";
import { decodeMerchantProductCursor,decodeProductReviewQueueCursor,normalizeMerchantProductListQuery,normalizeProductReviewQueueQuery } from "../../server/context/product-governance.ts";
import type { Database,DatabaseQueryResult,QueryExecutor } from "../../server/core/database.ts";
import { createProductGovernanceService } from "../../server/orchestration/product-governance-service.ts";
import { createPostgresDatabase } from "../../server/storage/postgres/database.ts";
import { createPostgresProductGovernanceRepository } from "../../server/storage/postgres/product-governance-repository.ts";
import { applyPostgresMigrations } from "../../server/storage/postgres/migrations.ts";
import { postgresSchemaMigrations } from "../../server/storage/postgres/schema-migrations.ts";

const databaseUrl=process.env.TEST_DATABASE_URL;const suite=databaseUrl?describe:describe.skip;const seconds=Math.floor(Date.now()/1000);
const merchant:IdentityPrincipal={accountId:"e1000000-0000-4000-8000-000000000001",subject:"e1",issuer:"https://identity.test",email:"catalog@example.test",displayName:"目录商家",avatarUrl:null,role:"merchant",assuranceLevel:"aal1",authenticationMethods:[{method:"password",timestamp:seconds}]};
const admin:IdentityPrincipal={...merchant,accountId:"e2000000-0000-4000-8000-000000000002",subject:"e2",email:"review@example.test",displayName:"审核管理员",role:"admin",assuranceLevel:"aal2"};
const storeId="e3000000-0000-4000-8000-000000000003";
const policyIds={
  category:"ef000000-0000-4000-8000-000000000001",foreignStore:"ef000000-0000-4000-8000-000000000002",
  ownedBrand:"ef000000-0000-4000-8000-000000000003",licensedBrand:"ef000000-0000-4000-8000-000000000004",
  license:"ef000000-0000-4000-8000-000000000005",foreignLicense:"ef000000-0000-4000-8000-000000000006",
  expiredLicense:"ef000000-0000-4000-8000-000000000007",channelLicense:"ef000000-0000-4000-8000-000000000008",
  categoryLicense:"ef000000-0000-4000-8000-000000000009",
};
function measuredDatabase(target:Database,statements:string[]):Database{return{query<Row extends object=Record<string,unknown>>(statement:string,parameters?:readonly unknown[]):Promise<DatabaseQueryResult<Row>>{statements.push(statement);return target.query<Row>(statement,parameters);},run<Result>(operation:(transaction:QueryExecutor)=>Promise<Result>):Promise<Result>{return target.run(tx=>operation({query<Row extends object=Record<string,unknown>>(statement:string,parameters?:readonly unknown[]):Promise<DatabaseQueryResult<Row>>{statements.push(statement);return tx.query<Row>(statement,parameters);}}));},health(){return target.health();},async close(){}};}

suite.sequential("product governance PostgreSQL contract",()=>{
  let database:Database;let repository:ReturnType<typeof createPostgresProductGovernanceRepository>;let service:ReturnType<typeof createProductGovernanceService>;let productId="";let updatedAt="";let reviewVersionId="";
  beforeAll(async()=>{database=createPostgresDatabase({connectionString:databaseUrl||"",applicationName:"product-governance-contract",maxConnections:5});await applyPostgresMigrations(database,postgresSchemaMigrations);repository=createPostgresProductGovernanceRepository(database);await repository.ensurePrincipal(merchant);await repository.ensurePrincipal(admin);await database.query("insert into stores(id,owner_id,name,slug,store_type,status,qualification_expires_at) values($1::uuid,$2::uuid,'目录测试店','catalog-e3','merchant','active',now()+interval '1 year') on conflict(id) do nothing",[storeId,merchant.accountId]);service=createProductGovernanceService(repository);});
  afterAll(async()=>database.close());

  it("creates and replays product mutations while rejecting payload conflicts",async()=>{
    const key="e4000000-0000-4000-8000-000000000004";const body={name:"钛合金吊坠",category:"配饰",base_price:399,description:"可追溯材料的小批量定制吊坠",status:"draft",idempotency_key:key};
    const created=await service.createProduct(merchant,body);const replay=await service.createProduct(merchant,body);productId=created.id;updatedAt=created.updated_at;
    expect(replay.id).toBe(productId);
    await expect(service.createProduct(merchant,{...body,name:"不同商品"})).rejects.toMatchObject({statusCode:409,code:"PRODUCT_MUTATION_IDEMPOTENCY_CONFLICT"});
  });

  it("binds product writes to owned brands and server-time-valid store licenses",async()=>{
    await database.query("insert into stores(id,owner_id,name,slug,store_type,status,qualification_expires_at) values($1::uuid,null,'外部品牌店','policy-foreign-store','brand','active',now()+interval '1 year') on conflict(id) do nothing",[policyIds.foreignStore]);
    await database.query("insert into product_categories(id,name,slug,status) values($1::uuid,'授权分类','licensed-category','active') on conflict(id) do nothing",[policyIds.category]);
    const resources=[
      [policyIds.ownedBrand,"brand",{name:"Owned Brand",owner_entity_name:"Catalog Store",owner_store_id:storeId}],
      [policyIds.licensedBrand,"brand",{name:"Licensed Brand",owner_entity_name:"Foreign Brand",owner_store_id:policyIds.foreignStore}],
      [policyIds.license,"ip_license",{brand_id:policyIds.licensedBrand,ip_name:"Licensed Brand IP",licensee_store_id:storeId,channels:["marketplace"],category_ids:[policyIds.category],starts_at:new Date(Date.now()-60_000).toISOString(),expires_at:new Date(Date.now()+86_400_000).toISOString(),evidence_object_path:"private/licenses/product.pdf"}],
      [policyIds.foreignLicense,"ip_license",{brand_id:policyIds.licensedBrand,ip_name:"Foreign Store License",licensee_store_id:policyIds.foreignStore,channels:["marketplace"],category_ids:[],starts_at:new Date(Date.now()-60_000).toISOString(),expires_at:new Date(Date.now()+86_400_000).toISOString(),evidence_object_path:"private/licenses/foreign.pdf"}],
      [policyIds.expiredLicense,"ip_license",{brand_id:policyIds.licensedBrand,ip_name:"Expired License",licensee_store_id:storeId,channels:["marketplace"],category_ids:[],starts_at:"2025-01-01T00:00:00.000Z",expires_at:"2025-02-01T00:00:00.000Z",evidence_object_path:"private/licenses/expired.pdf"}],
      [policyIds.channelLicense,"ip_license",{brand_id:policyIds.licensedBrand,ip_name:"Offline License",licensee_store_id:storeId,channels:["offline"],category_ids:[],starts_at:new Date(Date.now()-60_000).toISOString(),expires_at:new Date(Date.now()+86_400_000).toISOString(),evidence_object_path:"private/licenses/offline.pdf"}],
      [policyIds.categoryLicense,"ip_license",{brand_id:policyIds.licensedBrand,ip_name:"Other Category",licensee_store_id:storeId,channels:["marketplace"],category_ids:["ef000000-0000-4000-8000-000000000099"],starts_at:new Date(Date.now()-60_000).toISOString(),expires_at:new Date(Date.now()+86_400_000).toISOString(),evidence_object_path:"private/licenses/category.pdf"}],
    ] as const;
    for(const [id,type,payload] of resources)await database.query("insert into policy_governance_resources(id,resource_type,status,payload,created_by) values($1::uuid,$2,'active',$3::jsonb,$4::uuid) on conflict(id) do update set status='active',payload=excluded.payload",[id,type,JSON.stringify(payload),admin.accountId]);
    const base={name:"治理绑定商品",category:"授权分类",category_id:policyIds.category,base_price:399,description:"验证品牌与 IP 授权的权威绑定",cover_url:"https://example.test/licensed.webp",status:"pending_review"};
    const created=await service.createProduct(merchant,{...base,brand_id:policyIds.licensedBrand,ip_license_id:policyIds.license,idempotency_key:"ef100000-0000-4000-8000-000000000001"});
    expect(created).toMatchObject({brand_id:policyIds.licensedBrand,ip_license_id:policyIds.license,status:"pending_review"});
    expect((await service.createProduct(merchant,{...base,brand_id:policyIds.licensedBrand,ip_license_id:policyIds.license,idempotency_key:"ef100000-0000-4000-8000-000000000001"})).id).toBe(created.id);
    await expect(service.createProduct(merchant,{...base,brand_id:policyIds.licensedBrand,ip_license_id:null,idempotency_key:"ef100000-0000-4000-8000-000000000002"})).rejects.toMatchObject({code:"PRODUCT_BRAND_NOT_OWNED"});
    await expect(service.createProduct(merchant,{...base,brand_id:policyIds.licensedBrand,ip_license_id:policyIds.foreignLicense,idempotency_key:"ef100000-0000-4000-8000-000000000003"})).rejects.toMatchObject({code:"PRODUCT_IP_LICENSE_STORE_MISMATCH"});
    await expect(service.createProduct(merchant,{...base,brand_id:policyIds.ownedBrand,ip_license_id:policyIds.license,idempotency_key:"ef100000-0000-4000-8000-000000000004"})).rejects.toMatchObject({code:"PRODUCT_IP_LICENSE_BRAND_MISMATCH"});
    await expect(service.createProduct(merchant,{...base,brand_id:policyIds.licensedBrand,ip_license_id:policyIds.expiredLicense,idempotency_key:"ef100000-0000-4000-8000-000000000005"})).rejects.toMatchObject({code:"PRODUCT_IP_LICENSE_TIME_INVALID"});
    await expect(service.createProduct(merchant,{...base,brand_id:policyIds.licensedBrand,ip_license_id:policyIds.channelLicense,idempotency_key:"ef100000-0000-4000-8000-000000000006"})).rejects.toMatchObject({code:"PRODUCT_IP_LICENSE_CHANNEL_FORBIDDEN"});
    await expect(service.createProduct(merchant,{...base,brand_id:policyIds.licensedBrand,ip_license_id:policyIds.categoryLicense,idempotency_key:"ef100000-0000-4000-8000-000000000007"})).rejects.toMatchObject({code:"PRODUCT_IP_LICENSE_CATEGORY_FORBIDDEN"});
    let releaseRevoke:()=>void=()=>undefined,announceRevoke:()=>void=()=>undefined;
    const revokeGate=new Promise<void>(resolve=>{releaseRevoke=resolve;}),revokeStarted=new Promise<void>(resolve=>{announceRevoke=resolve;});
    const revoke=database.run(async transaction=>{await transaction.query("update policy_governance_resources set status='revoked',updated_at=now() where id=$1::uuid",[policyIds.license]);announceRevoke();await revokeGate;});
    await revokeStarted;
    let approvalSettled=false;
    const approval=service.reviewProduct(admin,created.id,{decision:"approve",review_version_id:created.current_review_version_id,idempotency_key:"ef100000-0000-4000-8000-000000000008"}).then(value=>({value,error:null}),error=>({value:null,error})).finally(()=>{approvalSettled=true;});
    await new Promise(resolve=>setTimeout(resolve,40));expect(approvalSettled).toBe(false);
    releaseRevoke();await revoke;
    expect((await approval).error).toMatchObject({code:"PRODUCT_IP_LICENSE_NOT_ACTIVE"});
    expect((await database.query<{status:string}>("select status from products where id=$1::uuid",[created.id])).rows[0]?.status).toBe("pending_review");
    const unbound=await service.createProduct(merchant,{name:"批量审核有效商品",category:"授权分类",base_price:199,description:"验证单项数据库失败不会中止整批",cover_url:"https://example.test/unbound.webp",status:"pending_review",idempotency_key:"ef100000-0000-4000-8000-00000000000a"});
    const batch=await service.reviewProductsBatch(admin,{decision:"approve",idempotency_key:"ef100000-0000-4000-8000-00000000000b",items:[{product_id:created.id,review_version_id:created.current_review_version_id},{product_id:unbound.id,review_version_id:unbound.current_review_version_id}]});
    expect(batch).toMatchObject({batch:{status:"partial",succeeded_count:1,failed_count:1},items:[{product_id:created.id,status:"failed"},{product_id:unbound.id,status:"succeeded"}]});
    expect((await database.query<{id:string;status:string}>("select id,status from products where id=any($1::uuid[]) order by id",[[created.id,unbound.id]])).rows).toEqual(expect.arrayContaining([{id:created.id,status:"pending_review"},{id:unbound.id,status:"active"}]));
    await database.query("update policy_governance_resources set status='active',updated_at=now() where id=$1::uuid",[policyIds.license]);
    await expect(service.reviewProduct(admin,created.id,{decision:"approve",review_version_id:created.current_review_version_id,idempotency_key:"ef100000-0000-4000-8000-000000000009"})).resolves.toMatchObject({status:"active"});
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

  it("paginates microsecond merchant products without variants, duplicates, or cross-scope cursors",async()=>{
    const otherMerchant:IdentityPrincipal={...merchant,accountId:"d1000000-0000-4000-8000-000000000001",subject:"d1",email:"other-catalog@example.test"},otherStoreId="d2000000-0000-4000-8000-000000000002";await repository.ensurePrincipal(otherMerchant);await database.query("insert into stores(id,owner_id,name,slug,store_type,status,qualification_expires_at) values($1::uuid,$2::uuid,'另一目录店','catalog-other','merchant','active',now()+interval '1 year') on conflict(id) do update set owner_id=excluded.owner_id,status='active'",[otherStoreId,otherMerchant.accountId]);
    await database.query(`insert into products(id,store_id,sku,name,category,base_price,status,created_at,updated_at) select ('d3000000-0000-4000-8000-'||lpad(n::text,12,'0'))::uuid,$1::uuid,'PAGE-'||n,'分页商品 '||n,'配饰',n,case when n%2=0 then 'draft' else 'archived' end,'2026-09-01T00:00:00Z'::timestamptz+n*interval '1 microsecond','2026-09-01T00:00:00Z'::timestamptz+n*interval '1 microsecond' from generate_series(1,55) n on conflict(id) do update set updated_at=excluded.updated_at,status=excluded.status`,[storeId]);
    await database.query(`insert into product_variants(id,product_id,name,sku,price,stock) select ('d4000000-0000-4000-8000-'||lpad(n::text,12,'0'))::uuid,('d3000000-0000-4000-8000-'||lpad(n::text,12,'0'))::uuid,'默认规格','PAGE-VARIANT-'||n,n,1 from generate_series(1,55) n on conflict(id) do nothing`);
    const statements:string[]=[],measured=createPostgresProductGovernanceRepository(measuredDatabase(database,statements)),firstQuery=normalizeMerchantProductListQuery({status:"all",cursor:null,limit:13},merchant.accountId,storeId),first=await measured.listMerchantProducts(merchant.accountId,storeId,firstQuery);expect(statements).toHaveLength(1);expect(first.items).toHaveLength(13);expect(first.nextCursor).toBeTruthy();expect(first.items.every(item=>!("product_variants" in item))).toBe(true);expect(decodeMerchantProductCursor(first.nextCursor,merchant.accountId,storeId,"all")?.at).toMatch(/[.]\d{6}Z$/u);
    const ids=first.items.map(item=>item.id);let cursor=first.nextCursor;while(cursor){const query=normalizeMerchantProductListQuery({status:"all",cursor,limit:13},merchant.accountId,storeId),page=await repository.listMerchantProducts(merchant.accountId,storeId,query);ids.push(...page.items.map(item=>item.id));cursor=page.nextCursor;}const fixtureIds=ids.filter(id=>id.startsWith("d3000000-"));expect(fixtureIds).toHaveLength(55);expect(new Set(fixtureIds).size).toBe(55);expect(fixtureIds[0]).toBe("d3000000-0000-4000-8000-000000000055");expect(fixtureIds.at(-1)).toBe("d3000000-0000-4000-8000-000000000001");
    expect(()=>normalizeMerchantProductListQuery({status:"draft",cursor:first.nextCursor,limit:13},merchant.accountId,storeId)).toThrow(expect.objectContaining({code:"MERCHANT_PRODUCT_CURSOR_INVALID"}));expect(()=>normalizeMerchantProductListQuery({status:"all",cursor:first.nextCursor,limit:13},otherMerchant.accountId,otherStoreId)).toThrow(expect.objectContaining({code:"MERCHANT_PRODUCT_CURSOR_INVALID"}));
    const found=await measured.findMerchantProduct(storeId,"d3000000-0000-4000-8000-000000000055");expect(found?.name).toBe("分页商品 55");expect(statements).toHaveLength(2);const indexes=(await database.query<{indexname:string}>("select indexname from pg_indexes where schemaname=current_schema() and indexname=any($1::text[]) order by indexname",[["merchant_products_updated_page_idx","merchant_products_status_updated_page_idx"]])).rows.map(row=>row.indexname);expect(indexes).toEqual(["merchant_products_status_updated_page_idx","merchant_products_updated_page_idx"]);
  });

  it("paginates the admin review queue with a minimal one-query projection and actor binding",async()=>{
    const otherAdmin:IdentityPrincipal={...admin,accountId:"d7000000-0000-4000-8000-000000000007",subject:"d7",email:"other-review@example.test"};await repository.ensurePrincipal(otherAdmin);
    await database.query(`insert into products(id,store_id,sku,name,category,description,cover_url,base_price,customizable,status,submitted_at,created_at,updated_at) select ('d5000000-0000-4000-8000-'||lpad(n::text,12,'0'))::uuid,$1::uuid,'REVIEW-'||n,'审核分页商品 '||n,'配饰','最小审核投影','https://example.test/review.webp',n,true,'pending_review','2026-09-01T01:00:00Z'::timestamptz+n*interval '1 microsecond','2026-09-01T01:00:00Z'::timestamptz+n*interval '1 microsecond','2026-09-01T01:00:00Z'::timestamptz+n*interval '1 microsecond' from generate_series(1,55) n on conflict(id) do update set status='pending_review',updated_at=excluded.updated_at`,[storeId]);
    await database.query(`insert into product_review_versions(id,product_id,store_id,version,status,snapshot,submitted_by,submitted_at) select ('d6000000-0000-4000-8000-'||lpad(n::text,12,'0'))::uuid,('d5000000-0000-4000-8000-'||lpad(n::text,12,'0'))::uuid,$1::uuid,1,'pending',jsonb_build_object('product_id','d5000000-0000-4000-8000-'||lpad(n::text,12,'0')),$2::uuid,'2026-09-01T01:00:00Z'::timestamptz+n*interval '1 microsecond' from generate_series(1,55) n on conflict(id) do update set status='pending'`,[storeId,merchant.accountId]);
    await database.query(`update products product set current_review_version_id=review.id from product_review_versions review where review.product_id=product.id and product.id::text like 'd5000000-%'`);
    const statements:string[]=[],measured=createPostgresProductGovernanceRepository(measuredDatabase(database,statements)),firstQuery=normalizeProductReviewQueueQuery({status:"pending_review",cursor:null,limit:13},admin.accountId),first=await measured.listReviewQueue(admin.accountId,firstQuery);expect(statements).toHaveLength(1);expect(first.items).toHaveLength(13);expect(first.nextCursor).toBeTruthy();expect(decodeProductReviewQueueCursor(first.nextCursor,admin.accountId,"pending_review")?.at).toMatch(/[.]\d{6}Z$/u);
    expect(Object.keys(first.items[0]||{}).sort()).toEqual(["base_price","category","cover_url","current_review_version_id","customizable","description","id","name","review_reason","reviewed_at","sku","status","store_id","store_name","submitted_at","updated_at"].sort());expect(first.items[0]?.store_name).toBe("目录测试店");
    const ids=first.items.map(item=>item.id);let cursor=first.nextCursor;while(cursor){const query=normalizeProductReviewQueueQuery({status:"pending_review",cursor,limit:13},admin.accountId),page=await repository.listReviewQueue(admin.accountId,query);ids.push(...page.items.map(item=>item.id));cursor=page.nextCursor;}const fixtureIds=ids.filter(id=>id.startsWith("d5000000-"));expect(fixtureIds).toHaveLength(55);expect(new Set(fixtureIds).size).toBe(55);expect(fixtureIds[0]).toBe("d5000000-0000-4000-8000-000000000055");expect(fixtureIds.at(-1)).toBe("d5000000-0000-4000-8000-000000000001");
    expect(()=>normalizeProductReviewQueueQuery({status:"active",cursor:first.nextCursor,limit:13},admin.accountId)).toThrow(expect.objectContaining({code:"PRODUCT_REVIEW_QUEUE_CURSOR_INVALID"}));expect(()=>normalizeProductReviewQueueQuery({status:"pending_review",cursor:first.nextCursor,limit:13},otherAdmin.accountId)).toThrow(expect.objectContaining({code:"PRODUCT_REVIEW_QUEUE_CURSOR_INVALID"}));
    const indexes=(await database.query<{indexname:string}>("select indexname from pg_indexes where schemaname=current_schema() and indexname='admin_product_reviews_status_updated_page_idx'")).rows.map(row=>row.indexname);expect(indexes).toEqual(["admin_product_reviews_status_updated_page_idx"]);
  });
});
