import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {randomUUID,createHash} from 'node:crypto';
import {PLAN,importManagedModel} from '/test/import.mjs';
import {createPostgresDatabase} from '/app/server/storage/postgres/database.ts';
import {applyPostgresMigrations} from '/app/server/storage/postgres/migrations.ts';
import {designerOrderIntentsMigrations} from '/app/server/candidates/designer-order-intents-migrations.ts';
import {verifyManagedCompanyAssets} from '/app/server/storage/postgres/managed-company-assets-candidate.ts';
import {createPostgresSafetyReviewJournal} from '/app/server/storage/postgres/agent-safety-review-repository.ts';
import {createAgentSafetyReviewService} from '/app/server/orchestration/agent-safety-review-service.ts';
import {createAgentCompanyAssetOperations} from '/app/server/candidates/agent-company-model-import.ts';
import {captureCompanyAsset} from '/app/server/context/agent-company-asset.ts';
import {createPostgresAgentMediaRepository} from '/app/server/storage/postgres/agent-app-media-repository.ts';
import {createAgentMediaService} from '/app/server/orchestration/agent-app-media-service.ts';
const hash=b=>createHash('sha256').update(b).digest('hex'), signal=AbortSignal.timeout(60000);
const address='postgresql://agent_app_test:synthetic_only@127.0.0.1:5432/';
const admin=createPostgresDatabase({connectionString:address+'agent_app'}), name='managed_operator_'+randomUUID().replaceAll('-','');
let db;let calls=0;
try {
 await admin.query('create database '+name);db=createPostgresDatabase({connectionString:address+name});
 await db.query(await readFile('/test/agent-schema.sql','utf8'));await applyPostgresMigrations(db,designerOrderIntentsMigrations);
 await db.query("insert into profiles(id,display_name) values($1,'explicit isolated fixture owner')",[PLAN.ownerId]);
 const image=await readFile('/test/image.png'), objects=new Map();
 const storage={storageIdentity:PLAN.storageIdentity,
  async writeCompanyAsset(input,bytes){const record=captureCompanyAsset(input);objects.set(record.objectKey,Buffer.from(bytes));return record;},
  async read(key){assert(objects.has(key));return Buffer.from(objects.get(key));},
  async remove(key){objects.delete(key);return {objectKey:key,outcome:'absence_observed'};}};
 const provider={scopeHash:'f'.repeat(64),policyVersion:'synthetic-explicit-fixture',async review(id,bytes){calls++;return {decision:'allow',sha256:hash(bytes),reviewId:'fixture-'+id,policyVersion:this.policyVersion};}};
 const journal=createPostgresSafetyReviewJournal(db);
 const probe=await createAgentSafetyReviewService(journal,provider,{maxCalls:10,acceptanceId:'a'.repeat(64)}).probe(randomUUID(),image,'image/png',signal);
 const review=createAgentSafetyReviewService(journal,provider,{maxCalls:10,acceptanceId:probe.dataId});
 const ops=createAgentCompanyAssetOperations(db,storage,review);
 const original={assetId:PLAN.originalAsset,userId:PLAN.ownerId,rightsRef:PLAN.rightsRef,sha256:PLAN.sha256,byteLength:image.length,contentType:'image/png',storageIdentity:PLAN.storageIdentity,expiresAt:new Date(Date.now()+86400000).toISOString()};
 await ops.ingest(original,image,signal);await ops.revoke(PLAN.ownerId,PLAN.originalAsset);
 const old=(await db.query('select * from ai_agent_company_assets where id=$1',[PLAN.originalAsset])).rows;
 const digestSql=await readFile('/test/digest.sql','utf8');const digest=(await db.query(digestSql)).rows[0].encode;
 const sql=(await readFile('/test/install.sql','utf8')).replace("'"+'0'.repeat(64)+"'","'"+digest+"'");
 await db.query(sql);await verifyManagedCompanyAssets(db);
 assert.deepEqual((await db.query('select * from ai_agent_company_assets where id=$1',[PLAN.originalAsset])).rows,old);
 const createMedia=(database,s)=>createAgentMediaService(createPostgresAgentMediaRepository(database),s,{origin:'https://synthetic.invalid',ttlMs:60000,timeoutMs:5000});
 const options={database:db,storage,review,createOperations:createAgentCompanyAssetOperations,createMedia,image,signal};
 const before=calls;const result=await importManagedModel(options);
 assert.equal(result.status,'model-imported');assert.equal(calls,before+1);
 await importManagedModel(options);assert.equal(calls,before+1);
 const media=createMedia(db,storage),link=await media.models.resolve(PLAN.ownerId,PLAN.modelId);
 assert(link);assert.equal(hash((await media.read(new URL(link.url).searchParams.get('access_token'),signal)).bytes),PLAN.sha256);
 await ops.revoke(PLAN.ownerId,PLAN.assetId);assert.equal(await media.models.resolve(PLAN.ownerId,PLAN.modelId),null);
 console.log(JSON.stringify({actualImageOperator:'passed',hostSqlTransaction:'passed',oldAssetUnchanged:true,repeatReviewCalls:0,revokedLinkDenied:true,provider:'explicit-local-fixture',paidCalls:0}));
} finally {await db?.close();await admin.query('drop database if exists '+name);await admin.close();}
