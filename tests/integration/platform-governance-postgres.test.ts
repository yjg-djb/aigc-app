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
type QueryEvidence={readonly statement:string;readonly parameters:readonly unknown[];readonly rowCount:number};
function observeDatabase(source:Database,evidence:QueryEvidence[]):Database{return{query:source.query.bind(source),health:source.health.bind(source),close:source.close.bind(source),run<Result>(operation:(transaction:import("../../server/core/database.ts").QueryExecutor)=>Promise<Result>){return source.run(transaction=>operation({async query<Row extends object>(statement:string,parameters:readonly unknown[]=[]){const result=await transaction.query<Row>(statement,parameters);evidence.push({statement,parameters:[...parameters],rowCount:result.rowCount});return result;}}));}};}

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

  it("migrates the merchant option shape constraints and bounded page indexes",async()=>{
    const head=(await database.query<{id:string}>("select id from app_schema_migrations order by id desc limit 1")).rows[0];
    const schema=(await database.query<{name:string}>(`select conname name from pg_constraint where conname in('merchant_policy_active_brand_option_shape','merchant_policy_active_license_option_shape') union all select indexname name from pg_indexes where schemaname=current_schema() and indexname in('merchant_policy_owned_brands_page_idx','merchant_policy_active_licenses_page_idx') order by name`)).rows.map(row=>row.name);
    expect(head?.id).toBe("0089_ai_display_angle_admission_receipt_authority");
    expect(schema).toEqual(["merchant_policy_active_brand_option_shape","merchant_policy_active_license_option_shape","merchant_policy_active_licenses_page_idx","merchant_policy_owned_brands_page_idx"]);
    await expect(database.query(`insert into policy_governance_resources(id,resource_type,status,payload,created_by) values(gen_random_uuid(),'ip_license','active',$1::jsonb,$2::uuid)`,[JSON.stringify({licensee_store_id:storeId,ip_name:"Invalid active license",starts_at:"2026-01-01T00:00:00.000Z",expires_at:"2027-01-01T00:00:00.000Z"}),base.accountId])).rejects.toThrow(/merchant_policy_active_license_option_shape/u);
  });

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
    const evidence:QueryEvidence[]=[],observed=createPostgresPlatformGovernanceRepository(observeDatabase(database,evidence));
    const options=await observed.merchantPolicyOptions(merchant.accountId,{collection:"all",storeId,brandCursor:null,licenseCursor:null,checkedAt:null,limit:40});
    expect(evidence).toHaveLength(3);
    expect(options.brands).toHaveLength(1);
    expect(options.licenses,JSON.stringify({options,evidence})).toHaveLength(1);
    expect(options).toMatchObject({store_id:storeId,collection:"all",brand_has_more:false,license_has_more:false});
    expect(options.brands[0]).not.toHaveProperty("evidence_object_path");
    expect(options.licenses[0]).not.toHaveProperty("evidence_object_path");
  });

  it("paginates large merchant option sets without duplicates, N+1 reads, or cross-snapshot cursors",async()=>{
    await database.query(`insert into policy_governance_resources(id,resource_type,status,payload,created_by,created_at,updated_at) select gen_random_uuid(),'brand','active',jsonb_build_object('name','Owned Brand '||n,'normalized_name','owned brand '||n,'owner_entity_name','Policy Store Ltd','owner_store_id',$1::uuid::text),$2::uuid,statement_timestamp()-n*interval '1 microsecond',statement_timestamp()-n*interval '1 microsecond' from generate_series(1,55) n`,[storeId,base.accountId]);
    await database.query(`insert into policy_governance_resources(id,resource_type,status,payload,created_by,created_at,updated_at) select gen_random_uuid(),'ip_license','active',jsonb_build_object('brand_id',$1::uuid::text,'ip_name','Licensed IP '||n,'license_reference','BULK-'||n,'licensee_store_id',$2::uuid::text,'territories',jsonb_build_array('CN'),'channels',jsonb_build_array('marketplace'),'category_ids','[]'::jsonb,'starts_at',to_char((statement_timestamp()-interval '1 day') at time zone 'UTC','YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'),'expires_at',to_char((statement_timestamp()+n*interval '1 day') at time zone 'UTC','YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'),'evidence_object_path','private/licenses/'||n||'.pdf'),$3::uuid,statement_timestamp()-n*interval '1 microsecond',statement_timestamp()-n*interval '1 microsecond' from generate_series(1,55) n`,[brandId,storeId,base.accountId]);
    const first=await repository.merchantPolicyOptions(merchant.accountId,{collection:"all",storeId,brandCursor:null,licenseCursor:null,checkedAt:null,limit:20});
    expect(first).toMatchObject({store_id:storeId,collection:"all",brand_has_more:true,license_has_more:true});
    expect(first.brands).toHaveLength(20);
    expect(first.licenses).toHaveLength(20);
    expect(first.brand_next_cursor).toEqual(expect.any(String));
    expect(first.license_next_cursor).toEqual(expect.any(String));
    for(const item of [...first.brands,...first.licenses]){
      expect(item).not.toHaveProperty("evidence_object_path");
      expect(item).not.toHaveProperty("created_by");
      expect(item).not.toHaveProperty("payload");
    }
    const checkedAt=String(first.checked_at);
    const second=await repository.merchantPolicyOptions(merchant.accountId,{collection:"all",storeId,brandCursor:String(first.brand_next_cursor),licenseCursor:String(first.license_next_cursor),checkedAt,limit:20});
    const third=await repository.merchantPolicyOptions(merchant.accountId,{collection:"all",storeId,brandCursor:String(second.brand_next_cursor),licenseCursor:String(second.license_next_cursor),checkedAt,limit:20});
    expect(second.brands).toHaveLength(20);
    expect(second.licenses).toHaveLength(20);
    expect(third.brands).toHaveLength(16);
    expect(third.licenses).toHaveLength(16);
    expect(third).toMatchObject({brand_has_more:false,brand_next_cursor:null,license_has_more:false,license_next_cursor:null});
    for(const key of ["brands","licenses"] as const){
      const ids=[...first[key],...second[key],...third[key]].map(item=>String(item.id));
      expect(ids).toHaveLength(56);
      expect(new Set(ids).size).toBe(56);
    }
    const earlierSnapshot=new Date(new Date(checkedAt).getTime()-1).toISOString();
    await expect(repository.merchantPolicyOptions(merchant.accountId,{collection:"brands",storeId,brandCursor:String(first.brand_next_cursor),licenseCursor:null,checkedAt:earlierSnapshot,limit:20})).rejects.toMatchObject({statusCode:400,code:"MERCHANT_POLICY_OPTION_CURSOR_INVALID"});
    await expect(repository.merchantPolicyOptions(merchant.accountId,{collection:"licenses",storeId,brandCursor:null,licenseCursor:"not-a-cursor",checkedAt,limit:20})).rejects.toMatchObject({statusCode:400,code:"MERCHANT_POLICY_OPTION_CURSOR_INVALID"});
    await expect(repository.merchantPolicyOptions(merchant.accountId,{collection:"brands",storeId,brandCursor:null,licenseCursor:null,checkedAt:new Date(Date.now()+60_000).toISOString(),limit:20})).rejects.toMatchObject({statusCode:400,code:"MERCHANT_POLICY_OPTION_CHECKED_AT_INVALID"});
    const inferred=await repository.merchantPolicyOptions(merchant.accountId,{collection:"brands",storeId:null,brandCursor:null,licenseCursor:null,checkedAt:null,limit:20});
    expect(inferred).toMatchObject({store_id:storeId,collection:"brands",brand_has_more:true,licenses:[],license_has_more:false});
    const foreignStore="a1000000-0000-4000-8000-000000000002";
    await database.query(`insert into stores(id,owner_id,name,slug,store_type,status) values($1::uuid,$2::uuid,'Foreign Policy Store',$3,'merchant','active')`,[foreignStore,reviewer.accountId,`foreign-policy-store-${Date.now()}`]);
    await expect(repository.merchantPolicyOptions(merchant.accountId,{collection:"brands",storeId:foreignStore,brandCursor:null,licenseCursor:null,checkedAt:null,limit:20})).rejects.toMatchObject({statusCode:404,code:"MERCHANT_POLICY_OPTION_STORE_NOT_FOUND"});
    await expect(repository.merchantPolicyOptions(reviewer.accountId,{collection:"brands",storeId:foreignStore,brandCursor:String(first.brand_next_cursor),licenseCursor:null,checkedAt,limit:20})).rejects.toMatchObject({statusCode:400,code:"MERCHANT_POLICY_OPTION_CURSOR_INVALID"});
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
