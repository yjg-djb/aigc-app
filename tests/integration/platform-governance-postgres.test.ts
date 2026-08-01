import { createHash } from "node:crypto";
import { afterAll,beforeAll,describe,expect,it } from "vitest";
import type { IdentityPrincipal } from "../../server/context/account.ts";
import { governanceFingerprint } from "../../server/context/platform-governance.ts";
import type { Database } from "../../server/core/database.ts";
import { createPostgresDatabase } from "../../server/storage/postgres/database.ts";
import { applyPostgresMigrations } from "../../server/storage/postgres/migrations.ts";
import { createPostgresPlatformGovernanceRepository } from "../../server/storage/postgres/platform-governance-repository.ts";
import { postgresSchemaMigrations } from "../../server/storage/postgres/schema-migrations.ts";

const databaseUrl=process.env.TEST_DATABASE_URL,suite=databaseUrl?describe:describe.skip;
const base:IdentityPrincipal={accountId:"a0000000-0000-4000-8000-000000000001",subject:"platform-admin",issuer:"test",email:"admin@platform.test",displayName:"Platform Admin",avatarUrl:null,role:"admin",assuranceLevel:"aal2",authenticationMethods:[{method:"totp",timestamp:1}]};
const reviewer:IdentityPrincipal={...base,accountId:"a0000000-0000-4000-8000-000000000002",subject:"platform-reviewer",email:"reviewer@platform.test",displayName:"Reviewer",role:"consumer"};
const backup:IdentityPrincipal={...base,accountId:"a0000000-0000-4000-8000-000000000003",subject:"platform-backup",email:"backup@platform.test",displayName:"Backup",role:"consumer"};
const merchant:IdentityPrincipal={...base,accountId:"a0000000-0000-4000-8000-000000000004",subject:"platform-merchant",email:"merchant@platform.test",displayName:"Merchant",role:"merchant",assuranceLevel:"aal1"};
const storeId="a1000000-0000-4000-8000-000000000001",brandId="a2000000-0000-4000-8000-000000000001",licenseId="a3000000-0000-4000-8000-000000000001";
let database:Database,repository:ReturnType<typeof createPostgresPlatformGovernanceRepository>;

