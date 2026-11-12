import { createHash, createHmac } from "node:crypto";
import type { IncomingMessage, ServerResponse } from "node:http";
import { MobileSmsError, normalizeMobilePhone, type createMobileSmsChallengeService } from "./mobileSmsChallenge.ts";

export interface NativeLoginQuota {
  /** Atomic shared-store reservation. False denies; storage errors fail closed. */
  reserve(keys: readonly { key: string; limit: number; windowMs: number }[]): Promise<boolean>;
}
/** Consumer accounts behind a phone the gateway has just verified by SMS. Server-side identity credentials only. */
export interface NativeAccountRegistrar {
  /** Creates (or reconciles a concurrent creation of) the password-less account for this phone, with the consent given. */
  registerVerifiedPhone(input: { phone: string; policyVersion: string }): Promise<void>;
  /** Sets the password and revokes old sessions on the one account bound to this phone. Confirmation-required
   * means the password was changed but revocation was not confirmed; unknown means the write outcome is unknown. */
  resetPassword(input: { phone: string; password: string }): Promise<"reset" | "unregistered" | "policy" | "confirmation_required" | "outcome_unknown">;
}
type GatewayOptions = {
  issuer: string;
  gatewayClientId: string;
  gatewaySecret: string;
  mobileClientId: string;
  quotaSecret: Uint8Array;
  quota: NativeLoginQuota;
  /** Must use an explicitly trusted proxy policy; never trust arbitrary X-Forwarded-For. */
  networkIdentity(request: IncomingMessage): string | null;
  fetch?: typeof globalThis.fetch;
  /** Public route prefix (default: the issuer path + /ido-native-public); the API mounts it under /api/mobile-auth. */
  publicBase?: string;
  /** SMS sign-in, first-sign-in registration and password reset; absent until SMS delivery is configured. */
  sms?: { challenges: ReturnType<typeof createMobileSmsChallengeService>; registrar: NativeAccountRegistrar; policyVersion: string };
};
type Result = { status: number; body: Record<string, unknown> };
const PASSWORD_FIELDS = new Set(["client_id", "response_type", "scope", "login_hint", "password", "code_challenge", "code_challenge_method", "auth_session", "otp"]);
const SMS_LOGIN_FIELDS = new Set(["client_id", "response_type", "scope", "login_hint", "code_challenge", "code_challenge_method", "sms_challenge", "sms_code", "sms_binding", "consent"]);
const SMS_SEND_FIELDS = new Set(["client_id", "login_hint", "sms_binding", "purpose"]);
const RESET_FIELDS = new Set(["client_id", "response_type", "login_hint", "code_challenge", "code_challenge_method", "sms_challenge", "sms_code", "sms_binding", "new_password"]);
const response = (status: number, error: string): Result => ({ status, body: { error } });
const unavailable = () => response(503, "temporarily_unavailable");
/** The phone is verified but belongs to an account that cannot take it (another phone, disabled, or held elsewhere). */
const conflict = (error: unknown) => { if (error instanceof Error && error.message === "NATIVE_ACCOUNTS_CONFLICT") return response(409, "account_conflict"); throw error; };
/** Consumer password rule (APP accounts): 8–64 characters with at least one letter and one digit. */
export const consumerPasswordAcceptable = (value: string) => value.length >= 8 && value.length <= 64 && /[A-Za-z]/u.test(value) && /\d/u.test(value);

/** A form, or (the App's typed client) a flat JSON object of strings; anything else is refused. */
function parseBody(text: string, contentType: string): URLSearchParams | null {
  if (!/^application\/json/iu.test(contentType)) return new URLSearchParams(text);
  try {
    const value: unknown = JSON.parse(text);
    if (!value || typeof value !== "object" || Array.isArray(value) || Object.values(value).some(item => typeof item !== "string")) return null;
    return new URLSearchParams(value as Record<string, string>);
  } catch { return null; }
}

