/** Explicit maintenance only. No provider call, service restart or implicit runtime enablement. */
import { parseArgs } from 'node:util';
import { createHash } from 'node:crypto';
import { open, lstat } from 'node:fs/promises';
import { constants } from 'node:fs';
import { resolve, dirname } from 'node:path';
import { createPostgresDatabase } from '../../server/storage/postgres/database.ts';
import { installOutputReviewSchema, verifyOutputReviewSchema, outputReviewChecksum } from '../../server/storage/postgres/agent-output-review-schema.ts';
import { createPostgresOutputReviewRepository } from '../../server/storage/postgres/agent-output-review-repository.ts';

let database;
let stage = 'arguments';
const allowedCodes = new Set(['ARGUMENTS_REQUIRED', 'EXPECTED_SCHEMA_CHECKSUM_MISMATCH', 'EVIDENCE_REQUIRED',
  'EVIDENCE_PATH_REQUIRED', 'EVIDENCE_FILE_REQUIRED', 'EVIDENCE_CHANGED', 'EVIDENCE_DIGEST_MISMATCH', 'EVIDENCE_FORMAT_REQUIRED',
  'DATABASE_TARGET_MISMATCH', 'AI_OUTPUT_REVIEW_SCHEMA_REQUIRED', 'AI_OUTPUT_REVIEW_BASELINE_REQUIRED',
  'AI_OUTPUT_REVIEW_GUARD_BASELINE_REQUIRED', 'AI_OUTPUT_REVIEW_RECEIPT_REQUIRED', 'AI_OUTPUT_REVIEW_BINDING_INVALID',
  'AI_OUTPUT_REVIEW_AUTHORIZATION_REQUIRED', 'AI_OUTPUT_REVIEW_RECOVERY_CONFLICT', 'AI_OUTPUT_REVIEW_RECOVERY_NOT_READY',
  'AI_OUTPUT_REVIEW_IMMUTABLE']);
