import assert from 'node:assert/strict';
import { createHash, randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';
import { after, before, test } from 'node:test';
import { createPostgresDatabase } from '../../server/storage/postgres/database.ts';
import { applyPostgresMigrations } from '../../server/storage/postgres/migrations.ts';
import { tryOnAppRuntimeMigrations, managementAppRuntimeMigrations } from '../../server/candidates/agent-app-migrations.ts';
import { installDesignerPurchaseVersionCandidate } from '../../server/candidates/designer-purchase-version-migrations.ts';
import { installDesignerDeliveryJobsCandidate } from '../../server/candidates/designer-delivery-jobs-migrations.ts';
import { installDesignerOrderDeliveriesCandidate } from '../../server/candidates/designer-order-deliveries-migrations.ts';
import { installDesignerOrderIntentsCandidate } from '../../server/candidates/designer-order-intents-migrations.ts';
import { installSavedWorkRetentionSchema } from '../../server/storage/postgres/saved-work-retention-schema.ts';

// Explicit isolated local fixture; refuse all other database targets.
const url = process.env.DESIGNER_TEST_DATABASE_URL;
assert.equal(url, 'postgresql://agent_app_test:synthetic_only@127.0.0.1:56437/agent_app');
const probe = fileURLToPath(new URL('./purchase-environment-readonly.py', import.meta.url));
const extracted = spawnSync(process.env.DESIGNER_INVENTORY_PYTHON ?? 'python', ['-I', '-B', '-c',
  "import importlib.util,json,sys; s=importlib.util.spec_from_file_location('probe',sys.argv[1]); m=importlib.util.module_from_spec(s); s.loader.exec_module(m); print(json.dumps({k:getattr(m,k) for k in ['CATALOG_SQL','LEDGER_SQL','LEDGER_SHA256','LEDGER_COUNT','SAMPLE_KEYS']}))", probe], { encoding: 'utf8' });
assert.equal(extracted.status, 0, extracted.stderr);
const constants = JSON.parse(extracted.stdout);
const sampleSql = readFileSync(new URL('./purchase-environment-samples.sql', import.meta.url), 'utf8');
const names = ['full', 'thin'].map(kind => `inventory_${kind}_${randomUUID().replaceAll('-', '')}`);
let admin, full, thin;
const created = [];

async function readonly(db, sql) {
  return db.run(async tx => {
    await tx.query("set transaction read only; set local search_path=pg_catalog; set local statement_timeout='5s'; set local lock_timeout='1s'");
    const { rows } = await tx.query(sql);
    assert.equal(rows.length, 1);
    const value = Object.values(rows[0])[0];
    assert.equal(value.readOnly, 'on');
    return value;
  });
}

before(async () => {
  admin = createPostgresDatabase({ connectionString: url });
  for (const name of names) {
    await admin.query(`create database ${name}`);
    created.push(name);
  }
  const dbUrl = name => { const value = new URL(url); value.pathname = '/' + name; return value.toString(); };
  full = createPostgresDatabase({ connectionString: dbUrl(names[0]) });
  thin = createPostgresDatabase({ connectionString: dbUrl(names[1]) });
  await applyPostgresMigrations(full, tryOnAppRuntimeMigrations);
  await full.query(readFileSync(new URL('../../ido-ai-engine/backend/migrations/0003_durable_creative_tasks.sql', import.meta.url), 'utf8'));
  await applyPostgresMigrations(full, managementAppRuntimeMigrations);
  await installDesignerPurchaseVersionCandidate(full);
  await installDesignerDeliveryJobsCandidate(full);
  await installDesignerOrderDeliveriesCandidate(full);
  await installDesignerOrderIntentsCandidate(full);
  // Intentionally minimal synthetic row fixture. The full schema above separately
  // validates actual production names/types. These rows do not claim valid orders.
  await thin.query(`create schema saved_work;
    create table public.ai_design_confirmations(id uuid,user_id uuid,generation_id uuid,confirmed_at timestamptz);
    create table public.ai_confirmed_design_sources(generation_id uuid,user_id uuid,project_id uuid,asset_sha256 text);
    create table public.ai_designer_generations(id uuid,user_id uuid,session_id uuid,snapshot jsonb);
    create table public.ai_generation_jobs(id uuid,user_id uuid,project_id uuid,status text,storage_path text,image_url text);
    create table public.ai_agent_app_tasks(generation_id uuid,user_id uuid,project_id uuid,agent text);
    create table public.ai_private_results(generation_id uuid,user_id uuid,state text,sha256 text,object_key text,storage_identity text,expires_at timestamptz);
    create table saved_work.assets(generation_id uuid,user_id uuid,sha256 text,object_key text,storage_identity text);
    create table public.profiles(id uuid,account_status text);
    create table public.products(id uuid,store_id uuid,status text,customizable boolean,brand_rights_current boolean,ip_rights_current boolean,customization_schema jsonb);
    create table public.stores(id uuid,status text,qualification_expires_at timestamptz);
    create table public.product_variants(id uuid,product_id uuid,stock integer);
    create table public.addresses(user_id uuid);`);
}, { timeout: 60000 });

after(async () => {
  await full?.close();
  await thin?.close();
  if (admin) {
    try { for (const name of created) await admin.query(`drop database ${name}`); }
    finally { await admin.close(); }
  }
});

test('real 0138 ledger exactly matches the diagnostic pinned count and digest', async () => {
  const { rows } = await readonly(full, constants.LEDGER_SQL);
  assert.equal(rows.length, constants.LEDGER_COUNT);
  assert.equal(createHash('sha256').update(JSON.stringify(rows)).digest('hex'), constants.LEDGER_SHA256);
});

test('real base schema reports overlays absent without installing them', async () => {
  const before = await readonly(full, constants.CATALOG_SQL);
  assert.deepEqual(before.schemas, { saved_work: false, saved_work_purchase: false, designer_cart: false, designer_order_invalidation: false });
  assert.equal(before.tables['public.ai_design_confirmations'], true);
  assert.equal(before.tables['saved_work.assets'], false);
  assert.deepEqual(await readonly(full, constants.CATALOG_SQL), before);
});

test('real retention schema supports the exact aggregate query with no rows', async () => {
  await installSavedWorkRetentionSchema(full); // Isolated fixture setup only.
  const result = await readonly(full, sampleSql);
  assert.deepEqual(result.counts, Object.fromEntries(constants.SAMPLE_KEYS.map(key => [key, 0])));
  const catalog = await readonly(full, constants.CATALOG_SQL);
  assert.equal(catalog.schemas.saved_work, true);
  assert.equal(catalog.schemas.designer_cart, false);
});

test('the actual READ ONLY transaction refuses writes', async () => {
  await assert.rejects(full.run(async tx => {
    await tx.query('set transaction read only');
    await tx.query("delete from public.app_schema_migrations where id='0138_designer_order_intents'");
  }), { code: '25006' });
  assert.equal((await readonly(full, constants.LEDGER_SQL)).rows.length, 127);
});

async function seed() {
  await thin.query(`truncate public.ai_design_confirmations,public.ai_confirmed_design_sources,public.ai_designer_generations,
    public.ai_generation_jobs,public.ai_agent_app_tasks,public.ai_private_results,saved_work.assets,
    public.profiles,public.products,public.stores,public.product_variants,public.addresses`);
  const ids = Array.from({ length: 5 }, () => randomUUID());
  const [owner, generation, session, product, store] = ids;
  await thin.query('insert into public.profiles values($1,$2)', [owner, 'active']);
  await thin.query('insert into public.ai_design_confirmations values($1,$2,$3,now())', [randomUUID(), owner, generation]);
  await thin.query("insert into public.ai_confirmed_design_sources values($1,$2,$3,'synthetic-sha')", [generation, owner, session]);
  await thin.query('insert into public.ai_designer_generations values($1,$2,$3,$4)', [generation, owner, session, { template: { productId: product, storeId: store } }]);
  await thin.query("insert into public.ai_generation_jobs values($1,$2,$3,'completed','synthetic-key',$4)", [generation, owner, session, `/api/ai/private-results/${generation}/content`]);
  await thin.query("insert into public.ai_agent_app_tasks values($1,$2,$3,'creative')", [generation, owner, session]);
  await thin.query("insert into public.ai_private_results values($1,$2,'active','synthetic-sha','synthetic-key','synthetic-storage',now()+interval '1 day')", [generation, owner]);
  await thin.query("insert into public.stores values($1,'active',now()+interval '1 day')", [store]);
  await thin.query("insert into public.products values($1,$2,'active',true,true,true,$3)", [product, store, { commerce_rules: {} }]);
  await thin.query('insert into public.addresses values($1)', [owner]);
  return { owner, generation, product };
}

test('synthetic relational fixture returns aggregates only; rule object is not price validation', async () => {
  await seed();
  const result = await readonly(thin, sampleSql);
  assert.deepEqual(result.counts, Object.fromEntries(constants.SAMPLE_KEYS.map(key => [key, 1])));
  assert.deepEqual(Object.keys(result).sort(), ['counts', 'readOnly']);
});

test('a local template does not become a merchant product', async () => {
  await seed();
  await thin.query("update public.ai_designer_generations set snapshot='{\"template\":{\"productId\":null,\"storeId\":null}}'");
  const result = (await readonly(thin, sampleSql)).counts;
  assert.equal(result.matchingPrivateAsset, 1);
  assert.equal(result.merchantReference, 0);
  assert.equal(result.currentMerchantBasics, 0);
});

test('expiry can match retained evidence while explicit revocation still wins', async () => {
  const { generation, owner } = await seed();
  await thin.query("update public.ai_private_results set expires_at=now()-interval '1 day'");
  assert.equal((await readonly(thin, sampleSql)).counts.matchingPrivateAsset, 0);
  await thin.query("insert into saved_work.assets values($1,$2,'synthetic-sha','synthetic-key','synthetic-storage')", [generation, owner]);
  assert.equal((await readonly(thin, sampleSql)).counts.matchingPrivateAsset, 1);
  await thin.query("update public.ai_private_results set state='revoked'");
  assert.equal((await readonly(thin, sampleSql)).counts.matchingPrivateAsset, 0);
});

test('a retained record with wrong owner or object identity does not rescue expiry', async () => {
  const { generation, owner } = await seed();
  await thin.query("update public.ai_private_results set expires_at=now()-interval '1 day'");
  await thin.query("insert into saved_work.assets values($1,$2,'synthetic-sha','wrong-key','synthetic-storage')", [generation, owner]);
  assert.equal((await readonly(thin, sampleSql)).counts.matchingPrivateAsset, 0);
  await thin.query("update saved_work.assets set object_key='synthetic-key',user_id=$1", [randomUUID()]);
  assert.equal((await readonly(thin, sampleSql)).counts.matchingPrivateAsset, 0);
});

test('zero-stock variants, expired store and missing address are reported separately', async () => {
  const { product } = await seed();
  await thin.query('insert into public.product_variants values($1,$2,0)', [randomUUID(), product]);
  await thin.query('delete from public.addresses');
  let counts = (await readonly(thin, sampleSql)).counts;
  assert.equal(counts.stockPresent, 0);
  assert.equal(counts.currentMerchantBasics, 1);
  assert.equal(counts.ownerHasAddress, 0);
  await thin.query("update public.stores set qualification_expires_at=now()-interval '1 day'");
  counts = (await readonly(thin, sampleSql)).counts;
  assert.equal(counts.currentMerchantBasics, 0);
  assert.equal(counts.matchingPrivateAsset, 1);
});

test('the most recent 200 confirmations cap the aggregate sample', async () => {
  const { generation, owner } = await seed();
  await thin.query('insert into public.ai_design_confirmations select gen_random_uuid(),$1::uuid,$2::uuid,now() from generate_series(1,250)', [owner, generation]);
  assert.equal((await readonly(thin, sampleSql)).counts.sampledConfirmations, 200);
  assert.equal((await readonly(thin, sampleSql)).counts.matchingPrivateAsset, 200);
});
