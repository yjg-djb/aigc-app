import assert from 'node:assert/strict';
import {test,before,after} from 'node:test';
import {readFileSync} from 'node:fs';
import {execFileSync} from 'node:child_process';
import {createPostgresDatabase} from '../../server/storage/postgres/database.ts';
import {applyPostgresMigrations} from '../../server/storage/postgres/migrations.ts';
import {designerOrderIntentsMigrations} from '../../server/candidates/designer-order-intents-migrations.ts';
import {installDesignerGenerationSchema} from '../../server/storage/postgres/designer-generation-schema.ts';
import {verifyPublicationMaterials} from './schema.ts';
const container='ido-materials-activation-test-20261008';
const connection='postgresql://agent_app_test:synthetic_only@127.0.0.1:25437/agent_app';
if(process.env.MATERIAL_TEST_DATABASE_URL!==connection)throw Error('ISOLATED_TEST_DATABASE_REQUIRED');
const db=createPostgresDatabase({connectionString:connection});
const sql=readFileSync(new URL('./install-schema.sql',import.meta.url),'utf8');
let adjusted,ledger;
const psql=input=>execFileSync('docker',['exec','-i',container,'psql','-X','-U','agent_app_test','-d','agent_app','-qAt','-v','ON_ERROR_STOP=1'],{input,encoding:'utf8',stdio:['pipe','pipe','pipe']});
const overlays=async()=> (await db.query("select to_regnamespace('content_mutation_receipts')::text receipts,to_regnamespace('creative_material_internal')::text materials")).rows[0];
before(async()=>{
 await db.query(readFileSync(new URL('../../ido-ai-engine/backend/migrations/0003_durable_creative_tasks.sql',import.meta.url),'utf8'));
 await applyPostgresMigrations(db,designerOrderIntentsMigrations);await installDesignerGenerationSchema(db);
 ledger=(await db.query('select id,checksum from app_schema_migrations order by id')).rows;
 const identity=(await db.query("select system_identifier::text id,(select oid::text from pg_database where datname=current_database()) oid from pg_control_system()")).rows[0];
 adjusted=sql.replace('ido_mobile_candidate_34bcd68236c945dcaa6c181b1d505867','agent_app').replace('7683155203019587622',identity.id).replace("<>'16384'","<>'"+identity.oid+"'");
});
after(()=>db.close());
test('operator SQL rejects local fixture identity before any overlay writes',async()=>{
 assert.throws(()=>psql(sql));assert.deepEqual(await overlays(),{receipts:null,materials:null});
});
test('a second overlay error rolls back both overlays and original guard',async()=>{
 const guard=(await db.query("select pg_get_functiondef('guard_agent_routed_submission()'::regprocedure) value")).rows[0].value;
 assert.throws(()=>psql(adjusted.replace('CREATE SCHEMA creative_material_internal;','SELECT 1/0;\nCREATE SCHEMA creative_material_internal;')),error=>error.stderr.includes('division by zero'));
 assert.deepEqual(await overlays(),{receipts:null,materials:null});
 assert.equal((await db.query("select pg_get_functiondef('guard_agent_routed_submission()'::regprocedure) value")).rows[0].value,guard);
});
test('exact overlay SQL passes the application verifiers and preserves migration history',async()=>{
 assert.equal(psql(adjusted).trim(),'publication-materials-installed');await verifyPublicationMaterials(db);
 assert.deepEqual((await db.query('select id,checksum from app_schema_migrations order by id')).rows,ledger);
 assert.equal((await db.query('select count(*)::integer n from platform_ip_materials')).rows[0].n,0);
 const version=readFileSync(new URL('./rollout-database.py',import.meta.url),'utf8').match(/VERSION="""([\s\S]*?)"""/u)[1];
 const observed=(await db.query(version)).rows[0].json_build_object;
 const expected=JSON.parse(readFileSync(new URL('./schema-export.json',import.meta.url))).checksums;
 assert.deepEqual(observed,{materials:[{version:1,checksum:expected.materials}],receipts:[{version:1,checksum:expected.receipts}],guardMatches:true,tables:true,receiptGuard:true});
});
test('repeat install refuses without changing verified schema or ledger',async()=>{
 assert.throws(()=>psql(adjusted));await verifyPublicationMaterials(db);
 assert.deepEqual((await db.query('select id,checksum from app_schema_migrations order by id')).rows,ledger);
});
