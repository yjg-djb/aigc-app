// Local management website build. No deployment, database access or mobile build.
import { createHash } from 'node:crypto';
import { lstat, mkdir, readFile, readdir, rename, writeFile } from 'node:fs/promises';
import { resolve, join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { build } from 'vite';

const [sourceArg, outputArg, expectedSha, ...extra] = process.argv.slice(2);
if (!sourceArg || !outputArg || !/^[a-f0-9]{64}$/u.test(expectedSha ?? '') || extra.length) {
  throw Error('USAGE: verified-source new-web-output source-manifest-sha256');
}
const source = resolve(sourceArg), output = resolve(outputArg);
const digest = bytes => createHash('sha256').update(bytes).digest('hex');
const manifestRaw = await readFile(join(source, 'purchase-source-manifest.json'));
if (digest(manifestRaw) !== expectedSha) throw Error('SOURCE_MANIFEST_CHANGED');
const manifest = JSON.parse(manifestRaw);
if (manifest.format !== 'ido-purchase-source-delivery-v1') throw Error('SOURCE_FORMAT');

async function collect(root, prefix = '') {
  const entries = [];
  for (const name of (await readdir(join(root, prefix))).sort()) {
    const relative = prefix ? `${prefix}/${name}` : name;
    const stat = await lstat(join(root, relative));
    if (stat.isSymbolicLink()) throw Error('SYMLINK_REFUSED');
    if (stat.isDirectory()) { entries.push(...await collect(root, relative)); continue; }
    if (!stat.isFile()) throw Error('FILE_TYPE_REFUSED');
    const raw = await readFile(join(root, relative));
    entries.push({ path: relative, bytes: raw.length, sha256: digest(raw) });
  }
  return entries;
}

async function verifySource() {
  const entries = await collect(source);
  if (entries.length !== Object.keys(manifest.files).length + 1) throw Error('SOURCE_MEMBERSHIP');
  for (const entry of entries) {
    const expected = entry.path === 'purchase-source-manifest.json'
      ? { bytes: manifestRaw.length, sha256: expectedSha } : manifest.files[entry.path];
    if (!expected || expected.bytes !== entry.bytes || expected.sha256 !== entry.sha256) throw Error('SOURCE_BYTES_CHANGED');
  }
}

await verifySource();
const environment = {
  VITE_STORE_OIDC_URL: 'https://staging.fcztcx.com/mobile-candidate/auth',
  VITE_STORE_OIDC_REALM: 'ido-store', VITE_STORE_OIDC_CLIENT_ID: 'ido-store',
  VITE_PLATFORM_OIDC_URL: 'https://staging.fcztcx.com/mobile-candidate/auth',
  VITE_PLATFORM_OIDC_REALM: 'ido-platform', VITE_PLATFORM_OIDC_CLIENT_ID: 'ido-platform',
  VITE_API_BASE_URL: 'https://staging.fcztcx.com/mobile-candidate/app-api', VITE_APP_RUNTIME_MODE: 'staging',
};
await mkdir(output); // Never replace a previous build.
const previous = Object.fromEntries(Object.entries(process.env).filter(([key]) => key.startsWith('VITE_') || key === 'MANAGEMENT_WEB_BUILD'));
const cwd = process.cwd();
try {
  for (const key of Object.keys(previous)) delete process.env[key];
  Object.assign(process.env, environment, { MANAGEMENT_WEB_BUILD: '1' });
  process.chdir(source);
  await build({ root: source, configFile: join(source, 'vite.config.ts'), mode: 'management-staging',
    build: { outDir: output, emptyOutDir: false, sourcemap: false } });
} finally {
  process.chdir(cwd);
  for (const key of Object.keys(process.env)) if (key.startsWith('VITE_') || key === 'MANAGEMENT_WEB_BUILD') delete process.env[key];
  Object.assign(process.env, previous);
}
await verifySource();
const { inspectBundleBudget, evaluateBundleBudget } = await import(pathToFileURL(join(source, 'scripts/verify-bundle-budget.mjs')).href);
const budget = inspectBundleBudget(output);
const violations = evaluateBundleBudget(budget);
if (violations.length) throw Error(`MANAGEMENT_WEB_BUDGET_FAILED: ${violations.join('; ')}`);
const viteManifest = JSON.parse(await readFile(join(output, '.vite/manifest.json')));
const entryNames = Object.entries(viteManifest).filter(([, item]) => item.isEntry).map(([name]) => name);
if (entryNames.length !== 1 || entryNames[0] !== 'management.html') throw Error('MANAGEMENT_ENTRY_REQUIRED');
await rename(join(output, 'management.html'), join(output, 'index.html'));
const files = await collect(output);
await writeFile(join(output, 'management-web-manifest.json'), JSON.stringify({
  format: 'ido-purchase-management-web-v1', sourceManifestSha256: expectedSha, environment,
  basePath: '/manage/', sourceCommits: { baseline: manifest.baselineSourceCommit, pricing: manifest.pricingSourceCommit },
  files, budget, deploymentReady: false, mobileBuilds: 0,
}, null, 2) + '\n', { flag: 'wx' });
console.log(JSON.stringify({ status: 'purchase-management-web-built-locally', files: files.length,
  sourceManifestSha256: expectedSha, deploymentReady: false, mobileBuilds: 0 }));