/** Explicitly mounted only after candidate review; never proxies an arbitrary URL,
 * client, Cookie, Authorization or raw provider response from the caller. */
export function createMobileNativeGateway(options: GatewayOptions) {
  const issuer = new URL(options.issuer);
  if (issuer.protocol !== "https:" || issuer.username || issuer.password || issuer.search || issuer.hash
    || options.quotaSecret.byteLength < 32 || options.gatewaySecret.length < 32
    || !/^[\w.-]{1,128}$/u.test(options.gatewayClientId) || !/^[\w.-]{1,128}$/u.test(options.mobileClientId)
    || options.sms && !/^[A-Za-z0-9._-]{1,64}$/u.test(options.sms.policyVersion)
    || options.publicBase !== undefined && !/^(?:\/[a-z0-9-]+)+$/u.test(options.publicBase)) throw Error("Native gateway configuration unavailable");
  const endpoint = `${issuer.href.replace(/\/+$/u, "")}/ido-native/challenge`;
  const base = options.publicBase ?? `${issuer.pathname.replace(/\/+$/u, "")}/ido-native-public`;
  const secret = Buffer.from(options.quotaSecret);
  const digest = (kind: string, value: string) => createHmac("sha256", secret).update(`${kind}:${value}`).digest("hex");
  // An SMS code is bound to its purpose and to a random value the requesting App instance holds (sms_binding), so
  // someone who only sees the SMS cannot use it from another device. The App asks for the code before it creates the
  // sign-in's PKCE challenge, so the binding cannot be that challenge.
  const binding = (purpose: "login" | "reset", smsBinding: string) => createHash("sha256").update(`${purpose}:${smsBinding}`).digest("base64url");
  const authorization = `Basic ${Buffer.from(`${options.gatewayClientId}:${options.gatewaySecret}`).toString("base64")}`;

  function shape(form: URLSearchParams, allowed: Set<string>) {
    const fields = [...form.keys()];
    return fields.length === new Set(fields).size && fields.every(key => allowed.has(key)) && form.get("client_id") === options.mobileClientId;
  }
  const pkce = (form: URLSearchParams) => /^[\w-]{43}$/u.test(form.get("code_challenge") ?? "") && form.get("code_challenge_method") === "S256";
  const phoneOf = (form: URLSearchParams) => /^\+861[3-9][0-9]{9}$/u.test(form.get("login_hint") ?? "") ? form.get("login_hint")! : null;
  const smsBound = (form: URLSearchParams) => /^[\w-]{43}$/u.test(form.get("sms_binding") ?? "");
  const smsProof = (form: URLSearchParams) => /^[\w-]{43}$/u.test(form.get("sms_challenge") ?? "") && /^[0-9]{6}$/u.test(form.get("sms_code") ?? "") && smsBound(form);
  const reserve = (network: string, kind: string, value: string) => options.quota.reserve([
    { key: digest("global", "native"), limit: 1000, windowMs: 60000 },
    { key: digest("network", network), limit: 30, windowMs: 60000 },
    { key: digest(kind, value), limit: 10, windowMs: 300000 },
  ]);
  async function verifySms(form: URLSearchParams, purpose: "login" | "reset", phone: string) {
    try {
      const { verifiedPhone } = await options.sms!.challenges.verify(form.get("sms_challenge")!, form.get("sms_code")!, binding(purpose, form.get("sms_binding")!));
      return verifiedPhone === phone;
    } catch (error) {
      if (error instanceof MobileSmsError && error.code === "INVALID_CODE") return false;
      throw error;
    }
  }

  /** The one upstream call: the identity extension, as the gateway client. Returns a sanitized result. */
  async function upstream(payload: URLSearchParams, signal: AbortSignal): Promise<Result> {
    payload.set("client_id", options.gatewayClientId); payload.set("target_client_id", options.mobileClientId);
    const reply = await (options.fetch ?? globalThis.fetch)(endpoint, { method: "POST", redirect: "error", credentials: "omit", cache: "no-store", signal,
      headers: { Authorization: authorization, "Content-Type": "application/x-www-form-urlencoded", Accept: "application/json" }, body: payload.toString() });
    if (reply.redirected || reply.url && reply.url !== endpoint
      || !/^application\/json(?:\s*;|$)/iu.test(reply.headers.get("content-type") ?? "")
      || !/(?:^|,)\s*no-store\s*(?:,|$)/iu.test(reply.headers.get("cache-control") ?? "")) return unavailable();
    const reader = reply.body?.getReader();
    if (!reader) return unavailable();
    let size = 0; const chunks: Uint8Array[] = [];
    try {
      for (;;) { const part = await reader.read(); if (part.done) break; size += part.value.byteLength;
        if (size > 16384) return unavailable(); chunks.push(part.value); }
    } finally { await reader.cancel(); }
    const body: unknown = JSON.parse(Buffer.concat(chunks).toString("utf8"));
    if (!body || typeof body !== "object" || Array.isArray(body)) return unavailable();
    const data = body as Record<string, unknown>;
    if (["access_token", "refresh_token", "id_token"].some(key => key in data)) return unavailable();
    if (reply.status === 200 && typeof data.authorization_code === "string" && /^[\x21-\x7e]{1,4096}$/u.test(data.authorization_code)
      && !("error" in data) && !("auth_session" in data)) return { status: 200, body: { authorization_code: data.authorization_code } };
    if ("authorization_code" in data) return unavailable();
    if (reply.status === 403 && data.error === "insufficient_authorization" && data.challenge === "totp"
      && typeof data.auth_session === "string" && /^[\w-]{43}$/u.test(data.auth_session)
      && typeof data.expires_in === "number" && Number.isInteger(data.expires_in) && data.expires_in > 0 && data.expires_in <= 300)
      return { status: 403, body: { error: data.error, challenge: "totp", auth_session: data.auth_session, expires_in: data.expires_in } };
    if (reply.status === 400 && ["invalid_grant", "invalid_session"].includes(String(data.error))) return response(400, String(data.error));
    if (reply.status === 403 && data.error === "redirect_to_web") return response(403, "redirect_to_web");
    if (reply.status === 404 && data.error === "unregistered_phone") return response(404, "unregistered_phone");
    if (reply.status === 429) return response(429, "slow_down");
    return unavailable();
  }
  const passwordPayload = (form: URLSearchParams, phone: string, password: string) => new URLSearchParams({ response_type: "code", login_hint: phone, password,
    code_challenge: form.get("code_challenge")!, code_challenge_method: "S256", ...(form.has("scope") ? { scope: form.get("scope")! } : {}) });

  async function passwordOrOtp(form: URLSearchParams, network: string, signal: AbortSignal): Promise<Result> {
    if (!shape(form, PASSWORD_FIELDS) || form.get("response_type") !== "code") return response(400, "invalid_request");
    const handle = form.get("auth_session"), phone = form.get("login_hint");
    if (handle !== null) {
      if (!/^[\w-]{43}$/u.test(handle) || !/^[0-9]{6,8}$/u.test(form.get("otp") ?? "")
        || ["password", "login_hint", "code_challenge", "code_challenge_method", "scope"].some(key => form.has(key))) return response(400, "invalid_request");
    } else if (!/^\+861[3-9][0-9]{9}$/u.test(phone ?? "") || !(form.get("password")?.length)
      || form.get("password")!.length > 4096 || !pkce(form) || form.has("otp")
      || form.has("scope") && form.get("scope") !== "openid profile email") return response(400, "invalid_request");
    if (!await reserve(network, handle ? "handle" : "phone", handle ?? phone!)) return response(429, "slow_down");
    if (signal.aborted) return unavailable();
    // The upstream never receives a proof field from the App: the SMS proof is set only below, after verification.
    const result = await upstream(new URLSearchParams(form), signal);
    return result.status === 404 ? response(400, "invalid_grant") : result;
  }

  async function smsLogin(form: URLSearchParams, network: string, signal: AbortSignal): Promise<Result> {
    const phone = phoneOf(form);
    if (!shape(form, SMS_LOGIN_FIELDS) || form.get("response_type") !== "code" || !phone || !pkce(form) || !smsProof(form)
      || form.has("consent") && form.get("consent") !== options.sms!.policyVersion
      || form.has("scope") && form.get("scope") !== "openid profile email") return response(400, "invalid_request");
    if (!await reserve(network, "phone", phone)) return response(429, "slow_down");
    if (!await verifySms(form, "login", phone)) return response(400, "invalid_code");
    if (signal.aborted) return unavailable();
    const payload = () => new URLSearchParams({ response_type: "code", login_hint: phone, proof: "sms", code_challenge: form.get("code_challenge")!,
      code_challenge_method: "S256", ...(form.has("scope") ? { scope: form.get("scope")! } : {}) });
    const first = await upstream(payload(), signal);
    if (first.status !== 404) return first;
    // First sign-in with a verified, unregistered phone creates the account only with the user's explicit consent.
    // The code is already used; without consent the App asks for it and the user requests a new code.
    if (form.get("consent") !== options.sms!.policyVersion) return response(400, "consent_required");
    try { await options.sms!.registrar.registerVerifiedPhone({ phone, policyVersion: options.sms!.policyVersion }); }
    catch (error) { return conflict(error); }
    const registered = await upstream(payload(), signal);
    if (registered.status === 404) return unavailable();
    return registered.status === 200 || registered.status === 403 ? { status: registered.status, body: { ...registered.body, registered: true } } : registered;
  }

  async function sendSms(form: URLSearchParams, network: string): Promise<Result> {
    const purpose = form.get("purpose");
    if (!shape(form, SMS_SEND_FIELDS) || !phoneOf(form) || !smsBound(form) || purpose !== "login" && purpose !== "reset") return response(400, "invalid_request");
    try {
      // The same answer whether or not the phone has an account: sending never reveals registration.
      const sent = await options.sms!.challenges.request(normalizeMobilePhone(phoneOf(form)!), binding(purpose, form.get("sms_binding")!), network);
      return { status: 200, body: { sms_challenge: sent.challengeId, expires_in: sent.expiresInSeconds, resend_after: sent.resendAfterSeconds } };
    } catch (error) {
      if (error instanceof MobileSmsError && error.code === "RATE_LIMITED") return response(429, "slow_down");
      if (error instanceof MobileSmsError && error.code === "INVALID_INPUT") return response(400, "invalid_request");
      return unavailable();
    }
  }

  async function resetPassword(form: URLSearchParams, network: string, signal: AbortSignal): Promise<Result> {
    const phone = phoneOf(form), password = form.get("new_password") ?? "";
    if (!shape(form, RESET_FIELDS) || form.get("response_type") !== "code" || !phone || !pkce(form) || !smsProof(form)) return response(400, "invalid_request");
    if (!consumerPasswordAcceptable(password)) return response(400, "password_policy");
    if (!await reserve(network, "phone", phone)) return response(429, "slow_down");
    if (!await verifySms(form, "reset", phone)) return response(400, "invalid_code");
    if (signal.aborted) return unavailable();
    // The phone is proven, so saying it has no account reveals nothing new to its holder.
    let reset: Awaited<ReturnType<NativeAccountRegistrar["resetPassword"]>>;
    try { reset = await options.sms!.registrar.resetPassword({ phone, password }); }
    catch (error) { return conflict(error); }
    if (reset === "unregistered") return response(404, "unregistered_phone");
    if (reset === "policy") return response(400, "password_policy");
    if (reset === "outcome_unknown") return { status: 503, body: { error: "password_reset_outcome_unknown", details: { confirmationRequired: true, outcome: "unknown" } } };
    const changed = (result: Result): Result => ({ ...result, body: { ...result.body, details: { passwordChanged: true } } });
    const confirmationRequired = () => changed(response(503, "password_reset_confirmation_required"));
    if (reset === "confirmation_required" || signal.aborted) return confirmationRequired();
    // Only a confirmed password write AND old-session revocation may start the fresh password/PKCE flow.
    // A later MFA/required-action/provider failure cannot undo the password change: keep its error and mark it.
    try {
      const result = await upstream(passwordPayload(form, phone, password), signal);
      if (result.status === 200) return result;
      return changed(result.status === 404 ? unavailable() : result);
    } catch { return confirmationRequired(); }
  }

  const routes: Record<string, (form: URLSearchParams, network: string, signal: AbortSignal) => Promise<Result>> = {
    [`${base}/challenge`]: (form, network, signal) => form.has("sms_challenge") || form.has("sms_code") || form.has("sms_binding")
      ? options.sms ? smsLogin(form, network, signal) : Promise.resolve(response(503, "sms_unavailable")) : passwordOrOtp(form, network, signal),
    [`${base}/sms`]: (form, network) => options.sms ? sendSms(form, network) : Promise.resolve(response(503, "sms_unavailable")),
    [`${base}/password-reset`]: (form, network, signal) => options.sms ? resetPassword(form, network, signal) : Promise.resolve(response(503, "sms_unavailable")),
  };

  return async (request: IncomingMessage, reply: ServerResponse): Promise<void> => {
    const controller = new AbortController();
    const timer = setTimeout(() => { controller.abort(); request.destroy(); }, 15000);
    const cancel = () => controller.abort(); request.once("aborted", cancel); reply.once("close", cancel);
    let result = unavailable();
    try {
      const route = request.method === "POST" && request.url ? routes[request.url] : undefined;
      if (!route) result = response(404, "not_found");
      else if (request.headers.cookie || request.headers.authorization || request.headers.origin
        || !/^application\/(?:x-www-form-urlencoded|json)(?:\s*;|$)/iu.test(request.headers["content-type"] ?? "")) result = response(400, "invalid_request");
      else {
        const network = options.networkIdentity(request);
        if (network && network.length <= 256) {
          let size = 0; const chunks: Buffer[] = [];
          for await (const chunk of request) { size += chunk.length; if (size > 32768) { controller.abort(); break; } chunks.push(Buffer.from(chunk)); }
          const form = controller.signal.aborted ? null : parseBody(Buffer.concat(chunks).toString("utf8"), request.headers["content-type"]!);
          result = controller.signal.aborted ? response(413, "invalid_request") : form ? await route(form, network, controller.signal) : response(400, "invalid_request");
        }
      }
    } catch { result = unavailable(); }
    finally { clearTimeout(timer); controller.abort(); request.off("aborted", cancel); reply.off("close", cancel); }
    // The App's typed API client reads `code` (and `details`) from error bodies.
    if (typeof result.body.error === "string") result = { status: result.status, body: { ...result.body, code: result.body.error.toUpperCase(),
      ...(result.body.challenge === "totp" ? { details: { ...(result.body.details && typeof result.body.details === "object" && !Array.isArray(result.body.details) ? result.body.details : {}),
        challenge: "totp", auth_session: result.body.auth_session, expires_in: result.body.expires_in } } : {}) } };
    if (!reply.destroyed) { reply.writeHead(result.status, { "Content-Type": "application/json", "Cache-Control": "no-store", Pragma: "no-cache", "X-Content-Type-Options": "nosniff",
      ...(result.status === 429 ? { "Retry-After": "60" } : {}) }); reply.end(JSON.stringify(result.body)); }
  };
}
