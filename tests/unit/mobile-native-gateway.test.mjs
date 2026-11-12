import assert from "node:assert/strict";
import test from "node:test";
import { createServer } from "node:http";
import { randomBytes } from "node:crypto";
import { createMobileNativeGateway } from "../../server/auth/mobileNativeGateway.ts";

async function fixture(t, { quota = true, provider = () => new Response(JSON.stringify({ authorization_code: "synthetic-code" }), { status: 200, headers: { "Content-Type": "application/json", "Cache-Control": "no-store" } }) } = {}) {
  const calls = [], quotas = [];
  const handler = createMobileNativeGateway({ issuer: "https://identity.example/realms/ido", gatewayClientId: "gateway", gatewaySecret: "s".repeat(40),
    mobileClientId: "ido-mobile", quotaSecret: randomBytes(32), quota: { reserve: async keys => { quotas.push(keys); if (quota instanceof Error) throw quota; return quota; } },
    networkIdentity: request => request.socket.remoteAddress,
    fetch: async (url, options) => { calls.push({ url, options }); return provider(); } });
  const server = createServer((request, reply) => { void handler(request, reply); });
  await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));
  t.after(async () => { server.closeAllConnections(); await new Promise(resolve => server.close(resolve)); });
  const form = new URLSearchParams({ client_id: "ido-mobile", response_type: "code", login_hint: "+8613800138000", password: "synthetic-password",
    code_challenge: "A".repeat(43), code_challenge_method: "S256" });
  return { calls, quotas, form, async post(body = form, headers = {}) {
    const result = await fetch(`http://127.0.0.1:${server.address().port}/realms/ido/ido-native-public/challenge`, { method: "POST", body,
      headers: { "Content-Type": "application/x-www-form-urlencoded", ...headers } });
    return { status: result.status, body: await result.json(), cache: result.headers.get("cache-control") };
  } };
}
test("gateway owns destination/client credentials and reserves hashed quotas", async t => {
  const f = await fixture(t); const result = await f.post();
  assert.equal(result.status, 200); assert.equal(result.cache, "no-store");
  assert.equal(f.calls[0].url, "https://identity.example/realms/ido/ido-native/challenge");
  const forwarded = new URLSearchParams(f.calls[0].options.body);
  assert.equal(forwarded.get("client_id"), "gateway"); assert.equal(forwarded.get("target_client_id"), "ido-mobile");
  assert.equal(f.calls[0].options.redirect, "error"); assert.equal(f.quotas[0].length, 3);
  assert.ok(f.quotas[0].every(key => /^[0-9a-f]{64}$/u.test(key.key)));
});
test("quota denial/storage failure never contacts identity provider", async t => {
  for (const [quota, status] of [[false, 429], [new Error("private-storage-details"), 503]]) {
    const f = await fixture(t, { quota }); const result = await f.post(); assert.equal(result.status, status); assert.equal(f.calls.length, 0);
    assert.ok(!JSON.stringify(result).includes("private-storage-details"));
  }
});
test("duplicate parameters, client injection and browser credentials fail closed", async t => {
  const f = await fixture(t);
  const duplicate = new URLSearchParams(f.form); duplicate.append("client_id", "evil"); assert.equal((await f.post(duplicate)).status, 400);
  const injected = new URLSearchParams(f.form); injected.set("target_client_id", "admin"); assert.equal((await f.post(injected)).status, 400);
  for (const headers of [{ Cookie: "sso=private" }, { Authorization: "Bearer private" }, { Origin: "https://evil.example" }]) assert.equal((await f.post(f.form, headers)).status, 400);
  assert.equal(f.calls.length, 0);
});
test("provider errors, unexpected tokens and oversized bodies cannot leak", async t => {
  for (const body of [{ authorization_code: "code", access_token: "private-token" }, { error: "invalid_client", error_description: "private-description" }, { data: "x".repeat(17000) }]) {
    const f = await fixture(t, { provider: () => new Response(JSON.stringify(body), { status: 200, headers: { "Content-Type": "application/json", "Cache-Control": "no-store" } }) });
    assert.deepEqual((await f.post()).body.error, "temporarily_unavailable");
  }
});

