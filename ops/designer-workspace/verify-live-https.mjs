/** Fixed candidate read-only acceptance: no credentials, user writes, or model dispatch. */
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
const origin = 'https://staging.fcztcx.com';
const base = origin + '/mobile-candidate/app-api';
const observed = [];
const startedAt = new Date().toISOString();
async function read(path, options = {}) {
  const started = performance.now();
  const response = await fetch(base + path, { redirect: 'error', signal: AbortSignal.timeout(15000),
    headers: { Accept: 'application/json', ...options.headers } });
  let bytes = 0; const chunks = [];
  for await (const chunk of response.body) {
    bytes += chunk.byteLength; assert(bytes <= 1048576, 'RESPONSE_LIMIT'); chunks.push(Buffer.from(chunk));
  }
  const raw = Buffer.concat(chunks), body = JSON.parse(raw.toString());
  const receipt = { check: options.name ?? path, status: response.status,
    elapsedMs: Math.round(performance.now() - started), bytes,
    sha256: createHash('sha256').update(raw).digest('hex'), cacheControl: response.headers.get('cache-control') };
  observed.push(receipt);
  assert.equal(response.status, options.status ?? 200, receipt.check);
  assert(receipt.cacheControl?.includes('no-store'), receipt.check);
  return { body, receipt };
}
try {
  const [api, agent, recommended] = await Promise.all([
    read('/api/health/ready'), read('/api/agent-runtime/api/v1/health/ready'),
    read('/api/ai/designer/sessions/templates?mode=recommended') ]);
  assert.equal(api.body.ok, true); assert.equal(api.body.schemaCompatible, true);
  assert.equal(api.body.databaseSchemaVersion, '0138_designer_order_intents');
  assert.equal(api.body.postgres?.reachable, true);
  assert.equal(api.body.postgres?.database, 'ido_mobile_candidate_34bcd68236c945dcaa6c181b1d505867');
  assert.equal(api.body.agentApp?.ok, true); assert.equal(api.body.designerOrders?.ready, true);
  assert.equal(agent.body.status, 'ok');
  assert(agent.body.dependencies.some(item => item.name === 'postgres' && item.status === 'ok'));
  Object.assign(api.receipt, { schemaCompatible: true, databaseSchemaVersion: api.body.databaseSchemaVersion,
    reportedReleaseSha: api.body.releaseSha, note: 'Inherited release label; image identity comes from host receipt.' });
  function validPage(page) {
    assert(Array.isArray(page.items) && page.items.length > 0 && page.items.length <= 20);
    assert(page.nextCursor === null || typeof page.nextCursor === 'string');
    for (const item of page.items) {
      assert(['id', 'title', 'productType', 'storeName', 'coverUrl'].every(key => typeof item[key] === 'string' && item[key].length > 0));
      assert.match(item.id, /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/);
    }
  }
  validPage(recommended.body);
  const first = recommended.body.items[0], cursor = recommended.body.nextCursor;
  assert.equal(typeof cursor, 'string'); assert(cursor.length > 0);
  Object.assign(recommended.receipt, { count: recommended.body.items.length, hasNextPage: true });
  const root = '/api/ai/designer/sessions';
  const [search, page] = await Promise.all([
    read(root + '/templates?mode=recommended&q=' + encodeURIComponent(first.title), { name: 'recommended-search' }),
    read(root + '/templates?mode=recommended&after=' + encodeURIComponent(cursor), { name: 'recommended-next-page' }),
    ...['drafts', 'credits', 'templates?mode=following', 'templates?mode=saved'].map(path =>
      read(root + '/' + path, { status: 401, name: 'anonymous-denied:' + path })),
    read(root + '/templates?mode=recommended', { status: 401, name: 'invalid-token-not-anonymous',
      headers: { Authorization: 'Bearer invalid-readonly-probe' } }) ]);
  validPage(search.body); validPage(page.body);
  assert(search.body.items.some(item => item.id === first.id));
  assert(search.body.items.every(item => (item.title + ' ' + item.storeName + ' ' + item.productType).includes(first.title)));
  const ids = new Set(recommended.body.items.map(item => item.id));
  assert(page.body.items.every(item => !ids.has(item.id)));
  Object.assign(search.receipt, { count: search.body.items.length, resultMatchesQuery: true });
  Object.assign(page.receipt, { count: page.body.items.length, overlapsFirstPage: false });
  const cover = new URL(first.coverUrl, origin);
  assert.equal(cover.origin, origin);
  assert(cover.pathname.startsWith('/mobile-candidate/static/experience-catalog-v1/') && !cover.search && !cover.hash);
  const headStarted = performance.now();
  const media = await fetch(cover, { method: 'HEAD', redirect: 'error', signal: AbortSignal.timeout(15000) });
  const mediaReceipt = { check: 'first-template-public-cover-head', status: media.status,
    elapsedMs: Math.round(performance.now() - headStarted), contentType: media.headers.get('content-type'),
    contentLength: Number(media.headers.get('content-length')) };
  observed.push(mediaReceipt);
  assert.equal(media.status, 200); assert(mediaReceipt.contentType?.startsWith('image/'));
  assert(mediaReceipt.contentLength > 0 && mediaReceipt.contentLength <= 8 * 1024 * 1024);
  console.log(JSON.stringify({ status: 'workspace-live-https-readonly-passed', startedAt,
    finishedAt: new Date().toISOString(), origin, checks: observed, count: observed.length,
    modelCalls: 0, businessWrites: 0, mobileBuilds: 0, authenticatedDraftRoundtripTested: false,
    generatedImageQualityAccepted: false, deviceAccepted: false }, null, 2));
} catch (error) {
  console.log(JSON.stringify({ status: 'workspace-live-https-readonly-failed', startedAt,
    failedAt: new Date().toISOString(), code: error.code ?? error.cause?.code ?? error.name,
    checks: observed, modelCalls: 0, businessWrites: 0 }, null, 2));
  process.exitCode = 1;
}
