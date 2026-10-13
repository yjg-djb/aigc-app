import { randomUUID } from "node:crypto";
import { afterAll,beforeAll,describe,expect,it } from "vitest";
import type { IdentityPrincipal } from "../../server/context/account.ts";
import { managementAccountId } from "../../server/context/management-account.ts";
import { createPostgresDatabase } from "../../server/storage/postgres/database.ts";
import { applyPostgresMigrations } from "../../server/storage/postgres/migrations.ts";
import { postgresSchemaMigrations } from "../../server/storage/postgres/schema-migrations.ts";
import { platformSupervisionMigration } from "../../server/storage/postgres/platform-supervision-migration.ts";
import { managementAccountMigration } from "../../server/storage/postgres/management-account-migration.ts";
import { createPostgresManagementAccountRepository } from "../../server/storage/postgres/management-account-repository.ts";
import { createPostgresPlatformGovernanceRepository } from "../../server/storage/postgres/platform-governance-repository.ts";
import { createPostgresPlatformSupervisionRepository } from "../../server/storage/postgres/platform-supervision-repository.ts";
import { createPostgresMerchantCatalogRepository } from "../../server/storage/postgres/merchant-catalog-repository.ts";
import { createPostgresManagementDashboardRepository } from "../../server/storage/postgres/management-dashboard-repository.ts";
import { createPostgresProductGovernanceRepository } from "../../server/storage/postgres/product-governance-repository.ts";
import { createPostgresSettlementRepository } from "../../server/storage/postgres/settlement-repository.ts";
import { createSettlementService } from "../../server/orchestration/settlement-service.ts";
import { createManagementAccountService } from "../../server/orchestration/management-account-service.ts";
import { createPostgresCommerceRepository } from "../../server/storage/postgres/commerce-repository.ts";
import { createPostgresAfterSalesRepository } from "../../server/storage/postgres/after-sales-repository.ts";
const suite=process.env.TEST_DATABASE_URL?describe:describe.skip;
suite.sequential("independent accounts with real PostgreSQL",()=>{
 let db:ReturnType<typeof createPostgresDatabase>,accounts:ReturnType<typeof createPostgresManagementAccountRepository>,platform:ReturnType<typeof createPostgresPlatformGovernanceRepository>,users:ReturnType<typeof createPostgresPlatformSupervisionRepository>,service:ReturnType<typeof createManagementAccountService>;
 const issuers={store:"https://test.test/realms/store",platform:"https://test.test/realms/platform"},subject=randomUUID(),consumer=randomUUID(),store=randomUUID(),otherStore=randomUUID();
 const principal=(domain:"store"|"platform",sub=subject):IdentityPrincipal=>({accountId:managementAccountId(domain,issuers[domain],sub),accountDomain:domain,subject:sub,issuer:issuers[domain],email:null,displayName:"Independent account",avatarUrl:null,role:domain==="store"?"merchant":"admin",assuranceLevel:"aal2",authenticationMethods:[]});
 const admin=principal("platform"),merchant=principal("store"),operator=principal("platform",randomUUID());
 beforeAll(async()=>{
  db=createPostgresDatabase({connectionString:process.env.TEST_DATABASE_URL!});accounts=createPostgresManagementAccountRepository(db);platform=createPostgresPlatformGovernanceRepository(db,true);users=createPostgresPlatformSupervisionRepository(db);service=createManagementAccountService(accounts,platform,issuers);
  await applyPostgresMigrations(db,[...postgresSchemaMigrations,platformSupervisionMigration,managementAccountMigration]);
  await db.query("insert into profiles(id,display_name) values($1,'APP user')",[consumer]);
  await db.query("insert into stores(id,owner_id,name,slug,store_type,status) values($1::uuid,$3::uuid,'Bound store',$1::uuid::text,'merchant','active'),($2::uuid,null,'Other store',$2::uuid::text,'merchant','active')",[store,otherStore,consumer]);
  // Explicit fixture bootstrap; real login never automatically creates an administrator.
  await db.query("insert into profiles(id,account_domain,identity_issuer,identity_subject,display_name) values($1,'platform',$2,$3,'Bootstrap')",[admin.accountId,admin.issuer,admin.subject]);
  await db.query("insert into management_accounts(id,account_domain,identity_issuer,identity_subject,display_name) values($1,'platform',$2,$3,'Bootstrap')",[admin.accountId,admin.issuer,admin.subject]);
  await db.query("insert into platform_admin_role_assignments(user_id,role,status,assigned_by,reason) values($1,'super_admin','active',$1,'Explicit test bootstrap')",[admin.accountId]);
 },120000);
 afterAll(async()=>db?.close());
 it("registers separate store/platform identities and preserves idempotency",async()=>{
  const key=randomUUID(),input={domain:"store",subject,display_name:"Store staff",store_id:store,reason:"Register test account",idempotency_key:key};
  const a=await service.register(admin,input,key);expect(await service.register(admin,input,key)).toMatchObject({id:merchant.accountId});expect(a).toMatchObject({id:merchant.accountId,store_id:store});
  await expect(service.register(admin,{...input,store_id:otherStore},key)).rejects.toMatchObject({statusCode:409});
  const k=randomUUID();await service.register(admin,{domain:"platform",subject:operator.subject,display_name:"Operator",reason:"Register platform account",idempotency_key:k},k);
  expect(new Set([consumer,merchant.accountId,admin.accountId]).size).toBe(3);
 });
 it("never upgrades a legacy identity-provider admin during request-time profile sync",async()=>{
  const legacyId=randomUUID(),legacy:IdentityPrincipal={accountId:legacyId,subject:legacyId,issuer:"legacy-app-admin-test",email:null,displayName:"Legacy app admin",avatarUrl:null,role:"admin",assuranceLevel:"aal2",authenticationMethods:[]};
  await db.query("insert into profiles(id,account_domain,identity_issuer,identity_subject,display_name) values($1,'consumer',$2,$3,'Legacy app admin')",[legacyId,legacy.issuer,legacy.subject]);
  await platform.ensurePrincipal(legacy);
  expect((await platform.access(legacyId)).roles).toEqual([]);
 });
 it("requires an explicitly registered identity and rejects user impersonation",async()=>{
  await accounts.assertAccess(merchant);await accounts.assertAccess(admin);
  await expect(accounts.assertAccess({...merchant,accountId:consumer})).rejects.toMatchObject({statusCode:403});
  await expect(accounts.assertAccess({...merchant,accountDomain:"platform"})).rejects.toMatchObject({statusCode:403});
  await expect(accounts.assertAccess(principal("store",randomUUID()))).rejects.toMatchObject({statusCode:403});
  await expect(users.assertAccess(merchant.accountId)).rejects.toMatchObject({statusCode:403});await users.assertAccess(consumer);
 });
 it("keeps management identities out of APP users and refuses domain conversion",async()=>{
  await expect(users.user(merchant.accountId)).rejects.toMatchObject({statusCode:404});
  const page=await users.users({query:merchant.accountId,cursor:null,limit:30,status:"all"}) as {items:unknown[]};expect(page.items).toHaveLength(0);
  await expect(db.query("update profiles set account_domain='platform' where id=$1",[consumer])).rejects.toThrow("ACCOUNT_DOMAIN_IMMUTABLE");
 });
 it("uses explicit store binding across catalog, dashboard, governance and finance",async()=>{
  const catalog=createPostgresMerchantCatalogRepository(db,true),dashboard=createPostgresManagementDashboardRepository(db,true),products=createPostgresProductGovernanceRepository(db,true);
  expect(await catalog.findOwnedStore(merchant.accountId)).toMatchObject({id:store});expect(await catalog.findOwnedStore(consumer)).toBeNull();expect(await catalog.findOwnedStore(consumer,false)).not.toBeNull();
  await dashboard.readMerchant(merchant.accountId,store);await expect(dashboard.readMerchant(merchant.accountId,otherStore)).rejects.toMatchObject({statusCode:403});
  expect(await products.findActiveStore(merchant.accountId)).toMatchObject({id:store});expect(await products.findActiveStore(admin.accountId)).toBeNull();
  await createSettlementService(createPostgresSettlementRepository(db,true)).merchantReport(merchant,{currency:"CNY",entryLimit:10,batchLimit:10});
  await expect(createPostgresCommerceRepository(db,true).listMerchantFulfillments(merchant.accountId,{status:"all",cursor:null,limit:20})).resolves.toMatchObject({items:[]});
  await expect(createPostgresCommerceRepository(db,true).listMerchantFulfillments(consumer,{status:"all",cursor:null,limit:20})).rejects.toMatchObject({statusCode:403});
  await expect(createPostgresAfterSalesRepository(db,true).list(merchant.accountId,"merchant",{status:"all",orderId:null,cursor:null,limit:20})).resolves.toMatchObject({items:[]});
  const accountPage=await accounts.list("store",null) as {items:{id:string;version:number}[]};expect(typeof accountPage.items.find(a=>a.id===merchant.accountId)?.version).toBe("number");
 });
 it("cannot promote an APP or store account into a platform role",async()=>{
  for(const id of [consumer,merchant.accountId])await expect(platform.changeRole(admin.accountId,{userId:id,role:"auditor",action:"assign",reason:"Role grant test",expiresAt:null,idempotencyKey:randomUUID()},randomUUID())).rejects.toMatchObject({code:"PLATFORM_ACCOUNT_REQUIRED"});
  await expect(db.query("insert into platform_admin_role_assignments(user_id,role,status,assigned_by,reason) values($1,'auditor','active',$2,'Test bypass')",[consumer,admin.accountId])).rejects.toThrow("PLATFORM_ACCOUNT_REQUIRED");
  await platform.changeRole(admin.accountId,{userId:operator.accountId,role:"auditor",action:"assign",reason:"Role grant test",expiresAt:null,idempotencyKey:randomUUID()},randomUUID());
  await expect(service.register(operator,{},undefined)).rejects.toMatchObject({statusCode:403});
 });
 it("revokes management access and store permissions immediately on suspension",async()=>{
  const key=randomUUID(),input={status:"suspended",expected_version:1,reason:"Suspension test",idempotency_key:key};await service.setStatus(admin,merchant.accountId,input,key);
  await expect(accounts.assertAccess(merchant)).rejects.toMatchObject({statusCode:403});expect(await createPostgresMerchantCatalogRepository(db,true).findOwnedStore(merchant.accountId)).toBeNull();
  const restore=randomUUID();await service.setStatus(admin,merchant.accountId,{...input,status:"active",expected_version:2,idempotency_key:restore},restore);await accounts.assertAccess(merchant);
 });
});
