// @vitest-environment node
import { randomUUID } from "node:crypto";
import { afterAll,beforeAll,describe,expect,it } from "vitest";
import type { Database } from "../../server/core/database.ts";
import type { IdentityPrincipal } from "../../server/context/account.ts";
import type { StoreApplicationInput } from "../../server/context/merchant-catalog.ts";
import { managementAccountId,type ManagementAccountInput } from "../../server/context/management-account.ts";
import { createPostgresDatabase } from "../../server/storage/postgres/database.ts";
import { applyPostgresMigrations } from "../../server/storage/postgres/migrations.ts";
import { postgresSchemaMigrations } from "../../server/storage/postgres/schema-migrations.ts";
import { platformSupervisionMigration } from "../../server/storage/postgres/platform-supervision-migration.ts";
import { managementAccountMigration } from "../../server/storage/postgres/management-account-migration.ts";
import { createPostgresManagementAccountRepository } from "../../server/storage/postgres/management-account-repository.ts";
import { createPostgresStoreOnboardingRepository } from "../../server/storage/postgres/store-onboarding-repository.ts";
import { createPostgresCommerceRepository } from "../../server/storage/postgres/commerce-repository.ts";

const connection=process.env.REGISTRATION_CONCURRENCY_TEST_DATABASE_URL;
if(connection!==undefined&&connection!=="postgresql://agent_app_test:synthetic_only@127.0.0.1:56437/agent_app")throw Error("ISOLATED_REGISTRATION_DATABASE_REQUIRED");
describe.skipIf(!connection).sequential("explicit management registration concurrency",()=>{
  let db:Database,root:Database;const name=`registration_race_${randomUUID().replaceAll("-","")}`,actorSubject=randomUUID();
  const actorIssuer="https://identity.synthetic.invalid/platform",actor=managementAccountId("platform",actorIssuer,actorSubject);
  beforeAll(async()=>{
    root=createPostgresDatabase({connectionString:connection!});await root.query(`create database ${name}`);
    const url=new URL(connection!);url.pathname=`/${name}`;db=createPostgresDatabase({connectionString:url.toString()});
    await applyPostgresMigrations(db,[...postgresSchemaMigrations,platformSupervisionMigration,managementAccountMigration]);
    await db.query("insert into profiles(id,account_domain,identity_issuer,identity_subject,display_name) values($1,'platform',$2,$3,'Synthetic audit actor')",[actor,actorIssuer,actorSubject]);
    await db.query("insert into management_accounts(id,account_domain,identity_issuer,identity_subject,display_name) values($1,'platform',$2,$3,'Synthetic audit actor')",[actor,actorIssuer,actorSubject]);
    await db.query("insert into platform_admin_role_assignments(user_id,role,status,assigned_by,reason) values($1,'super_admin','active',$1,'Local test provisioning')",[actor]);
  },30000);
  afterAll(async()=>{await db?.close();if(root){await root.query(`drop database if exists ${name}`);await root.close();}});
  function input(domain:"store"|"platform"="platform"):ManagementAccountInput{return {domain,issuer:`https://identity.synthetic.invalid/${domain}`,subject:randomUUID(),displayName:"Synthetic registration",storeId:null,reason:"Local test",key:randomUUID()};}
  const id=(value:ManagementAccountInput)=>managementAccountId(value.domain,value.issuer,value.subject);
  const principal=(value:ManagementAccountInput):IdentityPrincipal=>({accountId:id(value),accountDomain:value.domain,issuer:value.issuer,subject:value.subject,email:null,displayName:value.displayName,avatarUrl:null,role:value.domain==="store"?"merchant":"admin",assuranceLevel:"aal2",authenticationMethods:[]});
  const form:StoreApplicationInput={name:"Synthetic shop",store_type:"merchant",logo_url:null,description:"Local registration test",
    application:{entity_type:"individual",entity_name:"Synthetic entity",contact_name:"Synthetic contact",contact_phone:"13800138000",product_categories:["礼物定制"],agreement_version:"synthetic-v1"}};
  async function counts(value:ManagementAccountInput){return (await db.query(`select
    (select count(*)::int from profiles where id=$1) profiles,
    (select count(*)::int from management_accounts where id=$1) accounts,
    (select count(*)::int from stores where owner_id=$1) stores,
    (select count(*)::int from platform_admin_audit_events where resource_type='management_account' and resource_id=$1::text) audits`,[id(value)])).rows[0];}
  async function activeStore(){const store=randomUUID();await db.query("insert into stores(id,name,slug,store_type,status) values($1,'Existing shop',$1::uuid::text,'merchant','active')",[store]);return store;}
  it("replays concurrent same-key registration with one profile, account and audit",async()=>{
    const value=input(),repo=createPostgresManagementAccountRepository(db);
    const outcomes=await Promise.all(Array.from({length:6},()=>repo.register(actor,value)));
    for(const item of outcomes)expect(JSON.parse(JSON.stringify(item))).toEqual(JSON.parse(JSON.stringify(outcomes[0])));
    expect(await counts(value)).toEqual({profiles:1,accounts:1,stores:0,audits:1});
    await expect(repo.register(actor,{...value,displayName:"changed"})).rejects.toMatchObject({statusCode:409});
  });
  it("returns a business conflict for different-key registrations racing after the first empty profile read",async()=>{
    const value=input();let enter!:()=>void,release!:()=>void;
    const entered=new Promise<void>(resolve=>{enter=resolve;}),held=new Promise<void>(resolve=>{release=resolve;});
    const observed:Database={query:(sql,p)=>db.query(sql,p),health:()=>db.health(),close:async()=>{},run:work=>db.run(tx=>work({query:async<Row extends object>(sql:string,p?:readonly unknown[])=>{
      const result=await tx.query<Row>(sql,p);if(sql.startsWith("select id from profiles where")){enter();await held;}return result;
    }}))};
    const first=createPostgresManagementAccountRepository(observed).register(actor,value);
    const firstSettled=Promise.allSettled([first]);await entered;
    const second=createPostgresManagementAccountRepository(db).register(actor,{...value,key:randomUUID()});
    let secondFinished=false;const secondSettled=Promise.allSettled([second]).then(results=>{secondFinished=true;return results;});
    try {
      await expect.poll(async()=>secondFinished||Number((await db.query("select count(*)::int n from pg_locks l join pg_stat_activity a on a.pid=l.pid where a.datname=current_database() and l.locktype='advisory' and not l.granted")).rows[0]!.n)>0).toBe(true);
    } finally {release();}
    const outcomes=[...await firstSettled,...await secondSettled];
    expect(outcomes.filter(item=>item.status==="fulfilled")).toHaveLength(1);
    expect(outcomes.find(item=>item.status==="rejected")).toMatchObject({reason:{code:"MANAGEMENT_ACCOUNT_DENIED",statusCode:409}});
    expect(await counts(value)).toEqual({profiles:1,accounts:1,stores:0,audits:1});
  });
  it("keeps identity collisions from leaving a partial registration or application",async()=>{
    const value=input("store"),consumer=randomUUID();value.storeId=await activeStore();
    await db.query("insert into profiles(id,identity_issuer,identity_subject,display_name) values($1,$2,$3,'Existing consumer')",[consumer,value.issuer,value.subject]);
    await expect(createPostgresManagementAccountRepository(db).register(actor,value)).rejects.toMatchObject({code:"MANAGEMENT_ACCOUNT_DENIED",statusCode:409});
    await expect(createPostgresStoreOnboardingRepository(db).submit(principal(value),form,null,randomUUID())).rejects.toMatchObject({code:"MANAGEMENT_ACCOUNT_DENIED",statusCode:409});
    expect(await counts(value)).toEqual({profiles:0,accounts:0,stores:0,audits:0});
    expect((await db.query("select account_domain from profiles where id=$1",[consumer])).rows[0]).toEqual({account_domain:"consumer"});
  });
  it("serializes registration against a simultaneous shop application without granting the applicant twice",async()=>{
    for(let round=0;round<8;round++){
      const value=input("store");value.storeId=await activeStore();
      const outcomes=await Promise.allSettled([
        createPostgresManagementAccountRepository(db).register(actor,value),
        createPostgresStoreOnboardingRepository(db).submit(principal(value),form,null,randomUUID()),
      ]);
      expect(outcomes.filter(item=>item.status==="fulfilled")).toHaveLength(1);
      expect(outcomes.find(item=>item.status==="rejected")).toMatchObject({reason:{code:"MANAGEMENT_ACCOUNT_DENIED",statusCode:409}});
      const state=await counts(value);expect(state).toEqual(outcomes[0]!.status==="fulfilled"?{profiles:1,accounts:1,stores:0,audits:1}:{profiles:1,accounts:0,stores:1,audits:0});
    }
  });
  it("coordinates first consumer synchronization with explicit registration of the same external identity",async()=>{
    const value=input(),consumer:IdentityPrincipal={...principal(value),accountDomain:"consumer",accountId:randomUUID(),role:"consumer"};
    const outcomes=await Promise.allSettled([createPostgresManagementAccountRepository(db).register(actor,value),createPostgresCommerceRepository(db).ensurePrincipal(consumer)]);
    expect(outcomes.filter(item=>item.status==="fulfilled")).toHaveLength(1);
    const rejected=outcomes.find(item=>item.status==="rejected");expect(rejected?.status).toBe("rejected");
    if(rejected?.status==="rejected")expect(rejected.reason).toMatchObject({statusCode:409});
    expect((await db.query("select id from profiles where identity_issuer=$1 and identity_subject=$2",[value.issuer,value.subject])).rows).toHaveLength(1);
  });
  it("rolls back the profile and grant if audit persistence fails, then permits a complete retry",async()=>{
    const value=input(),failure=Error("synthetic audit failure");
    const observed:Database={query:(sql,p)=>db.query(sql,p),health:()=>db.health(),close:async()=>{},run:work=>db.run(tx=>work({query:async(sql,p)=>{
      if(sql.startsWith("insert into platform_admin_audit_events"))throw failure;return tx.query(sql,p);
    }}))};
    await expect(createPostgresManagementAccountRepository(observed).register(actor,value)).rejects.toBe(failure);
    expect(await counts(value)).toEqual({profiles:0,accounts:0,stores:0,audits:0});
    await createPostgresManagementAccountRepository(db).register(actor,value);
    expect(await counts(value)).toEqual({profiles:1,accounts:1,stores:0,audits:1});
  });
  it("accepts only one of concurrent different-key first shop applications without a management grant",async()=>{
    const value=input("store"),repo=createPostgresStoreOnboardingRepository(db);
    const outcomes=await Promise.allSettled(Array.from({length:6},()=>repo.submit(principal(value),form,null,randomUUID())));
    expect(outcomes.filter(item=>item.status==="fulfilled")).toHaveLength(1);
    for(const outcome of outcomes)if(outcome.status==="rejected")expect(outcome.reason).toMatchObject({code:"MANAGEMENT_ACCOUNT_DENIED",statusCode:409});
    expect(await counts(value)).toEqual({profiles:1,accounts:0,stores:1,audits:0});
  });
});
