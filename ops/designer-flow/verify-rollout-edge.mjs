/** Evaluate only the observed bundle's pure image policy, never its server entry. */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
const bundle = readFileSync(process.argv[2], 'utf8');
const start = bundle.indexOf('function B('), end = bundle.indexOf('function W(');
assert(start >= 0 && end > start);
const policy = vm.runInNewContext(`${bundle.slice(start, end)};U`, Object.create(null), { timeout: 1000 });
const id = '11111111-1111-4111-8111-111111111111';
const paths = [`/api/ai/designer-reference/content?token=${'a'.repeat(43)}`,
  ...['work', 'favorite', 'cart'].map(kind => `/api/ai/try-on/sources/${kind}/${id}/content`),
  `/api/ai/try-on/person-photos/${id}/content`, '/api/ai/try-on/person-media/content',
  '/api/ai/try-on/source-media/content', `/api/ai/system-models/${id}/content`];
for (const path of paths) {
  assert.equal(policy({ service: 'api', path }, 'GET').maxBytes, 8 * 1024 * 1024);
  assert.equal(policy({ service: 'api', path }, 'GET').timeoutMs, 30000);
  assert.equal(policy({ service: 'api', path }, 'POST').maxBytes, 1024 * 1024);
  assert.equal(policy({ service: 'agent', path }, 'GET').maxBytes, 1024 * 1024);
}
assert.equal(policy({ service: 'api', path: '/api/ai/designer-reference/content/extra' }, 'GET').maxBytes, 1024 * 1024);
assert.equal(policy({ service: 'api', path: '/api/ai/try-on/sources/not-allowed/anything/content' }, 'GET').maxBytes, 1024 * 1024);
console.log(JSON.stringify({ status: 'derived-edge-policy-verified', imageRoutes: paths.length,
  methodsAndServicesBounded: true, ordinaryApiLimitsUnchanged: true }));
