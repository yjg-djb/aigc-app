// @vitest-environment node
import { afterAll,beforeAll,describe,expect,it } from "vitest";
import { createServer } from "node:http";

import type { AccountRepository,IdentityPrincipal } from "../../server/context/account.ts";
import type { Database } from "../../server/core/database.ts";
import { createAccountRoutes } from "../../server/api/routes/account-routes.ts";
import { createAccountService } from "../../server/orchestration/account-service.ts";
import { createPrivateOperationsService } from "../../server/orchestration/ai-private-operations-service.ts";
import { createPostgresAccountRepository } from "../../server/storage/postgres/account-repository.ts";
import { createPostgresAiGenerationRepository } from "../../server/storage/postgres/ai-generation-repository.ts";
import { createPostgresCommerceRepository } from "../../server/storage/postgres/commerce-repository.ts";
import { createPostgresAfterSalesRepository } from "../../server/storage/postgres/after-sales-repository.ts";
import { createPostgresContentRepository } from "../../server/storage/postgres/content-community-repository.ts";
import { createPostgresMerchantCatalogRepository } from "../../server/storage/postgres/merchant-catalog-repository.ts";
import { createPostgresProductGovernanceRepository } from "../../server/storage/postgres/product-governance-repository.ts";
import { createPostgresPrivateOperationsRepository } from "../../server/storage/postgres/ai-private-operations-repository.ts";
import { createPostgresDatabase } from "../../server/storage/postgres/database.ts";
import { applyPostgresMigrations } from "../../server/storage/postgres/migrations.ts";
import { postgresSchemaMigrations } from "../../server/storage/postgres/schema-migrations.ts";
import { privateStorageCandidateMigrations } from "../fixtures/ai-private-storage-migrations.ts";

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
const identitySynchronizers = [
  { name:"account", synchronize:(db:Database,principal:IdentityPrincipal)=>createPostgresAccountRepository(db).ensureIdentity(principal) },
  { name:"AI generation", synchronize:(db:Database,principal:IdentityPrincipal)=>createPostgresAiGenerationRepository(db).ensurePrincipal(principal) },
  { name:"commerce", synchronize:(db:Database,principal:IdentityPrincipal)=>createPostgresCommerceRepository(db).ensurePrincipal(principal) },
  { name:"after-sales", synchronize:(db:Database,principal:IdentityPrincipal)=>createPostgresAfterSalesRepository(db).ensurePrincipal(principal) },
  { name:"content", synchronize:(db:Database,principal:IdentityPrincipal)=>createPostgresContentRepository(db).ensurePrincipal(principal) },
  { name:"merchant catalog", synchronize:(db:Database,principal:IdentityPrincipal)=>createPostgresMerchantCatalogRepository(db).ensurePrincipal(principal) },
  { name:"product governance", synchronize:(db:Database,principal:IdentityPrincipal)=>createPostgresProductGovernanceRepository(db).ensurePrincipal(principal) },
];

function deferred<T>() {
  let resolve!: (value:T)=>void;
  const promise=new Promise<T>(complete=>{ resolve=complete; });
  return { promise,resolve };
}

function waitForStage<T>(stage:Promise<T>,operation:Promise<unknown>):Promise<T> {
  return Promise.race([stage,operation.then(()=>{ throw new Error("Transaction completed before its expected lock barrier"); })]);
}

function observeLifecycleLock(database:Database,observe:(phase:"before"|"after",pid:number)=>Promise<void>,matches:(statement:string)=>boolean=statement=>statement==="select account_status from profiles where id=$1 for update"):Database {
  return {
    ...database,
    run:operation=>database.run(transaction=>operation({
      async query<Row extends object>(statement:string,parameters?:readonly unknown[]) {
        const lifecycleLock=matches(statement);
        const pid=lifecycleLock?(await transaction.query<{pid:number}>("select pg_backend_pid() as pid")).rows[0]!.pid:0;
        if (lifecycleLock) await observe("before",pid);
        const result=await transaction.query<Row>(statement,parameters);
        if (lifecycleLock) await observe("after",pid);
        return result;
      },
    })),
  };
}

function editableCommand(repository:AccountRepository,accountId:string,kind:"profile"|"preferences") {
  const key=crypto.randomUUID();
  const profile={ expected_version:1,display_name:"事务内修改",bio:"资料更新",avatar_url:null,idempotency_key:key };
  const preferences={ expected_version:1,auto_save_creations:false,publish_public_by_default:false,personalized_recommendations:false,analytics_consent:true,discoverable_profile:false,idempotency_key:key };
  return {
    run:(fingerprint="original")=>kind==="profile"
      ?repository.updateProfile(accountId,profile,fingerprint)
      :repository.updatePreferences(accountId,preferences,fingerprint),
  };
}

