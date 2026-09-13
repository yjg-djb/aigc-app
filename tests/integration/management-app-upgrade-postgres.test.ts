// @vitest-environment node
import { createHash,randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { execFile,spawn } from 'node:child_process';
import { promisify } from 'node:util';
import { afterAll,beforeAll,describe,expect,it } from 'vitest';
import { createPostgresDatabase } from '../../server/storage/postgres/database.ts';
import { applyPostgresMigrations } from '../../server/storage/postgres/migrations.ts';
import { readPostgresSchemaGate } from '../../server/storage/postgres/runtime-schema-gate.ts';
import { tryOnV2AppRuntimeMigrations as source } from '../../server/candidates/agent-app-migrations.ts';
import { managementAppUpgradePlan,inspectManagementAppUpgrade,runManagementAppUpgrade } from '../../server/candidates/management-app-upgrade.ts';

const connection=process.env.MANAGEMENT_APP_TEST_DATABASE_URL;
if(connection && connection!=='postgres://postgres:management-local-test@127.0.0.1:56441/postgres')throw Error('ISOLATED_MANAGEMENT_UPGRADE_DATABASE_REQUIRED');
describe.skipIf(!connection).sequential('current App 0121 to independent management 0123 upgrade',()=>{
  const name=`management_upgrade_${randomUUID().replaceAll('-','')}`,user=randomUUID(),store=randomUUID(),plan=managementAppUpgradePlan();
  const options={mode:'apply' as const,expectedPlanSha256:plan.planSha256};
  let db:ReturnType<typeof createPostgresDatabase>,admin:ReturnType<typeof createPostgresDatabase>;
  let restored:ReturnType<typeof createPostgresDatabase>,backup:Buffer,container:string;
  const restoreName=`${name}_restored`,execute=promisify(execFile);
  let originalColumns:Record<string,string[]>={},originalDigest:string;
  const quote=(value:string)=>'"'+value.replaceAll('"','""')+'"';
  // Hash every pre-existing table using its original columns. New supervision defaults do not hide changed old data.
  async function digest(database=db){
    const hash=createHash('sha256');
    for(const [table,columns] of Object.entries(originalColumns)){
      const rows=await database.query<{row:string}>(`select row_to_json(t)::text as row from (select ${columns.map(quote).join(',')} from public.${quote(table)}) t order by row_to_json(t)::text`);
      hash.update(table);for(const row of rows.rows)hash.update(row.row+'\n');
    }
    return hash.digest('hex');
  }
  beforeAll(async()=>{
    admin=createPostgresDatabase({connectionString:connection!});await admin.query(`create database ${name}`);
    const address=new URL(connection!);address.pathname=`/${name}`;db=createPostgresDatabase({connectionString:address.href});
    await db.query(await readFile('ido-ai-engine/backend/migrations/0003_durable_creative_tasks.sql','utf8'));
    await applyPostgresMigrations(db,source);
    await db.query("insert into profiles(id,display_name,identity_issuer,identity_subject) values($1,'Synthetic existing APP user','https://app.test/realm','existing-user')",[user]);
    await db.query("insert into stores(id,owner_id,name,slug,store_type,status) values($1,$2,'Synthetic existing store',$3,'merchant','active')",[store,user,store]);
    await db.query('insert into ai_credit_accounts(user_id,available_credits,reserved_credits,lifetime_charged_credits) values($1,73,4,23)',[user]);
    await db.query("insert into platform_admin_role_assignments(user_id,role,status,assigned_by,reason) values($1,'super_admin','active',$1,'Synthetic legacy role')",[user]);
    const columns=await db.query<{table_name:string;column_name:string}>("select c.table_name,c.column_name from information_schema.columns c join information_schema.tables t on t.table_schema=c.table_schema and t.table_name=c.table_name where c.table_schema='public' and t.table_type='BASE TABLE' and c.table_name<>'app_schema_migrations' order by c.table_name,c.ordinal_position");
    originalColumns={};for(const row of columns.rows)(originalColumns[row.table_name]??=[]).push(row.column_name);
    originalDigest=await digest();
    if(process.env.DOCKER_HOST||process.env.DOCKER_CONTEXT)throw Error('LOCAL_BACKUP_DOCKER_REQUIRED');
    const [context]=JSON.parse((await execute('docker',['context','inspect'],{timeout:10000})).stdout);
    if(!/^(?:npipe:\/\/\/\/\.\/pipe\/|unix:\/\/\/)/u.test(context.Endpoints?.docker?.Host??''))throw Error('LOCAL_BACKUP_DOCKER_REQUIRED');
    const [item]=JSON.parse((await execute('docker',['inspect','ido-management-24d1-test'],{timeout:10000})).stdout);
    if(item.NetworkSettings.Ports['5432/tcp']?.length!==1||item.NetworkSettings.Ports['5432/tcp'][0].HostIp!=='127.0.0.1'
      ||item.NetworkSettings.Ports['5432/tcp'][0].HostPort!=='56441'||!/^sha256:/u.test(item.Image)||!item.State.Running)throw Error('LOCAL_BACKUP_CONTAINER_REQUIRED');
    container=item.Id;
    backup=(await execute('docker',['exec',container,'pg_dump','-U','postgres','-d',name,'--format=custom','--no-owner','--no-acl'],{encoding:'buffer',maxBuffer:16*1024*1024,timeout:30000})).stdout;
    expect(backup.subarray(0,5).toString()).toBe('PGDMP');
  },30000);
  afterAll(async()=>{backup?.fill(0);await restored?.close();await db?.close();if(admin){await admin.query(`drop database if exists ${restoreName}`);await admin.query(`drop database if exists ${name}`);await admin.close();}});
  it('inspects legacy identities without promoting or rewriting them',async()=>{
    expect(await inspectManagementAppUpgrade(db)).toMatchObject({state:'pending',counts:{profiles:'1',stores:'1',legacy_active_platform_roles:'1'},automaticIdentityConversion:false});
    expect(await digest()).toBe(originalDigest);
  });
  it('rehearses both migrations and rolls back DDL, ledger and existing data',async()=>{
    expect((await runManagementAppUpgrade(db,{...options,mode:'rehearse'})).state).toBe('rehearsed_and_rolled_back');
    expect((await readPostgresSchemaGate(db,source,plan.sourceSchema)).compatible).toBe(true);
    expect((await db.query("select to_regclass('public.management_accounts') as accounts,to_regclass('public.platform_content_settings') as settings")).rows[0]).toEqual({accounts:null,settings:null});
    expect(await digest()).toBe(originalDigest);
  });
  it('refuses stale plans and corrupted historical checksums without repair',async()=>{
    await expect(runManagementAppUpgrade(db,{...options,expectedPlanSha256:'0'.repeat(64)})).rejects.toMatchObject({code:'MANAGEMENT_UPGRADE_PLAN_MISMATCH'});
    const first=plan.source[0]!;await db.query('update app_schema_migrations set checksum=$1 where id=$2',['0'.repeat(64),first.id]);
    try{await expect(runManagementAppUpgrade(db,options)).rejects.toMatchObject({code:'MANAGEMENT_UPGRADE_TRANSACTION_FAILED'});}
    finally{await db.query('update app_schema_migrations set checksum=$1 where id=$2',[first.checksum,first.id]);}
    expect(await digest()).toBe(originalDigest);
  });
  it('rolls back 0122 if the second migration fails',async()=>{
    await db.query('create table management_accounts(synthetic_failure boolean)');
    try{
      await expect(runManagementAppUpgrade(db,options)).rejects.toMatchObject({code:'MANAGEMENT_UPGRADE_TRANSACTION_FAILED'});
      expect((await inspectManagementAppUpgrade(db)).state).toBe('pending');
      expect((await db.query("select to_regclass('public.platform_content_settings') as settings")).rows[0]?.settings).toBeNull();
      expect(await digest()).toBe(originalDigest);
    }finally{await db.query('drop table management_accounts');}
  });
  it('applies once, preserves all original records, and does not turn the old APP administrator into a management account',async()=>{
    expect((await runManagementAppUpgrade(db,options)).applied).toEqual(plan.additions.map(row=>row.id));
    expect((await runManagementAppUpgrade(db,options)).state).toBe('already_current');
    expect(await digest()).toBe(originalDigest);
    expect((await db.query('select account_domain from profiles where id=$1',[user])).rows[0]?.account_domain).toBe('consumer');
    expect((await db.query('select count(*)::int as n from management_accounts')).rows[0]?.n).toBe(0);
    expect((await db.query('select management_store_can_access($1,$2) as allowed',[user,store])).rows[0]?.allowed).toBe(false);
    expect((await readPostgresSchemaGate(db,source,plan.sourceSchema)).compatible).toBe(false);
    expect(await inspectManagementAppUpgrade(db)).toMatchObject({state:'current',oldRuntimeCompatible:false,counts:{legacy_active_platform_roles:'1'}});
  });
  it('refuses unknown later ledger entries instead of silently accepting a newer deployment',async()=>{
    await db.query('insert into app_schema_migrations(id,checksum) values($1,$2)',['0124_unknown_test','a'.repeat(64)]);
    await expect(runManagementAppUpgrade(db,options)).rejects.toMatchObject({code:'MANAGEMENT_UPGRADE_TRANSACTION_FAILED'});
    expect(await digest()).toBe(originalDigest);
  });
  it('restores the pre-upgrade PostgreSQL backup into a fresh database and verifies the old runtime and every original row',async()=>{
    await admin.query(`create database ${restoreName}`);
    await new Promise<void>((resolve,reject)=>{
      const child=spawn('docker',['exec','--interactive',container,'pg_restore','-U','postgres','-d',restoreName,'--exit-on-error','--no-owner','--no-acl'],{stdio:['pipe','ignore','ignore'],windowsHide:true});
      const timer=setTimeout(()=>{child.kill();reject(Error('LOCAL_RESTORE_TIMEOUT'));},30000);
      child.on('error',()=>{clearTimeout(timer);reject(Error('LOCAL_RESTORE_FAILED'));});
      child.on('close',code=>{clearTimeout(timer);if(code===0)resolve();else reject(Error('LOCAL_RESTORE_FAILED'));});
      child.stdin.on('error',()=>{clearTimeout(timer);reject(Error('LOCAL_RESTORE_INPUT_FAILED'));});
      child.stdin.end(backup);
    });
    const address=new URL(connection!);address.pathname=`/${restoreName}`;restored=createPostgresDatabase({connectionString:address.href});
    expect((await readPostgresSchemaGate(restored,source,plan.sourceSchema)).compatible).toBe(true);
    expect(await digest(restored)).toBe(originalDigest);
    expect((await restored.query("select to_regclass('public.management_accounts') as accounts")).rows[0]?.accounts).toBeNull();
    expect((await inspectManagementAppUpgrade(restored)).state).toBe('pending');
  },30000);
});
