import { createHash, randomBytes } from "node:crypto";

const CALLBACK = "fcztcx://oauth/callback";
type TokenSet = { access_token: string; refresh_token: string };
export function assertLocalKeycloakUrl(input: string, issuer: string) {
  if (!/^(?:http:\/\/127\.0\.0\.1:[1-9][0-9]{0,4}|https:\/\/127\.0\.0\.1:[1-9][0-9]{0,4}\/mobile-candidate\/auth)\/realms\/ido-candidate-[a-f0-9]{32}$/u.test(issuer)) throw Error("CANDIDATE_ISSUER_INVALID");
  const url = new URL(input), base = new URL(issuer);
  if (url.origin !== base.origin || !url.pathname.startsWith(`${base.pathname}/`) || url.username || url.password || url.hash) throw Error("CANDIDATE_IDENTITY_URL_REJECTED");
  return url.href;
}

/** HTTP exercise of the real IdP browser form. This is not OS-browser or mobile-SDK acceptance. */
export function candidateOidcClient(issuer: string, fetchImplementation: typeof fetch = fetch) {
  const endpoint = (name: string) => `${issuer}/protocol/openid-connect/${name}`;
  async function read(url: string, options: RequestInit = {}) {
    assertLocalKeycloakUrl(url, issuer);
    const response = await fetchImplementation(url, { ...options, redirect: "manual", signal: AbortSignal.timeout(8000) });
    const chunks: Uint8Array[] = []; let size = 0;
    const reader = response.body?.getReader();
    if (reader) {
      try {
        while (true) {
          const part = await reader.read(); if (part.done) break;
          size += part.value.byteLength;
          if (size > 1_048_576) throw Error("CANDIDATE_IDENTITY_BODY_LIMIT");
          chunks.push(part.value);
        }
      } finally { await reader.cancel(); }
    }
    return { status: response.status, headers: response.headers, text: Buffer.concat(chunks).toString("utf8") };
  }
  const form = (values: Record<string, string>) => ({ method: "POST", headers: { "Content-Type": "application/x-www-form-urlencoded" }, body: new URLSearchParams(values) });
  function tokenSet(text: string): TokenSet {
    const value = JSON.parse(text) as Partial<TokenSet>;
    if (![value.access_token, value.refresh_token].every(token => typeof token === "string" && token.length >= 20 && token.length <= 32768)) throw Error("CANDIDATE_TOKEN_RESPONSE_INVALID");
    return value as TokenSet;
  }
  async function authorize(username: string, password: string, firstPassword?: string) {
    const verifier = randomBytes(48).toString("base64url"), state = randomBytes(24).toString("hex");
    const url = new URL(endpoint("auth"));
    url.search = new URLSearchParams({ client_id: "ido-mobile", response_type: "code", redirect_uri: CALLBACK,
      scope: "openid profile email", state, code_challenge_method: "S256", code_challenge: createHash("sha256").update(verifier).digest("base64url") }).toString();
    const page = await read(url.href);
    if (page.status !== 200) throw Error("CANDIDATE_LOGIN_PAGE_REJECTED");
    const action = page.text.match(/<form\b[^>]*\baction="([^"]+)"/u)?.[1]?.replaceAll("&amp;", "&");
    if (!action) throw Error("CANDIDATE_LOGIN_FORM_MISSING");
    assertLocalKeycloakUrl(action, issuer); // Passwords never follow an arbitrary form target.
    const cookie = page.headers.getSetCookie().map(value => value.split(";", 1)[0]).join("; ");
    let submitted = await read(action, { ...form({ username, password, credentialId: "" }), headers: { "Content-Type": "application/x-www-form-urlencoded", Cookie: cookie } });
    if (firstPassword !== undefined) {
      const cookies = new Map<string, string>();
      const remember = (headers: Headers) => {
        for (const value of headers.getSetCookie()) {
          const pair = value.split(";", 1)[0]!; cookies.set(pair.split("=", 1)[0]!, pair);
        }
      };
      remember(page.headers); remember(submitted.headers);
      const follow = async () => {
        for (let i = 0; i < 8 && [302, 303].includes(submitted.status); i++) {
          const next = submitted.headers.get("location");
          if (!next || next.startsWith(`${CALLBACK}?`)) break;
          assertLocalKeycloakUrl(next, issuer);
          submitted = await read(next, { headers: { Cookie: [...cookies.values()].join("; ") } });
          remember(submitted.headers);
        }
      };
      await follow();
      if (submitted.status !== 200 || !submitted.text.includes('name="password-new"') || !submitted.text.includes('name="password-confirm"')) {
        const forms = [...submitted.text.matchAll(/<form\b[^>]*\bid="([a-zA-Z0-9_-]+)"/gu)].map(match => match[1]);
        const fields = [...submitted.text.matchAll(/<input\b[^>]*\bname="([a-zA-Z0-9_-]+)"/gu)].map(match => match[1]);
        throw Error(`CANDIDATE_FIRST_PASSWORD_FORM_REQUIRED:${submitted.status}:${forms.join(',')}:${fields.join(',')}`);
      }
      const change = submitted.text.match(/<form\b[^>]*\baction="([^"]+)"/u)?.[1]?.replaceAll("&amp;", "&");
      if (!change) throw Error("CANDIDATE_FIRST_PASSWORD_ACTION_MISSING");
      assertLocalKeycloakUrl(change, issuer);
      submitted = await read(change, { ...form({ "password-new": firstPassword, "password-confirm": firstPassword }),
        headers: { "Content-Type": "application/x-www-form-urlencoded", Cookie: [...cookies.values()].join("; ") } });
      remember(submitted.headers);
      await follow();
    }
    const location = submitted.headers.get("location");
    if (submitted.status !== 302 || !location) {
      if (firstPassword !== undefined) {
        const forms = [...submitted.text.matchAll(/<form\b[^>]*\bid="([a-zA-Z0-9_-]+)"/gu)].map(match => match[1]);
        const fields = [...submitted.text.matchAll(/<input\b[^>]*\bname="([a-zA-Z0-9_-]+)"/gu)].map(match => match[1]);
        throw Error(`CANDIDATE_FIRST_LOGIN_INCOMPLETE:${submitted.status}:${forms.join(',')}:${fields.join(',')}`);
      }
      throw Error("CANDIDATE_LOGIN_NOT_COMPLETED");
    }
    const callback = new URL(location);
    if (`${callback.protocol}//${callback.host}${callback.pathname}` !== CALLBACK || callback.hash || callback.searchParams.get("state") !== state
      || !callback.searchParams.get("code") || callback.searchParams.has("error")) throw Error("CANDIDATE_CALLBACK_INVALID");
    return { code: callback.searchParams.get("code")!, verifier };
  }
  async function exchange(code: string, verifier: string) {
    return read(endpoint("token"), form({ grant_type: "authorization_code", client_id: "ido-mobile", code, code_verifier: verifier, redirect_uri: CALLBACK }));
  }
  return {
    read, endpoint, authorize, exchange,
    async login(username: string, password: string, firstPassword?: string) {
      const auth = await authorize(username, password, firstPassword); const response = await exchange(auth.code, auth.verifier);
      if (response.status !== 200) throw Error("CANDIDATE_CODE_EXCHANGE_REJECTED"); return tokenSet(response.text);
    },
    async refresh(token: string) { return read(endpoint("token"), form({ grant_type: "refresh_token", client_id: "ido-mobile", refresh_token: token })); },
    async revoke(token: string) { return read(endpoint("revoke"), form({ client_id: "ido-mobile", token_type_hint: "refresh_token", token })); },
    async passwordGrant(username: string, password: string) { return read(endpoint("token"), form({ grant_type: "password", client_id: "ido-mobile", username, password })); },
    tokenSet,
  };
}
