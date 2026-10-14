/** Read-only inventory + isolated startup for the mainline server overlay. No schema, upload or payment. */
import { createHash } from 'node:crypto';
import { readFileSync, lstatSync, readdirSync } from 'node:fs';
import { resolve, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { verifyCheckoutBootstrap } from './verify-checkout-bootstrap.mjs';
const requireValue = (value, code) => { if (!value) throw Error(code); };
const sha = raw => createHash('sha256').update(raw).digest('hex');
// The live ledger: mainline must stay byte-compatible (no schema change in this release).
const BASE_HEAD = '0093_ai_generation_job_state_authority', BASE_COUNT = 93, CHAIN_HEAD = '0138_designer_order_intents';
try {
  const root = fileURLToPath(new URL('.', import.meta.url));
  const raw = readFileSync(join(root, 'mainline-source.json'));
  requireValue(process.argv.length === 3 && sha(raw) === process.argv[2], 'MAINLINE_MANIFEST_CHANGED');
  const source = JSON.parse(raw);
  requireValue(source.format === 'ido-mainline-overlay-v1' && source.schemaChanges === 0 && source.nativeChanges === 0 && source.paymentProviderChanges === 0
    && source.parentSourceManifestSha256 === '79496e8d1191d5ad045c4fede1c7e42cd928cecf5cbf1db69dd03c40977bd5ac', 'MAINLINE_MANIFEST_SCOPE');
  const found = new Set();
  function walk(name) {
    const info = lstatSync(join(root, name));
    requireValue(!info.isSymbolicLink(), 'MAINLINE_SOURCE_LINK');
    if (info.isDirectory()) for (const child of readdirSync(join(root, name))) walk(name + '/' + child);
    else { requireValue(info.isFile(), 'MAINLINE_SOURCE_TYPE'); found.add(name); }
  }
  walk('server'); walk('ops/designer-orders'); walk('ops/creative-materials');
  for (const name of Object.keys(source.files)) {
    requireValue(!name.includes('..') && !name.includes('\\') && !name.includes(':') && !name.startsWith('/'), 'MAINLINE_SOURCE_PATH');
    const location = join(root, name), expected = source.files[name], stat = lstatSync(location);
    requireValue(stat.isFile() && !stat.isSymbolicLink(), 'MAINLINE_SOURCE_TYPE');
    const bytes = readFileSync(location);
    requireValue(bytes.length === expected.bytes && sha(bytes) === expected.sha256, 'MAINLINE_SOURCE_CHANGED');
    found.delete(name);
  }
  // Every server file in the image is a mainline file; nothing from the parent overlay is left behind.
  requireValue(found.size === 0 && Object.keys(source.files).filter(n => n.startsWith('server/')).length === source.serverFiles, 'MAINLINE_SOURCE_MEMBERSHIP');
  const load = name => import(pathToFileURL(resolve(root, name)).href);
  // Live capabilities unchanged (same regression gates as the parent images).
  const commerce = await load('server/context/commerce.ts');
  requireValue(commerce.COMMERCE_CHECKOUT_CAPABILITIES.contract === 'commerce-checkout-v2', 'MAINLINE_CHECKOUT_REGRESSION');
  const material = await load('server/context/creative-material.ts');
  requireValue(material.IMAGE_LIMIT === 8388608 && material.VIDEO_LIMIT === 52428800, 'MAINLINE_MATERIAL_REGRESSION');
  const recommendation = await load('server/context/content-recommendation.ts');
  requireValue(recommendation.RECOMMENDATION_VERSION === 'rules-v1', 'MAINLINE_RECOMMENDATION_REGRESSION');
  const identity = await load('server/engines/management-identity.ts');
  const domain = identity.managementRequestDomain, denied = (...args) => { try { domain(...args); return false; } catch { return true; } };
  requireValue(domain('/api/product-categories?limit=1', undefined, 'GET') === null && domain('/api/products', undefined, 'POST') === 'store'
    && domain('/api/admin/product-categories', undefined, 'POST') === 'platform' && domain('/api/orders', undefined, 'GET') === null
    && denied('/api/products', 'platform', 'POST') && denied('/api/admin/users', 'store', 'GET'), 'MAINLINE_DOMAIN_RULES');
  // No schema change: the base ledger and the deployed candidate chain end exactly where the live database is.
  const { postgresSchemaMigrations } = await load('server/storage/postgres/schema-migrations.ts');
  requireValue(postgresSchemaMigrations.length === BASE_COUNT && postgresSchemaMigrations.at(-1).id === BASE_HEAD
    && !postgresSchemaMigrations.some(item => item.id.includes('after_sale_evidence')), 'MAINLINE_SCHEMA_CHANGED');
  const { designerOrderIntentsMigrations } = await load('server/candidates/designer-order-intents-migrations.ts');
  requireValue(designerOrderIntentsMigrations.at(-1).id === CHAIN_HEAD, 'MAINLINE_CANDIDATE_CHAIN_CHANGED');
  // Mainline behaviour this release ships.
  let storeCompletionRefused = false; try { commerce.assertMerchantAction('shipped', 'complete'); } catch (error) { storeCompletionRefused = error.code === 'ORDER_COMPLETION_BY_BUYER'; }
  requireValue(storeCompletionRefused && commerce.ORDER_AUTO_RECEIPT_DAYS === 7 && typeof commerce.normalizeReceiptConfirmation === 'function', 'MAINLINE_RECEIPT_RULES');
  const categories = await load('server/api/routes/category-governance-routes.ts');
  requireValue(typeof categories.createCategoryGovernanceRoutes === 'function', 'MAINLINE_CATEGORY_ROUTES');
  const evidence = await load('server/storage/postgres/after-sale-evidence-schema.ts');
  requireValue(typeof evidence.installAfterSaleEvidenceSchema === 'function', 'MAINLINE_EVIDENCE_OVERLAY');
  const bootstrapSource = readFileSync(join(root, 'server/bootstrap.mjs'), 'utf8');
  requireValue(bootstrapSource.includes('createCategoryGovernanceRoutes(') && bootstrapSource.split('managementRequestDomain(req.url,req.headers["x-ido-identity-scope"],req.method)').length === 4, 'MAINLINE_BOOTSTRAP_WIRING');
  // The deployed API starts through the agent-app candidate entry (release api-start.mjs), not the development profile:
  // load that whole module graph, and require agent image validation to stay off unless the deployment enables it
  // (the live creative agent has no /media/image-validation endpoint).
  const entry = await load('server/candidates/agent-app-experience-entry.mjs');
  requireValue(typeof entry.startAgentAppExperience === 'function', 'MAINLINE_CANDIDATE_ENTRY');
  const resourcesSource = readFileSync(join(root, 'server/candidates/agent-app-resources.ts'), 'utf8');
  requireValue(resourcesSource.includes('AGENT_APP_PERSON_PHOTO_IMAGE_VALIDATION ?? "disabled"') && resourcesSource.includes('imageValidationMode === "agent" ? createCreativeAgentImageValidator('), 'MAINLINE_IMAGE_VALIDATION_GATE');
  await load('server/candidates/agent-app-resources.ts');
  const bootstrap = verifyCheckoutBootstrap(new URL('.', import.meta.url));
  console.log(JSON.stringify({ status: 'mainline-image-source-verified', sourceCommit: source.sourceCommit, contract: commerce.COMMERCE_CHECKOUT_CAPABILITIES.contract,
    bootstrap, serverFiles: source.serverFiles, changedServerFiles: source.changedServerFiles, addedServerFiles: source.addedServerFiles,
    schemaHead: CHAIN_HEAD, candidateEntryLoaded: true, agentImageValidation: 'disabled', recommendationsVersion: recommendation.RECOMMENDATION_VERSION, receiptAutoConfirmDays: 7, schemaChanges: 0, databaseWrites: 0, paymentCalled: false }));
} catch (error) {
  console.error(/^MAINLINE_[A-Z_]+$/u.test(error?.message ?? '') ? error.message : 'MAINLINE_IMAGE_VERIFY_FAILED');
  process.exitCode = 1;
}
