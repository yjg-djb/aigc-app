// @vitest-environment node
import {randomUUID} from 'node:crypto';
import {readFile} from 'node:fs/promises';
import {beforeAll,afterAll,describe,it,expect} from 'vitest';
import {createPostgresDatabase} from '../../server/storage/postgres/database.ts';
import {applyPostgresMigrations} from '../../server/storage/postgres/migrations.ts';
import {designerOrderIntentsMigrations} from '../../server/candidates/designer-order-intents-migrations.ts';
import {displayAccountErasureMigrations} from '../../server/candidates/display-account-erasure-migrations.ts';
import {readPostgresSchemaGate} from '../../server/storage/postgres/runtime-schema-gate.ts';
import {assertDisplayErasureCoverage} from '../../server/storage/postgres/account-display-erasure.ts';
import {assertMessageCenterSchema} from '../../server/storage/postgres/message-center-schema.ts';
import {verifyExperiencePolicySchema} from '../../server/storage/postgres/ai-experience-policy-schema.ts';
import {experienceRuntimeInstalled} from '../../server/storage/postgres/ai-experience-runtime-schema.ts';
const url=process.env.TRY_ON_TEST_DATABASE_URL;
// Same convention as the other isolated PostgreSQL suites: skip when unconfigured, refuse a wrong database or a missing sealed SQL.
if(url!==undefined&&url!=='postgresql://agent_app_test:synthetic_only@127.0.0.1:56437/agent_app')throw Error('ISOLATED_UNIFIED_DATABASE_REQUIRED');
const path=process.env.UNIFIED_RELEASE_INSTALL_SQL;
if(url!==undefined&&!path)throw Error('SEALED_INSTALL_SQL_REQUIRED');
describe.skipIf(url===undefined).sequential('sealed unified release install SQL',()=>{
const name='unified_sql_'+randomUUID().replaceAll('-','');
let admin:ReturnType<typeof createPostgresDatabase>;
let db:ReturnType<typeof createPostgresDatabase>,sql:string,ownedRole=false;
beforeAll(async()=>{
 admin=createPostgresDatabase({connectionString:url!,maxConnections:1});
 if((await admin.query("select exists(select 1 from pg_roles where rolname='postgres') present")).rows[0]?.present)throw Error('ISOLATED_ROLE_ALREADY_EXISTS');
 await admin.query('create role postgres nologin');ownedRole=true;
 await admin.query('create database '+name);const target=new URL(url!);target.pathname='/'+name;
 db=createPostgresDatabase({connectionString:target.href,maxConnections:1});
 for(const f of ['0002_creative_profiles.sql','0003_durable_creative_tasks.sql','0005_model_invocation_allowances.sql'])
  await db.query((await readFile('ido-ai-engine/backend/migrations/'+f,'utf8')).replaceAll('\r\n','\n'));
 await applyPostgresMigrations(db,designerOrderIntentsMigrations);
 sql=await readFile(path!,'utf8');
},60000);
afterAll(async()=>{await db?.query('ROLLBACK');await db?.close();await admin.query('drop database if exists '+name);await admin.query('drop role if exists ido_display_source_eraser_v1');if(ownedRole)await admin.query('drop role postgres');await admin?.close();});
it('rolls back every new schema, changed guard and cluster role on a late migration failure',async()=>{
 const guard=(await db.query("select pg_get_functiondef('public.guard_try_on_source_grant()'::regprocedure) definition")).rows[0]?.definition;
 await expect(db.query(sql.replace(/COMMIT;\s*$/u,'select 1/0;\nCOMMIT;'))).rejects.toThrow('division by zero');await db.query('ROLLBACK');
 expect((await readPostgresSchemaGate(db,designerOrderIntentsMigrations,'0138_designer_order_intents')).compatible).toBe(true);
 expect(await assertDisplayErasureCoverage(db)).toBe(false);
 expect((await db.query("select pg_get_functiondef('public.guard_try_on_source_grant()'::regprocedure) definition")).rows[0]?.definition).toBe(guard);
 expect((await db.query("select to_regnamespace('message_center') is null and to_regnamespace('ai_experience_policy') is null and to_regnamespace('ai_experience_runtime') is null and not exists(select 1 from pg_roles where rolname='ido_display_source_eraser_v1') clean")).rows[0]?.clean).toBe(true);
},60000);
it('installs the emitted SQL and verifies it through the actual API schema and erasure checks',async()=>{
 await db.query(sql);
 expect((await readPostgresSchemaGate(db,displayAccountErasureMigrations,'0148_display_payload_erasure_candidate')).compatible).toBe(true);
 expect((await readPostgresSchemaGate(db,designerOrderIntentsMigrations,'0138_designer_order_intents')).compatible).toBe(false);
 expect(await assertDisplayErasureCoverage(db)).toBe(true);await assertMessageCenterSchema(db);await verifyExperiencePolicySchema(db);
 expect(await experienceRuntimeInstalled(db)).toBe(true);
 expect((await db.query('select count(*)::int n from ai_experience_policy.releases')).rows[0]?.n).toBe(0);
},60000);
it('refuses a repeated or changed baseline instead of replaying migrations',async()=>{
 await expect(db.query(sql)).rejects.toThrow('UNIFIED_BASELINE_LEDGER_CHANGED');await db.query('ROLLBACK');
 expect((await readPostgresSchemaGate(db,displayAccountErasureMigrations,'0148_display_payload_erasure_candidate')).compatible).toBe(true);
});
});
