import { createHash } from 'node:crypto';
import type { Database } from '../../server/core/database.ts';
import { managementAppRuntimeMigrations } from '../../server/candidates/agent-app-migrations.ts';
import { designerOrderIntentsMigrations } from '../../server/candidates/designer-order-intents-migrations.ts';
import { readPostgresSchemaGate } from '../../server/storage/postgres/runtime-schema-gate.ts';
import { migrateDesignerAtomically } from './atomic-migration.ts';

export interface MigrationPlan { executionId: string; databaseIdentity: string; deliverySha256: string; image: string; backupSha256: string; }
export interface MigrationJournal { planSha256: string; stage: 'migration-intent' | 'migration-complete'; }
export interface MaintenanceEvidence {
  planSha256: string; leaseHeld: boolean; windowValid: boolean; admissionClosed: boolean; allWritersStopped: boolean;
  databaseIdentity: string; backupSha256: string; backupAfterStop: boolean; backupRestoreVerified: boolean;
}
/** Host adapter must hold one exclusive lease throughout work, and durably CAS journal before returning.
 * No adapter defaults: this module neither discovers credentials nor stops/restarts live services. */
export interface MigrationHost {
  withExclusiveLease<T>(work: () => Promise<T>): Promise<T>;
  inspect(): Promise<MaintenanceEvidence>;
  readJournal(): Promise<MigrationJournal | null>;
  compareAndSetJournal(before: MigrationJournal | null, after: MigrationJournal): Promise<void>;
}
export function designerMigrationPlanSha(plan: MigrationPlan): string {
  if (!/^[a-f0-9]{32}$/u.test(plan.executionId) || !/^[a-f0-9]{64}$/u.test(plan.databaseIdentity)
    || !/^[a-f0-9]{64}$/u.test(plan.deliverySha256) || !/^sha256:[a-f0-9]{64}$/u.test(plan.image)
    || !/^[a-f0-9]{64}$/u.test(plan.backupSha256)) throw Error('DESIGNER_MAINTENANCE_PLAN_INVALID');
  return createHash('sha256').update(JSON.stringify([plan.executionId, plan.databaseIdentity, plan.deliverySha256, plan.image, plan.backupSha256])).digest('hex');
}

export async function runDesignerMaintenanceMigration(database: Database, plan: MigrationPlan, host: MigrationHost) {
  const captured = Object.freeze({ ...plan }), planSha256 = designerMigrationPlanSha(captured);
  return host.withExclusiveLease(async () => {
    const guard = async () => {
      const evidence = await host.inspect();
      if (evidence.planSha256 !== planSha256 || evidence.databaseIdentity !== captured.databaseIdentity
        || evidence.backupSha256 !== captured.backupSha256
        || [evidence.leaseHeld, evidence.windowValid, evidence.admissionClosed, evidence.allWritersStopped,
          evidence.backupAfterStop, evidence.backupRestoreVerified].some(value => value !== true)) throw Error('DESIGNER_MAINTENANCE_EVIDENCE_REQUIRED');
    };
    await guard();
    let journal = await host.readJournal();
    if (journal && (journal.planSha256 !== planSha256 || !['migration-intent', 'migration-complete'].includes(journal.stage))) throw Error('DESIGNER_MAINTENANCE_JOURNAL_CONFLICT');
    const target = async () => (await readPostgresSchemaGate(database, designerOrderIntentsMigrations, '0138_designer_order_intents')).compatible;
    if (journal?.stage === 'migration-complete') {
      if (!await target()) throw Error('DESIGNER_COMPLETED_SCHEMA_MISMATCH');
      await guard(); return { status: 'migration-complete' as const, recovered: true, admissionOpened: false };
    }
    if (!journal) {
      if (!(await readPostgresSchemaGate(database, managementAppRuntimeMigrations, '0123_management_account_domains')).compatible) throw Error('DESIGNER_MAINTENANCE_BASELINE_REQUIRED');
      await guard();
      const intent: MigrationJournal = { planSha256, stage: 'migration-intent' };
      await host.compareAndSetJournal(null, intent); journal = intent;
    }
    await guard();
    // On errors, retain intent. Never infer rollback from a missing commit reply.
    const result = await migrateDesignerAtomically(database, 'apply', guard);
    await guard();
    if (!await target()) throw Error('DESIGNER_MAINTENANCE_TARGET_REQUIRED');
    await host.compareAndSetJournal(journal, { planSha256, stage: 'migration-complete' });
    return { status: 'migration-complete' as const, recovered: result.status === 'already_applied', admissionOpened: false };
  });
}
