import { afterAll,beforeAll,describe,expect,it } from "vitest";

import type { IdentityPrincipal } from "../../server/context/account.ts";
import type { Database } from "../../server/core/database.ts";
import { createAccountService } from "../../server/orchestration/account-service.ts";
import { createPostgresAccountRepository } from "../../server/storage/postgres/account-repository.ts";
import { createPostgresDatabase } from "../../server/storage/postgres/database.ts";
import { applyPostgresMigrations } from "../../server/storage/postgres/migrations.ts";
import { postgresSchemaMigrations } from "../../server/storage/postgres/schema-migrations.ts";

const databaseUrl=process.env.TEST_DATABASE_URL;
const postgresSuite=databaseUrl?describe:describe.skip;
const now=Math.floor(Date.now()/1000);
const buyerA: IdentityPrincipal = {
  accountId:"a1000000-0000-4000-8000-000000000001",subject:"a1000000-0000-4000-8000-000000000001",issuer:"https://identity.example.test",
  email:"buyer-a@example.test",displayName:"买家 A",avatarUrl:null,role:"consumer",assuranceLevel:"aal1",authenticationMethods:[{ method:"password",timestamp:now }],
};
const buyerB: IdentityPrincipal = {
  ...buyerA,accountId:"b2000000-0000-4000-8000-000000000002",subject:"b2000000-0000-4000-8000-000000000002",email:"buyer-b@example.test",displayName:"买家 B",
};

postgresSuite.sequential("account PostgreSQL contract",()=>{
  let database: Database;
  let service: ReturnType<typeof createAccountService>;
  beforeAll(async()=>{
    database=createPostgresDatabase({ connectionString:databaseUrl || "",applicationName:"account-contract",maxConnections:4 });
    await applyPostgresMigrations(database,postgresSchemaMigrations);
    service=createAccountService(createPostgresAccountRepository(database));
    await service.getCenter(buyerA);await service.getCenter(buyerB);
  });
  afterAll(async()=>database.close());

  it("keeps two real identities isolated and versioned",async()=>{
    const key="a3000000-0000-4000-8000-000000000003";
    const first=await service.updateProfile(buyerA,{ expected_version:1,display_name:"A 的新昵称",bio:"只属于 A",avatar_url:null,idempotency_key:key }),updated=first.item;
    expect(first.replayed).toBe(false);
    expect(updated.version).toBe(2);
    await expect(service.updateProfile(buyerA,{ expected_version:1,display_name:"A 的新昵称",bio:"只属于 A",avatar_url:null,idempotency_key:key })).resolves.toEqual({item:updated,replayed:true});
    await expect(service.updateProfile(buyerA,{ expected_version:1,display_name:"冲突载荷",bio:null,avatar_url:null,idempotency_key:key })).rejects.toMatchObject({ statusCode:409,code:"ACCOUNT_IDEMPOTENCY_CONFLICT" });
    await expect(service.getCenter(buyerB)).resolves.toMatchObject({ profile:{ display_name:"买家 B",bio:null,version:1 } });
  });

  it("persists privacy preferences per account",async()=>{
    const result=await service.updatePreferences(buyerA,{
      expected_version:1,auto_save_creations:false,publish_public_by_default:false,personalized_recommendations:false,
      analytics_consent:true,discoverable_profile:false,idempotency_key:"a4000000-0000-4000-8000-000000000004",
    });
    expect(result).toMatchObject({ replayed:false,item:{ version:2,analytics_consent:true,discoverable_profile:false } });
    expect((await service.getCenter(buyerB)).preferences.analytics_consent).toBe(false);
  });

  it("exports only the owner snapshot and rejects cross-account downloads",async()=>{
    const item=await service.requestExport(buyerA,{ idempotency_key:"a5000000-0000-4000-8000-000000000005" });
    expect(item.status).toBe("ready");
    const download=await service.downloadExport(buyerA,item.id);
    expect(JSON.stringify(download.inline_data)).toContain("buyer-a@example.test");
    expect(JSON.stringify(download.inline_data)).not.toContain("buyer-b@example.test");
    await expect(service.downloadExport(buyerB,item.id)).rejects.toMatchObject({ statusCode:409,code:"ACCOUNT_EXPORT_NOT_READY" });
  });

  it("schedules and cancels deletion during the seven-day cooling-off window",async()=>{
    const deletion=await service.requestDeletion(buyerB,{ idempotency_key:"b6000000-0000-4000-8000-000000000006" });
    expect(deletion.status).toBe("scheduled");
    expect(Date.parse(deletion.scheduled_for)-Date.parse(deletion.requested_at)).toBeGreaterThanOrEqual(7*86_400_000-2_000);
    const cancelled=await service.cancelDeletion(buyerB,deletion.id,{ expected_version:deletion.version,idempotency_key:"b7000000-0000-4000-8000-000000000007" });
    expect(cancelled).toMatchObject({ status:"cancelled",version:2 });
    expect((await service.getCenter(buyerB)).profile.account_status).toBe("active");
  });
});
