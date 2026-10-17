/** Read-only inventory + isolated module checks for the mainline-ai API overlay. No schema, upload, payment or network. */
import { createHash } from 'node:crypto';
import { readFileSync, lstatSync, readdirSync } from 'node:fs';
import { resolve, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { verifyCheckoutBootstrap } from './verify-checkout-bootstrap.mjs';
const requireValue = (value, code) => { if (!value) throw Error(code); };
const sha = raw => createHash('sha256').update(raw).digest('hex');
// The live ledger: this release must stay byte-compatible (no schema change).
const BASE_HEAD = '0093_ai_generation_job_state_authority', BASE_COUNT = 93, CHAIN_HEAD = '0138_designer_order_intents';
// The live mainline v2 API image's own source manifest (its verify-mainline-image.mjs pin).
const PARENT_SOURCE = '6ab6bca5634bb793f95e6a57af4ac1c2756a019e0073874c49bdfd083dae486d';
try {
  const root = fileURLToPath(new URL('.', import.meta.url));
  const raw = readFileSync(join(root, 'mainline-ai-source.json'));
  requireValue(process.argv.length === 3 && sha(raw) === process.argv[2], 'MAINLINE_AI_MANIFEST_CHANGED');
  const source = JSON.parse(raw);
  requireValue(source.format === 'ido-mainline-ai-overlay-v1' && source.schemaChanges === 0 && source.nativeChanges === 0 && source.paymentProviderChanges === 0
    && source.parentSourceManifestSha256 === PARENT_SOURCE, 'MAINLINE_AI_MANIFEST_SCOPE');
  const found = new Set();
  function walk(name) {
    const info = lstatSync(join(root, name));
    requireValue(!info.isSymbolicLink(), 'MAINLINE_AI_SOURCE_LINK');
    if (info.isDirectory()) for (const child of readdirSync(join(root, name))) walk(name + '/' + child);
    else { requireValue(info.isFile(), 'MAINLINE_AI_SOURCE_TYPE'); found.add(name); }
  }
  walk('server');
  for (const name of Object.keys(source.files)) {
    requireValue(name.startsWith('server/') && !name.includes('..') && !name.includes('\\') && !name.includes(':'), 'MAINLINE_AI_SOURCE_PATH');
    const location = join(root, name), expected = source.files[name], stat = lstatSync(location);
    requireValue(stat.isFile() && !stat.isSymbolicLink(), 'MAINLINE_AI_SOURCE_TYPE');
    const bytes = readFileSync(location);
    requireValue(bytes.length === expected.bytes && sha(bytes) === expected.sha256, 'MAINLINE_AI_SOURCE_CHANGED');
    found.delete(name);
  }
  // The image's whole server tree is exactly the release commit's server tree.
  requireValue(found.size === 0 && Object.keys(source.files).length === source.serverFiles, 'MAINLINE_AI_SOURCE_MEMBERSHIP');
  const load = name => import(pathToFileURL(resolve(root, name)).href);
  // Live capabilities unchanged (same regression gates as the mainline v2 image).
  const commerce = await load('server/context/commerce.ts');
  requireValue(commerce.COMMERCE_CHECKOUT_CAPABILITIES.contract === 'commerce-checkout-v2', 'MAINLINE_AI_CHECKOUT_REGRESSION');
  const material = await load('server/context/creative-material.ts');
  requireValue(material.IMAGE_LIMIT === 8388608 && material.VIDEO_LIMIT === 52428800, 'MAINLINE_AI_MATERIAL_REGRESSION');
  const recommendation = await load('server/context/content-recommendation.ts');
  requireValue(recommendation.RECOMMENDATION_VERSION === 'rules-v1', 'MAINLINE_AI_RECOMMENDATION_REGRESSION');
  const identity = await load('server/engines/management-identity.ts');
  const domain = identity.managementRequestDomain, denied = (...args) => { try { domain(...args); return false; } catch { return true; } };
  requireValue(domain('/api/product-categories?limit=1', undefined, 'GET') === null && domain('/api/products', undefined, 'POST') === 'store'
    && domain('/api/admin/product-categories', undefined, 'POST') === 'platform' && domain('/api/orders', undefined, 'GET') === null
    && denied('/api/products', 'platform', 'POST') && denied('/api/admin/users', 'store', 'GET'), 'MAINLINE_AI_DOMAIN_RULES');
  const { postgresSchemaMigrations } = await load('server/storage/postgres/schema-migrations.ts');
  requireValue(postgresSchemaMigrations.length === BASE_COUNT && postgresSchemaMigrations.at(-1).id === BASE_HEAD, 'MAINLINE_AI_SCHEMA_CHANGED');
  const { designerOrderIntentsMigrations } = await load('server/candidates/designer-order-intents-migrations.ts');
  requireValue(designerOrderIntentsMigrations.at(-1).id === CHAIN_HEAD, 'MAINLINE_AI_CANDIDATE_CHAIN_CHANGED');
  let storeCompletionRefused = false; try { commerce.assertMerchantAction('shipped', 'complete'); } catch (error) { storeCompletionRefused = error.code === 'ORDER_COMPLETION_BY_BUYER'; }
  requireValue(storeCompletionRefused && commerce.ORDER_AUTO_RECEIPT_DAYS === 7, 'MAINLINE_AI_RECEIPT_RULES');
  const entry = await load('server/candidates/agent-app-experience-entry.mjs');
  requireValue(typeof entry.startAgentAppExperience === 'function', 'MAINLINE_AI_CANDIDATE_ENTRY');
  const resourcesSource = readFileSync(join(root, 'server/candidates/agent-app-resources.ts'), 'utf8');
  requireValue(resourcesSource.includes('AGENT_APP_PERSON_PHOTO_IMAGE_VALIDATION ?? "disabled"'), 'MAINLINE_AI_IMAGE_VALIDATION_GATE');
  await load('server/candidates/agent-app-resources.ts');
  // What this release ships: the manufacturing boundary reaches the designer, generation and product detail.
  const constraints = await load('server/context/manufacturing-constraints.ts');
  const tee = constraints.resolveManufacturingConstraints({
    template: { status: 'active', fixed_attributes: [], editable_attributes: [{ label: '印花位置', options: ['左胸'] }], manufacturing_rules: { allowed_processes: ['数码直喷'], required_materials: [] } },
    profile: { status: 'active', materials: [], process: ['数码直喷'], limitations: [] }, category: null });
  requireValue(tee.source === 'product_template' && constraints.manufacturingConstraintLines(tee).length === 2
    && constraints.publicCustomizationView(tee)?.options?.[0]?.label === '印花位置', 'MAINLINE_AI_MANUFACTURING_BOUNDARY');
  const catalogSource = readFileSync(join(root, 'server/storage/postgres/catalog-read-repository.ts'), 'utf8');
  const designerSource = readFileSync(join(root, 'server/storage/postgres/designer-session-repository.ts'), 'utf8');
  const prompt = await load('server/engines/designer-guide-prompt.ts');
  requireValue(catalogSource.includes('customization_source as (') && designerSource.includes('readManufacturingConstraints(tx,row.template.productId)')
    && designerSource.includes('restoreManufacturingConstraints(materialTurn?.input.manufacturing)') && prompt.DESIGNER_GUIDE_INSTRUCTIONS.includes('manufacturing'), 'MAINLINE_AI_MANUFACTURING_WIRING');
  // The SMS alert channel ships disabled: without its provider code the existing channel is selected.
  const alerts = readFileSync(join(root, 'server/engines/alert-delivery-engine.ts'), 'utf8');
  requireValue(alerts.includes('aliyun-sms'), 'MAINLINE_AI_ALERT_CHANNEL');
  await load('server/engines/alert-sms-delivery.ts');
  const bootstrap = verifyCheckoutBootstrap(new URL('.', import.meta.url));
  console.log(JSON.stringify({ status: 'mainline-ai-api-source-verified', sourceCommit: source.sourceCommit, contract: commerce.COMMERCE_CHECKOUT_CAPABILITIES.contract,
    bootstrap, serverFiles: source.serverFiles, changedServerFiles: source.changedServerFiles, addedServerFiles: source.addedServerFiles,
    schemaHead: CHAIN_HEAD, manufacturingBoundary: true, smsAlertsEnabled: false, agentImageValidation: 'disabled', schemaChanges: 0, databaseWrites: 0, paymentCalled: false }));
} catch (error) {
  console.error(/^MAINLINE_AI_[A-Z_]+$/u.test(error?.message ?? '') ? error.message : 'MAINLINE_AI_API_VERIFY_FAILED');
  process.exitCode = 1;
}
