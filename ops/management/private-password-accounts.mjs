/** Private maintenance session. The host owns backup, lease, sealed passwords,
 * durable claims and temporary-admin bootstrap. No CLI or production transport.
 * A partial/unknown result is retained for reconciliation, never retried/deleted.
 */
import { createAccountTargets, createPasswordAccount, passwordAccount } from './password-account-plan.mjs';
import { isDeepStrictEqual } from 'node:util';
import { createHash } from 'node:crypto';

const ensure = value => { if (!value) throw Error('PRIVATE_ACCOUNTS_REFUSED'); };
const uuid = value => typeof value === 'string' && /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/u.test(value);

export async function provisionPrivateAccounts({ input, passwords, adminName, secret, request, claim,
  reconcileOnly = false, readClaim,
  sleep = ms => new Promise(resolve => setTimeout(resolve, ms)), now = () => Date.now() }) {
  const targets = createAccountTargets(input);
  // Reject malformed operator input before obtaining a token or creating any account.
  ensure(typeof reconcileOnly === 'boolean');
  if (!reconcileOnly) for (const target of targets) passwordAccount(target, passwords?.[target.domain]);
  ensure(/^alipay-recovery-[a-f0-9]{24}$/u.test(adminName) && /^[a-f0-9]{64}$/u.test(secret));
  ensure(typeof request === 'function' && (reconcileOnly ? typeof readClaim === 'function' : typeof claim === 'function'));
  const report = { status: 'private-accounts-incomplete', accounts: [], adminRevoked: false,
    newAdminTokensRejected: false, oldAdminTokenRejected: false, handoffRequired: true,
    consumerEmailOptional: false, businessRolesGranted: false, authenticatedAcceptance: false,
    reconciliationOnly:reconcileOnly, observations:[], reconciliationComplete:false, hostAuditRequired:true };
  const path = '/realms/master/protocol/openid-connect/token';
  const form = { grant_type: 'client_credentials', client_id: adminName, client_secret: secret };
  let token, adminId, issued, expires, stage = 'authenticate';
  const authorized = (url, method = 'GET', data) => request(url, method, data, token);
  async function findAdmin() {
    const result = await authorized(`/admin/realms/master/clients?clientId=${adminName}`);
    ensure(result.status === 200 && Array.isArray(result.value) && result.value.length === 1);
    ensure(result.value[0].clientId === adminName && uuid(result.value[0].id));
    return result.value[0].id;
  }
  try {
    const auth = await request(path, 'POST', form, undefined, true);
    ensure(auth.status === 200 && typeof auth.value?.access_token === 'string'
      && auth.value.access_token.length > 0 && auth.value.access_token.length < 65536);
    token = auth.value.access_token;
    issued = now(); expires = auth.value.expires_in;
    ensure(Number.isInteger(expires) && expires > 0 && expires <= 120);
    adminId = await findAdmin();
    if (reconcileOnly) {
      // Only observe recorded effects and revoke this temporary administrator.
      // No user/profile POST, PUT or DELETE is allowed on the recovery path.
      stage = 'reconcile-profile';
      const profile = await authorized(`/admin/realms/${targets[0].realm}/users/profile`);
      ensure(profile.status === 200 && Array.isArray(profile.value?.attributes));
      const intent = await readClaim('consumer-profile-intent.json');
      if (intent) {
        const digest = value => createHash('sha256').update(JSON.stringify(value)).digest('hex');
        ensure(intent.realm === targets[0].realm && intent.operation === 'make-email-optional'
          && intent.maximumUpdates === 1 && digest(intent.before) === intent.beforeSha256);
        const expected = structuredClone(intent.before);
        const emails = expected.attributes.filter(item => item.name === 'email');
        ensure(emails.length === 1);
        delete emails[0].required;
        ensure(digest(expected) === intent.afterSha256);
        ensure(isDeepStrictEqual(profile.value,intent.before) || isDeepStrictEqual(profile.value,expected));
        report.profileOutcome = isDeepStrictEqual(profile.value,expected) ? 'applied' : 'not-applied';
      } else report.profileOutcome = 'no-intent';
      const emails = profile.value.attributes.filter(item => item.name === 'email');
      ensure(emails.length === 1);
      report.consumerEmailOptional = emails[0].required === undefined;
      for (const target of targets) {
        stage = `reconcile-${target.domain}`;
        const claimed = await readClaim(`${target.domain}-create-intent.json`);
        if (claimed) ensure(isDeepStrictEqual(claimed,{realm:target.realm,username:target.username,maximumCreates:1}));
        const found = await authorized(`/admin/realms/${target.realm}/users?exact=true&username=${encodeURIComponent(target.username)}`);
        ensure(found.status === 200 && Array.isArray(found.value) && found.value.length <= 1);
        const user = found.value[0];
        if (user) {
          ensure(claimed && uuid(user.id) && user.username === target.username && user.enabled === true
            && !user.email && user.emailVerified === false && user.firstName === target.displayName
            && user.lastName === target.domain && Array.isArray(user.requiredActions));
          const required = target.domain === 'consumer' ? ['UPDATE_PASSWORD'] : ['CONFIGURE_TOTP','UPDATE_PASSWORD'];
          ensure(isDeepStrictEqual([...user.requiredActions].sort(),required.sort()));
        }
        report.observations.push({domain:target.domain,outcome:user?'present':'absent',
          claimed:!!claimed,...(user?{subject:user.id}:{})});
      }
      report.reconciliationComplete = true;
    } else {
      stage = 'account-collision-check';
      // Check every account before the first POST; creation rechecks each exact name.
      for (const target of targets) {
        const found = await authorized(`/admin/realms/${target.realm}/users?exact=true&username=${encodeURIComponent(target.username)}`);
        ensure(found.status === 200 && Array.isArray(found.value) && found.value.length === 0);
      }
      // Consumer's default VERIFY_PROFILE otherwise blocks phone-only users on email.
      // Preserve validators, permissions, names, groups and every other profile rule.
      stage = 'consumer-email-profile';
      const profilePath = `/admin/realms/${targets[0].realm}/users/profile`;
      const profile = await authorized(profilePath);
      ensure(profile.status === 200 && Array.isArray(profile.value?.attributes));
      const expected = structuredClone(profile.value);
      const emails = expected.attributes.filter(attribute => attribute.name === 'email');
      ensure(emails.length === 1);
      if (emails[0].required !== undefined) {
        const required = emails[0].required;
        ensure(isDeepStrictEqual(Object.keys(required), ['roles']) && Array.isArray(required.roles)
          && required.roles.length > 0 && required.roles.every(role => ['user', 'admin'].includes(role)));
        delete emails[0].required;
        const digest = value => createHash('sha256').update(JSON.stringify(value)).digest('hex');
        ensure(await claim({ realm:targets[0].realm, operation:'make-email-optional', maximumUpdates:1,
          before:profile.value, beforeSha256:digest(profile.value), afterSha256:digest(expected) }) === true);
        ensure((await authorized(profilePath, 'PUT', expected)).status === 200);
      }
      const verifiedProfile = await authorized(profilePath);
      ensure(verifiedProfile.status === 200 && isDeepStrictEqual(verifiedProfile.value, expected));
      report.consumerEmailOptional = true;
      for (const target of targets) {
        stage = `create-${target.domain}`;
        report.accounts.push(await createPasswordAccount({ target, password: passwords[target.domain],
          request: authorized, claim }));
      }
    }
  } catch {
    report.failedStage = stage;
    // Neither retry a possibly committed POST nor remove an unacknowledged account.
    // Host reconciliation uses its durable intent and isolated database audit.
  } finally {
    if (token) {
      try {
        adminId ??= await findAdmin();
        ensure((await authorized(`/admin/realms/master/clients/${adminId}`, 'DELETE')).status === 204);
        report.newAdminTokensRejected = [400, 401].includes((await request(path, 'POST', form, undefined, true)).status);
        let old = await authorized('/admin/realms/master/clients?first=0&max=1');
        if (![401, 403].includes(old.status)) {
          ensure(Number.isInteger(expires) && expires > 0 && expires <= 120);
          // Bounded pieces also let the host surface progress without a long opaque wait.
          let remaining = Math.max(0, issued + expires * 1000 + 2000 - now());
          while (remaining > 0) {
            const part = Math.min(remaining, 30000); await sleep(part); remaining -= part;
          }
          old = await authorized('/admin/realms/master/clients?first=0&max=1');
        }
        report.oldAdminTokenRejected = [401, 403].includes(old.status);
        report.adminRevoked = report.newAdminTokensRejected && report.oldAdminTokenRejected;
      } catch { report.adminRevoked = false; }
    }
    token = undefined; form.client_secret = undefined;
  }
  report.handoffRequired = !report.adminRevoked || (reconcileOnly ? !report.reconciliationComplete : report.accounts.length !== targets.length);
  if (!report.handoffRequired) report.status = reconcileOnly ? 'private-accounts-observed-admin-revoked' : 'private-accounts-created-admin-revoked';
  return report;
}
