import { request } from 'node:https';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { readPublicHttps, validatePublicOidcDiscovery, validatePublicOidcJwks } from '../../scripts/mobile-candidate-preflight.ts';
import { assessCheckoutDeployment } from '../../scripts/check-mobile-checkout-readiness.mjs';
import { decodeRuntimeHealth, decodeRuntimeDependency, assessRuntimeReadiness } from '../../apps/mobile/src/shared/api/runtimeReadinessRepository.ts';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const explicitOutput = process.argv.length === 4 && process.argv[2] === '--output';
if (process.argv.length !== 2 && !explicitOutput) throw Error('EXPECTED_OPTIONAL_OUTPUT_PATH');
const outputPath = explicitOutput ? resolve(root, process.argv[3]) : root + '/deliverables/launch-plan-20261111/正式入口公开兼容检查-20261111.json';
if (explicitOutput && existsSync(outputPath)) throw Error('OUTPUT_ALREADY_EXISTS');
const profiles = JSON.parse(readFileSync(root + '/apps/mobile/eas.json', 'utf8')).build;
const oldBase = 'https://staging.fcztcx.com/mobile-candidate/app-api';
const newBase = 'https://api.fcztcx.com';
const issuer = profiles['internal-release'].env.EXPO_PUBLIC_OIDC_ISSUER;
if (!Object.values(profiles).every(p => p.env.EXPO_PUBLIC_API_BASE_URL === oldBase && p.env.EXPO_PUBLIC_OIDC_ISSUER === issuer)) throw Error('BUILD_BINDINGS_DIFFER');
const report = { format: 'ido-production-entry-public-observation-v1', checkedAt: new Date().toISOString(), readOnly: true,
  probeSourceSha256: createHash('sha256').update(readFileSync(new URL(import.meta.url))).digest('hex'),
  httpMethods: ['GET', 'HEAD'], credentialsUsed: false, serverCommandsByAssistant: 0, paidCalls: 0,
  authenticatedBusinessAccepted: false, paymentAccepted: false, mobileBuilds: 0, checks: [], services: [] };
function headersOnly(url, method) {
  return new Promise((resolve, reject) => {
    let finished = false;
    const end = (error, result) => { if (finished) return; finished = true; clearTimeout(timer); error ? reject(error) : resolve(result); };
    const req = request(url, { method, agent: false, rejectUnauthorized: true, headers: { 'Accept-Encoding': 'identity', Connection: 'close' } }, response => {
      const tls = response.socket;
      if (tls.authorized !== true) end(Error('TLS_NOT_VERIFIED'));
      else {
        const cert = tls.getPeerCertificate();
        end(null, { status: response.statusCode, cache: response.headers['cache-control'] ?? null,
          contentType: response.headers['content-type'] ?? null, contentLength: response.headers['content-length'] ?? null,
          chainAndHostnameVerified: true, leafSha256: createHash('sha256').update(cert.raw).digest('hex'), bodyRead: false });
      }
      response.destroy();
    });
    const timer = setTimeout(() => { end(Error('PUBLIC_PROBE_TIMEOUT')); req.destroy(); }, 8000);
    req.on('error', error => end(Error(error.code ?? 'PUBLIC_PROBE_FAILED')));
    req.end();
  });
}
async function check(name, run) {
  try { report.checks.push({ name, ...await run(), status: 'passed' }); }
  catch (error) { report.checks.push({ name, status: 'blocked', code: error.code ?? error.message }); }
}
const requireTrue = (test, code) => { if (!test) throw Error(code); };
for (const base of [oldBase, newBase]) {
  await check(base === oldBase ? 'legacy-api-contract' : 'new-api-contract', async () => {
    const [health, readiness] = await Promise.all(['/api/health', '/api/health/ready'].map(path => readPublicHttps(base + path)));
    const checkout = assessCheckoutDeployment(health, readiness);
    requireTrue(checkout.status === 'passed', checkout.blockers.join(','));
    const h = decodeRuntimeHealth(health.body), r = decodeRuntimeDependency(readiness.body);
    const core = assessRuntimeReadiness({ health: h, readiness: r }, 'protected-core');
    requireTrue(core.status === 'ready', core.blockers?.map(x => x.code).join(','));
    const service = { base, healthStatus: health.status, readinessStatus: readiness.status,
      releaseSha: h.releaseSha, apiContractVersion: h.apiContractVersion, runtimeMode: h.runtimeMode,
      databaseSchemaVersion: r.databaseSchemaVersion, schemaCompatible: r.schemaCompatible,
      workerReleaseCompatible: r.workerReleaseCompatible, checkoutContract: checkout.contract };
    report.services.push(service);
    return service;
  });
}
await check('new-and-legacy-version-match', async () => {
  requireTrue(report.services.length === 2, 'BOTH_SERVICES_REQUIRED');
  const [a,b] = report.services;
  requireTrue(['releaseSha','apiContractVersion','databaseSchemaVersion','checkoutContract','runtimeMode'].every(k => a[k] === b[k]), 'ENTRY_VERSION_MISMATCH');
  return { sameAdvertisedVersion: true, databaseIdentityIndependentlyVerified: false };
});
await check('preserved-login-discovery-and-signing-keys', async () => {
  const discovery = await readPublicHttps(issuer + '/.well-known/openid-configuration');
  requireTrue(discovery.status === 200, 'OIDC_DISCOVERY_FAILED');
  const jwksUrl = validatePublicOidcDiscovery(discovery.body, issuer);
  const jwks = await readPublicHttps(jwksUrl);
  requireTrue(jwks.status === 200, 'OIDC_JWKS_FAILED');
  validatePublicOidcJwks(jwks.body);
  return { issuer, discoveryStatus: 200, jwksStatus: 200, pkceS256: true, realSignInVerified: false };
});
const id = '00000000-0000-4000-8000-000000000000';
for (const base of [oldBase, newBase]) {
  for (const family of ['wearable', 'vehicle-product', 'private-results']) {
    const path = family === 'private-results' ? `/api/ai/private-results/${id}/content` : `/api/ai/${family}/sources/work/${id}/content`;
    await check(`${base === oldBase ? 'legacy' : 'new'}-${family}-anonymous-private-image-denied`, async () => {
      const result = await headersOnly(base + path, 'GET');
      requireTrue(result.status === 401 && result.cache === 'private, no-store', 'PRIVATE_IMAGE_DENIAL_MISMATCH');
      const { status: httpStatus, ...headers } = result;
      return { base, path, httpStatus, ...headers, authenticatedImageDeliveryVerified: false };
    });
  }
}
await check('legacy-public-product-image-preserved', async () => {
  const url = 'https://staging.fcztcx.com/mobile-candidate/static/experience-catalog-v1/ring-05.png';
  const result = await headersOnly(url, 'HEAD');
  requireTrue(result.status === 200 && result.contentType?.split(';')[0] === 'image/png' && Number(result.contentLength) > 0, 'PUBLIC_IMAGE_HEAD_FAILED');
  const { status: httpStatus, ...headers } = result;
  return { url, httpStatus, ...headers, imagePixelsInspected: false };
});
report.status = report.checks.every(c => c.status === 'passed') ? 'public-entry-checks-passed-business-acceptance-pending' : 'public-entry-checks-blocked';
writeFileSync(outputPath, JSON.stringify(report, null, 2) + '\n', { flag: explicitOutput ? 'wx' : 'w' });
console.log(JSON.stringify(report, null, 2));
process.exitCode = report.checks.every(c => c.status === 'passed') ? 0 : 1;