// SMS sign-in, first-sign-in registration and password reset (fake SMS delivery, memory store, fake identity).
async function smsFixture(t, provider, resetResult = "reset") {
  const { createMobileSmsChallengeService } = await import("../../server/auth/mobileSmsChallenge.ts");
  const challenges = new Map(), sent = [], registered = [], resets = [], calls = [];
  const store = {
    reserve: async () => true,
    put: async input => { challenges.set(input.id, { ...input, expiresAt: Date.now() + input.ttlMs }); },
    consume: async ({ id, digest, binding, now }) => {
      const row = challenges.get(id); if (!row) return null;
      if (row.expiresAt <= now || row.digest !== digest || row.binding !== binding) { if (--row.attempts <= 0) challenges.delete(id); return null; }
      challenges.delete(id); return { phone: row.phone };
    },
    remove: async id => { challenges.delete(id); },
  };
  const service = createMobileSmsChallengeService({ store, pepper: randomBytes(32), delivery: { sendVerificationCode: async input => { sent.push(input); } } });
  const handler = createMobileNativeGateway({ issuer: "https://identity.example/realms/ido", gatewayClientId: "gateway", gatewaySecret: "s".repeat(40),
    mobileClientId: "ido-mobile", quotaSecret: randomBytes(32), quota: { reserve: async () => true }, networkIdentity: request => request.socket.remoteAddress,
    fetch: async (url, options) => { const form = new URLSearchParams(options.body); calls.push(form); return provider(form, registered); },
    sms: { challenges: service, policyVersion: "2026-10", registrar: {
      registerVerifiedPhone: async input => { if (input.phone === "+8613800138055") throw Error("NATIVE_ACCOUNTS_CONFLICT"); registered.push(input); },
      resetPassword: async input => { if (input.phone === "+8613800138055") throw Error("NATIVE_ACCOUNTS_CONFLICT"); resets.push(input); return input.phone === "+8613800138099" ? "unregistered" : resetResult; } } } });
  const server = createServer((request, reply) => { void handler(request, reply); });
  await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));
  t.after(async () => { server.closeAllConnections(); await new Promise(resolve => server.close(resolve)); });
  const post = async (path, fields) => {
    const result = await fetch(`http://127.0.0.1:${server.address().port}/realms/ido/ido-native-public/${path}`, { method: "POST", body: new URLSearchParams(fields),
      headers: { "Content-Type": "application/x-www-form-urlencoded" } });
    return { status: result.status, body: await result.json() };
  };
  const device = { client_id: "ido-mobile", sms_binding: "F".repeat(43) };
  const pkce = { ...device, code_challenge: "B".repeat(43), code_challenge_method: "S256" };
  return { post, pkce, device, sent, registered, resets, calls };
}
const json = (status, body) => new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json", "Cache-Control": "no-store" } });
const wrong = code => (code === "000000" ? "111111" : "000000");

