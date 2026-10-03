import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { spawnSync } from 'node:child_process';

const here = dirname(fileURLToPath(import.meta.url)), root = resolve(here, '../..');
const verifier = join(here, 'verify-restriction-api.mjs');
let fixture, guard;
before(() => {
  fixture = mkdtempSync(join(tmpdir(), 'ido-restriction-verifier-'));
  cpSync(join(root, 'server'), join(fixture, 'server'), { recursive: true });
  mkdirSync(join(fixture, 'ops/designer-workspace'), { recursive: true });
  cpSync(verifier, join(fixture, 'ops/designer-workspace/verify-restriction-api.mjs'));
  guard = join(fixture, 'offline-guard.mjs');
  writeFileSync(guard, [
    "import { registerHooks } from 'node:module';",
    "const denied = new Set(['net','http','https','http2','tls','dgram','dns','dns/promises','child_process','worker_threads','pg']);",
    "registerHooks({resolve(specifier, context, next) {",
    "  if (denied.has(specifier.replace(/^node:/,''))) throw Error('OFFLINE_IMPORT_DENIED');",
    "  return next(specifier, context);",
    "}});",
    "globalThis.fetch = () => { throw Error('OFFLINE_FETCH_DENIED'); };",
  ].join('\n'));
});
after(() => {
  if (!fixture) return;
  const target = resolve(fixture);
  assert.equal(dirname(target), resolve(tmpdir()));
  assert.ok(basename(target).startsWith('ido-restriction-verifier-'));
  rmSync(target, { recursive: true, force: true });
});

function run(script, args = []) {
  return spawnSync(process.execPath, ['--permission', '--allow-fs-read=' + root,
    '--allow-fs-read=' + fixture, '--import', pathToFileURL(guard).href, ...args, script], {
    cwd: root, encoding: 'utf8', timeout: 20000, maxBuffer: 65536,
    env: { PATH: process.env.PATH ?? '', SYSTEMROOT: process.env.SYSTEMROOT ?? '',
      AGENT_APP_OUTPUT_REVIEW_RESOLUTION_ENABLED: 'true', TEST_SENTINEL: 'NEVER_PRINT_THIS_VALUE' },
  });
}
function mutated(path, from, to, expected) {
  const target = join(fixture, path), original = readFileSync(target, 'utf8');
  assert.ok(original.includes(from));
  writeFileSync(target, original.replace(from, to));
  try {
    const program = join(fixture, 'probe.mjs');
    writeFileSync(program, 'import { verifyRestrictionApi } from ' + JSON.stringify(pathToFileURL(verifier).href) + ';\n'
      + 'try { await verifyRestrictionApi(' + JSON.stringify(fixture) + '); process.exitCode=2; }\n'
      + 'catch(error) { console.log(error.message); }\n');
    const result = run(program);
    assert.equal(result.status, 0, result.stderr);
    assert.match(result.stdout, expected);
  } finally { writeFileSync(target, original); }
}

test('actual verifier emits one bounded proof while network imports/writes/process starts are denied', () => {
  const result = run(verifier);
  assert.equal(result.status, 0, result.stderr);
  const lines = result.stdout.trim().split('\n');
  assert.equal(lines.length, 1);
  const proof = JSON.parse(lines[0]);
  assert.equal(proof.status, 'restriction-api-offline-verified');
  assert.equal(proof.policyVersion, '2026-10-03-v7');
  assert.equal(proof.inputPolicyVersion, '2026-10-03-v7');
  assert.equal(proof.restrictionApiStatus, 'restriction-api-offline-verified');
  assert.equal(proof.restrictionSimplificationVerified, true);
  assert.equal(proof.admissionCases, 28);
  assert.equal(proof.ordinaryCases, 17);
  assert.equal(proof.retainedRiskCases, 11);
  assert.equal(proof.outputReviewDefaultDisabledVerified, true);
  assert.equal(proof.outputReviewOptInVerified, true);
  assert.equal(proof.schemaInstalled, false);
  assert.equal(proof.databaseWrites, 0);
  assert.equal(proof.runtimeStarted, false);
  assert.doesNotMatch(result.stdout, /NEVER_PRINT_THIS_VALUE|A&B|伪造|synthetic-private-field/);
});

test('default root is /app and helper cannot overwrite a parent status', () => {
  assert.equal(new URL('../../', 'file:///app/ops/designer-workspace/verify-restriction-api.mjs').pathname, '/app/');
  const program = join(fixture, 'combined-proof.mjs');
  writeFileSync(program, 'import { verifyRestrictionApi } from ' + JSON.stringify(pathToFileURL(verifier).href) + ';\n'
    + "console.log(JSON.stringify({status:'parent-proof',...await verifyRestrictionApi()}));\n");
  const result = run(program);
  assert.equal(result.status, 0, result.stderr);
  const proof = JSON.parse(result.stdout);
  assert.equal(proof.status, 'parent-proof');
  assert.equal(proof.restrictionSimplificationVerified, true);
  assert.equal(proof.inputPolicyVersion, '2026-10-03-v7');
});

test('an imported verifier does not execute or print automatically', () => {
  const program = join(fixture, 'import-only.mjs');
  writeFileSync(program, 'import ' + JSON.stringify(pathToFileURL(verifier).href) + ';');
  const result = run(program);
  assert.equal(result.status, 0, result.stderr);
  assert.equal(result.stdout, '');
});

test('CLI failure is nonzero and redacts private exception text', () => {
  const target = join(fixture, 'server/candidates/agent-app-configuration.ts');
  const original = readFileSync(target, 'utf8');
  writeFileSync(target, original + "\nthrow Error('SYNTHETIC_PRIVATE_FAILURE_TEXT');\n");
  try {
    const result = run(join(fixture, 'ops/designer-workspace/verify-restriction-api.mjs'));
    assert.equal(result.status, 1);
    assert.equal(result.stderr, '');
    assert.deepEqual(JSON.parse(result.stdout), {
      status: 'restriction-api-offline-failed', code: 'RESTRICTION_IMPORT_OR_RUNTIME_FAILED',
    });
    assert.equal(result.stdout.trim().split('\n').length, 1);
    assert.doesNotMatch(result.stdout, /SYNTHETIC_PRIVATE_FAILURE_TEXT|NEVER_PRINT_THIS_VALUE/);
  } finally { writeFileSync(target, original); }
});

test('wrong admission version cannot be reported as verified', () => {
  mutated('server/context/ai-generation-safety-text.ts', '2026-10-03-v7', '2026-10-03-v6',
    /RESTRICTION_POLICY_VERSION/);
});
test('an allow-all regression fails a real retained-conduct case', () => {
  mutated('server/context/ai-generation.ts', 'const findings=generationSafetyFindings(input),',
    'const findings=[],', /RESTRICTION_ADMISSION_CASE_16/);
});
test('output-review SQL mismatch fails without calling schema installation', () => {
  mutated('server/storage/postgres/agent-output-review.sql', 'output_review', 'different_review',
    /RESTRICTION_OUTPUT_REVIEW_SCHEMA_IMPORT/);
});
test('default-on output resolution is rejected even though explicit opt-in works', () => {
  mutated('server/candidates/agent-app-configuration.ts',
    'environment.AGENT_APP_OUTPUT_REVIEW_RESOLUTION_ENABLED === "true"',
    'environment.AGENT_APP_OUTPUT_REVIEW_RESOLUTION_ENABLED !== "false"',
    /RESTRICTION_OUTPUT_REVIEW_DEFAULT_CLOSED/);
});
