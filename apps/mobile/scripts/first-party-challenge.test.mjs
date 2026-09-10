import assert from "node:assert/strict";
import test from "node:test";
import { createFirstPartyChallengeFlow, parseFirstPartyChallenge } from "../spikes/first-party-phone-auth/src/firstPartyChallenge.ts";

const pkce = "a".repeat(43);
const otpResult = { kind: "otp", authSession: "synthetic-session", expiresIn: 60 };
test("only a code response is accepted, never tokens or mixed success/error", () => {
  assert.deepEqual(parseFirstPartyChallenge(200, { authorization_code: "synthetic-code" }), { kind: "code", authorizationCode: "synthetic-code" });
  for (const body of [null, [], { access_token: "synthetic" }, { authorization_code: "x", error: "invalid_grant" }, { authorization_code: "x", auth_session: "x" }]) {
    assert.throws(() => parseFirstPartyChallenge(200, body), { code: "PROTOCOL" });
  }
  assert.throws(() => parseFirstPartyChallenge(403, { authorization_code: "x" }), { code: "PROTOCOL" });
});
test("MFA and required actions never become a code or open a browser", () => {
  assert.deepEqual(parseFirstPartyChallenge(403, { error: "insufficient_authorization", challenge: "totp", auth_session: "synthetic-session", expires_in: 60 }), otpResult);
  for (const body of [{ error: "redirect_to_web", request_uri: "https://untrusted.example" }, { error: "insufficient_authorization", challenge: "webauthn" }]) {
    assert.deepEqual(parseFirstPartyChallenge(403, body), { kind: "interaction-required" });
  }
  for (const expires_in of [0, 301, "60", Infinity]) assert.throws(() => parseFirstPartyChallenge(403, { error: "insufficient_authorization", challenge: "totp", auth_session: "x", expires_in }), { code: "PROTOCOL" });
});
test("account errors are generic and provider text is discarded", () => {
  assert.deepEqual(parseFirstPartyChallenge(400, { error: "invalid_grant", error_description: "private-data" }), { kind: "rejected" });
  assert.deepEqual(parseFirstPartyChallenge(400, { error: "invalid_session" }), { kind: "expired" });
  assert.deepEqual(parseFirstPartyChallenge(429, {}), { kind: "rate-limited" });
});
test("OTP uses rotated session, never resubmits password; success consumes challenge", async () => {
  const requests = [];
  const flow = createFirstPartyChallengeFlow(async request => {
    requests.push(request);
    return requests.length < 3 ? { ...otpResult, authSession: `session-${requests.length}` } : { kind: "code", authorizationCode: "synthetic-code" };
  });
  await flow.password(" user ", " synthetic-password ", pkce);
  await flow.otp("123456");
  await flow.otp("123456");
  assert.equal(requests[0].password, " synthetic-password ");
  assert.deepEqual(requests[1], { kind: "otp", authSession: "session-1", otp: "123456" });
  assert.equal(requests[2].authSession, "session-2");
  await assert.rejects(flow.otp("123456"), { code: "EXPIRED" });
});
test("expired challenge cannot call transport", async () => {
  let time = 0, calls = 0;
  const flow = createFirstPartyChallengeFlow(async () => { calls++; return otpResult; }, () => time);
  await flow.password("user", "synthetic-password", pkce);
  time = 60000;
  await assert.rejects(flow.otp("123456"), { code: "EXPIRED" });
  assert.equal(calls, 1);
});
test("duplicate submits are blocked and a cancelled late result cannot restore a challenge", async () => {
  let resolve;
  const flow = createFirstPartyChallengeFlow(() => new Promise(done => { resolve = done; }));
  const pending = flow.password("user", "synthetic-password", pkce);
  await assert.rejects(flow.password("user", "synthetic-password", pkce), { code: "BUSY" });
  flow.cancel();
  resolve(otpResult);
  await assert.rejects(pending, { code: "CANCELLED" });
  await assert.rejects(flow.otp("123456"), { code: "EXPIRED" });
});
test("raw transport failures never escape into logs or UI", async () => {
  const flow = createFirstPartyChallengeFlow(async () => { throw new Error("synthetic-private-payload"); });
  await assert.rejects(flow.password("user", "synthetic-password", pkce), error => {
    assert.equal(error.code, "UNAVAILABLE");
    assert.equal(error.cause, undefined);
    assert.equal(String(error).includes("synthetic-private-payload"), false);
    return true;
  });
});
test("invalid local input is rejected before credentials are sent", async () => {
  const flow = createFirstPartyChallengeFlow(async () => assert.fail("must not send"));
  await assert.rejects(flow.password("", "synthetic-password", pkce), { code: "INVALID_INPUT" });
  await assert.rejects(flow.password("user", "synthetic-password", "invalid"), { code: "INVALID_INPUT" });
});
