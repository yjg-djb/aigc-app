import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';
import vm from 'node:vm';
import { fileURLToPath, pathToFileURL } from 'node:url';

const root = fileURLToPath(new URL('../..', import.meta.url));
const artifact = `${root}/.tmp/ai-quota-release-20261110-v1/runtime/release/34bcd68236c945dcaa6c181b1d505867/remote-edge.mjs`;
const bundle = readFileSync(artifact, 'utf8');
const start = bundle.indexOf('function B('), end = bundle.indexOf('function W(');
assert(start >= 0 && end > start);
// Extract only the release artifact's pure classifiers. Never run its server entry.
const policy = vm.runInNewContext(`${bundle.slice(start, end)};({cache:G,limits:U})`, Object.create(null), { timeout: 1000 });
const { readPrivateImage } = await import(pathToFileURL(`${root}/apps/mobile/src/platform/network/privateImageResponse.ts`).href);
const id = '11111111-1111-4111-8111-111111111111';
const rows = [];
for (const path of [`/api/ai/system-models/${id}/content`, `/api/ai/private-results/${id}/content`,
  `/api/ai/try-on/sources/work/${id}/content`, `/api/ai/wearable/sources/work/${id}/content`,
  `/api/ai/vehicle-product/sources/work/${id}/content`]) {
  const route = { service: 'api', path };
  const cache = policy.cache(route, 'GET'), limits = policy.limits(route, 'GET');
  const bytes = new Uint8Array([137,80,78,71,13,10,26,10,0,0,0,0,0,0,0,0]);
  let clientResult = 'accepted';
  try {
    await readPrivateImage(new Response(bytes, { status: 200, headers: {
      'Content-Type':'image/png', 'Content-Length':String(bytes.length), 'Cache-Control':cache,
      'X-AI-Result-Expires-At':new Date(Date.now()+60000).toISOString(),
    }}), new AbortController().signal);
  } catch (error) { clientResult = error.code ?? error.name; }
  rows.push({ path, cache, ...limits, clientResult });
}
assert(rows.slice(0,3).every(r=>r.clientResult==='accepted'&&r.maxBytes===8388608));
assert(rows.slice(3).every(r=>r.clientResult==='PRIVATE_IMAGE_RESPONSE_INVALID'&&r.maxBytes===1048576));
const evidence = { status:'release-bundle-private-image-mismatch-reproduced', artifact,
  sha256:createHash('sha256').update(bundle).digest('hex'), source:'local quota release artifact, not a fresh server read',
  syntheticBytes:true, networkRequests:0, paidCalls:0, rows };
writeFileSync(`${root}/ops/creation-audit-20261110/edge-probe.json`, JSON.stringify(evidence,null,2)+'\n');
console.log(JSON.stringify(evidence,null,2));
