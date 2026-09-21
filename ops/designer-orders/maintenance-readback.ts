import { createHash } from 'node:crypto';
import type { Database, QueryExecutor } from '../../server/core/database.ts';
import { managementAppRuntimeMigrations } from '../../server/candidates/agent-app-migrations.ts';
import { designerOrderIntentsMigrations } from '../../server/candidates/designer-order-intents-migrations.ts';
import { readPostgresSchemaGate } from '../../server/storage/postgres/runtime-schema-gate.ts';

/** Maintenance identity, not credentials or an application storage identity.
 * Caller pins it before stopping/backing up. Never adopt a newly read identity during recovery. */
export async function readDesignerMaintenanceDatabaseIdentity(database: QueryExecutor): Promise<string> {
  const result = await database.query<{ cluster: string; oid: string; database: string }>(
    `select c.system_identifier::text as cluster,d.oid::text as oid,d.datname as database
     from pg_catalog.pg_control_system() c cross join pg_catalog.pg_database d
     where d.datname = pg_catalog.current_database()`);
  const value = result.rows[0];
  if (result.rows.length !== 1 || !value || !/^[0-9]{1,20}$/u.test(value.cluster)
    || !/^[0-9]{1,10}$/u.test(value.oid) || typeof value.database !== 'string' || !value.database) {
    throw Error('DESIGNER_MAINTENANCE_DATABASE_IDENTITY_UNAVAILABLE');
  }
  return createHash('sha256').update(JSON.stringify(['ido-designer-maintenance-database-v1', value.cluster, value.oid, value.database])).digest('hex');
}

/** Fresh, read-only classification after the worker is reaped, while the host still holds its lease.
 * Waiting for the migration advisory lock prevents classifying an uncommitted migration as source.
 * Exact ledger evidence only: neither starts services nor restores data nor grants readiness. */
export async function readDesignerMaintenanceOutcome(database: Database, expectedIdentity: string) {
  if (!/^[a-f0-9]{64}$/u.test(expectedIdentity)) throw Error('DESIGNER_MAINTENANCE_DATABASE_IDENTITY_REQUIRED');
  return database.run(async tx => {
    await tx.query('set transaction read only');
    await tx.query("set local lock_timeout='5s'; set local statement_timeout='10s'; set local search_path=public,pg_catalog");
    await tx.query('select pg_advisory_xact_lock($1)', [1_908_202_608]);
    if (await readDesignerMaintenanceDatabaseIdentity(tx) !== expectedIdentity) {
      throw Error('DESIGNER_MAINTENANCE_DATABASE_IDENTITY_MISMATCH');
    }
    const target = await readPostgresSchemaGate(tx, designerOrderIntentsMigrations, '0138_designer_order_intents');
    if (target.compatible) return { state: 'target' as const, schema: '0138_designer_order_intents', databaseIdentity: expectedIdentity, admissionOpened: false };
    const source = await readPostgresSchemaGate(tx, managementAppRuntimeMigrations, '0123_management_account_domains');
    if (source.compatible) return { state: 'source' as const, schema: '0123_management_account_domains', databaseIdentity: expectedIdentity, admissionOpened: false };
    return { state: 'unknown' as const, schema: null, databaseIdentity: expectedIdentity, admissionOpened: false };
  });
}
