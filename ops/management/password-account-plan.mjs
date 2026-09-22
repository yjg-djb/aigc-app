/** Public plan for operator-created username/password accounts, without email/SMS.
 * Contacts belong to the operator's private intake, never an invented verified
 * identity. The host owns admin credentials, durable intent and role binding.
 */
export const consumerRealm = 'ido-candidate-34bcd68236c945dcaa6c181b1d505867';
const approvedTargets = new WeakSet();

function requireValue(value) {
  if (!value) throw Error('PASSWORD_ACCOUNT_PROVISION_REFUSED');
}

export function normalizeLoginAccount(value) {
  requireValue(typeof value === 'string' && value === value.trim() && value.length <= 128);
  if (/^(?:\+86)?1[3-9]\d{9}$/u.test(value)) return value.startsWith('+86') ? value : `+86${value}`;
  requireValue(/^[A-Za-z0-9.!#$%&'*+/=?^_`{|}~-]+@[A-Za-z0-9](?:[A-Za-z0-9.-]*[A-Za-z0-9])?\.[A-Za-z]{2,}$/u.test(value));
  return value.toLowerCase();
}

/** Operator input is private and separately approved; no personal identifiers in source. */
export function createAccountTargets({ consumer, store, platform, platformDisplayName }) {
  requireValue(typeof platformDisplayName === 'string' && platformDisplayName.trim() === platformDisplayName
    && platformDisplayName.length > 0 && platformDisplayName.length <= 40 && !/[\r\n\t]/u.test(platformDisplayName));
  return Object.freeze(['consumer', 'store', 'platform'].map(domain => {
    const target = Object.freeze({ domain, realm: domain === 'consumer' ? consumerRealm : `ido-${domain}`,
      username: normalizeLoginAccount({ consumer, store, platform }[domain]),
      displayName: domain === 'platform' ? platformDisplayName : `Acceptance ${domain}` });
    approvedTargets.add(target);
    return target;
  }));
}

export function passwordAccount(target, password) {
  requireValue(approvedTargets.has(target));
  requireValue(typeof password === 'string' && password.length >= 32 && password.length <= 128
    && /[a-z]/u.test(password) && /[A-Z]/u.test(password) && /[0-9]/u.test(password)
    && /[^A-Za-z0-9]/u.test(password));
  return { username: target.username, enabled: true, emailVerified: false,
    firstName: target.displayName, lastName: target.domain,
    requiredActions: target.domain === 'consumer' ? ['UPDATE_PASSWORD'] : ['CONFIGURE_TOTP', 'UPDATE_PASSWORD'],
    credentials: [{ type: 'password', temporary: true, value: password }] };
}

/** Request is a bounded private Keycloak Admin REST client; never a public login.
 * Claim must persist before creation. Ambiguous POST results are never retried.
 * No existing user, realm, role, authentication flow or SMTP setting is changed.
 */
export async function createPasswordAccount({ target, password, request, claim }) {
  const payload = passwordAccount(target, password);
  requireValue(typeof request === 'function' && typeof claim === 'function');
  const root = `/admin/realms/${target.realm}/users`;
  const lookup = `${root}?exact=true&username=${encodeURIComponent(target.username)}`;
  const before = await request(lookup, 'GET');
  requireValue(before.status === 200 && Array.isArray(before.value) && before.value.length === 0);
  requireValue(await claim({ realm: target.realm, username: target.username, maximumCreates: 1 }) === true);
  const created = await request(root, 'POST', payload);
  requireValue(created.status === 201);
  const after = await request(lookup, 'GET');
  requireValue(after.status === 200 && Array.isArray(after.value) && after.value.length === 1);
  const user = after.value[0];
  requireValue(typeof user.id === 'string' && /^[a-f0-9-]{36}$/u.test(user.id)
    && user.username.toLowerCase() === target.username.toLowerCase() && user.enabled === true
    && !user.email && user.emailVerified === false && Array.isArray(user.requiredActions)
    && payload.requiredActions.every(action => user.requiredActions.includes(action))
    && !user.requiredActions.includes('VERIFY_EMAIL'));
  return { status: 'password-account-created', domain: target.domain, realm: target.realm,
    username: user.username, subject: user.id, passwordChangeRequired: true,
    mfaEnrollmentRequired: target.domain !== 'consumer', emailBound: false,
    businessRolesGranted: false, authenticatedAcceptance: false };
}
