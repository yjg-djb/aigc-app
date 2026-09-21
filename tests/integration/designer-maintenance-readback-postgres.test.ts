// @vitest-environment node
import { randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { beforeAll, afterAll, describe, it, expect } from 'vitest';
import type { Database } from '../../server/core/database.ts';
import { createPostgresDatabase } from '../../server/storage/postgres/database.ts';
import { applyPostgresMigrations } from '../../server/storage/postgres/migrations.ts';
import { managementAppRuntimeMigrations } from '../../server/candidates/agent-app-migrations.ts';
import { migrateDesignerAtomically } from '../../ops/designer-orders/atomic-migration.ts';
import { readDesignerMaintenanceDatabaseIdentity, readDesignerMaintenanceOutcome } from '../../ops/designer-orders/maintenance-readback.ts';

const url = process.env.DESIGNER_TEST_DATABASE_URL;
if (url !== undefined && url !== 'postgresql://agent_app_test:synthetic_only@127.0.0.1:56437/agent_app') throw Error('ISOLATED_DESIGNER_DATABASE_REQUIRED');
describe.skipIf(!url).sequential('authoritative maintenance readback', () => {
  let admin: Database, db: Database, peer: Database, identity: string;
  const name = 'designer_readback_' + randomUUID().replaceAll('-', '');
  beforeAll(async () => {
    admin = createPostgresDatabase({ connectionString: url! });
    await admin.query(`create database ${name}`);
    const address = new URL(url!); address.pathname = '/' + name;
    db = createPostgresDatabase({ connectionString: address.toString() });
    peer = createPostgresDatabase({ connectionString: address.toString() });
    await db.query(await readFile('ido-ai-engine/backend/migrations/0003_durable_creative_tasks.sql', 'utf8'));
    await applyPostgresMigrations(db, managementAppRuntimeMigrations);
    identity = await readDesignerMaintenanceDatabaseIdentity(db);
  }, 60_000);
  afterAll(async () => {
    await peer?.close(); await db?.close();
    if (admin) { await admin.query(`drop database if exists ${name}`); await admin.close(); }
  });
  const ledger = async () => (await db.query('select * from app_schema_migrations order by id')).rows;
  it('classifies the exact source using a read-only transaction without changing the ledger', async () => {
    const before = await ledger(); let checked = false;
    const observed: Database = { ...db, run: work => db.run(tx => work({ query: async (sql, parameters) => {
      if (sql.includes('pg_control_system')) {
        expect((await tx.query<{ value: string }>("select current_setting('transaction_read_only') as value")).rows[0]?.value).toBe('on');
        checked = true;
      }
      return tx.query(sql, parameters);
    } })) };
    expect(await readDesignerMaintenanceOutcome(observed, identity)).toMatchObject({ state: 'source', admissionOpened: false });
    expect(checked).toBe(true); expect(await ledger()).toEqual(before);
  });
  it('rejects the same cluster with a different database and a changed identity', async () => {
    expect(await readDesignerMaintenanceDatabaseIdentity(admin)).not.toBe(identity);
    await expect(readDesignerMaintenanceOutcome(admin, identity)).rejects.toThrow('IDENTITY_MISMATCH');
    await expect(readDesignerMaintenanceOutcome(db, 'f'.repeat(64))).rejects.toThrow('IDENTITY_MISMATCH');
  });
  it('does not report source while another migration transaction holds the lock', async () => {
    let release!: () => void, locked!: () => void;
    const ready = new Promise<void>(resolve => { locked = resolve; });
    const hold = new Promise<void>(resolve => { release = resolve; });
    const owner = peer.run(async tx => { await tx.query('select pg_advisory_xact_lock($1)', [1_908_202_608]); locked(); await hold; });
    try {
      await ready;
      await expect(readDesignerMaintenanceOutcome(db, identity)).rejects.toThrow();
    } finally { release(); await owner; }
    expect(await readDesignerMaintenanceOutcome(db, identity)).toMatchObject({ state: 'source' });
  }, 15_000);
  it('reads committed target after a lost migration reply with unchanged ledger on repeat reads', async () => {
    const uncertain: Database = { ...db, run: async work => { await db.run(work); throw Error('SYNTHETIC_COMMIT_REPLY_LOST'); } };
    await expect(migrateDesignerAtomically(uncertain, 'apply')).rejects.toThrow('COMMIT_REPLY_LOST');
    const before = await ledger(); expect(before).toHaveLength(127);
    expect(await readDesignerMaintenanceOutcome(db, identity)).toMatchObject({ state: 'target', admissionOpened: false });
    expect(await readDesignerMaintenanceOutcome(db, identity)).toMatchObject({ state: 'target' });
    expect(await ledger()).toEqual(before);
  });
  it('returns unknown for a corrupted checksum, never source or target', async () => {
    await db.query("update app_schema_migrations set checksum=$1 where id='0138_designer_order_intents'", ['0'.repeat(64)]);
    expect(await readDesignerMaintenanceOutcome(db, identity)).toMatchObject({ state: 'unknown', schema: null, admissionOpened: false });
  });
});
