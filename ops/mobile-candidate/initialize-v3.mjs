import { readCandidatePasswordFrame } from '/candidate-secret-input.ts';
let database;
let stage = 'secret';
try {
  const password = await readCandidatePasswordFrame(process.stdin);
  process.stdin.destroy();
  const name = process.env.CANDIDATE_DATABASE_NAME;
  if (!/^ido_mobile_candidate_[a-f0-9]{32}$/.test(name ?? '')) throw Error('A4_DATABASE_INVALID');
  stage = 'imports';
  const { createPostgresDatabase } = await import('/app/server/storage/postgres/database.ts');
  const { applyPostgresMigrations } = await import('/app/server/storage/postgres/migrations.ts');
  const { privateOperationsRuntimeMigrations: migrations } = await import('/app/server/candidates/private-operations-runtime.ts');
  const { seedLegacyPrivateOwnershipForRuntimeRehearsal, seedPrivateOperationsReviewForRuntimeRehearsal } = await import('/app/tests/fixtures/private-operations-runtime-seed.ts');
  const scope = process.env.CANDIDATE_PRIVATE_OPERATIONS_SCOPE;
  if (!/^[a-f0-9]{64}$/.test(scope ?? '') || typeof seedPrivateOperationsReviewForRuntimeRehearsal !== 'function') throw Error('A4_REVIEW_FIXTURE_INVALID');
  if (migrations.at(-1).id !== '0102_ai_private_storage_identity_candidate') throw Error('A4_MIGRATIONS_INVALID');
  database = createPostgresDatabase({ connectionString: `postgresql://postgres:${password}@app-db:5432/${name}` });
  stage = 'empty-database';
  if ((await database.query('select current_database() name')).rows[0]?.name !== name) throw Error('A4_DATABASE_INVALID');
  const tables = await database.query("select tablename from pg_tables where schemaname='public'");
  if (tables.rows.length !== 0) throw Error('A4_INITIALIZATION_REQUIRES_EMPTY_DATABASE');
  stage = 'migrate-101'; await applyPostgresMigrations(database, migrations.slice(0, -1));
  stage = 'legacy-seed';
  const ids = await seedLegacyPrivateOwnershipForRuntimeRehearsal(database, 26);
  if (ids.length !== 26) throw Error('A4_SEED_COUNT_INVALID');
  stage = 'migrate-102'; await applyPostgresMigrations(database, migrations);
  stage = 'review-seed';
  const sample = await seedPrivateOperationsReviewForRuntimeRehearsal(database, scope);
  if (sample.synthetic !== true || sample.submissionScope !== scope) throw Error('A4_REVIEW_FIXTURE_INVALID');
  console.log(JSON.stringify({ status: 'initialized', schema: migrations.at(-1).id, syntheticLegacyRows: ids.length, syntheticReviewSample: true }));
} catch (error) {
  const code = /^[A-Z0-9_]{2,64}$/.test(error?.code ?? '') ? error.code :
    /^(?:A4|PRIVATE_OPERATIONS|ERR)_[A-Z0-9_]{1,120}$/.test(error?.message ?? '') ? error.message : 'UNCLASSIFIED';
  process.stdin.destroy(); console.log(JSON.stringify({ event: 'a4-initialization-failed', stage, code })); process.exitCode = 64;
} finally {
  await database?.close();
}
