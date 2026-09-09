const profiles = Object.freeze({
  development: Object.freeze({ applicationId: 'com.fcztcx.spike.alipay', scheme: 'ido-alipay-spike', clientId: 'ido-alipay-spike' }),
  'release-evidence': Object.freeze({ applicationId: 'com.fcztcx.spike.alipay.release', scheme: 'ido-alipay-spike-release', clientId: 'ido-alipay-spike-release' }),
});
function record(value, keys) {
  if (!value || typeof value !== 'object' || Array.isArray(value) || Object.keys(value).length !== keys.length
    || keys.some(key => !Object.hasOwn(value, key))) throw new Error('Invalid public Alipay spike configuration fields');
}
function https(value) {
  if (typeof value !== 'string' || value !== value.trim()) throw new Error('Public endpoint must be HTTPS');
  const url = new URL(value);
  if (url.protocol !== 'https:' || url.username || url.password || url.search || url.hash
    || ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname)) throw new Error('Public endpoint must be HTTPS without credentials, query or fragment');
  return url.href.replace(/\/+$/u, '');
}
function resolveSpikeConfiguration(input) {
  record(input, ['environment', 'apiBaseUrl', 'oidcIssuer', 'oidcRegistrationVerified', 'alipay']);
  if (!Object.hasOwn(profiles, input.environment) || typeof input.oidcRegistrationVerified !== 'boolean') throw new Error('Only explicit isolated development/release-evidence profiles are supported');
  const profile = profiles[input.environment];
  const apiBaseUrl = input.apiBaseUrl === null ? null : https(input.apiBaseUrl);
  const oidcIssuer = input.oidcIssuer === null ? null : https(input.oidcIssuer);
  if (input.oidcRegistrationVerified && (!apiBaseUrl || !oidcIssuer)) throw new Error('Verified registration requires both public API and Issuer');
  let alipay = null;
  if (input.alipay !== null) {
    record(input.alipay, ['appId', 'sellerId', 'notifyUrl', 'testPaymentAuthorized']);
    if (!/^[0-9]{16}$/u.test(input.alipay.appId) || !/^2088[0-9]{12}$/u.test(input.alipay.sellerId)
      || typeof input.alipay.appId !== 'string' || typeof input.alipay.sellerId !== 'string'
      || typeof input.alipay.testPaymentAuthorized !== 'boolean') throw new Error('Invalid public merchant binding');
    const notifyUrl = https(input.alipay.notifyUrl);
    if (!new URL(notifyUrl).pathname.endsWith('/api/payments/provider-events/alipay')) throw new Error('Expected the authoritative Alipay notification endpoint');
    if (!apiBaseUrl || !input.oidcRegistrationVerified) throw new Error('Merchant configuration requires verified isolated authentication');
    alipay = Object.freeze({ ...input.alipay, notifyUrl });
  }
  return Object.freeze({ environment: input.environment, ...profile, redirectUri: `${profile.scheme}://oauth/callback`,
    apiBaseUrl, oidcIssuer, oidcRegistrationVerified: input.oidcRegistrationVerified, alipay });
}
module.exports = { resolveSpikeConfiguration };
