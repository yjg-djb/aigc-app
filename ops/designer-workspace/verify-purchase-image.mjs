/** Offline inventory and imports only. Never connects to DB or starts a host. */
import { createHash } from 'node:crypto';
import { lstatSync, readFileSync, readdirSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const requireValue = (value, code) => { if (!value) throw Error(code); };
const sha = raw => createHash('sha256').update(raw).digest('hex');
export async function verifyPurchaseImage(root, manifestSha256) {
  requireValue(/^[a-f0-9]{64}$/u.test(manifestSha256), 'PURCHASE_MANIFEST_PIN');
  for (const directory of [root, join(root, 'ops')]) {
    requireValue(lstatSync(directory).isDirectory() && !lstatSync(directory).isSymbolicLink(), 'PURCHASE_SOURCE_LINK');
  }
  const manifestPath = join(root, 'purchase-image-source.json');
  requireValue(lstatSync(manifestPath).isFile() && !lstatSync(manifestPath).isSymbolicLink(), 'PURCHASE_MANIFEST_TYPE');
  const raw = readFileSync(manifestPath);
  requireValue(sha(raw) === manifestSha256, 'PURCHASE_MANIFEST_CHANGED');
  const manifest = JSON.parse(raw);
  requireValue(manifest.format === 'ido-purchase-image-source-v1' && manifest.serverFiles === 536
    && manifest.maintenanceFiles === 12 && manifest.roles.join(',') === 'api,purchase-maintenance', 'PURCHASE_MANIFEST_SCOPE');
  const found = new Set();
  function walk(name) {
    const info = lstatSync(join(root, name));
    requireValue(!info.isSymbolicLink(), 'PURCHASE_SOURCE_LINK');
    if (info.isDirectory()) for (const child of readdirSync(join(root, name))) walk(`${name}/${child}`);
    else { requireValue(info.isFile(), 'PURCHASE_SOURCE_TYPE'); found.add(name); }
  }
  walk('server'); walk('ops/designer-orders'); walk('verify-purchase-image.mjs');
  const names = Object.keys(manifest.files);
  requireValue(found.size === names.length && names.every(name => found.has(name)), 'PURCHASE_SOURCE_MEMBERSHIP');
  for (const name of names) {
    const data = readFileSync(join(root, name)), expected = manifest.files[name];
    requireValue(data.length === expected.bytes && sha(data) === expected.sha256, 'PURCHASE_SOURCE_CHANGED');
  }
  const load = name => import(pathToFileURL(join(root, name)).href);
  const schema = await load('server/candidates/designer-purchase-schema-check.ts');
  const maintenance = await load('ops/designer-orders/purchase-maintenance.ts');
  const saved = await load('server/storage/postgres/saved-work-retention-schema.ts');
  await load('server/candidates/designer-order-runtime.ts');
  requireValue(typeof schema.inspectDesignerPurchaseSchema === 'function'
    && typeof maintenance.readPurchaseMaintenanceOutcome === 'function'
    && typeof maintenance.runPurchaseMaintenance === 'function'
    && saved.savedWorkRetentionChecksum === '56cae040c33925a6144e8472c990c21f1c67f799c40a5fa3737aaa487118fe57', 'PURCHASE_IMPORTS');
  return { status: 'purchase-image-source-verified', roles: manifest.roles, serverFiles: 536,
    maintenanceFiles: 12, manifestSha256, sourceManifestSha256: manifest.sourceManifestSha256,
    databaseWrites: 0, servicesStarted: 0, imagesBuilt: 0, mobileBuilds: 0 };
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    requireValue(process.argv.length === 3, 'PURCHASE_VERIFIER_ARGS');
    console.log(JSON.stringify(await verifyPurchaseImage(dirname(fileURLToPath(import.meta.url)), process.argv[2])));
  } catch (error) {
    // Report only fixed codes; imported runtime errors can contain private inputs.
    console.error(/^PURCHASE_[A-Z_]+$/u.test(error?.message ?? '') ? error.message : 'PURCHASE_IMAGE_VERIFY_FAILED');
    process.exitCode = 1;
  }
}