suite.sequential("platform governance PostgreSQL contract",()=>{
  beforeAll(async()=>{
    database=createPostgresDatabase({connectionString:databaseUrl||"",applicationName:"platform-governance-contract",maxConnections:4});
    await applyPostgresMigrations(database,postgresSchemaMigrations);
    repository=createPostgresPlatformGovernanceRepository(database);
    for(const principal of [base,reviewer,backup,merchant])await repository.ensurePrincipal(principal);
    await database.query(`insert into platform_admin_role_assignments(user_id,role,status,assigned_by,reason) values($1::uuid,'super_admin','active',$1::uuid,'Contract bootstrap') on conflict(user_id,role) do update set status='active',revoked_at=null`,[base.accountId]);
    await database.query(`insert into stores(id,owner_id,name,slug,store_type,status) values($1::uuid,$2::uuid,'Policy Store',$3,'merchant','active') on conflict(id) do update set owner_id=excluded.owner_id,status='active'`,[storeId,merchant.accountId,`policy-store-${Date.now()}`]);
  });
  afterAll(async()=>database?.close());

  it("persists least-privilege role assignments with stable, conflict-safe idempotency",async()=>{
    const input={action:"assign" as const,role:"auditor" as const,userId:reviewer.accountId,reason:"Grant read-only audit access",expiresAt:null,idempotencyKey:"a4000000-0000-4000-8000-000000000001"},fingerprint=governanceFingerprint(input);
    expect((await repository.changeRole(base.accountId,input,fingerprint)).status).toBe("active");
    expect((await repository.changeRole(base.accountId,input,fingerprint)).status).toBe("active");
    expect((await repository.access(reviewer.accountId)).permissions).toContain("platform.audit.read");
    expect((await repository.access(reviewer.accountId)).permissions).not.toContain("platform.roles.manage");
    await expect(repository.changeRole(base.accountId,{...input,reason:"Different request"},"different")).rejects.toMatchObject({statusCode:409,code:"PLATFORM_ROLE_IDEMPOTENCY_CONFLICT"});
    const page=await repository.listRoles("all",null,1,new Date().toISOString());
    expect(page.items).toHaveLength(1);
    expect(page.has_more).toBe(true);
    expect(page.next_cursor).toEqual(expect.any(String));
    await expect(repository.changeRole(base.accountId,{action:"revoke",role:"super_admin",userId:base.accountId,reason:"Attempt last admin removal",expiresAt:null,idempotencyKey:"a4000000-0000-4000-8000-000000000002"},"last-admin")).rejects.toMatchObject({statusCode:409,code:"LAST_SUPER_ADMIN_REQUIRED"});
  });

  it("activates a one-time backup takeover without exposing its token hash",async()=>{
    const token="a".repeat(43),arm={candidateUserId:backup.accountId,tokenHash:createHash("sha256").update(token).digest("hex"),tokenLast4:token.slice(-4),reason:"Emergency continuity rehearsal",expiresAt:new Date(Date.now()+3_600_000).toISOString(),idempotencyKey:"a4000000-0000-4000-8000-000000000003"};
    const plan=await repository.armTakeover(base.accountId,arm,governanceFingerprint(arm));
    expect(plan).not.toHaveProperty("token_hash",expect.any(String));
    expect((await repository.takeoverEligibility(backup.accountId,new Date().toISOString())).items).toHaveLength(1);
    const activate={tokenHash:arm.tokenHash,idempotencyKey:"a4000000-0000-4000-8000-000000000004"};
    expect((await repository.activateTakeover(backup.accountId,activate,governanceFingerprint(activate))).activated).toBe(true);
    expect((await repository.access(backup.accountId)).roles).toContain("super_admin");
    await expect(repository.activateTakeover(backup.accountId,{...activate,idempotencyKey:"a4000000-0000-4000-8000-000000000005"},"second-use")).rejects.toMatchObject({statusCode:403,code:"BACKUP_TAKEOVER_NOT_AVAILABLE"});
  });

  it("governs brand and IP evidence before exposing merchant policy options",async()=>{
    const brand={resourceId:brandId,payload:{name:"Contract Brand",normalized_name:"contract brand",aliases:[],logo_url:null,owner_entity_name:"Policy Store Ltd",owner_store_id:storeId},reason:"Register owned brand evidence",idempotencyKey:"policy-brand-contract"};
    expect((await repository.createPolicy(base.accountId,"brands",brand,governanceFingerprint(brand))).status).toBe("pending");
    const brandTransition={status:"active",reason:"Brand evidence approved",idempotencyKey:"policy-brand-active"};
    await repository.transitionPolicy(base.accountId,"brands",brandId,brandTransition,governanceFingerprint({id:brandId,...brandTransition}));
    const license={resourceId:licenseId,payload:{brand_id:brandId,ip_name:"Contract IP",licensor_name:"Policy Store Ltd",licensee_store_id:storeId,territories:["CN"],channels:["marketplace"],category_ids:[],starts_at:new Date(Date.now()-60_000).toISOString(),expires_at:new Date(Date.now()+86_400_000).toISOString(),evidence_object_path:"private/licenses/evidence.pdf",license_reference:"LIC-001"},reason:"Register signed license evidence",idempotencyKey:"policy-license-contract"};
    await repository.createPolicy(base.accountId,"licenses",license,governanceFingerprint(license));
    const transition={status:"active",reason:"License evidence approved",idempotencyKey:"policy-license-active"};
    await repository.transitionPolicy(base.accountId,"licenses",licenseId,transition,governanceFingerprint({id:licenseId,...transition}));
    const options=await repository.merchantPolicyOptions(merchant.accountId,new Date().toISOString());
    expect(options.brands).toHaveLength(1);
    expect(options.licenses).toHaveLength(1);
  });

  it("returns sanitized, immutable audit evidence",async()=>{
    await database.query(`insert into platform_admin_audit_events(actor_id,permission,action,resource_type,resource_id,source_event_key,reason,metadata) values($1::uuid,'platform.audit.read','contract.secret','test','secret','platform-secret-contract','Sanitizer contract',$2::jsonb) on conflict(source_event_key) do nothing`,[base.accountId,JSON.stringify({token:"must-not-leak",safe:"visible"})]);
    const page=await repository.listAudit({permission:"",action:"contract.secret",resourceType:"",resourceId:"",actorId:"",from:"",to:"",cursor:null,limit:10});
    expect(page.items).toHaveLength(1);
    expect((page.items[0]?.metadata as Record<string,unknown>).token).toBe("[redacted]");
    expect((page.items[0]?.metadata as Record<string,unknown>).safe).toBe("visible");
    await expect(database.query("delete from platform_admin_audit_events where source_event_key='platform-secret-contract'")).rejects.toThrow(/IMMUTABLE/u);
  });
});
