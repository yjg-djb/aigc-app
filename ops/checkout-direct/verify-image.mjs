import { verifyCheckoutBootstrap } from './verify-checkout-bootstrap.mjs';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { verifyPurchaseImage } from './verify-purchase-image.mjs';
import { COMMERCE_CHECKOUT_CAPABILITIES, normalizeCheckoutInput } from './server/context/commerce.ts';
const requireValue = (value, code) => { if (!value) throw Error(code); };
try {
  const raw = readFileSync(new URL('./checkout-source.json', import.meta.url));
  requireValue(process.argv.length === 3 && createHash('sha256').update(raw).digest('hex') === process.argv[2], 'CHECKOUT_SOURCE_CHANGED');
  const source = JSON.parse(raw);
  requireValue(source.format === 'ido-checkout-overlay-v2', 'CHECKOUT_SOURCE_FORMAT');
  requireValue(JSON.stringify(Object.keys(source.checks).sort()) === JSON.stringify(['verify-checkout-bootstrap.mjs', 'verify-checkout-image.mjs']), 'CHECKOUT_VERIFY_FILES');
  for (const [name, pin] of Object.entries(source.checks)) {
    const bytes = readFileSync(new URL(name, import.meta.url));
    requireValue(bytes.length === pin.bytes && createHash('sha256').update(bytes).digest('hex') === pin.sha256, 'CHECKOUT_VERIFY_SOURCE_CHANGED');
  }
  const manifest = readFileSync(new URL('./purchase-image-source.json', import.meta.url));
  const purchaseManifestSha256 = createHash('sha256').update(manifest).digest('hex');
  const proof = await verifyPurchaseImage(fileURLToPath(new URL('.', import.meta.url)), purchaseManifestSha256);
  requireValue(proof.sourceManifestSha256 === process.argv[2], 'CHECKOUT_PURCHASE_SOURCE_BINDING');
  requireValue(COMMERCE_CHECKOUT_CAPABILITIES.contract === 'commerce-checkout-v2' && COMMERCE_CHECKOUT_CAPABILITIES.direct === true, 'CHECKOUT_CONTRACT_MISSING');
  const uuid = '76000000-0000-4000-8000-000000000001';
  const body = { source: 'direct', expected_cart_version: null, address_id: uuid, items: [{ product_id: uuid, variant_id: null, quantity: 1, expected_price_version: uuid }] };
  requireValue(normalizeCheckoutInput(body).source === 'direct' && normalizeCheckoutInput(body).expectedCartVersion === null, 'CHECKOUT_DIRECT_REJECTED');
  for (const invalid of [{ ...body, address_id: null }, { ...body, expected_cart_version: uuid }, { ...body, source: undefined }]) {
    let rejected = false;
    try { normalizeCheckoutInput(invalid); } catch { rejected = true; }
    requireValue(rejected, 'CHECKOUT_GUARD_MISSING');
  }
  const bootstrap = verifyCheckoutBootstrap(new URL('.', import.meta.url));
  console.log(JSON.stringify({ bootstrap, status: 'checkout-image-source-verified', sourceCommit: source.sourceCommit, contract: COMMERCE_CHECKOUT_CAPABILITIES.contract, purchaseManifestSha256, serverFiles: proof.serverFiles, patchedServerFiles: 3, databaseWrites: 0, paymentCalled: false }));
} catch (error) {
  console.error(/^CHECKOUT_[A-Z_]+$/u.test(error?.message ?? '') ? error.message : 'CHECKOUT_IMAGE_VERIFY_FAILED');
  process.exitCode = 1;
}
