import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdir, readFile, readdir, rename, writeFile, lstat } from 'node:fs/promises';
import { resolve, join } from 'node:path';
import { build } from 'vite';
import { createManagementIdentityPackage } from './management-identity-package.mjs';
import { evaluateBundleBudget, inspectBundleBudget } from './verify-bundle-budget.mjs';

// Explicit public inputs only. This builds a website, never a mobile installation package.
const [input, output, ...extra] = process.argv.slice(2);
if (!input || !output || extra.length) throw Error('USAGE: public-input.json new-output-directory');
const git = (...args) => execFileSync('git', args, { encoding: 'utf8', maxBuffer: 1048576 }).trim();
if (git('status', '--porcelain')) throw Error('CLEAN_SOURCE_REQUIRED');
const sourceCommit = git('rev-parse', 'HEAD');
const raw = await readFile(input);
if (raw.length > 8192) throw Error('PUBLIC_INPUT_LIMIT');
const options = JSON.parse(raw.toString());
const pack = await createManagementIdentityPackage(options);
// This delivery extends the existing same-origin candidate edge; no new host or CORS policy.
if (options.identityBaseUrl !== `${options.managementOrigin}/mobile-candidate/auth`
  || options.consumerIssuer !== `${options.identityBaseUrl}/realms/ido-candidate-34bcd68236c945dcaa6c181b1d505867`)
  throw Error('CURRENT_CANDIDATE_IDENTITY_REQUIRED');
const directory = resolve(output);
await mkdir(directory); // No overwrite or recursive deletion of a prior build.
const environment = { ...pack.webEnvironment, VITE_API_BASE_URL: `${options.managementOrigin}/mobile-candidate/app-api`, VITE_APP_RUNTIME_MODE: 'staging' };
const previous = Object.fromEntries(Object.entries(process.env).filter(([key]) => key.startsWith('VITE_') || key === 'MANAGEMENT_WEB_BUILD'));
try {
  for (const key of Object.keys(previous)) delete process.env[key];
  Object.assign(process.env, environment, { MANAGEMENT_WEB_BUILD: '1' });
  await build({ mode: 'management-staging', build: { outDir: directory, emptyOutDir: false, sourcemap: false } });
} finally {
  for (const key of Object.keys(process.env)) if (key.startsWith('VITE_') || key === 'MANAGEMENT_WEB_BUILD') delete process.env[key];
  Object.assign(process.env, previous);
}
const budget = inspectBundleBudget(directory);
if (evaluateBundleBudget(budget).length) throw Error('MANAGEMENT_WEB_BUDGET_FAILED');
await rename(join(directory, 'management.html'), join(directory, 'index.html'));
const files = [];
async function collect(path = '') {
  for (const name of (await readdir(join(directory, path))).sort()) {
    const relative = path ? `${path}/${name}` : name;
    const stat = await lstat(join(directory, relative));
    if (stat.isSymbolicLink()) throw Error('WEB_SYMLINK_REJECTED');
    if (stat.isDirectory()) { await collect(relative); continue; }
    const bytes = await readFile(join(directory, relative));
    files.push({ path: relative, bytes: bytes.length, sha256: createHash('sha256').update(bytes).digest('hex') });
  }
}
await collect();
const manifest = { format: 'ido-management-web-v1', sourceCommit, origin: options.managementOrigin,
  basePath: '/manage/', environment, files, budget, deploymentReady: false };
await writeFile(join(directory, 'management-web-manifest.json'), JSON.stringify(manifest, null, 2) + '\n', { flag: 'wx' });
console.log(JSON.stringify({ directory, sourceCommit, files: files.length, deploymentReady: false, mobileBuilds: 0 }));
