/** Synthetic local Chromium login, not a mobile/device or staging acceptance tool. */
import { chromium } from '@playwright/test';
import { createHash, createPublicKey, randomBytes, verify } from 'node:crypto';

const ensure = value => { if (!value) throw new Error('LOCAL_BROWSER_CHECK_FAILED'); };
let stage = 'INPUT', browser;
try {
  ensure(process.argv.length === 3 && process.argv[2] === '--local-synthetic');
  const parts = []; let bytes = 0;
  for await (const part of process.stdin) { bytes += part.length; ensure(bytes <= 4096); parts.push(part); }
  const input = JSON.parse(Buffer.concat(parts).toString('utf8'));
  const origin = input.origin;
  const parsed = new URL(origin);
  ensure(parsed.protocol === 'http:' && parsed.hostname === '127.0.0.1' && parsed.port
    && parsed.origin === origin && !parsed.username && !parsed.password && parsed.pathname === '/' && !parsed.search && !parsed.hash);
  ensure(typeof input.password === 'string' && /^[a-f0-9]{64}$/.test(input.password) && input.password.length === 64);
  ensure(typeof input.subject === 'string' && /^[a-f0-9-]{36}$/.test(input.subject));
  const issuer = `${origin}/realms/alipay-local-rehearsal`;
  const base = `${issuer}/protocol/openid-connect/`;
  const client = 'ido-alipay-spike-release', callback = 'ido-alipay-spike-release://oauth/callback';
  const verifier = randomBytes(48).toString('base64url');
  const challenge = createHash('sha256').update(verifier).digest('base64url');
  const state = randomBytes(24).toString('hex'), nonce = randomBytes(24).toString('hex');
  async function request(url, form) {
    ensure(new URL(url).origin === origin);
    return fetch(url, { redirect: 'manual', signal: AbortSignal.timeout(8000),
      ...(form ? { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams(form) } : {}) });
  }
  function callbackParams(value) {
    const url = new URL(value);
    ensure(`${url.protocol}//${url.host}${url.pathname}` === callback && !url.hash && !url.username && !url.password);
    ensure(url.searchParams.getAll('state').length === 1 && url.searchParams.get('state') === state);
    return url.searchParams;
  }
  const params = { client_id: client, redirect_uri: callback, response_type: 'code', scope: 'openid profile email', state, nonce };
  stage = 'MISSING_PKCE';
  const rejected = await request(`${base}auth?${new URLSearchParams(params)}`);
  ensure(rejected.status === 302);
  const errorParams = callbackParams(rejected.headers.get('location'));
  ensure(errorParams.getAll('error').length === 1 && errorParams.get('error') === 'invalid_request' && !errorParams.has('code'));
  await rejected.body?.cancel();
  stage = 'CHROMIUM_START';
  browser = await chromium.launch({ headless: true });
  const context = await browser.newContext();
  // Only the exact loopback fixture origin can receive browser HTTP requests.
  await context.route('**/*', route => {
    const url = new URL(route.request().url());
    return url.origin === origin ? route.continue() : route.abort();
  });
  const page = await context.newPage();
  page.setDefaultTimeout(15000);
  stage = 'LOGIN_PAGE';
  const pageResponse = await page.goto(`${base}auth?${new URLSearchParams({ ...params, code_challenge_method: 'S256', code_challenge: challenge })}`);
  ensure(pageResponse.status() === 200);
  await page.locator('#username').fill('synthetic-user');
  await page.locator('#password').fill(input.password);
  stage = 'LOGIN_CALLBACK';
  // Capture the real upstream redirect before it can launch any external app.
  // The browser still supplies its unmodified cookies and actual form body.
  let capture, rejectCapture;
  const responsePromise = new Promise((resolve, reject) => { capture = resolve; rejectCapture = reject; });
  await context.route(url => url.origin === origin && url.pathname === '/realms/alipay-local-rehearsal/login-actions/authenticate', async route => {
    try {
      ensure(route.request().method() === 'POST');
      const upstream = await route.fetch({ maxRedirects: 0, timeout: 10000 });
      const captured = { status: upstream.status(), location: upstream.headers().location };
      await route.fulfill({ status: 200, contentType: 'text/plain', body: 'Local callback captured.' });
      capture(captured);
      await upstream.dispose();
    } catch {
      rejectCapture(new Error('LOCAL_CALLBACK_CAPTURE_FAILED'));
      await route.abort();
    }
  });
  const [response] = await Promise.all([responsePromise, page.locator('#kc-login').click({ noWaitAfter: true })]);
  stage = 'LOGIN_CALLBACK_HTTP_' + response.status;
  ensure(response.status === 302);
  const codeParams = callbackParams(response.location);
  ensure(codeParams.getAll('code').length === 1 && !codeParams.has('error'));
  stage = 'TOKEN_EXCHANGE';
  const grant = { grant_type: 'authorization_code', client_id: client, redirect_uri: callback,
    code: codeParams.get('code'), code_verifier: verifier };
  const tokenResponse = await request(`${base}token`, grant);
  ensure(tokenResponse.status === 200);
  const tokens = await tokenResponse.json();
  stage = 'TOKEN_SIGNATURE_CLAIMS';
  const jwksResponse = await request(`${base}certs`);
  ensure(jwksResponse.status === 200);
  const jwks = await jwksResponse.json();
  function tokenCheck(token, idToken) {
    ensure(typeof token === 'string' && token.length < 65536);
    const pieces = token.split('.'); ensure(pieces.length === 3);
    const [headerPart, payloadPart, signature] = pieces;
    const header = JSON.parse(Buffer.from(headerPart, 'base64url'));
    const claim = JSON.parse(Buffer.from(payloadPart, 'base64url'));
    const keys = jwks.keys.filter(key => key.kid === header.kid && key.kty === 'RSA' && key.use === 'sig');
    ensure(header.alg === 'RS256' && keys.length === 1);
    ensure(verify('RSA-SHA256', Buffer.from(`${headerPart}.${payloadPart}`),
      createPublicKey({ key: keys[0], format: 'jwk' }), Buffer.from(signature, 'base64url')));
    const aud = Array.isArray(claim.aud) ? claim.aud : [claim.aud];
    ensure(claim.iss === issuer && claim.sub === input.subject && claim.azp === client && claim.exp > Date.now() / 1000
      && aud.includes(idToken ? client : 'ido-app-api') && !aud.includes('realm-management') && !aud.includes('master-realm'));
    if (idToken) ensure(claim.nonce === nonce);
  }
  tokenCheck(tokens.access_token, false); tokenCheck(tokens.id_token, true);
  stage = 'CODE_REPLAY';
  const replay = await request(`${base}token`, grant);
  ensure([400, 401].includes(replay.status)); await replay.body?.cancel();
  await browser.close(); browser = undefined;
  process.stdout.write(JSON.stringify({ status: 'synthetic-browser-login-verified', browser: 'Chromium',
    authorizationCodeS256Login: true, missingPkceRejected: true, callbackStateVerified: true,
    accessAndIdTokenSignaturesVerified: true, issuerSubjectAndAudienceVerified: true,
    idTokenNonceVerified: true, authorizationCodeReplayRejected: true,
    realServerAccountVerified: false, nativeDeviceVerified: false }));
} catch {
  process.stdout.write(JSON.stringify({ status: 'synthetic-browser-login-failed', failedCheck: stage }));
  process.exitCode = 1;
} finally {
  if (browser) await browser.close();
}
