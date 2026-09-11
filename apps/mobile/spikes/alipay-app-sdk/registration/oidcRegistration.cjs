const { resolveSpikeConfiguration } = require('../configuration.cjs');
const environments = ['development', 'release-evidence'];
// Pinned Keycloak 26.7.0 representation and setupClientDefaults values.
// These are exact optional server defaults, not permission to accept arbitrary attributes.
const reviewedServerAttributes = Object.freeze({
  realm_client: 'false',
  'backchannel.logout.session.required': 'true',
  'backchannel.logout.revoke.offline.tokens': 'false',
});

function registrationFor(environment) {
  const scope = resolveSpikeConfiguration({ environment, apiBaseUrl: null, oidcIssuer: null, oidcRegistrationVerified: false, alipay: null });
  return {
    environment, applicationId: scope.applicationId, callback: scope.redirectUri,
    client: {
      clientId: scope.clientId, protocol: 'openid-connect', enabled: false, publicClient: true,
      standardFlowEnabled: true, implicitFlowEnabled: false, directAccessGrantsEnabled: false,
      serviceAccountsEnabled: false, bearerOnly: false, fullScopeAllowed: false,
      redirectUris: [scope.redirectUri], webOrigins: [], defaultClientScopes: ['basic', 'profile', 'email'], optionalClientScopes: [],
      attributes: { 'pkce.code.challenge.method': 'S256', 'post.logout.redirect.uris': scope.redirectUri },
      protocolMappers: [{ name: 'app-api-audience', protocol: 'openid-connect', protocolMapper: 'oidc-audience-mapper',
        consentRequired: false, config: { 'included.custom.audience': 'ido-app-api', 'access.token.claim': 'true', 'id.token.claim': 'false' } }],
    },
  };
}

function createOidcRegistrationPlan() {
  return { schemaVersion: 1, status: 'prepared-not-applied', remoteVerified: false, productionEligible: false,
    issuer: null, apiBaseUrl: null, registrations: environments.map(registrationFor) };
}

const sameSet = (value, expected) => Array.isArray(value) && value.length === expected.length
  && new Set(value).size === value.length && expected.every(item => value.includes(item));

/** Compare a public Keycloak client export only. Never assert realm, network, account or device acceptance. */
function checkOidcRegistration(environment, value) {
  const expected = registrationFor(environment).client;
  const issues = [];
  if (!value || typeof value !== 'object' || Array.isArray(value)) return { configurationMatches: false, remoteVerified: false, issues: ['client-export-invalid'] };
  for (const key of ['secret', 'registrationAccessToken', 'privateKey', 'credentials']) {
    if (Object.hasOwn(value, key)) issues.push('private-material-not-accepted');
  }
  for (const [field, wanted] of Object.entries({ clientId: expected.clientId, protocol: expected.protocol,
    enabled: true, publicClient: true, standardFlowEnabled: true, implicitFlowEnabled: false,
    directAccessGrantsEnabled: false, serviceAccountsEnabled: false, bearerOnly: false, fullScopeAllowed: false })) {
    if (value[field] !== wanted) issues.push(`client-${field}-mismatch`);
  }
  for (const field of ['redirectUris', 'webOrigins', 'defaultClientScopes', 'optionalClientScopes']) {
    if (!sameSet(value[field], expected[field])) issues.push(`client-${field}-mismatch`);
  }
  for (const [key, wanted] of Object.entries(expected.attributes)) {
    if (value.attributes?.[key] !== wanted) issues.push(key === 'pkce.code.challenge.method' ? 'pkce-s256-required' : 'logout-callback-mismatch');
  }
  // Keycloak adds ordinary-client metadata and two backchannel defaults when
  // no backchannel URL is configured. A URL, offline scope or changed default
  // still fails its own exact check; extra grant settings remain unreviewed.
  if (!value.attributes || typeof value.attributes !== 'object' || Array.isArray(value.attributes)
    || Object.entries(value.attributes).some(([key, val]) => !Object.hasOwn(expected.attributes, key)
      && !(Object.hasOwn(reviewedServerAttributes, key) && val === reviewedServerAttributes[key]))) {
    issues.push('unreviewed-client-attributes');
  }
  if (Object.hasOwn(value, 'authenticationFlowBindingOverrides')
    && (!value.authenticationFlowBindingOverrides || typeof value.authenticationFlowBindingOverrides !== 'object'
      || Array.isArray(value.authenticationFlowBindingOverrides) || Object.keys(value.authenticationFlowBindingOverrides).length !== 0)) {
    issues.push('authentication-flow-override-not-accepted');
  }
  if (Object.hasOwn(value, 'authorizationServicesEnabled') && value.authorizationServicesEnabled !== false) {
    issues.push('authorization-services-not-accepted');
  }
  const mappers = value.protocolMappers;
  const expectedMapper = expected.protocolMappers[0];
  if (!Array.isArray(mappers) || mappers.length !== 1 || mappers[0]?.protocol !== expectedMapper.protocol
    || mappers[0]?.protocolMapper !== expectedMapper.protocolMapper
    || mappers[0]?.consentRequired !== false
    || Object.entries(expectedMapper.config).some(([key, wanted]) => mappers[0]?.config?.[key] !== wanted)
    || Object.entries(mappers[0]?.config ?? {}).some(([key, val]) => !Object.hasOwn(expectedMapper.config, key) && val !== '' && val !== 'false')) {
    issues.push('api-audience-mapper-mismatch');
  }
  return { configurationMatches: issues.length === 0, remoteVerified: false, issues: [...new Set(issues)] };
}

module.exports = { createOidcRegistrationPlan, checkOidcRegistration };