try {
  const { values } = parseArgs({ options: {
    operation: { type: 'string', default: 'check' }, apply: { type: 'boolean', default: false },
    'database-name': { type: 'string' }, 'system-identifier': { type: 'string' }, 'database-oid': { type: 'string' },
    'expected-checksum': { type: 'string' }, 'evidence-file': { type: 'string' }, 'evidence-sha256': { type: 'string' },
  }, allowPositionals: false, strict: true });
  if (values['expected-checksum'] !== outputReviewChecksum) throw Error('EXPECTED_SCHEMA_CHECKSUM_MISMATCH');
  if (!['check', 'install', 'recover'].includes(values.operation) || (values.operation !== 'check') !== values.apply
    || !process.env.DATABASE_URL
    || !/^[a-z][a-z0-9_]{0,62}$/.test(values['database-name'] ?? '')
    || !/^[0-9]{1,20}$/.test(values['system-identifier'] ?? '') || !/^[0-9]{1,10}$/.test(values['database-oid'] ?? '')
    || (values.operation === 'recover') !== Boolean(values['evidence-file'] && values['evidence-sha256'])
    || (values.operation !== 'recover' && (values['evidence-file'] || values['evidence-sha256']))) throw Error('ARGUMENTS_REQUIRED');
  let evidence;
  if (values.operation === 'recover') {
    stage = 'evidence';
    if (!/^[a-f0-9]{64}$/.test(values['evidence-sha256'])) throw Error('EVIDENCE_REQUIRED');
    const path = resolve(values['evidence-file']);
    for (let p = path; ; p = dirname(p)) {
      if ((await lstat(p)).isSymbolicLink()) throw Error('EVIDENCE_PATH_REQUIRED');
      if (dirname(p) === p) break;
    }
    const handle = await open(path, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0));
    try {
      const before = await handle.stat();
      if (!before.isFile() || before.nlink !== 1 || before.size < 1 || before.size > 131072 || (before.mode & 0o022)) throw Error('EVIDENCE_FILE_REQUIRED');
      const buffer = Buffer.alloc(before.size + 1), { bytesRead } = await handle.read(buffer, 0, buffer.length, 0);
      const after = await handle.stat();
      if (bytesRead !== before.size || before.size !== after.size || before.mtimeMs !== after.mtimeMs) throw Error('EVIDENCE_CHANGED');
      if (createHash('sha256').update(buffer.subarray(0, bytesRead)).digest('hex') !== values['evidence-sha256']) throw Error('EVIDENCE_DIGEST_MISMATCH');
      try { evidence = JSON.parse(buffer.subarray(0, bytesRead).toString('utf8')); } catch { throw Error('EVIDENCE_FORMAT_REQUIRED'); }
      if (!evidence || typeof evidence !== 'object' || Array.isArray(evidence) || !evidence.metadata || !evidence.decision
        || !Number.isSafeInteger(evidence.taskVersion) || evidence.taskVersion < 0
        || typeof evidence.idempotencyKey !== 'string' || typeof evidence.authorizationRef !== 'string') throw Error('EVIDENCE_FORMAT_REQUIRED');
    } finally { await handle.close(); }
  }
  stage = 'target';
  database = createPostgresDatabase({ connectionString: process.env.DATABASE_URL,
    applicationName: 'ido-output-review-explicit-operation', maxConnections: 1, connectionTimeoutMs: 5000 });
  const identity = { name: values['database-name'], system: values['system-identifier'], oid: values['database-oid'] };
  const checkTarget = async tx => {
    stage = 'target';
    const row = (await tx.query("select current_database() name,system_identifier::text system,(select oid::text from pg_database where datname=current_database()) oid from pg_control_system()")).rows[0];
    if (!row || Object.entries(identity).some(([key, value]) => row[key] !== value)) throw Error('DATABASE_TARGET_MISMATCH');
  };
  const present = await database.run(async tx => {
    await tx.query("set transaction read only; set local statement_timeout='5s'; set local search_path=public,pg_catalog");
    await checkTarget(tx); stage = 'schema';
    const found = (await tx.query("select to_regnamespace('output_review') is not null present")).rows[0]?.present;
    if (found) await verifyOutputReviewSchema(tx);
    return found === true;
  });
  let recovered;
  if (values.apply) await database.run(async tx => {
    await checkTarget(tx); stage = values.operation;
    const bound = { query: (sql, params) => tx.query(sql, params), run: work => work(tx),
      health: () => database.health(), close: async () => { throw Error('CALLER_OWNS_CONNECTION'); } };
    if (values.operation === 'install') await installOutputReviewSchema(bound);
    else recovered = await createPostgresOutputReviewRepository(bound).recover(evidence);
  });
  console.log(JSON.stringify({ status: values.operation === 'install' ? 'output-review-schema-installed'
    : values.operation === 'recover' ? 'output-review-task-settled'
    : present ? 'output-review-schema-verified' : 'output-review-schema-not-installed',
    schemaChecksum: outputReviewChecksum, alreadyPresent: present,
    ...(recovered ? { taskCount: 1, replayed: recovered.replayed } : {}),
    historicalMigrationsRewritten: false, runtimeSwitched: false, paidCalls: 0, mobileBuilds: 0 }));
} catch (error) {
  // Emit only fixed stages and known codes; never raw driver text or identifiers.
  const value = error && typeof error === 'object' ? error : {};
  const code = allowedCodes.has(value.code) ? value.code : allowedCodes.has(value.message) ? value.message
    : stage === 'arguments' ? 'ARGUMENTS_REQUIRED'
    : stage === 'evidence' && ['EACCES', 'EPERM'].includes(value.code) ? 'EVIDENCE_PERMISSION_DENIED'
    : stage === 'evidence' && value.code === 'ENOENT' ? 'EVIDENCE_FILE_NOT_FOUND'
    : value.code === '42501' ? 'DATABASE_PERMISSION_DENIED'
    : ['ECONNREFUSED', 'ENOTFOUND', 'ETIMEDOUT'].includes(value.code) ? 'DATABASE_UNAVAILABLE'
    : stage === 'schema' && ['42P01', '3F000', '42883'].includes(value.code) ? 'AI_OUTPUT_REVIEW_SCHEMA_REQUIRED'
    : 'OUTPUT_REVIEW_OPERATION_REFUSED';
  console.error(JSON.stringify({ status: 'output-review-operation-refused', stage, code }));
  process.exitCode = 1;
} finally {
  if (database) try { await database.close(); } catch {
    console.error(JSON.stringify({ status: 'output-review-close-failed' })); process.exitCode = 1;
  }
}