test("SMS sign-in forwards a proof only after the code bound to this sign-in is consumed", async t => {
  const f = await smsFixture(t, () => json(200, { authorization_code: "code" }));
  const sent = await f.post("sms", { ...f.device, login_hint: "+8613800138000", purpose: "login" });
  assert.equal(sent.status, 200); assert.match(sent.body.sms_challenge, /^[\w-]{43}$/u); assert.equal(f.sent[0].phone, "+8613800138000");
  const login = { ...f.pkce, response_type: "code", login_hint: "+8613800138000", sms_challenge: sent.body.sms_challenge };
  assert.deepEqual((await f.post("challenge", { ...login, sms_code: wrong(f.sent[0].code) })).body.error, "invalid_code");
  assert.equal(f.calls.length, 0);
  const ok = await f.post("challenge", { ...login, sms_code: f.sent[0].code });
  assert.deepEqual(ok, { status: 200, body: { authorization_code: "code" } });
  assert.equal(f.calls[0].get("proof"), "sms"); assert.equal(f.calls[0].get("password"), null); assert.equal(f.calls[0].get("client_id"), "gateway");
  assert.equal((await f.post("challenge", { ...login, sms_code: f.sent[0].code })).body.error, "invalid_code");  // Single use.
});
test("an SMS code requested for another sign-in, another phone or the reset purpose is refused", async t => {
  const f = await smsFixture(t, () => json(200, { authorization_code: "code" }));
  const sent = await f.post("sms", { ...f.device, login_hint: "+8613800138000", purpose: "reset" });
  const base = { ...f.pkce, response_type: "code", login_hint: "+8613800138000", sms_challenge: sent.body.sms_challenge, sms_code: f.sent[0].code };
  assert.equal((await f.post("challenge", base)).body.error, "invalid_code");  // A reset code cannot sign in.
  const other = await f.post("sms", { ...f.device, login_hint: "+8613800138000", purpose: "login" });
  assert.equal((await f.post("challenge", { ...base, sms_challenge: other.body.sms_challenge, sms_code: f.sent[1].code, sms_binding: "G".repeat(43) })).body.error, "invalid_code");
  const third = await f.post("sms", { ...f.device, login_hint: "+8613800138000", purpose: "login" });
  assert.equal((await f.post("challenge", { ...base, login_hint: "+8613800138001", sms_challenge: third.body.sms_challenge, sms_code: f.sent[2].code })).body.error, "invalid_code");
  assert.equal(f.calls.length, 0);
  for (const injected of [{ proof: "sms" }, { password: "x" }, { consent: "1999-01" }])
    assert.equal((await f.post("challenge", { ...base, ...injected })).status, 400);
});
test("first SMS sign-in registers the phone only with consent to the current policy", async t => {
  const provider = (form, registered) => registered.length ? json(200, { authorization_code: "new-code" }) : json(404, { error: "unregistered_phone" });
  const f = await smsFixture(t, provider);
  const attempt = async consent => {
    const sent = await f.post("sms", { ...f.device, login_hint: "+8613800138010", purpose: "login" });
    return f.post("challenge", { ...f.pkce, response_type: "code", login_hint: "+8613800138010", sms_challenge: sent.body.sms_challenge, sms_code: f.sent.at(-1).code, ...consent });
  };
  assert.deepEqual((await attempt({})).body.error, "consent_required"); assert.equal(f.registered.length, 0);
  const done = await attempt({ consent: "2026-10" });
  assert.deepEqual(done, { status: 200, body: { authorization_code: "new-code", registered: true } });
  assert.deepEqual(f.registered, [{ phone: "+8613800138010", policyVersion: "2026-10" }]);
});
test("a verified phone held by an account that cannot take it answers account_conflict, not a service outage", async t => {
  const f = await smsFixture(t, () => json(404, { error: "unregistered_phone" }));
  const sent = await f.post("sms", { ...f.device, login_hint: "+8613800138055", purpose: "login" });
  const login = await f.post("challenge", { ...f.pkce, response_type: "code", login_hint: "+8613800138055", sms_challenge: sent.body.sms_challenge, sms_code: f.sent.at(-1).code, consent: "2026-10" });
  assert.equal(login.status, 409); assert.equal(login.body.error, "account_conflict"); assert.equal(f.registered.length, 0);
});

test("password reset needs a reset code and the consumer password rule, then signs in with the new password", async t => {
  const f = await smsFixture(t, () => json(200, { authorization_code: "code" }));
  const sent = await f.post("sms", { ...f.device, login_hint: "+8613800138000", purpose: "reset" });
  const reset = { ...f.pkce, response_type: "code", login_hint: "+8613800138000", sms_challenge: sent.body.sms_challenge, sms_code: f.sent[0].code };
  for (const weak of ["short1", "allletters", "12345678"]) assert.deepEqual((await f.post("password-reset", { ...reset, new_password: weak })).body.error, "password_policy");
  const ok = await f.post("password-reset", { ...reset, new_password: "newpass2026" });
  assert.deepEqual(ok, { status: 200, body: { authorization_code: "code" } });
  assert.deepEqual(f.resets, [{ phone: "+8613800138000", password: "newpass2026" }]);
  assert.equal(f.calls[0].get("password"), "newpass2026"); assert.equal(f.calls[0].get("proof"), null);
  const unknown = await f.post("sms", { ...f.device, login_hint: "+8613800138099", purpose: "reset" });
  assert.equal(unknown.status, 200);  // Sending never reveals whether the phone has an account.
  assert.deepEqual((await f.post("password-reset", { ...reset, login_hint: "+8613800138099", sms_challenge: unknown.body.sms_challenge, sms_code: f.sent[1].code, new_password: "newpass2026" })).body.error, "unregistered_phone");
});
test("password sign-in never reveals an unregistered phone; SMS routes are off without SMS", async t => {
  const f = await fixture(t, { provider: () => json(404, { error: "unregistered_phone" }) });
  assert.deepEqual((await f.post()).body.error, "invalid_grant");
  const sms = new URLSearchParams(f.form); sms.delete("password"); sms.set("sms_challenge", "A".repeat(43)); sms.set("sms_code", "123456");
  assert.deepEqual((await f.post(sms)).body.error, "sms_unavailable");
});

