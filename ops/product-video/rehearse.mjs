import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { readFile, writeFile } from "node:fs/promises";
import { createPostgresDatabase } from "../../server/storage/postgres/database.ts";
import { applyPostgresMigrations } from "../../server/storage/postgres/migrations.ts";
import { postgresSchemaMigrations } from "../../server/storage/postgres/schema-migrations.ts";
import { platformSupervisionMigration } from "../../server/storage/postgres/platform-supervision-migration.ts";
import { managementAccountMigration } from "../../server/storage/postgres/management-account-migration.ts";
import { createPostgresContentRepository } from "../../server/storage/postgres/content-community-repository.ts";
import { decodePublicContent } from "../../apps/mobile/src/shared/content/publicContentDecoder.ts";
const plan=JSON.parse(await readFile(new URL("./manifest.json",import.meta.url),"utf8"));
const input=await readFile(new URL("./import.sql",import.meta.url),"utf8");
const name="product_video_"+randomUUID().replaceAll("-","");
const base="postgresql://agent_app_test:synthetic_only@127.0.0.1:56437/";
const admin=createPostgresDatabase({connectionString:base+"postgres"});
let created=false,db;const checks=[];
try {
 await admin.query("create database "+name);created=true;
 db=createPostgresDatabase({connectionString:base+name});
 await applyPostgresMigrations(db,[...postgresSchemaMigrations,platformSupervisionMigration,managementAccountMigration]);
 await db.query("insert into profiles(id,display_name,account_domain) values($1,'雪线户外','store')",[plan.publisherId]);
 await db.query("insert into stores(id,name,slug,store_type,status) values($1,'雪线户外','video-test-store','brand','active')",[plan.storeId]);
 await db.query("insert into products(id,store_id,sku,name,base_price,status,cover_url) values($1,$2,'VIDEO-TEST',$3,1199,'active','/mobile-candidate/static/experience-catalog-v1/ski-04.png')",[plan.productId,plan.storeId,plan.title]);
 await db.query(`insert into creation_projects(id,user_id,product_id,title,public_title,public_body,content_kind,
 publication_status,visibility,moderation_status,publication_version,payload,published_at)
 values($1,$2,$3,$4,$4,'original preserved','product','published','public','active',1,
 '{"source":"experience-sharing-20260916-v1"}','2026-09-16T04:40:16Z')`,[plan.referencePostId,plan.publisherId,plan.productId,plan.title]);
 const original=(await db.query("select to_jsonb(c) value from creation_projects c where id=$1",[plan.referencePostId])).rows[0].value;
 await assert.rejects(db.run(async tx=>{
  await tx.query("update products set status='inactive' where id=$1",[plan.productId]);
  await tx.query(input);
 }),/SOURCE_PRODUCT_OR_PUBLISHER_CHANGED/);
 assert.equal((await db.query("select count(*)::int n from creation_projects where id=$1",[plan.ids.creation])).rows[0].n,0);
 checks.push("invalid-source-transaction-rolls-back");
 await db.run(tx=>tx.query(input));checks.push("actual-schema-additive-import");
 const repo=createPostgresContentRepository(db);
 const item=decodePublicContent(await repo.getPublicCreation(null,plan.ids.creation));
 assert.equal(item.kind,"video");assert.equal(item.videoUrl,plan.videoUrl);
 assert.deepEqual(item.relatedProductIds,[plan.productId]);assert.equal(item.author.id,plan.publisherId);
 assert.equal((await repo.listFeed(null,null,20)).items[0].id,plan.ids.creation);
 checks.push("real-public-repository-and-mobile-decoder");
 await assert.rejects(db.run(tx=>tx.query(input)),/VIDEO_ALREADY_IMPORTED_OR_CONFLICT/);
 assert.deepEqual((await db.query("select to_jsonb(c) value from creation_projects c where id=$1",[plan.referencePostId])).rows[0].value,original);
 checks.push("duplicate-import-rejected-and-original-unchanged");
 let withdraw=await readFile(new URL("./withdraw.sql",import.meta.url),"utf8");
 withdraw=withdraw.replace("ido_mobile_candidate_34bcd68236c945dcaa6c181b1d505867",name);
 await db.query(withdraw);
 assert.equal(await repo.getPublicCreation(null,plan.ids.creation),null);
 assert.equal((await db.query("select count(*)::int n from creation_assets where project_id=$1",[plan.ids.creation])).rows[0].n,2);
 checks.push("withdrawal-hides-post-preserves-assets-and-audit");
} finally {
 if(db)await db.close();
 if(created)await admin.query("drop database "+name);
 assert.equal((await admin.query("select count(*)::int n from pg_database where datname=$1",[name])).rows[0].n,0);
 await admin.close();
}
const evidence={status:"passed",checks,temporaryDatabase:name,removed:true,serverTouched:false,
 limitation:"Local PostgreSQL with actual public catalogue, content and management-account migrations; excludes the separately hosted agent runtime tables. Not live-server execution. Withdrawal database-name guard substituted for this isolated database only."};
await writeFile(new URL("../../docs/optimizations/2026-10-07/product-video/postgres-rehearsal.json",import.meta.url),JSON.stringify(evidence,null,2)+"\n");
console.log(JSON.stringify(evidence));
