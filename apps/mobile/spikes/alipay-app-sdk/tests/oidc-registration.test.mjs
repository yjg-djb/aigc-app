import assert from 'node:assert/strict';
import test from 'node:test';
import { mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createOidcRegistrationPlan, checkOidcRegistration } from '../registration/oidcRegistration.cjs';

test('two disabled registration drafts use the fixed isolated callbacks and never claim deployment', () => {
  const plan = createOidcRegistrationPlan();
  assert.deepEqual(JSON.parse(readFileSync(new URL('../registration/oidc-clients.draft.json', import.meta.url), 'utf8')), plan);
  assert.equal(plan.remoteVerified, false); assert.equal(plan.productionEligible, false);
  assert.equal(plan.issuer, null);
  assert.deepEqual(plan.registrations.map(item => item.client.clientId), ['ido-alipay-spike', 'ido-alipay-spike-release']);
  assert.deepEqual(plan.registrations.map(item => item.callback), ['ido-alipay-spike://oauth/callback', 'ido-alipay-spike-release://oauth/callback']);
  for (const { environment, client } of plan.registrations) {
    assert.equal(client.enabled, false);
    assert.deepEqual(checkOidcRegistration(environment, client).issues, ['client-enabled-mismatch']);
    const ready = checkOidcRegistration(environment, { ...client, id: 'server-generated-id', enabled: true });
    assert.deepEqual(ready, { configurationMatches: true, remoteVerified: false, issues: [] });
  }
});

test('staging review targets only the absent Release client and retains disabled, unverified state', () => {
  const review = JSON.parse(readFileSync(new URL('../registration/staging-release-review.json', import.meta.url), 'utf8'));
  assert.equal(review.status, 'review-only-not-applied');
  assert.equal(review.issuer, 'https://staging.fcztcx.com/mobile-candidate/auth/realms/ido-candidate-34bcd68236c945dcaa6c181b1d505867');
  assert.equal(review.apiBaseUrl, 'https://staging.fcztcx.com/mobile-candidate/app-api');
  assert.equal(review.accountPath, '/api/account');
  assert.deepEqual(review.registration, createOidcRegistrationPlan().registrations[1]);
  assert.equal(review.registration.client.enabled, false); assert.equal(review.registrationVerified, false);
  assert.equal(review.serverWrites, 0); assert.equal(review.deviceAcceptance, false);
});

test('wildcard, cross-profile, password/implicit, confidential and wider audience exports are rejected', () => {
  const original = { ...createOidcRegistrationPlan().registrations[0].client, enabled: true };
  const changes = [
    value => { value.redirectUris = ['ido-alipay-spike://*']; },
    value => { value.redirectUris.push('fcztcx://oauth/callback'); },
    value => { value.clientId = 'ido-alipay-spike-release'; },
    value => { value.attributes['post.logout.redirect.uris'] = '+'; },
    value => { value.attributes['pkce.code.challenge.method'] = 'plain'; },
    value => { value.directAccessGrantsEnabled = true; },
    value => { value.implicitFlowEnabled = true; },
    value => { value.publicClient = false; },
    value => { value.serviceAccountsEnabled = true; },
    value => { value.fullScopeAllowed = true; },
    value => { value.optionalClientScopes = ['offline_access']; },
    value => { value.defaultClientScopes.push('roles'); },
    value => { value.protocolMappers[0].config['included.custom.audience'] = 'another-api'; },
    value => { value.protocolMappers[0].config['id.token.claim'] = 'true'; },
    value => { value.protocolMappers[0].config['included.client.audience'] = 'another-client'; },
  ];
  for (const change of changes) {
    const value = structuredClone(original); change(value);
    const result = checkOidcRegistration('development', value);
    assert.equal(result.configurationMatches, false); assert.ok(result.issues.length > 0);
  }
});

test('rejected private material and malformed exports never appear in the public report', () => {
  const value = { ...createOidcRegistrationPlan().registrations[0].client, enabled: true, secret: 'synthetic-private-marker' };
  const result = checkOidcRegistration('development', value);
  assert.equal(result.configurationMatches, false);
  assert.ok(result.issues.includes('private-material-not-accepted'));
  assert.equal(JSON.stringify(result).includes(value.secret), false);
  assert.equal(checkOidcRegistration('development', null).configurationMatches, false);
  assert.throws(() => checkOidcRegistration('production', value));
});

