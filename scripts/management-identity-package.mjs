import { readFile } from 'node:fs/promises';

const domains = ['store', 'platform'];
function httpsBase(value) {
  const url = new URL(value);
  if (url.protocol !== 'https:' || url.username || url.password || url.search || url.hash
    || url.href.replace(/\/$/u, '') !== value || /[%\\\s]/u.test(value)) throw Error('MANAGEMENT_HTTPS_BASE_REQUIRED');
  return url;
}

/** Produces public configuration only. Never imports realms, creates users or changes APP identity. */
export async function createManagementIdentityPackage({ identityBaseUrl, managementOrigin, consumerIssuer }) {
  const identity = httpsBase(identityBaseUrl), web = httpsBase(managementOrigin);
  httpsBase(consumerIssuer);
  if (web.origin !== managementOrigin || consumerIssuer === `${identityBaseUrl}/realms/ido-store`
    || consumerIssuer === `${identityBaseUrl}/realms/ido-platform`) throw Error('MANAGEMENT_DOMAINS_MUST_BE_SEPARATE');
  const realms = [], apiEnvironment = {}, webEnvironment = {};
  for (const domain of domains) {
    const realm = JSON.parse(await readFile(new URL(`../ops/local/keycloak/ido-${domain}-realm.json`, import.meta.url), 'utf8'));
    delete realm.smtpServer; // Local mail sink must never escape into a deployment artifact.
    realm.sslRequired = 'all';
    realm.resetPasswordAllowed = false; // Enable only after the corresponding realm's real SMTP is verified.
    realm.revokeRefreshToken = true;
    realm.refreshTokenMaxReuse = 0;
    const client = realm.clients[0], callback = `${managementOrigin}/manage/${domain}`;
    client.redirectUris = [callback, `${callback}/*`];
    client.webOrigins = [web.origin];
    client.attributes['post.logout.redirect.uris'] = callback;
    const prefix = domain.toUpperCase(), issuer = `${identityBaseUrl}/realms/${realm.realm}`;
    Object.assign(apiEnvironment, { [`${prefix}_OIDC_ISSUER_URL`]: issuer,
      [`${prefix}_OIDC_CLIENT_ID`]: client.clientId, [`${prefix}_OIDC_AUDIENCE`]: `ido-${domain}-api`,
      [`${prefix}_OIDC_JWKS_URL`]: `${issuer}/protocol/openid-connect/certs` });
    Object.assign(webEnvironment, { [`VITE_${prefix}_OIDC_URL`]: identity.href.replace(/\/$/u, ''),
      [`VITE_${prefix}_OIDC_REALM`]: realm.realm, [`VITE_${prefix}_OIDC_CLIENT_ID`]: client.clientId });
    realms.push(realm);
  }
  return { scope: 'public-management-identity-configuration', deploymentReady: false, consumerIssuer,
    realms, apiEnvironment, webEnvironment,
    activationEnvironment: { MANAGEMENT_SUPERVISION_ENABLED: 'true', MANAGEMENT_ACCOUNTS_ENABLED: 'true', APP_SCHEMA_VERSION: '0123_management_account_domains' },
    requiredBeforeActivation: ['verify-exact-web-origin-and-proxy-realm-routes', 'backup-and-rehearse-complete-schema-upgrade',
      'import-new-realms-without-overwriting-consumer', 'enroll-independent-identities-and-mfa',
      'register-first-platform-subject-and-store-binding', 'verify-login-and-cross-domain-rejection'] };
}

/** Read-only public probes. Redirects and remote error bodies are never followed or reported. */
export async function probeManagementIdentityPackage(pack, fetcher = fetch) {
  const results = [];
  for (const domain of domains) {
    const issuer = pack.apiEnvironment[`${domain.toUpperCase()}_OIDC_ISSUER_URL`];
    httpsBase(issuer);
    let response;
    try {
      response = await fetcher(`${issuer}/.well-known/openid-configuration`, { redirect: 'error', signal: AbortSignal.timeout(8000) });
      if (response.status !== 200) {
        await response.body?.cancel(); results.push({ domain, status: response.status, ready: false }); continue;
      }
      let length = 0; const chunks = [];
      for await (const chunk of response.body ?? []) {
        length += chunk.length;
        if (length > 131072) throw Error('DISCOVERY_BODY_LIMIT');
        chunks.push(chunk);
      }
      const value = JSON.parse(Buffer.concat(chunks).toString('utf8'));
      const endpoints = { authorization_endpoint: 'auth', token_endpoint: 'token', jwks_uri: 'certs', end_session_endpoint: 'logout' };
      const ready = value.issuer === issuer && value.code_challenge_methods_supported?.includes('S256') === true
        && Object.entries(endpoints).every(([key, path]) => value[key] === `${issuer}/protocol/openid-connect/${path}`);
      results.push({ domain, status: 200, ready });
    } catch { results.push({ domain, status: response?.status ?? null, ready: false, error: 'DISCOVERY_UNAVAILABLE_OR_INVALID' }); }
  }
  return { scope: 'public-discovery-only', ready: results.every(item => item.ready), authenticatedAcceptance: false, results };
}
