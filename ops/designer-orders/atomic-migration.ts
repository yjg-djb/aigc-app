import type { Database } from '../../server/core/database.ts';
import { readPostgresSchemaGate } from '../../server/storage/postgres/runtime-schema-gate.ts';
import { managementAppRuntimeMigrations } from '../../server/candidates/agent-app-migrations.ts';
import { installDesignerPurchaseVersionCandidate } from '../../server/candidates/designer-purchase-version-migrations.ts';
import { installDesignerDeliveryJobsCandidate } from '../../server/candidates/designer-delivery-jobs-migrations.ts';
import { installDesignerOrderDeliveriesCandidate } from '../../server/candidates/designer-order-deliveries-migrations.ts';
import { installDesignerOrderIntentsCandidate, designerOrderIntentsMigrations } from '../../server/candidates/designer-order-intents-migrations.ts';

/** Transactional core only. Caller owns writer exclusion, fresh backup, lease and commit-uncertainty recovery. */
export async function migrateDesignerAtomically(database: Database, mode: 'rehearse' | 'apply', beforeCommit?: () => Promise<void>) {
  if (mode !== 'rehearse' && mode !== 'apply') throw Error('DESIGNER_MIGRATION_MODE_REQUIRED');
  const source = '0123_management_account_domains', target = '0138_designer_order_intents';
  const expected = designerOrderIntentsMigrations.slice(managementAppRuntimeMigrations.length).map(step => step.id);
  if (managementAppRuntimeMigrations.length !== 123 || expected.length !== 4) throw Error('DESIGNER_MIGRATION_PLAN_CHANGED');
  const rolledBack = Error('DESIGNER_REHEARSAL_ROLLBACK');
  try {
    return await database.run(async tx => {
      await tx.query("set local lock_timeout='5s'; set local statement_timeout='30s'; set local search_path=public,pg_catalog");
      await tx.query('select pg_advisory_xact_lock($1)', [1_908_202_608]);
      if ((await readPostgresSchemaGate(tx, designerOrderIntentsMigrations, target)).compatible) {
        if (mode === 'rehearse') throw Error('DESIGNER_REHEARSAL_BASELINE_REQUIRED');
        await beforeCommit?.();
        return { status: 'already_applied' as const, schema: target, applied: [] as string[] };
      }
      if (!(await readPostgresSchemaGate(tx, managementAppRuntimeMigrations, source)).compatible) throw Error('DESIGNER_EXACT_BASELINE_REQUIRED');
      // Every nested installer is bound to this one transaction, not database.run.
      const bound: Database = { query: (sql, values) => tx.query(sql, values), run: work => work(tx),
        health: () => database.health(), close: async () => { throw Error('CALLER_OWNS_DATABASE'); } };
      const applied: string[] = [];
      for (const install of [installDesignerPurchaseVersionCandidate, installDesignerDeliveryJobsCandidate,
        installDesignerOrderDeliveriesCandidate, installDesignerOrderIntentsCandidate]) applied.push(...(await install(bound)).applied);
      if (JSON.stringify(applied) !== JSON.stringify(expected)
        || !(await readPostgresSchemaGate(tx, designerOrderIntentsMigrations, target)).compatible) throw Error('DESIGNER_MIGRATION_FINAL_INVALID');
      if (mode === 'rehearse') throw rolledBack;
      await beforeCommit?.();
      return { status: 'applied' as const, schema: target, applied };
    });
  } catch (error) {
    if (error !== rolledBack) throw error;
    if (!(await readPostgresSchemaGate(database, managementAppRuntimeMigrations, source)).compatible) throw Error('DESIGNER_REHEARSAL_ROLLBACK_UNCONFIRMED', { cause: error });
    return { status: 'rolled_back' as const, schema: source, applied: [] as string[] };
  }
}
