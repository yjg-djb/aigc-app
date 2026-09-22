import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { randomUUID, createHash } from 'node:crypto';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';

const run = promisify(execFile);
const root = resolve(dirname(fileURLToPath(import.meta.url)), '../../..');
const theme = resolve(root, 'ops/mobile-login-theme/ido-consumer');
const themePaths = ['theme.properties', 'login.ftl', 'messages/messages_zh_CN.properties',
  'messages/messages_en.properties', 'resources/css/ido-login.css', 'resources/js/ido-login.js', 'resources/img/login-reference.png'];
const work = resolve(root, '.tmp/login-theme-20260909');
const image = 'quay.io/keycloak/keycloak@sha256:26939e1318d6f008fc2ee6e10cec1cf8f1ba8a21846c1bc81b91ed0506bc2a7a';
const label = 'io.ido.login-theme-verification';
const mode = process.argv[2];
assert(['--verify', '--preview', '--stop'].includes(mode), 'Use --verify, --preview or --stop');
await mkdir(resolve(work, 'docker-config'), { recursive: true });
const env = { ...process.env, DOCKER_CONFIG: resolve(work, 'docker-config') };
async function docker(args) { return (await run('docker', args, { env, timeout: 30000, maxBuffer: 1024 * 1024 })).stdout.trim(); }
async function owned(id, runId) {
  const item = JSON.parse(await docker(['container', 'inspect', '--format', '{{json .}}', id]));
  assert.equal(item.Config.Labels[label], runId);
  assert.equal(item.Image, image.split('@')[1]);
  return item;
}
async function stop(id, runId) {
  await owned(id, runId);
  await docker(['container', 'stop', '--time', '15', id]);
  await owned(id, runId);
  await docker(['container', 'rm', id]);
}
if (mode === '--stop') {
  const previous = JSON.parse(await readFile(resolve(work, 'preview.json'), 'utf8'));
  await stop(previous.container, previous.runId);
  console.log(JSON.stringify({ status: 'owned-login-preview-stopped' }));
  process.exit(0);
}
assert.equal(await docker(['image', 'inspect', image, '--format', '{{.Config.Labels.version}}']), '26.7.0');
const runId = randomUUID();
const realm = {
  realm: 'ido-theme-preview', enabled: true, sslRequired: 'none',
  registrationAllowed: false, resetPasswordAllowed: false, loginWithEmailAllowed: false,
  internationalizationEnabled: true, supportedLocales: ['zh-CN'], defaultLocale: 'zh-CN',
  clients: [{ clientId: 'ido-theme-preview', protocol: 'openid-connect', publicClient: true, enabled: true,
    standardFlowEnabled: true, implicitFlowEnabled: false, directAccessGrantsEnabled: false,
    redirectUris: ['http://127.0.0.1/ido-theme-callback'], webOrigins: [], attributes: { 'pkce.code.challenge.method': 'S256' } }],
  users: [],
};
await writeFile(resolve(work, 'realm.json'), JSON.stringify(realm));
for (const domain of ['store', 'platform']) await writeFile(resolve(work, `${domain}.json`), JSON.stringify({ ...realm, realm: `ido-${domain}` }));
let container;
let retain = false;
try {
  container = await docker(['run', '--detach', '--pull=never', '--name', `ido-login-theme-${runId}`, '--label', `${label}=${runId}`,
    '--publish', '127.0.0.1::8080', '--memory', '768m', '--pids-limit', '256',
    ...themePaths.flatMap(path => ['--mount', `type=bind,src=${resolve(theme, 'login', path)},dst=/opt/keycloak/themes/ido-consumer/login/${path},readonly`]),
    '--mount', `type=bind,src=${resolve(work, 'realm.json')},dst=/opt/keycloak/data/import/ido-theme-preview.json,readonly`,
    ...['store', 'platform'].flatMap(domain => ['--mount', `type=bind,src=${resolve(work, `${domain}.json`)},dst=/opt/keycloak/data/import/${domain}.json,readonly`]),
    '--env', 'KC_SPI_THEME__DEFAULT=ido-consumer',
    image, 'start-dev', '--import-realm', '--spi-theme--cache-themes=false', '--spi-theme--cache-templates=false', '--spi-theme--static-max-age=-1']);
  const item = await owned(container, runId);
  for (const path of themePaths) {
    const mount = item.Mounts.find(mount => mount.Destination === `/opt/keycloak/themes/ido-consumer/login/${path}`);
    assert(mount && mount.Type === 'bind' && mount.RW === false, `Theme mount must be a single read-only file: ${path}`);
  }
  const [port] = item.NetworkSettings.Ports['8080/tcp'];
  assert.equal(port.HostIp, '127.0.0.1');
  const origin = `http://127.0.0.1:${port.HostPort}`;
  const issuer = `${origin}/realms/ido-theme-preview`;
  const deadline = Date.now() + 120000;
  let ready = false;
  while (Date.now() < deadline) {
    try { const response = await fetch(`${issuer}/.well-known/openid-configuration`, { signal: AbortSignal.timeout(1500) }); ready = response.ok; }
    catch { /* The owned test server may still be starting; deadline makes this observable. */ }
    if (ready) break;
    await new Promise(resolve => setTimeout(resolve, 750));
  }
  assert(ready, 'Keycloak login preview did not start before the deadline');
  const challenge = createHash('sha256').update('local-theme-verification-not-a-live-account-session').digest('base64url');
  const params = new URLSearchParams({ client_id: 'ido-theme-preview', redirect_uri: 'http://127.0.0.1/ido-theme-callback',
    response_type: 'code', scope: 'openid', code_challenge: challenge, code_challenge_method: 'S256', state: runId, ui_locales: 'zh-CN' });
  const url = `${issuer}/protocol/openid-connect/auth?${params}`;
  const response = await fetch(url);
  const html = await response.text();
  assert.equal(response.status, 200, 'Real Keycloak template must render');
  for (const text of ['ido-login-heading', 'ido-logo', '享你所想', '密码登录', 'name="username"', 'name="password"', 'method="post"', 'current-password', 'data-password-toggle', 'ido-login.css', 'ido-login.js']) assert(html.includes(text), `Missing rendered login element: ${text}`);
  assert(!html.includes('ido-unavailable-method'));
  assert(!html.includes('手机号'), 'Internal username accounts must not masquerade as phone accounts');
  const cssPath = html.match(/href="([^"]*\/css\/ido-login\.css(?:\?[^"]*)?)"/)[1];
  const css = await fetch(new URL(cssPath, origin));
  assert.equal(css.status, 200);
  const imagePath = new URL('../img/login-reference.png', new URL(cssPath, origin));
  assert.equal((await fetch(imagePath)).status, 200);
  assert.equal((await fetch(new URL('../js/ido-login.js', new URL(cssPath, origin)))).status, 200);
  const managementUrls = {};
  for (const domain of ['store', 'platform']) {
    const managementUrl = `${origin}/realms/ido-${domain}/protocol/openid-connect/auth?${params}`;
    const page = await fetch(managementUrl);
    const body = await page.text();
    assert.equal(page.status, 200);
    assert(body.includes(domain === 'store' ? '登录商家中心' : '登录平台管理'));
    assert(body.includes('手机号或邮箱'));
    assert(body.includes('data-ido-phone-login="true"'));
    assert(body.includes('国内手机号直接填11位，无需填写区号'));
    assert.equal(body.includes('href="/manage/store/register"'), domain === 'store');
    assert(!body.includes('ido-unavailable-method'));
    managementUrls[domain] = managementUrl;
  }
  const action = html.match(/<form id="kc-form-login"[^>]*action="([^"]+)"/)[1].replaceAll('&amp;', '&');
  assert.equal(new URL(action).origin, origin);
  const cookie = response.headers.getSetCookie().map(value => value.split(';')[0]).join('; ');
  const invalid = await fetch(action, { method: 'POST', headers: { Cookie: cookie, 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ username: 'not-an-account', password: 'invalid-theme-check-only', credentialId: '' }) });
  const invalidHtml = await invalid.text();
  assert.equal(invalid.status, 200);
  assert(invalidHtml.includes('账号或密码不正确'), 'Server-authored invalid-credential message must remain visible');
  assert(!invalidHtml.includes('invalid-theme-check-only'), 'Password must not be echoed into HTML');
  const report = { status: 'real-keycloak-login-theme-verified', imageVersion: '26.7.0', accountsCreated: 0,
    renderedByKeycloak: true, managementDomainsRendered: ['store', 'platform'], invalidCredentialsRejected: true, themeAssetsVerified: true, readOnlySingleFileMounts: 7,
    defaultThemeEnvironmentVerified: true, realmThemeMutationRequired: false, publicServerChanged: false };
  await writeFile(resolve(work, 'verification.json'), JSON.stringify(report, null, 2));
  if (mode === '--preview') {
    await writeFile(resolve(work, 'preview.json'), JSON.stringify({ runId, container, url, origin, managementUrls }, null, 2));
    retain = true;
    console.log(JSON.stringify({ ...report, previewUrl: url }));
  } else console.log(JSON.stringify(report));
} finally {
  if (container && !retain) await stop(container, runId);
}
