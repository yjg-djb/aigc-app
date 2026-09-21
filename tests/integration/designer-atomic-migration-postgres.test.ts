// @vitest-environment node
import { randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { beforeAll, afterAll, describe, it, expect } from 'vitest';
import type { Database } from '../../server/core/database.ts';
import { createPostgresDatabase } from '../../server/storage/postgres/database.ts';
import { applyPostgresMigrations } from '../../server/storage/postgres/migrations.ts';
import { managementAppRuntimeMigrations } from '../../server/candidates/agent-app-migrations.ts';
import { migrateDesignerAtomically } from '../../ops/designer-orders/atomic-migration.ts';
const url = process.env.DESIGNER_TEST_DATABASE_URL;
if (url !== undefined && url !== 'postgresql://agent_app_test:synthetic_only@127.0.0.1:56437/agent_app') throw Error('ISOLATED_DESIGNER_DATABASE_REQUIRED');
describe.skipIf(!url).sequential('one-transaction designer maintenance migration', () => {
  let admin: Database, db: Database;
  const name = `purchase_atomic_${randomUUID().replaceAll('-', '')}`;
  beforeAll(async () => {
    admin = createPostgresDatabase({ connectionString: url! }); await admin.query(`create database ${name}`);
    const address = new URL(url!); address.pathname = '/' + name; db = createPostgresDatabase({ connectionString: address.toString() });
    await db.query(await readFile('ido-ai-engine/backend/migrations/0003_durable_creative_tasks.sql', 'utf8'));
    await applyPostgresMigrations(db, managementAppRuntimeMigrations);
  }, 60000);
  afterAll(async () => { await db?.close(); if (admin) { await admin.query(`drop database if exists ${name}`); await admin.close(); } });
  const snapshot = async () => ({ ledger: (await db.query('select * from app_schema_migrations order by id')).rows,
    tables: (await db.query("select tablename from pg_tables where schemaname='public' order by tablename")).rows });
  it('rehearses all four steps and rolls back DDL and complete ledger', async () => {
    const before = await snapshot(); expect(await migrateDesignerAtomically(db, 'rehearse')).toMatchObject({ status: 'rolled_back' });
    expect(await snapshot()).toEqual(before);
  });
  it.each(['0135_designer_purchase_versions','0136_designer_delivery_jobs','0137_designer_order_deliveries','0138_designer_order_intents'])('rolls back every earlier step if ledger write fails at %s', async id => {
    const before = await snapshot(); let injected = false;
    const failing: Database = { ...db, run: work => db.run(tx => work({ query: (sql, values) => {
      if (/insert into app_schema_migrations/iu.test(sql) && values?.[0] === id) { injected = true; throw Error('SYNTHETIC_MIGRATION_FAILURE'); }
      return tx.query(sql, values);
    } })) };
    await expect(migrateDesignerAtomically(failing, 'apply')).rejects.toThrow('SYNTHETIC_MIGRATION_FAILURE');
    expect(injected).toBe(true); expect(await snapshot()).toEqual(before);
  });
  it('rejects mismatched historical checksum without repairing it', async () => {
    const first = (await db.query<{id:string;checksum:string}>('select id,checksum from app_schema_migrations order by id limit 1')).rows[0]!;
    await db.query('update app_schema_migrations set checksum=$1 where id=$2', ['0'.repeat(64), first.id]);
    try { const before = await snapshot(); await expect(migrateDesignerAtomically(db, 'apply')).rejects.toThrow('DESIGNER_EXACT_BASELINE_REQUIRED'); expect(await snapshot()).toEqual(before); }
    finally { await db.query('update app_schema_migrations set checksum=$1 where id=$2', [first.checksum, first.id]); }
  });
  it('recovers a lost commit acknowledgement by checking exact target and replays without changes', async () => {
    let committedSteps = 0;
    const uncertain: Database = { ...db, run: async work => {
      const result = await db.run(work);
      committedSteps = (await db.query("select id from app_schema_migrations where id>'0123_management_account_domains'")).rows.length;
      expect(result).toMatchObject({ status: 'applied' });
      throw Error('SYNTHETIC_COMMIT_ACK_LOST');
    } };
    await expect(migrateDesignerAtomically(uncertain, 'apply')).rejects.toThrow('SYNTHETIC_COMMIT_ACK_LOST');
    expect(committedSteps).toBe(4);
    const before = await snapshot(); expect(await migrateDesignerAtomically(db, 'apply')).toEqual({ status: 'already_applied', schema: '0138_designer_order_intents', applied: [] });
    expect(await snapshot()).toEqual(before);
    await expect(migrateDesignerAtomically(db, 'rehearse')).rejects.toThrow('DESIGNER_REHEARSAL_BASELINE_REQUIRED');
  });
});
