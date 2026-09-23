// Read-only anonymous audit. Uses the same client/decoders as the mobile app.
// No credentials, mutations, paid providers or package builds.
import { createMobileApiClient } from '../../../apps/mobile/src/platform/network/apiClient.ts';
import { createPublicCatalogRepository } from '../../../apps/mobile/src/shared/catalog/publicCatalogRepository.ts';
import { createPublicContentRepository } from '../../../apps/mobile/src/shared/content/publicContentRepository.ts';

const baseUrl = 'https://staging.fcztcx.com/mobile-candidate/app-api';
const client = createMobileApiClient({ configuration: { status: 'configured', baseUrl, timeoutMs: 15000 }, metadata: { platform: 'unknown', version: 'screen-audit' } });
const catalog = createPublicCatalogRepository(client, { publicAssetOrigin: 'https://staging.fcztcx.com' });
const content = createPublicContentRepository(client, { publicAssetOrigin: 'https://staging.fcztcx.com' });
const results = [];
async function check(name, action) {
  try { const detail = await action(); results.push({ name, passed: true, ...detail }); }
  catch (error) { results.push({ name, passed: false, code: error.code ?? error.name, status: error.status ?? null }); }
}
let products = [], stories = [];
await check('catalog', async () => { const r = await catalog.listProductPage({ limit: 50 }); products = r.value.items; return { count: products.length, hasMore: !!r.value.nextCursor, requestId: r.requestId }; });
await check('recommended-feed', async () => { const r = await content.listRecommended({ limit: 20 }); stories = r.value.items; return { count: stories.length, hasMore: !!r.value.nextCursor, requestId: r.requestId }; });
await check('market-experience', async () => { const r = await catalog.getMarketExperience(); return { count: r.value.items.length, fallback: r.value.fallback, requestId: r.requestId }; });
for (const type of ['all', 'product', 'content', 'store', 'creator']) {
  await check(`search-${type}`, async () => { const r = await catalog.search({ query: '日常', type, limit: 20 }); return { count: r.value.items.length, requestId: r.requestId }; });
}
let variants = 0, availableVariants = 0, customized = 0;
for (const product of products) {
  await check(`product-detail:${product.id}`, async () => { const r = await catalog.getProductDetail(product.id); variants += r.value.variants.items.length; availableVariants += r.value.variants.items.filter(v => v.stock > 0).length; if (r.value.product.customizable) customized++; return { requestId: r.requestId }; });
}
for (const story of stories.slice(0, 3)) {
  await check(`content-detail:${story.id}`, async () => { const r = await content.getContent(story.id); return { requestId: r.requestId }; });
  await check(`content-comments:${story.id}`, async () => { const r = await content.listComments(story.id); return { count: r.value.items.length, requestId: r.requestId }; });
}
for (const path of ['/api/admin/access', '/api/merchant/store']) {
  await check(`anonymous-boundary:${path}`, async () => { const response = await fetch(`${baseUrl}${path}`, { signal: AbortSignal.timeout(15000) }); if (response.status !== 401) throw Object.assign(new Error('unexpected'), { code: 'EXPECTED_401', status: response.status }); return { status: response.status }; });
}
console.log(JSON.stringify({ checkedAt: new Date().toISOString(), baseUrl, scope: 'anonymous-read-only; not authenticated/device acceptance', summary: { products: products.length, variants, availableVariants, customizableProducts: customized }, results }, null, 2));
if (results.some(r => !r.passed)) process.exitCode = 1;