test("the App's typed client may send a flat JSON object; errors carry code and the TOTP challenge its details", async t => {
  const totp = { error: "insufficient_authorization", challenge: "totp", auth_session: "E".repeat(43), expires_in: 120 };
  const f = await fixture(t, { provider: () => new Response(JSON.stringify(totp), { status: 403, headers: { "Content-Type": "application/json", "Cache-Control": "no-store" } }) });
  const json = await f.post(JSON.stringify(Object.fromEntries(f.form)), { "Content-Type": "application/json" });
  assert.equal(json.status, 403);
  assert.deepEqual(json.body, { ...totp, code: "INSUFFICIENT_AUTHORIZATION", details: { challenge: "totp", auth_session: "E".repeat(43), expires_in: 120 } });
  assert.equal(new URLSearchParams(f.calls[0].options.body).get("login_hint"), "+8613800138000");
  for (const body of [JSON.stringify({ ...Object.fromEntries(f.form), password: ["a", "b"] }), JSON.stringify([1]), "{not json"])
    assert.equal((await f.post(body, { "Content-Type": "application/json" })).body.code, "INVALID_REQUEST");
  assert.equal(f.calls.length, 1);
});


async function requestReset(f) {
  const sent = await f.post("sms", { ...f.device, login_hint: "+8613800138000", purpose: "reset" });
  return { ...f.pkce, response_type: "code", login_hint: "+8613800138000", sms_challenge: sent.body.sms_challenge,
    sms_code: f.sent.at(-1).code, new_password: "newpass2026" };
}
test("password reset cannot issue a login code until the credential write and old-session revocation are confirmed", async t => {
  for (const [resetResult, code, details] of [
    ["confirmation_required", "PASSWORD_RESET_CONFIRMATION_REQUIRED", { passwordChanged: true }],
    ["outcome_unknown", "PASSWORD_RESET_OUTCOME_UNKNOWN", { confirmationRequired: true, outcome: "unknown" }],
  ]) {
    const f = await smsFixture(t, () => json(200, { authorization_code: "must-not-issue" }), resetResult);
    const request = await requestReset(f), result = await f.post("password-reset", request);
    assert.equal(result.status, 503); assert.equal(result.body.code, code); assert.deepEqual(result.body.details, details);
    assert.equal(f.calls.length, 0); assert.equal(f.resets.length, 1);
    assert.equal((await f.post("password-reset", request)).body.code, "INVALID_CODE");
    assert.equal(f.resets.length, 1);  // A retry must not silently repeat a credential write.
    assert.ok(!JSON.stringify(result).includes("newpass2026"));
  }
});
test("MFA remains enforced after password change, and its challenge retains the changed-password marker", async t => {
  const f = await smsFixture(t, () => json(403, { error: "insufficient_authorization", challenge: "totp", auth_session: "T".repeat(43), expires_in: 120 }));
  const result = await f.post("password-reset", await requestReset(f));
  assert.equal(result.status, 403); assert.equal(result.body.code, "INSUFFICIENT_AUTHORIZATION");
  assert.deepEqual(result.body.details, { passwordChanged: true, challenge: "totp", auth_session: "T".repeat(43), expires_in: 120 });
  assert.equal(f.calls[0].get("login_hint"), "+8613800138000");
  assert.equal(f.calls[0].get("code_challenge"), f.pkce.code_challenge);
  assert.equal(f.calls[0].get("password"), "newpass2026");
});
test("post-reset authorization errors and transport failure never imply the password stayed unchanged", async t => {
  for (const provider of [() => json(403, { error: "redirect_to_web" }), () => json(503, { error: "private-error" }),
    () => { throw Error("private-provider-details"); }]) {
    const f = await smsFixture(t, provider);
    const result = await f.post("password-reset", await requestReset(f));
    assert.ok(result.status >= 400); assert.equal(result.body.details.passwordChanged, true);
    assert.ok(!JSON.stringify(result).includes("private-"));
  }
});
