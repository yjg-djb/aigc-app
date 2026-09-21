// Synthetic fixture only. This direct-grant client is never a mobile login path.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { setTimeout as delay } from 'node:timers/promises';

const realms = ['ido-candidate-34bcd68236c945dcaa6c181b1d505867', 'ido-store', 'ido-platform'];
const base = 'http://127.0.0.1:8080';
async function request(path, options = {}) {
  return fetch(base + path, { ...options, redirect: 'error', signal: AbortSignal.timeout(5000) });
}
async function form(path, values) {
  return request(path, { method: 'POST', body: new URLSearchParams(values) });
}

let step = 'startup-discovery';
let diagnostic;
try {
  assert.equal(process.env.IDO_LOCAL_SYNTHETIC, 'yes');
  let ready = false;
  for (let attempt = 0; attempt < 90; attempt++) {
    try {
      const response = await request(`/realms/${realms[0]}/.well-known/openid-configuration`);
      if (response.ok) { await response.json(); ready = true; break; }
      await response.body?.cancel();
    } catch { /* Only startup discovery is retried; authentication is not. */ }
    await delay(1000);
  }
  assert.ok(ready);
  const subjects = {};
  for (const realm of realms) {
    const path = `/realms/${realm}/protocol/openid-connect`;
    const credentials = { client_id: 'fixture-login', grant_type: 'password',
      username: 'fixture-user', password: 'synthetic-rehearsal-only', scope: 'openid' };
    step = 'wrong-password-rejection';
    const wrong = await form(`${path}/token`, { ...credentials, password: 'incorrect-fixture-password' });
    const wrongBody = await wrong.json();
    diagnostic = { httpStatus: wrong.status, oauthError: ['invalid_grant', 'unauthorized_client', 'invalid_client'].includes(wrongBody.error) ? wrongBody.error : 'other' };
    assert.ok([400, 401].includes(wrong.status));
    assert.equal(wrongBody.error, 'invalid_grant');
    diagnostic = undefined;
    step = 'password-login';
    const response = await form(`${path}/token`, credentials);
    assert.equal(response.status, 200);
    const token = await response.json();
    assert.equal(typeof token.refresh_token, 'string');
    step = 'userinfo-and-role';
    const profile = await request(`${path}/userinfo`, { headers: { authorization: `Bearer ${token.access_token}` } });
    assert.equal(profile.status, 200);
    const user = await profile.json();
    assert.equal(user.preferred_username, 'fixture-user');
    const claims = JSON.parse(Buffer.from(token.access_token.split('.')[1], 'base64url'));
    assert.equal(claims.sub, user.sub);
    assert.equal(claims.iss, `${base}/realms/${realm}`);
    assert.ok(claims.realm_access.roles.includes('fixture-reader'));
    step = 'token-refresh';
    const refreshed = await form(`${path}/token`, { client_id: 'fixture-login', grant_type: 'refresh_token',
      refresh_token: token.refresh_token });
    assert.equal(refreshed.status, 200);
    const next = await refreshed.json();
    const nextProfile = await request(`${path}/userinfo`, { headers: { authorization: `Bearer ${next.access_token}` } });
    assert.equal(nextProfile.status, 200);
    assert.equal((await nextProfile.json()).sub, user.sub);
    step = 'logout';
    const logout = await form(`${path}/logout`, { client_id: 'fixture-login', refresh_token: next.refresh_token });
    assert.equal(logout.status, 204);
    step = 'logged-out-refresh-rejection';
    const revoked = await form(`${path}/token`, { client_id: 'fixture-login', grant_type: 'refresh_token',
      refresh_token: next.refresh_token });
    assert.equal(revoked.status, 400);
    assert.equal((await revoked.json()).error, 'invalid_grant');
    subjects[realm] = createHash('sha256').update(user.sub).digest('hex');
  }
  console.log(JSON.stringify({ status: 'real-keycloak-login-passed', subjects }));
} catch {
  console.log(JSON.stringify({ status: 'real-keycloak-login-failed', step, diagnostic }));
  process.exitCode = 1;
}
