import { createHash, randomBytes } from 'node:crypto';
import { parseCandidateAdminForm, candidateAdminTotp } from '../../scripts/mobile-candidate-admin-oidc.ts';

/** Real HTTP form driver, restricted to the disposable loopback realms. No raw responses/secrets in evidence. */
export function managementKeycloakLogin(issuer: string, domain: 'store'|'platform', password: string, username = 'management-verifier', replacementPassword?: string) {
  if (!new RegExp(`^http://127\\.0\\.0\\.1:[1-9][0-9]{0,4}/realms/ido-${domain}$`, 'u').test(issuer)) throw Error('LOCAL_REALM_REQUIRED');
  const callback = `http://127.0.0.1:5186/manage/${domain}`, client = `ido-${domain}`;
  return async (secret?: string, mode: 'valid'|'missing'|'incorrect' = 'valid', wrongVerifier = false) => {
    const cookies = new Map<string,string>();
    let requests = 0;
    const read = async (url: string, values?: Record<string,string>) => {
      if (!url.startsWith(`${issuer}/`) || new URL(url).origin !== new URL(issuer).origin
        || /[%\\\s]/u.test(new URL(url).pathname) || ++requests > 16) throw Error('LOCAL_IDENTITY_TARGET_REJECTED');
      const response = await fetch(url, { redirect: 'manual', signal: AbortSignal.timeout(8000),
        method: values ? 'POST' : 'GET', headers: { Cookie: [...cookies.values()].join('; '), ...(values ? { 'Content-Type': 'application/x-www-form-urlencoded' } : {}) },
        ...(values ? { body: new URLSearchParams(values) } : {}) });
      for (const raw of response.headers.getSetCookie()) {
        const pair = raw.split(';')[0]; cookies.set(pair.split('=')[0], pair);
      }
      const body = await response.text();
      if (body.length > 1048576) throw Error('LOCAL_IDENTITY_BODY_LIMIT');
      return { status: response.status, location: response.headers.get('location'), body };
    };
    const state = randomBytes(24).toString('hex'), verifier = randomBytes(48).toString('base64url');
    const query = new URLSearchParams({ client_id: client, redirect_uri: callback, response_type: 'code', scope: 'openid', state,
      code_challenge_method: 'S256', code_challenge: createHash('sha256').update(verifier).digest('base64url') });
    // Deliberately omit acr_values: the realm/client must enforce MFA even for a low-assurance request.
    let page = await read(`${issuer}/protocol/openid-connect/auth?${query}`);
    const login = parseCandidateAdminForm(page.body, 'kc-form-login', issuer);
    page = await read(login.action, { username, password, credentialId: '' });
    const follow = async () => {
      for (let count=0; count<8 && [302,303].includes(page.status) && page.location; count++) {
        if (page.location.startsWith(`${callback}?`)) break;
        page = await read(page.location);
      }
    };
    await follow();
    if ([302,303].includes(page.status) && page.location?.startsWith(`${callback}?`)) throw Error('OTP_BYPASSED');
    if (!secret) {
      const form = parseCandidateAdminForm(page.body, 'kc-totp-settings-form', issuer);
      secret = form.inputs.get('totpSecret')!.value;
      page = await read(form.action, { totpSecret: secret, totp: candidateAdminTotp(secret), userLabel: 'local-management-verifier',
        ...(form.inputs.has('mode') ? { mode: form.inputs.get('mode')!.value } : {}) });
    } else {
      const form = parseCandidateAdminForm(page.body, 'kc-otp-login-form', issuer);
      let otp = candidateAdminTotp(secret);
      if (mode === 'incorrect') {
        const allowed = new Set([-1,0,1].map(delta=>candidateAdminTotp(secret!,Date.now()+delta*30000)));
        otp = '000000'; while (allowed.has(otp)) otp=String(Number(otp)+1).padStart(6,'0');
      }
      page = await read(form.action, mode === 'missing' ? {} : { otp });
    }
    await follow();
    if (replacementPassword && mode === 'valid') {
      const update = parseCandidateAdminForm(page.body, 'kc-passwd-update-form', issuer);
      page = await read(update.action, { 'password-new': replacementPassword, 'password-confirm': replacementPassword });
      await follow();
    }
    if (mode !== 'valid') {
      if (page.status !== 200) throw Error('OTP_REJECTION_UNVERIFIED');
      parseCandidateAdminForm(page.body, 'kc-otp-login-form', issuer);
      return { authorized: false, secret };
    }
    if (![302,303].includes(page.status) || !page.location) throw Error('LOGIN_NOT_COMPLETED');
    const redirect = new URL(page.location);
    if (redirect.origin+redirect.pathname !== callback || redirect.searchParams.get('state') !== state
      || redirect.searchParams.get('iss') !== issuer || !redirect.searchParams.get('code')) throw Error('CALLBACK_REJECTED');
    const response = await read(`${issuer}/protocol/openid-connect/token`, { grant_type:'authorization_code', client_id:client,
      redirect_uri:callback, code:redirect.searchParams.get('code')!, code_verifier:wrongVerifier ? randomBytes(48).toString('base64url') : verifier });
    if (wrongVerifier) {
      if (response.status !== 400) throw Error('INVALID_PKCE_NOT_REJECTED');
      return { authorized: false, secret };
    }
    if (response.status !== 200) throw Error('TOKEN_EXCHANGE_FAILED');
    const tokens = JSON.parse(response.body) as { access_token:string; refresh_token:string };
    if (!tokens.access_token || !tokens.refresh_token) throw Error('TOKENS_MISSING');
    return { authorized:true, secret, tokens };
  };
}
