import { afterAll,beforeAll,describe,expect,it } from "vitest";

import type { AccountRepository,IdentityPrincipal } from "../../server/context/account.ts";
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

function deferred<T>() {
  let resolve!: (value:T)=>void;
  const promise=new Promise<T>(complete=>{ resolve=complete; });
  return { promise,resolve };
}

function waitForStage<T>(stage:Promise<T>,operation:Promise<unknown>):Promise<T> {
  return Promise.race([stage,operation.then(()=>{ throw new Error("Transaction completed before its expected lock barrier"); })]);
}

function observeLifecycleLock(database:Database,observe:(phase:"before"|"after",pid:number)=>Promise<void>,matches=(statement:string)=>statement==="select account_status from profiles where id=$1 for update"):Database {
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
      },statement=>statement.trimStart().startsWith("insert into profiles(")));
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
});
