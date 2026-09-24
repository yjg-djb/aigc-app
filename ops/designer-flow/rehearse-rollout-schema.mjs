/** Local-only PostgreSQL rehearsal, including real psql \gset handling. */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { createPostgresDatabase } from '../../server/storage/postgres/database.ts';
import { applyPostgresMigrations } from '../../server/storage/postgres/migrations.ts';
import { designerAppRuntimeMigrations } from '../../server/candidates/agent-app-migrations.ts';
import { verifyDesignerGenerationSchema } from '../../server/storage/postgres/designer-generation-schema.ts';
const container = 'ido-designer-flow-20260924';
const expectedId = '3f94999a306bead6bc2e0180e998c96f97a5b8e572f4385ecd1a0be590943067';
const inspect = spawnSync('docker', ['inspect', container], { encoding: 'utf8' });
assert.equal(inspect.status, 0);
const target = JSON.parse(inspect.stdout)[0];
assert.equal(target.Id, expectedId);
assert.equal(target.Config.Labels['ido.task'], 'designer-flow-20260924');
assert.equal(target.State.Running, true);
const name = 'ido_mobile_candidate_34bcd68236c945dcaa6c181b1d505867';
const url = 'postgresql://agent_app_test:synthetic_only@127.0.0.1:56437/agent_app';
const admin = createPostgresDatabase({ connectionString: url });
let created = false, database;
try {
  await admin.query(`create database ${name}`); created = true;
  const connection = new URL(url); connection.pathname = `/${name}`;
  database = createPostgresDatabase({ connectionString: connection.toString() });
  await applyPostgresMigrations(database, designerAppRuntimeMigrations);
  const before = (await database.query('select id,checksum from app_schema_migrations order by id')).rows;
  const sql = readFileSync(process.argv[2]);
  const apply = () => spawnSync('docker', ['exec', '-i', container, 'psql', '-X', '-qAt',
    '-v', 'ON_ERROR_STOP=1', '-U', 'agent_app_test', '-d', name], { input: sql, encoding: 'utf8' });
  const first = apply();
  assert.equal(first.status, 0, first.stderr);
  assert.equal(first.stdout.trim(), 'designer-generation-installed');
  await verifyDesignerGenerationSchema(database);
  assert.deepEqual((await database.query('select id,checksum from app_schema_migrations order by id')).rows, before);
  const second = apply();
  assert.notEqual(second.status, 0);
  await verifyDesignerGenerationSchema(database);
  const dump = spawnSync('docker', ['exec', container, 'pg_dump', '-U', 'agent_app_test', '-d', name, '-Fc'],
    { maxBuffer: 32 * 1024 * 1024 });
  assert.equal(dump.status, 0);
  const checked = spawnSync('docker', ['exec', '-i', container, 'pg_restore', '--list'],
    { input: dump.stdout, encoding: 'utf8', maxBuffer: 32 * 1024 * 1024 });
  assert.equal(checked.status, 0);
  assert.match(checked.stdout, /designer_generation/);
  console.log(JSON.stringify({ status: 'local-schema-rollout-rehearsed', installVerified: true,
    duplicateRefused: true, historicalMigrationsUnchanged: true, backupCatalogValidated: true,
    liveDatabaseAccessed: false, paidCalls: 0 }));
} finally {
  await database?.close();
  if (created) await admin.query(`drop database ${name}`);
  await admin.close();
}
