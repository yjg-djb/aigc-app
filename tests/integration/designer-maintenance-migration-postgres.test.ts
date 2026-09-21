// @vitest-environment node
import { randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { beforeAll, afterAll, describe, it, expect } from 'vitest';
import type { Database } from '../../server/core/database.ts';
import { createPostgresDatabase } from '../../server/storage/postgres/database.ts';
import { applyPostgresMigrations } from '../../server/storage/postgres/migrations.ts';
import { managementAppRuntimeMigrations } from '../../server/candidates/agent-app-migrations.ts';
import { runDesignerMaintenanceMigration, designerMigrationPlanSha, type MigrationHost, type MigrationJournal, type MaintenanceEvidence } from '../../ops/designer-orders/maintenance-migration.ts';
const url = process.env.DESIGNER_TEST_DATABASE_URL;
if (url !== undefined && url !== 'postgresql://agent_app_test:synthetic_only@127.0.0.1:56437/agent_app') throw Error('ISOLATED_DESIGNER_DATABASE_REQUIRED');
describe.skipIf(!url).sequential('maintenance evidence and migration recovery', () => {
  let admin: Database, db: Database;
  const name = `purchase_maintenance_${randomUUID().replaceAll('-', '')}`;
  const plan = { executionId: 'a'.repeat(32), databaseIdentity: 'b'.repeat(64), deliverySha256: 'c'.repeat(64), image: 'sha256:' + 'd'.repeat(64), backupSha256: 'e'.repeat(64) };
  const planSha256 = designerMigrationPlanSha(plan);
  let journal: MigrationJournal | null = null, held = false, writes = 0;
  const evidence = (): MaintenanceEvidence => ({ planSha256, leaseHeld: held, windowValid: true, admissionClosed: true,
    allWritersStopped: true, databaseIdentity: plan.databaseIdentity, backupSha256: plan.backupSha256, backupAfterStop: true, backupRestoreVerified: true });
  const host: MigrationHost = {
    withExclusiveLease: async work => { if (held) throw Error('SYNTHETIC_LEASE_BUSY'); held = true; try { return await work(); } finally { held = false; } },
    inspect: async () => evidence(), readJournal: async () => journal,
    compareAndSetJournal: async (before, after) => { expect(held).toBe(true); expect(journal).toEqual(before); journal = after; writes++; },
  };
  beforeAll(async () => {
    admin = createPostgresDatabase({ connectionString: url! }); await admin.query(`create database ${name}`);
    const address = new URL(url!); address.pathname = '/' + name; db = createPostgresDatabase({ connectionString: address.toString() });
    await db.query(await readFile('ido-ai-engine/backend/migrations/0003_durable_creative_tasks.sql', 'utf8'));
    await applyPostgresMigrations(db, managementAppRuntimeMigrations);
  }, 60000);
  afterAll(async () => { await db?.close(); if (admin) { await admin.query(`drop database if exists ${name}`); await admin.close(); } });
  const ledger = async () => (await db.query('select * from app_schema_migrations order by id')).rows;
  it.each(['leaseHeld', 'windowValid', 'admissionClosed', 'allWritersStopped', 'backupAfterStop', 'backupRestoreVerified'] as const)('refuses missing %s before intent or migration', async key => {
    const before = await ledger();
    await expect(runDesignerMaintenanceMigration(db, plan, { ...host, inspect: async () => ({ ...evidence(), [key]: false }) })).rejects.toThrow('DESIGNER_MAINTENANCE_EVIDENCE_REQUIRED');
    expect(await ledger()).toEqual(before); expect(journal).toBeNull(); expect(writes).toBe(0); expect(held).toBe(false);
  });
  it.each(['planSha256', 'databaseIdentity', 'backupSha256'] as const)('rejects changed %s', async key => {
    await expect(runDesignerMaintenanceMigration(db, plan, { ...host, inspect: async () => ({ ...evidence(), [key]: 'f'.repeat(64) }) })).rejects.toThrow('DESIGNER_MAINTENANCE_EVIDENCE_REQUIRED');
    expect(journal).toBeNull(); expect(writes).toBe(0);
  });
  it('does not migrate if durable intent write fails', async () => {
    const before = await ledger();
    await expect(runDesignerMaintenanceMigration(db, plan, { ...host, compareAndSetJournal: async () => { throw Error('SYNTHETIC_DISK_FAILURE'); } })).rejects.toThrow('SYNTHETIC_DISK_FAILURE');
    expect(await ledger()).toEqual(before); expect(journal).toBeNull();
  });
  it('rechecks stopped writers after intent and refuses migration if they resume', async () => {
    const before = await ledger(); let checks = 0;
    await expect(runDesignerMaintenanceMigration(db, plan, { ...host, inspect: async () => ({ ...evidence(), allWritersStopped: ++checks < 3 }) })).rejects.toThrow('DESIGNER_MAINTENANCE_EVIDENCE_REQUIRED');
    expect(await ledger()).toEqual(before); expect(journal).toEqual({ planSha256, stage: 'migration-intent' });
  });
  it('rolls back completed DDL if the maintenance window expires before commit', async () => {
    const before = await ledger(); let checks = 0;
    await expect(runDesignerMaintenanceMigration(db, plan, { ...host, inspect: async () => ({ ...evidence(), windowValid: ++checks < 3 }) })).rejects.toThrow('DESIGNER_MAINTENANCE_EVIDENCE_REQUIRED');
    expect(await ledger()).toEqual(before); expect(journal).toEqual({ planSha256, stage: 'migration-intent' });
    expect((await db.query("select to_regclass('public.designer_order_intents') as relation")).rows[0]?.relation).toBeNull();
  });
  it('recovers committed migration after completion journal failure without rewriting the ledger', async () => {
    await expect(runDesignerMaintenanceMigration(db, plan, { ...host, compareAndSetJournal: async () => { throw Error('SYNTHETIC_COMPLETION_FAILURE'); } })).rejects.toThrow('SYNTHETIC_COMPLETION_FAILURE');
    const committed = await ledger(); expect(committed).toHaveLength(127); expect(journal).toEqual({ planSha256, stage: 'migration-intent' });
    expect(await runDesignerMaintenanceMigration(db, plan, host)).toEqual({ status: 'migration-complete', recovered: true, admissionOpened: false });
    expect(await ledger()).toEqual(committed);
    expect(await runDesignerMaintenanceMigration(db, plan, host)).toMatchObject({ recovered: true, admissionOpened: false });
    expect(await ledger()).toEqual(committed);
  });
  it('does not accept another backup as recovery authority or invent intent for an already upgraded database', async () => {
    await expect(runDesignerMaintenanceMigration(db, { ...plan, backupSha256: 'f'.repeat(64) }, host)).rejects.toThrow('DESIGNER_MAINTENANCE_EVIDENCE_REQUIRED');
    await expect(runDesignerMaintenanceMigration(db, plan, { ...host, readJournal: async () => null })).rejects.toThrow('DESIGNER_MAINTENANCE_BASELINE_REQUIRED');
  });
});
