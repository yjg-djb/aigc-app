/** Read-only inventory + isolated startup for the management-link overlay. No schema, upload or payment. */
import { createHash } from 'node:crypto';
import { readFileSync, lstatSync, readdirSync } from 'node:fs';
import { resolve, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { verifyCheckoutBootstrap } from './verify-checkout-bootstrap.mjs';
const requireValue = (value, code) => { if (!value) throw Error(code); };
const sha = raw => createHash('sha256').update(raw).digest('hex');
const PATCHES = ['server/bootstrap.mjs','server/engines/management-identity.ts','server/storage/postgres/platform-governance-repository.ts','server/storage/postgres/product-governance-repository.ts'];
try {
  const root = fileURLToPath(new URL('.', import.meta.url));
  const raw = readFileSync(join(root, 'management-link-source.json'));
  requireValue(process.argv.length === 3 && sha(raw) === process.argv[2], 'MANAGEMENT_LINK_MANIFEST_CHANGED');
  const source = JSON.parse(raw);
  requireValue(source.format === 'ido-management-link-overlay-v1' && source.serverFiles === 548
    && source.schemaChanges === 0 && source.nativeChanges === 0 && source.paymentProviderChanges === 0
    && source.parentFeedManifestSha256 === '9308105ef614d3d0247e64a751cc0e4bf681b84bc523ff53a2c1fd0e0c762b62'
    && Object.keys(source.patches).join(',') === PATCHES.join(','), 'MANAGEMENT_LINK_MANIFEST_SCOPE');
  const found = new Set();
  function walk(name) {
    const info = lstatSync(join(root, name));
    requireValue(!info.isSymbolicLink(), 'MANAGEMENT_LINK_SOURCE_LINK');
    if (info.isDirectory()) for (const child of readdirSync(join(root, name))) walk(name + '/' + child);
    else { requireValue(info.isFile(), 'MANAGEMENT_LINK_SOURCE_TYPE'); found.add(name); }
  }
  walk('server'); walk('ops/designer-orders'); walk('ops/creative-materials');
  for (const name of Object.keys(source.files)) {
    requireValue(!name.includes('..') && !name.includes('\\') && !name.includes(':') && !name.startsWith('/'), 'MANAGEMENT_LINK_SOURCE_PATH');
    const location = join(root, name), expected = source.files[name], stat = lstatSync(location);
    requireValue(stat.isFile() && !stat.isSymbolicLink(), 'MANAGEMENT_LINK_SOURCE_TYPE');
    const bytes = readFileSync(location);
    requireValue(bytes.length === expected.bytes && sha(bytes) === expected.sha256, 'MANAGEMENT_LINK_SOURCE_CHANGED');
    found.delete(name);
  }
  requireValue(found.size === 0 && Object.keys(source.files).filter(n => n.startsWith('server/')).length === 548, 'MANAGEMENT_LINK_SOURCE_MEMBERSHIP');
  const load = name => import(pathToFileURL(resolve(root, name)).href);
  // Existing live capabilities must be unchanged (same regression gates as the parent image).
  const commerce = await load('server/context/commerce.ts');
  requireValue(commerce.COMMERCE_CHECKOUT_CAPABILITIES.contract === 'commerce-checkout-v2', 'MANAGEMENT_LINK_CHECKOUT_REGRESSION');
  const material = await load('server/context/creative-material.ts');
  requireValue(material.IMAGE_LIMIT === 8388608 && material.VIDEO_LIMIT === 52428800, 'MANAGEMENT_LINK_MATERIAL_REGRESSION');
  const recommendation = await load('server/context/content-recommendation.ts');
  requireValue(recommendation.RECOMMENDATION_VERSION === 'rules-v1', 'MANAGEMENT_LINK_RECOMMENDATION_REGRESSION');
  // New behaviour: public catalogue reads stay public, product writes bind to the store realm, cross-realm stays denied.
  const identity = await load('server/engines/management-identity.ts');
  const domain = identity.managementRequestDomain;
  const denied = (...args) => { try { domain(...args); return false; } catch { return true; } };
  requireValue(domain('/api/product-categories?limit=1', undefined, 'GET') === null
    && domain('/api/product-categories', 'store', 'GET') === 'store'
    && domain('/api/products', undefined, 'POST') === 'store' && domain('/api/products/assets', 'store', 'POST') === 'store'
    && domain('/api/products/import/preflight', undefined, 'POST') === 'store'
    && domain('/api/admin/product-reviews', undefined, 'GET') === 'platform' && domain('/api/merchant/store', undefined, 'GET') === 'store'
    && domain('/api/orders', undefined, 'GET') === null
    && denied('/api/products', 'platform', 'POST') && denied('/api/orders', 'store', 'GET') && denied('/api/admin/users', 'store', 'GET')
    && denied('/api/merchant/store', 'platform', 'GET') && denied('/api/products', ['store', 'platform'], 'GET'), 'MANAGEMENT_LINK_DOMAIN_RULES');
  const bootstrapSource = readFileSync(join(root, 'server/bootstrap.mjs'), 'utf8');
  requireValue(bootstrapSource.split('managementRequestDomain(req.url,req.headers["x-ido-identity-scope"],req.method)').length === 4
    && !bootstrapSource.includes('managementRequestDomain(req.url,req.headers["x-ido-identity-scope"])'), 'MANAGEMENT_LINK_BOOTSTRAP_CALLS');
  const governanceSource = readFileSync(join(root, 'server/storage/postgres/platform-governance-repository.ts'), 'utf8');
  requireValue(!governanceSource.includes("'Trusted identity provider administrator'"), 'MANAGEMENT_LINK_SUPER_ADMIN_GRANT');
  const productSource = readFileSync(join(root, 'server/storage/postgres/product-governance-repository.ts'), 'utf8');
  requireValue(productSource.includes('PRODUCT_NOT_MARKET_VISIBLE') && productSource.includes('async function marketVisibilityBlockers'), 'MANAGEMENT_LINK_APPROVAL_VISIBILITY');
  const products = await load('server/storage/postgres/product-governance-repository.ts');
  requireValue(typeof products.createPostgresProductGovernanceRepository === 'function', 'MANAGEMENT_LINK_MODULES');
  const bootstrap = verifyCheckoutBootstrap(new URL('.', import.meta.url));
  console.log(JSON.stringify({ status: 'management-link-image-source-verified', sourceCommit: source.sourceCommit, fixCommit: source.fixCommit,
    contract: commerce.COMMERCE_CHECKOUT_CAPABILITIES.contract, bootstrap, serverFiles: 548, patchedServerFiles: PATCHES.length,
    domainRulesVerified: true, recommendationsVersion: recommendation.RECOMMENDATION_VERSION, schemaChanges: 0, databaseWrites: 0, paymentCalled: false }));
} catch (error) {
  console.error(/^MANAGEMENT_LINK_[A-Z_]+$/u.test(error?.message ?? '') ? error.message : 'MANAGEMENT_LINK_IMAGE_VERIFY_FAILED');
  process.exitCode = 1;
}