postgresSuite.sequential("account PostgreSQL contract",()=>{
  let database: Database;
  let service: ReturnType<typeof createAccountService>;
  let executorRunning=false;
  beforeAll(async()=>{
    database=createPostgresDatabase({ connectionString:databaseUrl || "",applicationName:"account-contract",maxConnections:4 });
    await applyPostgresMigrations(database,postgresSchemaMigrations);
    service=createAccountService(createPostgresAccountRepository(database),{ deletionAvailable:()=>executorRunning });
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

  it("offers deletion only while the executor runs, and refuses a request otherwise without writing",async()=>{
    executorRunning=false;
    expect((await service.getCenter(buyerB)).capabilities).toEqual({ deletion_request_available:false });
    await expect(service.requestDeletion(buyerB,{ idempotency_key:"b6000000-0000-4000-8000-000000000016" })).rejects.toMatchObject({ statusCode:503,code:"ACCOUNT_DELETION_UNAVAILABLE" });
    expect((await service.getCenter(buyerB)).deletion).toBeNull();
    executorRunning=true;
    expect((await service.getCenter(buyerB)).capabilities).toEqual({ deletion_request_available:true });
  });

  it("schedules and cancels deletion during the seven-day cooling-off window",async()=>{
    executorRunning=true;
    const deletion=await service.requestDeletion(buyerB,{ idempotency_key:"b6000000-0000-4000-8000-000000000006" });
    expect(deletion.status).toBe("scheduled");
    expect(Date.parse(deletion.scheduled_for)-Date.parse(deletion.requested_at)).toBe(7*86_400_000);  // The APP checks this receipt exactly.
    const cancelled=await service.cancelDeletion(buyerB,deletion.id,{ expected_version:deletion.version,idempotency_key:"b7000000-0000-4000-8000-000000000007" });
    expect(cancelled).toMatchObject({ status:"cancelled",version:2 });
    expect((await service.getCenter(buyerB)).profile.account_status).toBe("active");
  });

  async function newAccount() {
    const accountId=crypto.randomUUID();
    const repository=createPostgresAccountRepository(database);
    await repository.ensureIdentity({ ...buyerA,accountId,subject:accountId });
    return { accountId,repository };
  }

  async function mutationCounts(accountId:string) {
    const result=await database.query<{ events:number;receipts:number }>(`
      select (select count(*)::int from account_security_events where user_id=$1) as events,
        (select count(*)::int from account_action_idempotency where user_id=$1) as receipts
    `,[accountId]);
    return result.rows[0];
  }

  async function identitySnapshot(accountId:string) {
    return (await database.query<{state:unknown}>(`
      select jsonb_build_object(
        'profile',(select to_jsonb(p) from profiles p where id=$1),
        'preferences',(select to_jsonb(p) from account_preferences p where user_id=$1),
        'roles',(select jsonb_agg(to_jsonb(r) order by role) from account_roles r where user_id=$1)
      ) as state
    `,[accountId])).rows[0]!.state;
  }

  function changedIdentity(accountId:string):IdentityPrincipal {
    return { ...buyerA,accountId,subject:accountId,email:"updated-identity@example.test",displayName:"身份同步昵称",avatarUrl:"https://assets.example.test/avatar.png",role:"merchant" };
  }

  it.each(identitySynchronizers)("$name synchronization preserves revoked admins and ordinary identity roles",async({name,synchronize})=>{
    const accountId=crypto.randomUUID(),principal:IdentityPrincipal={...buyerA,accountId,subject:accountId,role:"admin",assuranceLevel:"aal2"};
    const readRole=async(role:string)=>(await database.query("select role,active,source,assigned_at,updated_at from account_roles where user_id=$1 and role=$2",[accountId,role])).rows[0];
    await synchronize(database,principal);
    expect(await readRole("admin")).toMatchObject({active:true,source:"identity_provider"});
    // Keep the original source too: historical inactive rows do not identify who revoked them.
    await database.query("update account_roles set active=false where user_id=$1 and role='admin'",[accountId]);
    const revoked=await readRole("admin");
    await synchronize(database,principal);
    await synchronize(database,{...principal,authenticationMethods:[{method:"otp",timestamp:now+1}]});
    expect(await readRole("admin")).toEqual(revoked);
    await database.query("update account_roles set source='operator_revocation' where user_id=$1 and role='admin'",[accountId]);
    const operatorRevoked=await readRole("admin");
    await synchronize(database,principal);
    expect(await readRole("admin")).toEqual(operatorRevoked);

    await synchronize(database,{...principal,role:"consumer"});
    await database.query("update account_roles set active=false where user_id=$1 and role='consumer'",[accountId]);
    await synchronize(database,{...principal,role:"consumer"});
    expect(await readRole("consumer")).toMatchObject({active:true});
    await synchronize(database,{...principal,role:"merchant"});
    expect(await readRole("consumer")).toMatchObject({active:name!=="account"});
    expect(await readRole("merchant")).toMatchObject({active:true});
    await database.query("update account_roles set active=false where user_id=$1 and role='merchant'",[accountId]);
    await synchronize(database,{...principal,role:"merchant"});
    expect(await readRole("merchant")).toMatchObject({active:true});
    expect(await readRole("admin")).toEqual(operatorRevoked);
  });

  it("keeps C administrator reads forbidden after real GET /api/account until an explicit operator reauthorization",async()=>{
    const rollback=new Error("ROLLBACK_PRIVATE_OPERATIONS_CONTRACT");
    // This one transaction installs the existing candidate views and rolls them back after the
    // contract. The account suite's committed schema stays at its original 0093 manifest.
    await expect(database.run(async transaction=>{
      const bound:Database={query:(statement,parameters)=>transaction.query(statement,parameters),run:operation=>operation(transaction),
        health:()=>database.health(),close:async()=>{throw Error("CONTRACT_DOES_NOT_OWN_DATABASE");}};
      await applyPostgresMigrations(bound,privateStorageCandidateMigrations);
      const accountId=crypto.randomUUID(),principal:IdentityPrincipal={...buyerA,accountId,subject:accountId,role:"admin",assuranceLevel:"aal2"};
      const accounts=createAccountService(createPostgresAccountRepository(bound),{ deletionAvailable:()=>true });
      await accounts.getCenter(principal);
      const operations=createPrivateOperationsService(createPostgresPrivateOperationsRepository(bound),"e".repeat(64));
      expect(await operations.ownershipBlocks(principal)).toEqual({items:[],nextCursor:null});
      await transaction.query("update account_roles set active=false,source='operator_revocation' where user_id=$1 and role='admin'",[accountId]);
      const rolesBefore=(await transaction.query("select * from account_roles where user_id=$1",[accountId])).rows;
      // Actual HTTP and route/service/repository; the token-to-principal boundary is explicitly synthetic.
      const route=createAccountRoutes({service:accounts,authenticate:async()=>principal,
        readJsonBody:async()=>{throw Error("READ_ONLY_CONTRACT");},
        send:(response,status,payload)=>{response.statusCode=status;response.setHeader("Content-Type","application/json");response.end(JSON.stringify(payload));}});
      const server=createServer((req,res)=>{void route({req,res,url:new URL(req.url!,"http://127.0.0.1")}).then(handled=>{
        if(!handled)res.writeHead(404).end();
      }).catch(()=>res.writeHead(500).end());});
      await new Promise<void>(resolve=>server.listen(0,"127.0.0.1",resolve));
      try {
        const address=server.address();if(!address||typeof address==="string")throw Error("CONTRACT_LISTENER_INVALID");
        const response=await fetch(`http://127.0.0.1:${address.port}/api/account`,{signal:AbortSignal.timeout(5000)});
        expect(response.status).toBe(200);expect(await response.json()).toMatchObject({profile:{account_status:"active"}});
        expect((await transaction.query("select * from account_roles where user_id=$1",[accountId])).rows).toEqual(rolesBefore);
        await expect(operations.ownershipBlocks(principal)).rejects.toMatchObject({code:"AI_PRIVATE_OPERATIONS_ADMIN_REQUIRED",statusCode:403});
        // An explicit operator changes the existing row. No token flag or delete/reinsert escape.
        await transaction.query("update account_roles set active=true,source='operator_grant',updated_at=now() where user_id=$1 and role='admin' and not active",[accountId]);
        await accounts.getCenter(principal);
        expect(await operations.ownershipBlocks(principal)).toEqual({items:[],nextCursor:null});
      } finally {
        server.closeAllConnections();await new Promise<void>((resolve,reject)=>server.close(error=>error?reject(error):resolve()));
      }
      throw rollback;
    })).rejects.toBe(rollback);
    expect((await database.query<{id:string}>("select id from app_schema_migrations order by id desc limit 1")).rows[0]?.id).toBe(postgresSchemaMigrations.at(-1)!.id);
  });

  it("honors an administrator revocation that commits while identity synchronization waits for the role row",async()=>{
    const accountId=crypto.randomUUID(),principal:IdentityPrincipal={...buyerA,accountId,subject:accountId,role:"admin",assuranceLevel:"aal2"};
    await createPostgresAccountRepository(database).ensureIdentity(principal);
    const revoked=deferred<void>(),releaseRevocation=deferred<void>(),syncPid=deferred<number>();
    const revoking=database.run(async transaction=>{
      await transaction.query("update account_roles set active=false where user_id=$1 and role='admin'",[accountId]);
      revoked.resolve();await releaseRevocation.promise;
    });
    const revocationResult=Promise.allSettled([revoking]);let synchronizing:Promise<void>|undefined;
    try {
      await waitForStage(revoked.promise,revoking);
      const observed=createPostgresAccountRepository(observeLifecycleLock(database,async(phase,pid)=>{
        if(phase==="before")syncPid.resolve(pid);
      },statement=>statement.trimStart().startsWith("insert into account_roles(")));
      synchronizing=observed.ensureIdentity(principal);
      const result=Promise.allSettled([synchronizing]),pid=await waitForStage(syncPid.promise,synchronizing);
      await expect.poll(async()=>(await database.query<{blocked:boolean}>("select cardinality(pg_blocking_pids($1))>0 as blocked",[pid])).rows[0]?.blocked,{timeout:3000}).toBe(true);
      releaseRevocation.resolve();await revoking;await synchronizing;await result;
      expect((await database.query("select active from account_roles where user_id=$1 and role='admin'",[accountId])).rows).toEqual([{active:false}]);
    } finally {
      releaseRevocation.resolve();await Promise.allSettled([revocationResult,synchronizing]);
    }
  });

  it.each(["deletion_executing","deleted"])("rejects new deletion and cancellation commands in %s even with a stale scheduled request",async status=>{
    const { accountId,repository }=await newAccount();
    const deletion=await repository.requestDeletion(accountId,crypto.randomUUID(),"request");
    await database.query("update profiles set account_status=$2 where id=$1",[accountId,status]);
    const before=await repository.getCenter(accountId);
    await expect(repository.requestDeletion(accountId,crypto.randomUUID(),"another")).rejects.toMatchObject({ code:"ACCOUNT_DELETION_NOT_REQUESTABLE" });
    await expect(repository.cancelDeletion(accountId,deletion.id,1,crypto.randomUUID(),"cancel")).rejects.toMatchObject({ code:"ACCOUNT_DELETION_NOT_CANCELLABLE" });
    expect(await repository.getCenter(accountId)).toEqual(before);
    expect(await mutationCounts(accountId)).toEqual({ events:1,receipts:1 });
  });

  it("fails closed when an active profile still has a scheduled deletion row",async()=>{
    const { accountId,repository }=await newAccount();
    await repository.requestDeletion(accountId,crypto.randomUUID(),"first");
    await database.query("update profiles set account_status='active' where id=$1",[accountId]);
    const before=await repository.getCenter(accountId);
    await expect(repository.requestDeletion(accountId,crypto.randomUUID(),"second")).rejects.toMatchObject({ code:"ACCOUNT_DELETION_NOT_REQUESTABLE" });
    expect(await repository.getCenter(accountId)).toEqual(before);
    expect(await mutationCounts(accountId)).toEqual({ events:1,receipts:1 });
  });

  it("does not cancel a scheduled request unless the profile is also scheduled",async()=>{
    const { accountId,repository }=await newAccount();
    const deletion=await repository.requestDeletion(accountId,crypto.randomUUID(),"first");
    await database.query("update profiles set account_status='active' where id=$1",[accountId]);
    const before=await repository.getCenter(accountId);
    await expect(repository.cancelDeletion(accountId,deletion.id,1,crypto.randomUUID(),"cancel")).rejects.toMatchObject({ code:"ACCOUNT_DELETION_NOT_CANCELLABLE" });
    expect(await repository.getCenter(accountId)).toEqual(before);
  });

  it("serializes competing new deletion keys into one request and one explicit conflict",async()=>{
    const { accountId,repository }=await newAccount();
    const outcomes=await Promise.allSettled([repository.requestDeletion(accountId,crypto.randomUUID(),"a"),repository.requestDeletion(accountId,crypto.randomUUID(),"b")]);
    expect(outcomes.filter(item=>item.status==="fulfilled")).toHaveLength(1);
    expect(outcomes.find(item=>item.status==="rejected")).toMatchObject({ reason:{ statusCode:409,code:"ACCOUNT_DELETION_NOT_REQUESTABLE" } });
    expect((await database.query("select id from account_deletion_requests where user_id=$1",[accountId])).rows).toHaveLength(1);
    expect((await repository.getCenter(accountId)).profile.account_status).toBe("deletion_scheduled");
    expect(await mutationCounts(accountId)).toEqual({ events:1,receipts:1 });
  });

  it("serializes competing cancellation keys without a second state change",async()=>{
    const { accountId,repository }=await newAccount();
    const deletion=await repository.requestDeletion(accountId,crypto.randomUUID(),"request");
    const outcomes=await Promise.allSettled([repository.cancelDeletion(accountId,deletion.id,1,crypto.randomUUID(),"a"),repository.cancelDeletion(accountId,deletion.id,1,crypto.randomUUID(),"b")]);
    expect(outcomes.filter(item=>item.status==="fulfilled")).toHaveLength(1);
    expect(outcomes.find(item=>item.status==="rejected")).toMatchObject({ reason:{ code:"ACCOUNT_DELETION_NOT_CANCELLABLE" } });
    expect(await repository.getCenter(accountId)).toMatchObject({ profile:{account_status:"active"},deletion:{status:"cancelled",version:2} });
    expect(await mutationCounts(accountId)).toEqual({ events:2,receipts:2 });
  });

  it("keeps historical deletion and cancellation replays separate from the current request",async()=>{
    const { accountId,repository }=await newAccount();
    const requestKey=crypto.randomUUID(),cancelKey=crypto.randomUUID();
    const first=await repository.requestDeletion(accountId,requestKey,"request");
    const cancelled=await repository.cancelDeletion(accountId,first.id,1,cancelKey,"cancel");
    await expect(repository.requestDeletion(accountId,requestKey,"request")).resolves.toEqual(first);
    expect((await repository.getCenter(accountId)).profile.account_status).toBe("active");
    const next=await repository.requestDeletion(accountId,crypto.randomUUID(),"next");
    const before=await repository.getCenter(accountId);
    await expect(repository.cancelDeletion(accountId,first.id,1,cancelKey,"cancel")).resolves.toEqual(cancelled);
    await expect(repository.cancelDeletion(accountId,first.id,1,crypto.randomUUID(),"stale")).rejects.toMatchObject({ code:"ACCOUNT_DELETION_NOT_CANCELLABLE" });
    await expect(repository.cancelDeletion(accountId,first.id,1,cancelKey,"changed")).rejects.toMatchObject({ code:"ACCOUNT_IDEMPOTENCY_CONFLICT" });
    expect(await repository.getCenter(accountId)).toEqual(before);
    expect(before.deletion?.id).toBe(next.id);
    expect(await mutationCounts(accountId)).toEqual({ events:3,receipts:3 });
  });

  it("keeps foreign cancellation requests isolated even if both accounts are scheduled",async()=>{
    const owner=await newAccount(),other=await newAccount();
    const deletion=await owner.repository.requestDeletion(owner.accountId,crypto.randomUUID(),"owner");
    await other.repository.requestDeletion(other.accountId,crypto.randomUUID(),"other");
    const before=await other.repository.getCenter(other.accountId);
    await expect(other.repository.cancelDeletion(other.accountId,deletion.id,1,crypto.randomUUID(),"foreign")).rejects.toMatchObject({ code:"ACCOUNT_DELETION_NOT_CANCELLABLE" });
    expect(await other.repository.getCenter(other.accountId)).toEqual(before);
    expect(await mutationCounts(other.accountId)).toEqual({ events:1,receipts:1 });
  });

  for (const action of ["request","cancel"] as const) {
    it(`rejects ${action} deletion after a competing terminal transition wins the profile lock`,async()=>{
      const { accountId,repository }=await newAccount();
      const deletion=action==="cancel"?await repository.requestDeletion(accountId,crypto.randomUUID(),"initial"):null;
      const statusLocked=deferred<void>(),releaseStatus=deferred<void>(),commandPid=deferred<number>();
      const transition=database.run(async transaction=>{
        await transaction.query("update profiles set account_status='deletion_executing' where id=$1",[accountId]);
        statusLocked.resolve();await releaseStatus.promise;
      });
      const transitionResult=Promise.allSettled([transition]);
      let command:Promise<unknown>|undefined;
      try {
        await waitForStage(statusLocked.promise,transition);
        const observed=createPostgresAccountRepository(observeLifecycleLock(database,async(phase,pid)=>{ if(phase==="before")commandPid.resolve(pid); }));
        command=deletion?observed.cancelDeletion(accountId,deletion.id,1,crypto.randomUUID(),"cancel"):observed.requestDeletion(accountId,crypto.randomUUID(),"new");
        const settled=Promise.allSettled([command]);
        const pid=await waitForStage(commandPid.promise,command);
        await expect.poll(async()=> (await database.query<{blocked:boolean}>("select cardinality(pg_blocking_pids($1))>0 as blocked",[pid])).rows[0]?.blocked,{timeout:3000}).toBe(true);
        releaseStatus.resolve();await transition;
        await expect(command).rejects.toMatchObject({ code:deletion?"ACCOUNT_DELETION_NOT_CANCELLABLE":"ACCOUNT_DELETION_NOT_REQUESTABLE" });
        await settled;
        expect((await repository.getCenter(accountId)).profile.account_status).toBe("deletion_executing");
        expect(await mutationCounts(accountId)).toEqual(deletion?{events:1,receipts:1}:{events:0,receipts:0});
      } finally {
        releaseStatus.resolve();await Promise.allSettled([transitionResult,command]);
      }
    });
  }

  it("commits cancellation before a later conditional execution can claim the scheduled account",async()=>{
    const { accountId,repository }=await newAccount();
    const deletion=await repository.requestDeletion(accountId,crypto.randomUUID(),"initial");
    const cancelLocked=deferred<void>(),releaseCancel=deferred<void>(),statusPid=deferred<number>();
    const observed=createPostgresAccountRepository(observeLifecycleLock(database,async phase=>{
      if(phase==="after"){cancelLocked.resolve();await releaseCancel.promise;}
    }));
    const cancelling=observed.cancelDeletion(accountId,deletion.id,1,crypto.randomUUID(),"cancel");
    const cancelResult=Promise.allSettled([cancelling]);
    let transition:Promise<number>|undefined;
    try {
      await waitForStage(cancelLocked.promise,cancelling);
      transition=database.run(async transaction=>{
        statusPid.resolve((await transaction.query<{pid:number}>("select pg_backend_pid() as pid")).rows[0]!.pid);
        return (await transaction.query("update profiles set account_status='deletion_executing' where id=$1 and account_status='deletion_scheduled'",[accountId])).rowCount;
      });
      const settled=Promise.allSettled([transition]);
      const pid=await waitForStage(statusPid.promise,transition);
      await expect.poll(async()=> (await database.query<{blocked:boolean}>("select cardinality(pg_blocking_pids($1))>0 as blocked",[pid])).rows[0]?.blocked,{timeout:3000}).toBe(true);
      releaseCancel.resolve();await cancelling;await expect(transition).resolves.toBe(0);await settled;
      expect(await repository.getCenter(accountId)).toMatchObject({profile:{account_status:"active"},deletion:{status:"cancelled",version:2}});
      expect(await mutationCounts(accountId)).toEqual({events:2,receipts:2});
    } finally {
      releaseCancel.resolve();await Promise.allSettled([cancelResult,transition]);
    }
  });

  it.each(["deletion_executing","deleted"])("keeps terminal identity data and roles unchanged during service access: %s",async status=>{
    const { accountId,repository }=await newAccount();
    await database.query("update profiles set account_status=$2,email=null,display_name='',avatar_url=null where id=$1",[accountId,status]);
    await database.query("update account_roles set active=false where user_id=$1",[accountId]);
    const before=await identitySnapshot(accountId);
    const principal=changedIdentity(accountId);
    await expect(service.getCenter(principal)).resolves.toMatchObject({ profile:{ account_status:status,display_name:"",avatar_url:null } });
    await expect(service.updateProfile(principal,{ expected_version:1,display_name:"不应写入",bio:null,avatar_url:null,idempotency_key:crypto.randomUUID() })).rejects.toMatchObject({ code:"ACCOUNT_WRITE_UNAVAILABLE" });
    await repository.ensureIdentity(principal);
    expect(await identitySnapshot(accountId)).toEqual(before);
    expect(await mutationCounts(accountId)).toEqual({ events:0,receipts:0 });
  });

  it.each(["deletion_executing","deleted"])("does not recreate removed preferences from a terminal identity: %s",async status=>{
    const { accountId }=await newAccount();
    await database.query("update profiles set account_status=$2 where id=$1",[accountId,status]);
    await database.query("delete from account_preferences where user_id=$1",[accountId]);
    const before=await identitySnapshot(accountId);
    await expect(service.getCenter(changedIdentity(accountId))).rejects.toMatchObject({ code:"ACCOUNT_PROFILE_NOT_FOUND" });
    expect(await identitySnapshot(accountId)).toEqual(before);
  });

  it.each(["active","deletion_scheduled"])("preserves identity synchronization and roles for editable state %s",async status=>{
    const { accountId }=await newAccount();
    await database.query("update profiles set account_status=$2,display_name='',avatar_url=null where id=$1",[accountId,status]);
    const principal=changedIdentity(accountId);
    await expect(service.getCenter(principal)).resolves.toMatchObject({ profile:{ account_status:status,display_name:principal.displayName,avatar_url:principal.avatarUrl,version:1 } });
    expect((await database.query<{email:string}>("select email from profiles where id=$1",[accountId])).rows[0]?.email).toBe(principal.email);
    expect((await database.query<{role:string;active:boolean}>("select role,active from account_roles where user_id=$1 order by role",[accountId])).rows).toEqual([{role:"consumer",active:false},{role:"merchant",active:true}]);
  });

  it("does not synchronize identity after a competing terminal transition commits",async()=>{
    const { accountId }=await newAccount();
    const statusLocked=deferred<void>(),releaseStatus=deferred<void>(),identityPid=deferred<number>();
    const transition=database.run(async transaction=>{
      await transaction.query("update profiles set account_status='deleted',email=null,display_name='',avatar_url=null where id=$1",[accountId]);
      await transaction.query("update account_roles set active=false where user_id=$1",[accountId]);
      statusLocked.resolve();await releaseStatus.promise;
    });
    const transitionResult=Promise.allSettled([transition]);
    let synchronizing:Promise<void>|undefined;
    try {
      await waitForStage(statusLocked.promise,transition);
      const observed=createPostgresAccountRepository(observeLifecycleLock(database,async(phase,pid)=>{
        if (phase==="before") identityPid.resolve(pid);
      },statement=>statement.includes("from profiles p where id=$1::uuid for update")));
      synchronizing=observed.ensureIdentity(changedIdentity(accountId));
      const settled=Promise.allSettled([synchronizing]);
      const pid=await waitForStage(identityPid.promise,synchronizing);
      await expect.poll(async()=> (await database.query<{blocked:boolean}>("select cardinality(pg_blocking_pids($1))>0 as blocked",[pid])).rows[0]?.blocked,{timeout:3000}).toBe(true);
      releaseStatus.resolve();await transition;await synchronizing;await settled;
      expect((await database.query("select account_status,email,display_name,avatar_url from profiles where id=$1",[accountId])).rows[0]).toEqual({ account_status:"deleted",email:null,display_name:"",avatar_url:null });
      expect((await database.query("select role,active from account_roles where user_id=$1",[accountId])).rows).toEqual([{role:"consumer",active:false}]);
    } finally {
      releaseStatus.resolve();await Promise.allSettled([transitionResult,synchronizing]);
    }
  });

  it("holds the identity profile lock until preference and role synchronization commit",async()=>{
    const { accountId }=await newAccount();
    const identityLocked=deferred<void>(),releaseIdentity=deferred<void>(),statusPid=deferred<number>();
    const observed=createPostgresAccountRepository(observeLifecycleLock(database,async phase=>{
      if (phase==="after") { identityLocked.resolve();await releaseIdentity.promise; }
    },statement=>statement.trimStart().startsWith("insert into profiles(")));
    const synchronizing=observed.ensureIdentity(changedIdentity(accountId));
    const identityResult=Promise.allSettled([synchronizing]);
    let transition:Promise<void>|undefined;
    try {
      await waitForStage(identityLocked.promise,synchronizing);
      transition=database.run(async transaction=>{
        statusPid.resolve((await transaction.query<{pid:number}>("select pg_backend_pid() as pid")).rows[0]!.pid);
        await transaction.query("update profiles set account_status='deleted',email=null,display_name='',avatar_url=null where id=$1",[accountId]);
        await transaction.query("update account_roles set active=false where user_id=$1",[accountId]);
      });
      const settled=Promise.allSettled([transition]);
      const pid=await waitForStage(statusPid.promise,transition);
      await expect.poll(async()=> (await database.query<{blocked:boolean}>("select cardinality(pg_blocking_pids($1))>0 as blocked",[pid])).rows[0]?.blocked,{timeout:3000}).toBe(true);
      releaseIdentity.resolve();await synchronizing;await transition;await settled;
      expect((await database.query("select account_status,email,display_name,avatar_url from profiles where id=$1",[accountId])).rows[0]).toEqual({ account_status:"deleted",email:null,display_name:"",avatar_url:null });
      expect((await database.query("select role,active from account_roles where user_id=$1 order by role",[accountId])).rows).toEqual([{role:"consumer",active:false},{role:"merchant",active:false}]);
    } finally {
      releaseIdentity.resolve();await Promise.allSettled([identityResult,transition]);
    }
  });

  for (const kind of ["profile","preferences"] as const) {
    it.each(["deletion_executing","deleted"])(`rejects new ${kind} writes in %s without mutation or receipt`,async status=>{
      const { accountId,repository }=await newAccount();
      await database.query("update profiles set account_status=$2 where id=$1",[accountId,status]);
      const before=await repository.getCenter(accountId);
      await expect(editableCommand(repository,accountId,kind).run()).rejects.toMatchObject({ statusCode:409,code:"ACCOUNT_WRITE_UNAVAILABLE" });
      expect(await repository.getCenter(accountId)).toEqual(before);
      expect(await mutationCounts(accountId)).toEqual({ events:0,receipts:0 });
    });

    it(`preserves ${kind} edits during the deletion cooling-off period`,async()=>{
      const { accountId,repository }=await newAccount();
      await repository.requestDeletion(accountId,crypto.randomUUID(),"deletion");
      const result=await editableCommand(repository,accountId,kind).run();
      expect(result).toMatchObject({ replayed:false,item:{ version:2 } });
      expect((await repository.getCenter(accountId)).profile.account_status).toBe("deletion_scheduled");
      expect(await mutationCounts(accountId)).toEqual({ events:2,receipts:2 });
    });

    it(`replays a completed ${kind} receipt after deletion without a fresh write`,async()=>{
      const { accountId,repository }=await newAccount();
      const command=editableCommand(repository,accountId,kind);
      const first=await command.run();
      await database.query("update profiles set account_status='deleted' where id=$1",[accountId]);
      const before=await repository.getCenter(accountId);
      await expect(command.run()).resolves.toEqual({ ...first,replayed:true });
      await expect(command.run("different")).rejects.toMatchObject({ code:"ACCOUNT_IDEMPOTENCY_CONFLICT" });
      expect(await repository.getCenter(accountId)).toEqual(before);
      expect(await mutationCounts(accountId)).toEqual({ events:1,receipts:1 });
    });

    it(`rejects a ${kind} write when the account row is missing`,async()=>{
      const repository=createPostgresAccountRepository(database);
      await expect(editableCommand(repository,crypto.randomUUID(),kind).run()).rejects.toMatchObject({ statusCode:404,code:"ACCOUNT_PROFILE_NOT_FOUND" });
    });

    it(`checks the committed terminal state when deletion wins the ${kind} row lock`,async()=>{
      const { accountId,repository }=await newAccount();
      const statusLocked=deferred<void>(),releaseStatus=deferred<void>(),writePid=deferred<number>();
      const transition=database.run(async transaction=>{
        await transaction.query("update profiles set account_status='deletion_executing' where id=$1",[accountId]);
        statusLocked.resolve();
        await releaseStatus.promise;
      });
      const transitionResult=Promise.allSettled([transition]);
      let writeResult:ReturnType<ReturnType<typeof editableCommand>["run"]>|undefined;
      try {
        await waitForStage(statusLocked.promise,transition);
        const observed=createPostgresAccountRepository(observeLifecycleLock(database,async(phase,pid)=>{
          if (phase==="before") writePid.resolve(pid);
        }));
        writeResult=editableCommand(observed,accountId,kind).run();
        const settled=Promise.allSettled([writeResult]);
        const pid=await waitForStage(writePid.promise,writeResult);
        await expect.poll(async()=> (await database.query<{ blocked:boolean }>("select cardinality(pg_blocking_pids($1))>0 as blocked",[pid])).rows[0]?.blocked,{ timeout:3000 }).toBe(true);
        releaseStatus.resolve();
        await expect(writeResult).rejects.toMatchObject({ code:"ACCOUNT_WRITE_UNAVAILABLE" });
        await settled;
        await transition;
        const center=await repository.getCenter(accountId);
        expect(center).toMatchObject({ profile:{ account_status:"deletion_executing",version:1 },preferences:{ version:1 } });
        expect(await mutationCounts(accountId)).toEqual({ events:0,receipts:0 });
      } finally {
        releaseStatus.resolve();
        await Promise.allSettled([transitionResult,writeResult]);
      }
    });

    it(`keeps the lifecycle lock through the ${kind} write and receipt`,async()=>{
      const { accountId,repository }=await newAccount();
      const writeLocked=deferred<void>(),releaseWrite=deferred<void>(),statusPid=deferred<number>();
      const observed=createPostgresAccountRepository(observeLifecycleLock(database,async phase=>{
        if (phase==="after") { writeLocked.resolve();await releaseWrite.promise; }
      }));
      const writing=editableCommand(observed,accountId,kind).run();
      const writingResult=Promise.allSettled([writing]);
      let transition:Promise<void>|undefined;
      try {
        await waitForStage(writeLocked.promise,writing);
        transition=database.run(async transaction=>{
          statusPid.resolve((await transaction.query<{pid:number}>("select pg_backend_pid() as pid")).rows[0]!.pid);
          await transaction.query("update profiles set account_status='deletion_executing' where id=$1",[accountId]);
        });
        const settled=Promise.allSettled([transition]);
        const pid=await waitForStage(statusPid.promise,transition);
        await expect.poll(async()=> (await database.query<{ blocked:boolean }>("select cardinality(pg_blocking_pids($1))>0 as blocked",[pid])).rows[0]?.blocked,{ timeout:3000 }).toBe(true);
        releaseWrite.resolve();
        await expect(writing).resolves.toMatchObject({ replayed:false,item:{ version:2 } });
        await transition;
        await settled;
        expect((await repository.getCenter(accountId))[kind==="profile"?"profile":"preferences"].version).toBe(2);
        expect((await repository.getCenter(accountId)).profile.account_status).toBe("deletion_executing");
        expect(await mutationCounts(accountId)).toEqual({ events:1,receipts:1 });
      } finally {
        releaseWrite.resolve();
        await Promise.allSettled([writingResult,transition]);
      }
    });
  }

  it("enforces one shared export quota across competing different request keys",async()=>{
    const { accountId,repository }=await newAccount();
    await repository.requestExport(accountId,crypto.randomUUID(),"first");
    await repository.requestExport(accountId,crypto.randomUUID(),"second");
    const delayed:Database={...database,run:operation=>database.run(tx=>operation({
      async query<Row extends object>(sql:string,parameters?:readonly unknown[]) {
        const result=await tx.query<Row>(sql,parameters);
        if (sql.includes("count(*) as total from account_data_export_jobs")) await tx.query("select pg_sleep(0.05)");
        return result;
      },
    }))};
    const observed=createPostgresAccountRepository(delayed);
    const outcomes=await Promise.allSettled(Array.from({length:6},()=>observed.requestExport(accountId,crypto.randomUUID(),"competing")));
    expect(outcomes.filter(value=>value.status==="fulfilled")).toHaveLength(1);
    for (const result of outcomes) if (result.status==="rejected") expect(result.reason).toMatchObject({statusCode:429,code:"ACCOUNT_EXPORT_RATE_LIMITED"});
    expect((await repository.getCenter(accountId)).exports).toHaveLength(3);
    expect(await mutationCounts(accountId)).toEqual({events:3,receipts:3});
  });

  it("keeps an export replay available after its daily quota is exhausted",async()=>{
    const { accountId,repository }=await newAccount(),key=crypto.randomUUID();
    const first=await repository.requestExport(accountId,key,"first");
    await repository.requestExport(accountId,crypto.randomUUID(),"second");
    await repository.requestExport(accountId,crypto.randomUUID(),"third");
    await expect(repository.requestExport(accountId,key,"first")).resolves.toEqual(first);
    await expect(repository.requestExport(accountId,key,"different")).rejects.toMatchObject({code:"ACCOUNT_IDEMPOTENCY_CONFLICT"});
    expect(await mutationCounts(accountId)).toEqual({events:3,receipts:3});
  });

  it("commits expiration and removes the expired payload before refusing download",async()=>{
    const { accountId,repository }=await newAccount();
    const item=await repository.requestExport(accountId,crypto.randomUUID(),"expire");
    await database.query("update account_data_export_jobs set expires_at=clock_timestamp()-interval '1 second' where id=$1",[item.id]);
    expect((await repository.getCenter(accountId)).exports[0]?.status).toBe("expired");
    await expect(repository.downloadExport(accountId,item.id)).rejects.toMatchObject({code:"ACCOUNT_EXPORT_NOT_READY"});
    expect((await database.query("select status,export_payload from account_data_export_jobs where id=$1",[item.id])).rows[0]).toEqual({status:"expired",export_payload:null});
  });

  it("uses the database expiry clock and does not expose another account's file",async()=>{
    const owner=await newAccount(),other=await newAccount();
    const item=await owner.repository.requestExport(owner.accountId,crypto.randomUUID(),"valid");
    await expect(other.repository.downloadExport(other.accountId,item.id)).rejects.toMatchObject({code:"ACCOUNT_EXPORT_NOT_READY"});
    expect((await database.query("select status from account_data_export_jobs where id=$1",[item.id])).rows[0]?.status).toBe("ready");
    await expect(owner.repository.downloadExport(owner.accountId,item.id)).resolves.toMatchObject({filename:`ido-account-${item.id}.json`,inline_data:{schema:"ido-account-export/v1"}});
  });

  it.each(["deletion_executing","deleted"])("blocks new exports and file reads in account state %s",async status=>{
    const { accountId,repository }=await newAccount();
    const item=await repository.requestExport(accountId,crypto.randomUUID(),"before");
    await database.query("update profiles set account_status=$2 where id=$1",[accountId,status]);
    await expect(repository.requestExport(accountId,crypto.randomUUID(),"after")).rejects.toMatchObject({code:"ACCOUNT_WRITE_UNAVAILABLE"});
    await expect(repository.downloadExport(accountId,item.id)).rejects.toMatchObject({code:"ACCOUNT_WRITE_UNAVAILABLE"});
    expect(await mutationCounts(accountId)).toEqual({events:1,receipts:1});
  });

});
