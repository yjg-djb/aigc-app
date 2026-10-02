/** Explicit maintenance entry point. Never called by API startup. */
import { parseArgs } from 'node:util';
import { createPostgresDatabase } from '../../server/storage/postgres/database.ts';
import { installSavedWorkRetentionSchema, verifySavedWorkRetentionSchema, savedWorkReadTable, savedWorkRetentionChecksum }
  from '../../server/storage/postgres/saved-work-retention-schema.ts';

let database;
try {
  const { values } = parseArgs({ options: {
    operation: { type: 'string', default: 'check' },
    'database-name': { type: 'string' }, 'system-identifier': { type: 'string' },
    'database-oid': { type: 'string' }, 'expected-checksum': { type: 'string' },
    apply: { type: 'boolean', default: false },
  }, allowPositionals: false, strict: true });
  if (!['check', 'install'].includes(values.operation)
    || (values.operation === 'install') !== values.apply
    || values['expected-checksum'] !== savedWorkRetentionChecksum
    || !/^[a-z][a-z0-9_]{0,62}$/.test(values['database-name'] ?? '')
    || !/^[0-9]{1,20}$/.test(values['system-identifier'] ?? '')
    || !/^[0-9]{1,10}$/.test(values['database-oid'] ?? '')
    || !process.env.DATABASE_URL) throw Error('ARGUMENTS_REQUIRED');
  database = createPostgresDatabase({ connectionString: process.env.DATABASE_URL,
    applicationName: 'ido-saved-work-explicit-schema', maxConnections: 1, connectionTimeoutMs: 5000 });
  const identity = { name: values['database-name'], system: values['system-identifier'], oid: values['database-oid'] };
  const checkTarget = async tx => {
    const row = (await tx.query("select current_database() name, system_identifier::text system, (select oid::text from pg_database where datname=current_database()) oid from pg_control_system()")).rows[0];
    if (!row || Object.entries(identity).some(([key, value]) => row[key] !== value))
      throw Error('DATABASE_TARGET_MISMATCH');
  };
  const present = await database.run(async tx => {
    await tx.query("set transaction read only; set local statement_timeout='5s'; set local search_path=public,pg_catalog");
    await checkTarget(tx);
    const installed = (await savedWorkReadTable(tx)) === 'saved_work.private_results';
    if (installed) await verifySavedWorkRetentionSchema(tx);
    return installed;
  });
  if (values.operation === 'install') await database.run(async tx => {
    // Identity and DDL use the SAME connection and transaction.
    await checkTarget(tx);
    const bound = { query: (sql, params) => tx.query(sql, params), run: work => work(tx),
      health: () => database.health(), close: async () => { throw Error('CALLER_OWNS_CONNECTION'); } };
    await installSavedWorkRetentionSchema(bound);
  });
  console.log(JSON.stringify({ status: values.operation === 'install' ? 'saved-work-schema-installed'
    : present ? 'saved-work-schema-verified' : 'saved-work-schema-not-installed',
    schemaChecksum: savedWorkRetentionChecksum, alreadyPresent: present,
    historicalImagesRecovered: 0, historicalMigrationsRewritten: false, runtimeSwitched: false,
    paidCalls: 0, mobileBuilds: 0 }));
} catch {
  // Never print driver errors, connection strings, query parameters or private object paths.
  console.error(JSON.stringify({ status: 'saved-work-schema-operation-failed', code: 'SAVED_WORK_SCHEMA_OPERATION_REFUSED' }));
  process.exitCode = 1;
} finally {
  if (database) try { await database.close(); } catch {
    console.error(JSON.stringify({ status: 'saved-work-schema-close-failed' })); process.exitCode = 1;
  }
}