test('extra authorization flows and unreviewed client attributes cannot pass a code-only registration check', () => {
  const original = { ...createOidcRegistrationPlan().registrations[1].client, enabled: true };
  assert.equal(checkOidcRegistration('release-evidence', { ...original,
    authenticationFlowBindingOverrides: {}, authorizationServicesEnabled: false }).configurationMatches, true);
  const changes = [
    value => { value.authenticationFlowBindingOverrides = { browser: 'synthetic-alternate-flow' }; },
    value => { value.authenticationFlowBindingOverrides = []; },
    value => { value.authenticationFlowBindingOverrides = null; },
    value => { value.attributes['oauth2.device.authorization.grant.enabled'] = 'true'; },
    value => { value.attributes['oidc.ciba.grant.enabled'] = 'true'; },
    value => { value.attributes['standard.token.exchange.enabled'] = 'true'; },
    value => { value.attributes['unreviewed-setting'] = 'false'; },
    value => { value.authorizationServicesEnabled = true; },
    value => { value.protocolMappers[0].consentRequired = true; },
  ];
  for (const change of changes) {
    const value = structuredClone(original); change(value);
    const result = checkOidcRegistration('release-evidence', value);
    assert.equal(result.configurationMatches, false); assert.equal(result.remoteVerified, false);
    assert.equal(JSON.stringify(result).includes('synthetic-alternate-flow'), false);
  }
});

test('Keycloak 26.7.0 representation metadata is accepted only for a non-realm client', () => {
  // Shape follows the pinned server ModelToRepresentation, not a live export.
  const value = { ...createOidcRegistrationPlan().registrations[1].client, enabled: true,
    id: 'synthetic-server-generated-id', authenticationFlowBindingOverrides: {},
    authorizationServicesEnabled: false };
  value.attributes.realm_client = 'false';
  assert.deepEqual(checkOidcRegistration('release-evidence', value), { configurationMatches: true, remoteVerified: false, issues: [] });
  for (const invalid of ['true', false, null, '', 'FALSE']) {
    value.attributes.realm_client = invalid;
    assert.equal(checkOidcRegistration('release-evidence', value).configurationMatches, false);
  }
});

test('registration CLI checks a local public export and redacts malformed or oversized input', () => {
  const root = mkdtempSync(path.join(tmpdir(), 'alipay-registration-'));
  const file = path.join(root, 'public-client.json');
  const cli = fileURLToPath(new URL('../scripts/oidc-registration.mjs', import.meta.url));
  const run = () => spawnSync(process.execPath, [cli, 'check', 'development', file], {
    encoding: 'utf8', windowsHide: true, timeout: 10000,
  });
  const marker = 'synthetic-private-marker';
  try {
    writeFileSync(file, JSON.stringify({ ...createOidcRegistrationPlan().registrations[0].client, enabled: true }));
    const accepted = run();
    assert.equal(accepted.status, 0, accepted.stderr);
    assert.deepEqual(JSON.parse(accepted.stdout), { configurationMatches: true, remoteVerified: false, issues: [] });
    for (const input of [`{"secret":"${marker}",`, JSON.stringify({ secret: marker }), marker.repeat(5000)]) {
      writeFileSync(file, input);
      const rejected = run();
      assert.equal(rejected.status, 1);
      assert.equal(`${rejected.stdout}${rejected.stderr}`.includes(marker), false);
      assert.equal(`${rejected.stdout}${rejected.stderr}`.includes(root), false);
    }
  } finally {
    const actual = realpathSync(root);
    assert.equal(actual.toLowerCase(), path.resolve(root).toLowerCase());
    assert.equal(path.dirname(actual).toLowerCase(), realpathSync(tmpdir()).toLowerCase());
    assert.ok(path.basename(actual).startsWith('alipay-registration-'));
    rmSync(actual, { recursive: true, force: true });
  }
});

test('Keycloak-created backchannel defaults require exact values and never permit a backchannel URL or offline scope', () => {
  const original = { ...createOidcRegistrationPlan().registrations[1].client, enabled: true };
  Object.assign(original.attributes, {
    realm_client: 'false',
    'backchannel.logout.session.required': 'true',
    'backchannel.logout.revoke.offline.tokens': 'false',
  });
  assert.deepEqual(checkOidcRegistration('release-evidence', original), {
    configurationMatches: true, remoteVerified: false, issues: [],
  });
  for (const [key, expected] of Object.entries(original.attributes).filter(([key]) => key.startsWith('backchannel.'))) {
    for (const invalid of [expected === 'true' ? 'false' : 'true', true, false, null, '', expected.toUpperCase()]) {
      const value = structuredClone(original);
      value.attributes[key] = invalid;
      assert.equal(checkOidcRegistration('release-evidence', value).configurationMatches, false);
    }
  }
  for (const change of [
    value => { value.attributes['backchannel.logout.url'] = 'https://unreviewed.invalid/logout'; },
    value => { value.attributes['backchannel.logout.url'] = ''; },
    value => { value.optionalClientScopes = ['offline_access']; },
  ]) {
    const value = structuredClone(original); change(value);
    assert.equal(checkOidcRegistration('release-evidence', value).configurationMatches, false);
  }
});
