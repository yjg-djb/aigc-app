// Source archive only. No image build, database mutation, upload or mobile build.
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { resolve, relative, isAbsolute } from 'node:path';
import { designerOrderIntentsMigrations } from '../server/candidates/designer-order-intents-migrations.ts';
import { managementAppRuntimeMigrations } from '../server/candidates/agent-app-migrations.ts';

const git = (...args) => execFileSync('git', args, { encoding: 'utf8', maxBuffer: 8 * 1024 * 1024 }).trim();
const sha = bytes => createHash('sha256').update(bytes).digest('hex');
const root = resolve(git('rev-parse', '--show-toplevel'));
if (process.argv.length !== 3) throw Error('OUTPUT_DIRECTORY_REQUIRED');
const destination = resolve(process.argv[2]), allowed = resolve(root, '.tmp/business-release');
const child = relative(allowed, destination);
if (!child || child.startsWith('..') || isAbsolute(child)) throw Error('IGNORED_OUTPUT_CHILD_REQUIRED');
if (git('diff', 'HEAD', '--name-only', '--', 'server', 'clients', 'apps', 'src', 'config', 'package.json', 'pnpm-lock.yaml'))
  throw Error('COMMITTED_BUSINESS_SOURCE_REQUIRED');
const sourceCommit = git('rev-parse', 'HEAD'), sourceTree = git('rev-parse', 'HEAD^{tree}');
const expiryFix = git('rev-parse', 'da45c291c');
git('merge-base', '--is-ancestor', expiryFix, sourceCommit);
const rows = values => values.map(({ id, checksum }) => ({ id, checksum }));
const baseline = rows(managementAppRuntimeMigrations), candidate = rows(designerOrderIntentsMigrations);
const previous = JSON.parse(await readFile(resolve(root, 'docs/optimizations/2026-09-21/designer-purchase-source-snapshot.json'), 'utf8'));
if (baseline.length !== 123 || candidate.length !== 127 || JSON.stringify(candidate.slice(0, 123)) !== JSON.stringify(baseline)
  || sha(JSON.stringify(candidate)) !== previous.manifestSha256) throw Error('REVIEWED_MIGRATION_SET_CHANGED');
await mkdir(allowed, { recursive: true });
await mkdir(destination); // Refuse overwriting an earlier delivery.
const archive = resolve(destination, 'source.tar');
git('archive', '--format=tar', `--output=${archive}`, sourceCommit);
const bytes = await readFile(archive);
const result = {
  format: 'ido-business-source-delivery-v1', sourceCommit, sourceTree, expiryFix,
  archive: { file: 'source.tar', bytes: bytes.length, sha256: sha(bytes) },
  baseline: { schema: baseline.at(-1).id, count: baseline.length, manifestSha256: sha(JSON.stringify(baseline)) },
  candidate: { profile: 'designer-orders-0138', schema: candidate.at(-1).id, count: candidate.length,
    manifestSha256: sha(JSON.stringify(candidate)), appended: candidate.slice(baseline.length) },
  includesThirtyMinuteExpiryFix: true, migrations: candidate,
  releaseReady: false, imageBuilt: false, uploaded: false, deployed: false, installationPackageBuilt: false,
  deploymentTracks: [
    { id: 'expiry-on-0123', schemaMigration: false, status: 'needs-compatible-image-and-runtime-verification' },
    { id: 'designer-orders-0138', schemaMigration: true, status: 'needs-migration-storage-and-companion-process-acceptance' },
  ],
};
await writeFile(resolve(destination, 'delivery.json'), JSON.stringify(result, null, 2) + '\n', { flag: 'wx' });
console.log(JSON.stringify({ ...result, migrations: undefined }, null, 2));
