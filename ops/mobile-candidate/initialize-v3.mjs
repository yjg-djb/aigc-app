import { readCandidatePasswordFrame } from '/candidate-secret-input.ts';
let database;
try {
  const password = await readCandidatePasswordFrame(process.stdin);
  process.stdin.destroy();
  const name = process.env.CANDIDATE_DATABASE_NAME;
  if (!/^ido_mobile_candidate_[a-f0-9]{32}$/.test(name ?? '')) throw Error('A4_DATABASE_INVALID');
  const { createPostgresDatabase } = await import('/app/server/storage/postgres/database.ts');
  const { applyPostgresMigrations } = await import('/app/server/storage/postgres/migrations.ts');
  const { privateOperationsRuntimeMigrations: migrations } = await import('/app/server/candidates/private-operations-runtime.ts');
  const { seedLegacyPrivateOwnershipForRuntimeRehearsal } = await import('/app/tests/fixtures/private-operations-runtime-seed.ts');
  if (migrations.at(-1).id !== '0102_ai_private_storage_identity_candidate') throw Error('A4_MIGRATIONS_INVALID');
  database = createPostgresDatabase({ connectionString: `postgresql://postgres:${password}@app-db:5432/${name}` });
  if ((await database.query('select current_database() name')).rows[0]?.name !== name) throw Error('A4_DATABASE_INVALID');
  const tables = await database.query("select tablename from pg_tables where schemaname='public'");
  if (tables.rows.length !== 0) throw Error('A4_INITIALIZATION_REQUIRES_EMPTY_DATABASE');
  await applyPostgresMigrations(database, migrations.slice(0, -1));
  const ids = await seedLegacyPrivateOwnershipForRuntimeRehearsal(database, 26);
  if (ids.length !== 26) throw Error('A4_SEED_COUNT_INVALID');
  await applyPostgresMigrations(database, migrations);
  console.log(JSON.stringify({ status: 'initialized', schema: migrations.at(-1).id, syntheticLegacyRows: ids.length }));
} catch {
  process.stdin.destroy(); process.stderr.write('A4_INITIALIZATION_FAILED\n'); process.exitCode = 64;
} finally {
  await database?.close();
}
