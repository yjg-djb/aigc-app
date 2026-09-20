// @vitest-environment node
import { randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { Database } from "../../server/core/database.ts";
import type { IdentityPrincipal } from "../../server/context/account.ts";
import { managementAccountId } from "../../server/context/management-account.ts";
import { createPostgresDatabase } from "../../server/storage/postgres/database.ts";
import { applyPostgresMigrations } from "../../server/storage/postgres/migrations.ts";
import { managementAppRuntimeMigrations } from "../../server/candidates/agent-app-migrations.ts";
import { createPostgresAccountRepository } from "../../server/storage/postgres/account-repository.ts";
import { createPostgresCommerceRepository } from "../../server/storage/postgres/commerce-repository.ts";
import { createPostgresAiGenerationRepository } from "../../server/storage/postgres/ai-generation-repository.ts";
import { createPostgresAfterSalesRepository } from "../../server/storage/postgres/after-sales-repository.ts";
import { createPostgresContentRepository } from "../../server/storage/postgres/content-community-repository.ts";
import { createPostgresMerchantCatalogRepository } from "../../server/storage/postgres/merchant-catalog-repository.ts";
import { createPostgresProductGovernanceRepository } from "../../server/storage/postgres/product-governance-repository.ts";
import { createPostgresPaymentRepository } from "../../server/storage/postgres/payment-repository.ts";
import { createPostgresSettlementRepository } from "../../server/storage/postgres/settlement-repository.ts";
import { createPostgresPlatformGovernanceRepository } from "../../server/storage/postgres/platform-governance-repository.ts";

const connection=process.env.IDENTITY_PROFILE_TEST_DATABASE_URL;
if(connection!==undefined&&connection!=="postgresql://agent_app_test:synthetic_only@127.0.0.1:56437/agent_app")throw Error("ISOLATED_IDENTITY_DATABASE_REQUIRED");
const synchronizers=[
  {name:"account",sync:(db:Database,p:IdentityPrincipal)=>createPostgresAccountRepository(db).ensureIdentity(p)},
  {name:"commerce",sync:(db:Database,p:IdentityPrincipal)=>createPostgresCommerceRepository(db).ensurePrincipal(p)},
  {name:"generation",sync:(db:Database,p:IdentityPrincipal)=>createPostgresAiGenerationRepository(db).ensurePrincipal(p)},
  {name:"after-sales",sync:(db:Database,p:IdentityPrincipal)=>createPostgresAfterSalesRepository(db).ensurePrincipal(p)},
  {name:"content",sync:(db:Database,p:IdentityPrincipal)=>createPostgresContentRepository(db).ensurePrincipal(p)},
  {name:"merchant",sync:(db:Database,p:IdentityPrincipal)=>createPostgresMerchantCatalogRepository(db).ensurePrincipal(p)},
  {name:"product",sync:(db:Database,p:IdentityPrincipal)=>createPostgresProductGovernanceRepository(db).ensurePrincipal(p)},
  {name:"payment",sync:(db:Database,p:IdentityPrincipal)=>createPostgresPaymentRepository(db).ensurePrincipal(p)},
  {name:"settlement",sync:(db:Database,p:IdentityPrincipal)=>createPostgresSettlementRepository(db).ensurePrincipal(p)},
  {name:"platform",sync:(db:Database,p:IdentityPrincipal)=>createPostgresPlatformGovernanceRepository(db).ensurePrincipal(p)},
];
function principal(domain:"consumer"|"store"|"platform"="consumer",subject=randomUUID()):IdentityPrincipal {
  const issuer=`https://identity.synthetic.invalid/${domain}`;
  return {accountDomain:domain,accountId:domain==="consumer"?subject:managementAccountId(domain,issuer,subject),issuer,subject,
    email:null,displayName:domain,avatarUrl:null,role:domain==="platform"?"admin":domain==="store"?"merchant":"consumer",assuranceLevel:"aal2",authenticationMethods:[]};
}
describe.skipIf(!connection).sequential("identity profile synchronization over PostgreSQL",()=>{
  const name=`identity_sync_${randomUUID().replaceAll("-","")}`;
  let database:Database,admin:Database;
  beforeAll(async()=>{
    admin=createPostgresDatabase({connectionString:connection!});await admin.query(`create database ${name}`);
    const address=new URL(connection!);address.pathname=`/${name}`;database=createPostgresDatabase({connectionString:address.toString(),maxConnections:12});
    await database.query(await readFile("ido-ai-engine/backend/migrations/0003_durable_creative_tasks.sql","utf8"));
    await applyPostgresMigrations(database,managementAppRuntimeMigrations);
  },30000);
  afterAll(async()=>{await database?.close();if(admin){await admin.query(`drop database if exists ${name}`);await admin.close();}});
  it("commerce serializes simultaneous first synchronization without secondary unique violations",async()=>{
    const failures:unknown[]=[];
    for(let round=0;round<30;round++){
      const p=principal(),outcomes=await Promise.allSettled(Array.from({length:12},()=>createPostgresCommerceRepository(database).ensurePrincipal(p)));
      failures.push(...outcomes.flatMap(outcome=>outcome.status==="rejected"?[outcome.reason]:[]));
      expect((await database.query("select id from profiles where identity_issuer=$1 and identity_subject=$2",[p.issuer,p.subject])).rows).toEqual([{id:p.accountId}]);
    }
    expect(failures).toEqual([]);
  },30000);
  it("serializes first synchronization across every repository",async()=>{
    for(let round=0;round<10;round++){
      const p=principal();const outcomes=await Promise.allSettled(synchronizers.map(item=>item.sync(database,p)));
      expect(outcomes.filter(outcome=>outcome.status==="rejected")).toEqual([]);
      expect((await database.query("select count(*)::int n from profiles where id=$1",[p.accountId])).rows[0]).toEqual({n:1});
    }
  });
  it("keeps a competing repository outside the profile insert until the first transaction finishes",async()=>{
    const p=principal();let enter!:()=>void,release!:()=>void,secondReachedInsert=false;
    const entered=new Promise<void>(resolve=>{enter=resolve;}),held=new Promise<void>(resolve=>{release=resolve;});
    const observed=(first:boolean):Database=>({
      query:(sql,parameters)=>database.query(sql,parameters),health:()=>database.health(),close:async()=>{},
      run:work=>database.run(tx=>work({query:async(sql,parameters)=>{
        if(sql.includes("insert into profiles")){if(first){enter();await held;}else secondReachedInsert=true;}
        return tx.query(sql,parameters);
      }})),
    });
    const first=createPostgresCommerceRepository(observed(true)).ensurePrincipal(p);
    await entered;
    const second=createPostgresAccountRepository(observed(false)).ensureIdentity(p);
    const settled=Promise.allSettled([first,second]);
    try {
      await expect.poll(async()=>(await database.query("select count(*)::int n from pg_locks l join pg_stat_activity a on a.pid=l.pid where a.datname=current_database() and l.locktype='advisory' and not l.granted")).rows[0]!.n).toBeGreaterThan(0);
      expect(secondReachedInsert).toBe(false);
    } finally {release();}
    expect((await settled).filter(result=>result.status==="rejected")).toEqual([]);expect(secondReachedInsert).toBe(true);
  });
  it.each(synchronizers)("$name preserves consumer/store/platform projections and rejects domain or identity rebinding",async({sync})=>{
    const subject=randomUUID(),identities=(["consumer","store","platform"] as const).map(domain=>principal(domain,subject));
    // Management profiles are provisioned explicitly; request-time synchronization must never create them as consumers.
    for(const p of identities)await database.query("insert into profiles(id,account_domain,identity_issuer,identity_subject,display_name) values($1,$2,$3,$4,$5)",[p.accountId,p.accountDomain,p.issuer,p.subject,p.displayName]);
    const outcomes=await Promise.allSettled(identities.flatMap(p=>Array.from({length:3},()=>sync(database,p))));
    expect(outcomes.filter(outcome=>outcome.status==="rejected")).toEqual([]);
    const before=(await database.query("select id,account_domain,identity_issuer,identity_subject from profiles where id=any($1::uuid[]) order by id",[identities.map(p=>p.accountId)])).rows;
    for(const p of identities){
      await expect(sync(database,{...p,accountDomain:p.accountDomain==="consumer"?"store":"consumer"})).rejects.toMatchObject({code:"ACCOUNT_IDENTITY_CONFLICT"});
      await expect(sync(database,{...p,issuer:"https://identity.synthetic.invalid/other"})).rejects.toMatchObject({code:"ACCOUNT_IDENTITY_CONFLICT"});
      await expect(sync(database,{...p,subject:randomUUID()})).rejects.toMatchObject({code:"ACCOUNT_IDENTITY_CONFLICT"});
    }
    expect((await database.query("select id,account_domain,identity_issuer,identity_subject from profiles where id=any($1::uuid[]) order by id",[identities.map(p=>p.accountId)])).rows).toEqual(before);
  });
  it.each(synchronizers)("$name does not create unprovisioned management identities as consumers",async({sync})=>{
    for(const domain of ["store","platform"] as const){
      const p=principal(domain);
      await expect(sync(database,p)).rejects.toMatchObject({code:"ACCOUNT_IDENTITY_CONFLICT"});
      expect((await database.query("select id from profiles where id=$1",[p.accountId])).rows).toEqual([]);
    }
  });
  it("rejects two account IDs claiming one issuer/subject without merging either account",async()=>{
    const p=principal(),other={...p,accountId:randomUUID()};
    const outcomes=await Promise.allSettled([createPostgresCommerceRepository(database).ensurePrincipal(p),createPostgresAccountRepository(database).ensureIdentity(other)]);
    expect(outcomes.filter(result=>result.status==="fulfilled")).toHaveLength(1);
    expect(outcomes.find(result=>result.status==="rejected")).toMatchObject({reason:{code:"ACCOUNT_IDENTITY_CONFLICT"}});
    expect((await database.query("select id from profiles where identity_issuer=$1 and identity_subject=$2",[p.issuer,p.subject])).rows).toHaveLength(1);
  });
});
