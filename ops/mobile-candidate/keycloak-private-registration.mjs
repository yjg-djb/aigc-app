/** Run ONLY in the private maintenance Keycloak network namespace, with no host port.
 * The host executor owns the deployment lease, bootstrap, backup and lifecycle.
 * This helper neither acquires that lease nor grants maintenance authorization.
 */
import { pathToFileURL } from 'node:url';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { createOidcRegistrationPlan, checkOidcRegistration } = require('../../apps/mobile/spikes/alipay-app-sdk/registration/oidcRegistration.cjs');
const client = createOidcRegistrationPlan().registrations.find(item => item.environment === 'release-evidence').client;
const uuid = value => typeof value === 'string' && value.length === 36 && /^[a-f0-9]{8}(-[a-f0-9]{4}){3}-[a-f0-9]{12}$/.test(value);
const ensure = value => { if (!value) throw new Error('PRIVATE_REGISTRATION_CHECK_FAILED'); };

export async function readSecretFrame(input) {
  const parts = []; let size = 0;
  const timer = setTimeout(() => input.destroy(new Error('SECRET_INPUT_TIMEOUT')), 5000);
  try {
    for await (const part of input) {
      size += part.length; ensure(size <= 65); parts.push(part);
    }
    const raw = Buffer.concat(parts);
    try {
      ensure(raw.length === 65 && /^[a-f0-9]{64}\n$/.test(raw.toString('latin1')));
      return raw.subarray(0, 64).toString('ascii');
    } finally { raw.fill(0); }
  } finally { clearTimeout(timer); for (const part of parts) part.fill(0); }
}

