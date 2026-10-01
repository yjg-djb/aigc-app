/** Disposable local PostgreSQL rehearsal. Only fixture identity literals differ from sealed server SQL. */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { createPostgresDatabase } from '../../server/storage/postgres/database.ts';
import { applyPostgresMigrations } from '../../server/storage/postgres/migrations.ts';
import { designerOrderIntentsMigrations } from '../../server/candidates/designer-order-intents-migrations.ts';
import { installDesignerGenerationSchema } from '../../server/storage/postgres/designer-generation-schema.ts';
import { verifyDesignerWorkspaceSchema } from '../../server/storage/postgres/designer-workspace-schema.ts';
const [container, sqlPath] = process.argv.slice(2);
assert.match(container ?? '', /^[a-f0-9]{64}$/);
const invoke = (args, input) => spawnSync('docker', args, {input, encoding:'utf8',timeout:60000,maxBuffer:32*1024*1024});
const inspected = invoke(['inspect',container]); assert.equal(inspected.status,0);
const target = JSON.parse(inspected.stdout)[0];
assert.equal(target.Id,container);
assert.equal(target.Config.Labels['ido.task'],'workspace-rollout-rehearsal-20261001');
assert.equal(target.Image,'sha256:7a396fd264a2067788b6551122b50f162bf6136312c7fc9d74381cb92c648382');
assert.equal(target.State.Running,true);
assert.equal(target.HostConfig.PortBindings['5432/tcp'][0].HostIp,'127.0.0.1');
assert.equal(target.HostConfig.PortBindings['5432/tcp'][0].HostPort,'25437');
const name='ido_mobile_candidate_34bcd68236c945dcaa6c181b1d505867';
const connection='postgresql://postgres:synthetic_only@127.0.0.1:25437/';
const admin=createPostgresDatabase({connectionString:connection+'postgres'});
let db, restored;
const psql=(sql,database=name)=>invoke(['exec','-i',container,'psql','-X','-qAt','-v','ON_ERROR_STOP=1','-U','postgres','-d',database],sql);
try {
  await admin.query(`create database ${name}`);
  db=createPostgresDatabase({connectionString:connection+name});
  await db.query(readFileSync('ido-ai-engine/backend/migrations/0003_durable_creative_tasks.sql','utf8'));
  await applyPostgresMigrations(db,designerOrderIntentsMigrations);
  await installDesignerGenerationSchema(db);
  const ledger=(await db.query('select id,checksum from app_schema_migrations order by id')).rows;
  const original=readFileSync(sqlPath,'utf8');
  const rejected=psql(original); assert.notEqual(rejected.status,0,'real server identity must fail locally');
  assert.equal((await db.query("select to_regnamespace('designer_workspace') is not null present")).rows[0].present,false);
  const dump=spawnSync('docker',['exec',container,'pg_dump','-U','postgres','-d',name,'-Fc'],{timeout:60000,maxBuffer:32*1024*1024});
  assert.equal(dump.status,0); assert.equal(dump.stdout.subarray(0,5).toString(),'PGDMP');
  const catalog=invoke(['exec','-i',container,'pg_restore','--list'],dump.stdout); assert.equal(catalog.status,0);
  assert.match(catalog.stdout,/designer_generation/); assert.doesNotMatch(catalog.stdout,/designer_workspace/);
  const identity=(await db.query("select system_identifier::text system,(select oid::text from pg_database where datname=current_database()) oid from pg_control_system()")).rows[0];
  assert.match(identity.system,/^[0-9]+$/); assert.match(identity.oid,/^[0-9]+$/);
  assert.equal(original.split("'7683155203019587622'").length,2);
  assert.equal(original.split("'16384'").length,2);
  const fixture=original.replace("'7683155203019587622'",`'${identity.system}'`).replace("'16384'",`'${identity.oid}'`);
  const first=psql(fixture); assert.equal(first.status,0,first.stderr); assert.equal(first.stdout.trim(),'designer-workspace-installed');
  await verifyDesignerWorkspaceSchema(db);
  const policy=(await db.query("select relrowsecurity rls,(select count(*)::int from pg_policies where schemaname='designer_workspace') policies from pg_class where oid='designer_workspace.drafts'::regclass")).rows[0];
  assert.deepEqual(policy,{rls:true,policies:1});
  const duplicate=psql(fixture); assert.notEqual(duplicate.status,0); await verifyDesignerWorkspaceSchema(db);
  assert.deepEqual((await db.query('select id,checksum from app_schema_migrations order by id')).rows,ledger);
  // Exercise actual pg_restore into a separate disposable database, never the source.
  await admin.query(`create database ${name}_restore`);
  const restore=invoke(['exec','-i',container,'pg_restore','--exit-on-error','-U','postgres','-d',name+'_restore'],dump.stdout);
  assert.equal(restore.status,0,restore.stderr);
  restored=createPostgresDatabase({connectionString:connection+name+'_restore'});
  assert.deepEqual((await restored.query('select id,checksum from app_schema_migrations order by id')).rows,ledger);
  assert.equal((await restored.query("select to_regnamespace('designer_workspace') is not null present")).rows[0].present,false);
  assert.equal((await restored.query('select checksum from designer_generation.schema_version')).rows[0].checksum,'cf1962c17feaec19a34ceafc3179986c0f688b385e4f173d34fe5da777ca29dd');
  console.log(JSON.stringify({status:'workspace-schema-local-rehearsed',wrongHostIdentityRefused:true,
    installVerified:true,duplicateRefused:true,rlsVerified:true,historicalLedgerUnchanged:true,
    backupCatalogValidated:true,backupRestoredInSeparateFixture:true,liveDatabaseAccessed:false,
    fixtureIdentitySubstitutedOnlyInMemory:true,paidCalls:0,mobileBuilds:0}));
} finally { await restored?.close(); await db?.close(); await admin.close(); }
