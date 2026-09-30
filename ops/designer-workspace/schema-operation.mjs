/** Explicit schema maintenance only. Never run by startup or image verification. */
import { parseArgs } from 'node:util';
import { createPostgresDatabase } from '../../server/storage/postgres/database.ts';
import { designerWorkspaceChecksum, installDesignerWorkspaceSchema, verifyDesignerWorkspaceSchema }
  from '../../server/storage/postgres/designer-workspace-schema.ts';

let database;
try {
  const { values } = parseArgs({ options: {
    operation: { type: 'string', default: 'check' },
    'database-name': { type: 'string' }, 'expected-checksum': { type: 'string' }, apply: { type: 'boolean', default: false },
  }, allowPositionals: false, strict: true });
  if (!['check', 'install'].includes(values.operation) || !values['database-name']
      || values['expected-checksum'] !== designerWorkspaceChecksum
      || (values.operation === 'install') !== values.apply || !process.env.DATABASE_URL) throw Error('ARGUMENTS_REQUIRED');
  database = createPostgresDatabase({ connectionString: process.env.DATABASE_URL,
    applicationName: 'ido-designer-workspace-explicit-schema', maxConnections: 1, connectionTimeoutMs: 5000 });
  const present = await database.run(async tx => {
    await tx.query("set transaction read only; set local statement_timeout='5s'; set local search_path=public,pg_catalog");
    const row = (await tx.query("select current_database() name,to_regnamespace('designer_workspace') is not null present")).rows[0];
    if (row?.name !== values['database-name'] || typeof row.present !== 'boolean') throw Error('DATABASE_TARGET_MISMATCH');
    if (row.present) await verifyDesignerWorkspaceSchema(tx);
    return row.present;
  });
  if (values.operation === 'install') await installDesignerWorkspaceSchema(database);
  console.log(JSON.stringify({ status: values.operation === 'install' ? 'schema-installed-verified'
    : present ? 'schema-verified' : 'schema-not-installed', schemaChecksum: designerWorkspaceChecksum,
    alreadyPresent: present, operation: values.operation, paidCalls: 0, runtimeSwitched: false,
    historicalMigrationsRewritten: false }));
} catch {
  // Driver errors can include connection strings and query parameters.
  console.error(JSON.stringify({ status: 'schema-operation-failed', code: 'DESIGNER_WORKSPACE_SCHEMA_OPERATION_REFUSED' }));
  process.exitCode = 1;
} finally {
  if (database) try { await database.close(); } catch {
    console.error(JSON.stringify({ status: 'schema-connection-close-failed' }));
    process.exitCode = 1;
  }
}