/** Redirects are rejected so a server response cannot forward the management token. */
export function loopbackTransport(fetcher = fetch) {
  return async (path, method = 'GET', data = undefined, token = undefined, form = false) => {
    ensure(typeof path === 'string' && /^\/(admin|realms)\//.test(path) && !path.includes('..'));
    const headers = {};
    if (token) headers.Authorization = `Bearer ${token}`;
    if (data !== undefined) headers['Content-Type'] = form ? 'application/x-www-form-urlencoded' : 'application/json';
    const response = await fetcher(`http://127.0.0.1:8080${path}`, {
      method, headers, redirect: 'error', signal: AbortSignal.timeout(8000),
      ...(data === undefined ? {} : { body: form ? new URLSearchParams(data).toString() : JSON.stringify(data) }),
    });
    // Only successful response bodies are needed; never return error descriptions or credentials.
    if (!response.ok) { await response.body?.cancel(); return { status: response.status }; }
    let size = 0;
    const chunks = [];
    if (response.body) for await (const chunk of response.body) {
      size += chunk.byteLength; ensure(size <= 1024 * 1024); chunks.push(chunk);
    }
    const raw = Buffer.concat(chunks).toString('utf8');
    return { status: response.status, value: raw ? JSON.parse(raw) : undefined };
  };
}

/** Failure is a public receipt, never an exception containing HTTP bodies/tokens.
 * No pre-existing target client is modified. Unknown create results require handoff.
 */
export async function registerPrivate({ realm, adminName, secret, request, reconcileOnly = false, sleep = ms => new Promise(resolve => setTimeout(resolve, ms)), now = () => Date.now() }) {
  ensure(['alipay-local-rehearsal', 'ido-candidate-34bcd68236c945dcaa6c181b1d505867'].includes(realm));
  ensure(typeof adminName === 'string' && adminName.length === 40 && /^alipay-recovery-[a-f0-9]{24}$/.test(adminName)
    && typeof secret === 'string' && secret.length === 64 && /^[a-f0-9]{64}$/.test(secret));
  const report = { status: 'private-registration-failed', clientRegistered: false, clientSafe: false,
    adminRevoked: false, newAdminTokensRejected: false, oldAdminTokenRejected: false,
    targetCreated: false, targetRemovedOnFailure: false, handoffRequired: true };
  const root = `/admin/realms/${realm}`;
  const tokenPath = '/realms/master/protocol/openid-connect/token';
  const tokenForm = { grant_type: 'client_credentials', client_id: adminName, client_secret: secret };
  let token, adminId, createdId, uncertainCreate = false, issued, expires;
  async function authorized(path, method = 'GET', data) { return request(path, method, data, token); }
  async function lookup() {
    const result = await authorized(`${root}/clients?clientId=${client.clientId}`);
    ensure(result.status === 200 && Array.isArray(result.value));
    return result.value;
  }
  async function readback(id) {
    const result = await authorized(`${root}/clients/${id}`);
    ensure(result.status === 200 && result.value?.id === id);
    return result.value;
  }
  function exact(value, enabled) {
    ensure(value.enabled === enabled);
    ensure(checkOidcRegistration('release-evidence', { ...value, enabled: true }).configurationMatches);
  }
  try {
    const auth = await request(tokenPath, 'POST', tokenForm, undefined, true);
    ensure(auth.status === 200 && typeof auth.value?.access_token === 'string' && auth.value.access_token.length < 65536);
    token = auth.value.access_token;
    issued = now(); expires = auth.value.expires_in;
    ensure(Number.isInteger(expires) && expires > 0 && expires <= 120);
    const admins = await authorized(`/admin/realms/master/clients?clientId=${adminName}`);
    ensure(admins.status === 200 && admins.value?.length === 1 && admins.value[0].clientId === adminName && uuid(admins.value[0].id));
    adminId = admins.value[0].id;
    const existing = await lookup();
    if (reconcileOnly) {
      // Recovery observes configuration and revokes its administrator; never retries a create.
      ensure(existing.length <= 1);
      if (existing.length === 1) {
        ensure(uuid(existing[0].id));
        const value = await readback(existing[0].id);
        ensure(typeof value.enabled === 'boolean');
        exact(value, value.enabled);
        report.clientRegistered = value.enabled;
      }
      report.clientSafe = true;
    } else {
    ensure(existing.length === 0);
    report.clientSafe = true;
    uncertainCreate = true;
    report.clientSafe = false;
    const created = await authorized(`${root}/clients`, 'POST', client);
    ensure(created.status === 201);
    const rows = await lookup();
    ensure(rows.length === 1 && rows[0].clientId === client.clientId && uuid(rows[0].id));
    createdId = rows[0].id;
    report.targetCreated = true;
    uncertainCreate = false;
    exact(await readback(createdId), false);
    ensure((await authorized(`${root}/clients/${createdId}`, 'PUT', { ...client, enabled: true })).status === 204);
    exact(await readback(createdId), true);
    report.clientRegistered = true; report.clientSafe = true;
    }
  } catch {
    // Delete only the ID observed after this successful create, never a guessed/pre-existing ID.
    if (createdId) {
      try {
        const current = await readback(createdId);
        ensure(current.clientId === client.clientId);
        ensure((await authorized(`${root}/clients/${createdId}`, 'DELETE')).status === 204);
        ensure((await lookup()).length === 0);
        report.targetRemovedOnFailure = true; report.clientSafe = true;
      } catch { report.clientSafe = false; }
    }
    if (uncertainCreate) {
      // Read the exact name after a lost create response; do not create again,
      // overwrite, or infer ownership of an ID that was never acknowledged.
      report.clientSafe = false;
      report.uncertainCreateReadback = 'unknown';
      try {
        const rows = await lookup();
        if (rows.length === 0) {
          report.uncertainCreateReadback = 'absent'; report.clientSafe = true;
        } else if (rows.length === 1 && uuid(rows[0].id)) {
          exact(await readback(rows[0].id), false);
          report.uncertainCreateReadback = 'exact-disabled-client';
        }
      } catch { report.clientSafe = false; }
    }
  } finally {
    // Revocation is attempted even when client creation/readback fails.
    if (token) {
      try {
        if (!adminId) {
          const admins = await authorized(`/admin/realms/master/clients?clientId=${adminName}`);
          ensure(admins.status === 200 && admins.value?.length === 1 && admins.value[0].clientId === adminName && uuid(admins.value[0].id));
          adminId = admins.value[0].id;
        }
        ensure((await authorized(`/admin/realms/master/clients/${adminId}`, 'DELETE')).status === 204);
        const rejected = await request(tokenPath, 'POST', tokenForm, undefined, true);
        report.newAdminTokensRejected = [400, 401].includes(rejected.status);
        let old = await authorized(`${root}/clients?clientId=${client.clientId}`);
        if (![401, 403].includes(old.status)) {
          ensure(Number.isInteger(expires) && expires > 0 && expires <= 120);
          await sleep(Math.max(0, issued + expires * 1000 + 2000 - now()));
          old = await authorized(`${root}/clients?clientId=${client.clientId}`);
        }
        report.oldAdminTokenRejected = [401, 403].includes(old.status);
        report.adminRevoked = report.newAdminTokensRejected && report.oldAdminTokenRejected;
      } catch { report.adminRevoked = false; }
    }
    token = undefined; tokenForm.client_secret = undefined;
  }
  report.handoffRequired = !report.adminRevoked || !report.clientSafe;
  if (report.clientRegistered && !report.handoffRequired) report.status = 'private-registration-revoked';
  return report;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    ensure(process.argv.length === 5 && ['--run-private-management', '--reconcile-and-revoke'].includes(process.argv[2]));
    const secret = await readSecretFrame(process.stdin);
    const result = await registerPrivate({ realm: process.argv[3], adminName: process.argv[4], secret,
      reconcileOnly: process.argv[2] === '--reconcile-and-revoke', request: loopbackTransport() });
    process.stdout.write(`${JSON.stringify(result)}\n`);
    process.exitCode = result.adminRevoked && result.clientSafe ? 0 : 1;
  } catch {
    process.stdout.write('{"status":"private-registration-stopped","handoffRequired":true}\n');
    process.exitCode = 1;
  }
}
