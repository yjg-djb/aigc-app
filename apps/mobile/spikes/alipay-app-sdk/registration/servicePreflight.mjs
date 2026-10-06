import { resolveSpikeConfiguration } from '../configuration.cjs';
import { readPublicHttps, publicPreflightError, validatePublicOidcDiscovery, validatePublicOidcJwks } from '../../../../../scripts/mobile-candidate-preflight.ts';
import { decodeRuntimeHealth, decodeRuntimeDependency, assessRuntimeReadiness } from '../../../src/shared/api/runtimeReadinessRepository.ts';

const REQUEST_ID = /^[A-Za-z0-9][A-Za-z0-9._:-]{7,63}$/u;
const field = (value, pattern) => typeof value === 'string' && pattern.test(value) ? value : null;
class ServiceProbeError extends Error {
  constructor(code) { super(code); this.code = code; }
}
const requireValue = (condition, code) => { if (!condition) throw new ServiceProbeError(code); };
const alipayReady = value => value && typeof value === 'object' && !Array.isArray(value)
  && value.configured === true && value.provider === 'alipay' && value.contract === 'alipay-server-v1'
  && value.workerReady === true && value.stopping === false;

/** Public GET probes only. Input flags never authorize registration, login, wallet calls or money movement. */
export async function runAlipayServicePreflight(input, read = readPublicHttps) {
  const scope = resolveSpikeConfiguration(input);
  const probes = [];
  const observed = { releaseSha: null, apiContractVersion: null, databaseSchemaVersion: null,
    paymentConfigured: null, refundConfigured: null, alipayWorkerReady: null, refundSigningAllowed: null };
  const missing = (name, code) => probes.push({ name, status: 'blocked', code });
  async function probe(name, url, expectedStatus, validate, needsRequestId = false) {
    let response;
    try {
      response = await read(url);
      requireValue(response.status === expectedStatus, 'UNEXPECTED_HTTP_STATUS');
      const requestId = field(response.requestId, REQUEST_ID);
      requireValue(!needsRequestId || requestId, 'REQUEST_ID_MISSING');
      validate(response.body);
      probes.push({ name, status: 'passed', code: 'PUBLIC_PROBE_PASSED', httpStatus: response.status, requestId });
    } catch (error) {
      probes.push({ name, ...(error instanceof ServiceProbeError ? { status: 'blocked', code: error.code } : publicPreflightError(error)),
        ...(response && Number.isInteger(response.status) ? { httpStatus: response.status } : {}) });
    }
  }
  if (scope.apiBaseUrl) {
    let health, healthAlipayReady = false, readinessAlipayReady = false;
    await probe('api-health', `${scope.apiBaseUrl}/api/health`, 200, body => {
      const decoded = decodeRuntimeHealth(body);
      observed.releaseSha = field(decoded.releaseSha, /^[a-f0-9]{40}$/u);
      observed.apiContractVersion = field(decoded.apiContractVersion, /^\d{4}-\d{2}-\d{2}-b\d{1,5}$/u);
      requireValue(decoded.runtimeMode === 'staging', 'ISOLATED_STAGING_RUNTIME_REQUIRED');
      requireValue(decoded.ok && decoded.configured.postgres && decoded.configured.identity, 'API_DEPENDENCIES_NOT_READY');
      requireValue(typeof body.paymentConfigured === 'boolean' && typeof body.refundConfigured === 'boolean', 'PAYMENT_FLAGS_MISSING');
      observed.paymentConfigured = body.paymentConfigured;
      observed.refundConfigured = body.refundConfigured;
      healthAlipayReady = alipayReady(body.alipay) === true;
      health = decoded;
    }, true);
    await probe('api-readiness', `${scope.apiBaseUrl}/api/health/ready`, 200, body => {
      const readiness = decodeRuntimeDependency(body);
      observed.databaseSchemaVersion = field(readiness.databaseSchemaVersion, /^\d{4}_[a-z0-9_]{1,100}$/u);
      requireValue(health, 'HEALTH_PREREQUISITE_BLOCKED');
      const assessment = assessRuntimeReadiness({ health, readiness }, 'protected-core');
      requireValue(assessment.status === 'ready', assessment.status === 'blocked' ? assessment.blockers[0]?.code ?? 'RUNTIME_NOT_READY' : 'RUNTIME_NOT_READY');
      readinessAlipayReady = alipayReady(body.alipay) === true;
    }, true);
    await probe('anonymous-account', `${scope.apiBaseUrl}/api/account`, 401, () => {}, true);
    if (health && observed.paymentConfigured === true && observed.refundConfigured === true) {
      probes.push({ name: 'reported-payment-and-refund-config', status: 'passed', code: 'GENERIC_PAYMENT_FLAGS_REPORTED' });
    } else missing('reported-payment-and-refund-config', health ? 'PAYMENT_OR_REFUND_NOT_CONFIGURED' : 'HEALTH_PREREQUISITE_BLOCKED');
    // Generic payment/refund flags can be true without this provider, and even a ready
    // Alipay worker does not prove the isolated signer permits refund execution.
    observed.alipayWorkerReady = healthAlipayReady && readinessAlipayReady;
    if (observed.alipayWorkerReady) probes.push({ name: 'alipay-worker', status: 'passed', code: 'ALIPAY_WORKER_REPORTED_READY' });
    else missing('alipay-worker', 'ALIPAY_WORKER_NOT_VERIFIED');
  } else missing('api', 'API_BASE_URL_MISSING');

  if (scope.oidcIssuer) {
    let jwksUrl;
    await probe('oidc-discovery', `${scope.oidcIssuer}/.well-known/openid-configuration`, 200, body => {
      jwksUrl = validatePublicOidcDiscovery(body, scope.oidcIssuer);
    });
    if (jwksUrl) await probe('oidc-jwks', jwksUrl, 200, validatePublicOidcJwks);
    else missing('oidc-jwks', 'DISCOVERY_PREREQUISITE_BLOCKED');
  } else missing('oidc-discovery', 'OIDC_ISSUER_MISSING');

  return {
    scope: 'public-payment-service-preflight-only', status: probes.every(item => item.status === 'passed') ? 'passed' : 'blocked',
    checkedAt: new Date().toISOString(),
    target: { environment: scope.environment, apiBaseUrl: scope.apiBaseUrl, oidcIssuer: scope.oidcIssuer },
    requiredClient: { applicationId: scope.applicationId, clientId: scope.clientId, redirectUri: scope.redirectUri,
      audience: 'ido-app-api', publicClient: true, pkceMethod: 'S256' },
    probes, observed,
    pending: ['expected-deployment-source-and-payment-routes', 'isolated-client-registration-and-api-issuer-audience-binding',
      'current-signer-refund-policy-and-amount-limit',
      'real-login-refresh-logout-and-account-switch', 'merchant-and-apk-signing-registration', 'device-wallet-payment-query-and-refund'],
    clientRegistrationVerified: false, alipayRuntimeVerified: false, paymentAuthorized: false, productionEligible: false,
  };
}
