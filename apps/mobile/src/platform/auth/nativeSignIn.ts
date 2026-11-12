import { mobileApi } from "../../shared/api/mobileApi.ts";
import type { MobileApiClient } from "../network/apiClient.ts";
import { isMobileApiError } from "../network/apiError.ts";
import { MOBILE_OIDC_CLIENT_ID, MOBILE_OIDC_REDIRECT_URI } from "./oidcContract.ts";

/** In-app sign-in through the reviewed gateway (/api/mobile-auth): SMS code (the first SMS sign-in of a phone creates
 * the account with the user's consent), password, and SMS password reset. The gateway returns only an authorization
 * code; the session provider exchanges it with this sign-in's PKCE verifier, stores the session and re-reads the
 * account. Passwords and SMS codes are passed to one request and never kept here.
 */
export type NativeSignInAvailability = {
  readonly password: boolean;
  readonly sms: boolean;
  readonly policy: { readonly version: string; readonly termsUrl: string; readonly privacyUrl: string };
};
export type NativeSignInErrorCode = "INVALID_CODE" | "INVALID_GRANT" | "CONSENT_REQUIRED" | "PASSWORD_POLICY" | "UNREGISTERED_PHONE"
  | "PASSWORD_SESSION_CLEANUP_FAILED" | "PASSWORD_RESULT_UNCONFIRMED" | "PASSWORD_CHANGED_CONFIRMATION_REQUIRED" | "RATE_LIMITED" | "SECOND_FACTOR" | "REDIRECT_TO_WEB" | "ACCOUNT_CONFLICT" | "UNAVAILABLE" | "CANCELLED";
export class NativeSignInError extends Error {
  readonly code: NativeSignInErrorCode;
  constructor(code: NativeSignInErrorCode) { super(code); this.name = "NativeSignInError"; this.code = code; }
}
export type NativeSmsChallenge = { readonly challengeId: string; readonly expiresInSeconds: number; readonly resendAfterSeconds: number };
type Authorize = (challenge: string, signal: AbortSignal) => Promise<string>;
export type NativeSignInSession = { signInWithNativeChallenge(authorize: Authorize, signal: AbortSignal): Promise<void> };

const BASE = "/api/mobile-auth";
const PHONE = /^1[3-9][0-9]{9}$/u;
/** The consumer rule the gateway enforces too: 8–64 characters with a letter and a digit. */
export const nativePasswordAcceptable = (value: string) => value.length >= 8 && value.length <= 64 && /[A-Za-z]/u.test(value) && /\d/u.test(value);
export const normalizedMainlandPhone = (value: string) => {
  const digits = value.trim().replace(/^\+86/u, "").replace(/[\s-]/gu, "");
  return PHONE.test(digits) ? `+86${digits}` : null;
};

function mapError(error: unknown): NativeSignInError {
  if (error instanceof NativeSignInError) return error;
  if (error instanceof Error && (error.name === "AbortError" || (isMobileApiError(error) && error.kind === "cancelled"))) return new NativeSignInError("CANCELLED");
  if (error instanceof Error && "code" in error && error.code === "PASSWORD_SESSION_CLEANUP_FAILED") return new NativeSignInError("PASSWORD_SESSION_CLEANUP_FAILED");
  if (error instanceof Error && "code" in error && error.code === "PASSWORD_RESULT_UNCONFIRMED") return new NativeSignInError("PASSWORD_RESULT_UNCONFIRMED");
  if (!isMobileApiError(error)) return new NativeSignInError("UNAVAILABLE");
  if (error.code === "PASSWORD_RESET_OUTCOME_UNKNOWN" || error.details && typeof error.details === "object"
    && "outcome" in error.details && error.details.outcome === "unknown") return new NativeSignInError("PASSWORD_RESULT_UNCONFIRMED");
  if (error.code === "PASSWORD_RESET_CONFIRMATION_REQUIRED" || error.details && typeof error.details === "object"
    && "passwordChanged" in error.details && error.details.passwordChanged === true) return new NativeSignInError("PASSWORD_CHANGED_CONFIRMATION_REQUIRED");
  const known: Record<string, NativeSignInErrorCode> = {
    INVALID_CODE: "INVALID_CODE", INVALID_GRANT: "INVALID_GRANT", CONSENT_REQUIRED: "CONSENT_REQUIRED", PASSWORD_POLICY: "PASSWORD_POLICY",
    UNREGISTERED_PHONE: "UNREGISTERED_PHONE", SLOW_DOWN: "RATE_LIMITED", RATE_LIMITED: "RATE_LIMITED", INSUFFICIENT_AUTHORIZATION: "SECOND_FACTOR",
    REDIRECT_TO_WEB: "REDIRECT_TO_WEB", ACCOUNT_CONFLICT: "ACCOUNT_CONFLICT",
  };
  return new NativeSignInError(known[error.code] ?? "UNAVAILABLE");
}

export function createNativeSignIn(options: { api?: MobileApiClient; createBinding?: () => Promise<string> } = {}) {
  const api = options.api ?? mobileApi;
  // A random per-form value the SMS code is bound to (43 base64url characters), from the approved PKCE generator.
  const createBinding = options.createBinding ?? (async () => {
    // Loaded on first use so this module stays importable where the native auth SDK is not.
    const { AuthRequest, CodeChallengeMethod, ResponseType } = await import("expo-auth-session");
    const request = new AuthRequest({ clientId: MOBILE_OIDC_CLIENT_ID, redirectUri: MOBILE_OIDC_REDIRECT_URI, responseType: ResponseType.Code,
      usePKCE: true, codeChallengeMethod: CodeChallengeMethod.S256 });
    const config = await request.getAuthRequestConfigAsync();
    if (!config.codeChallenge || !/^[A-Za-z0-9_-]{43}$/u.test(config.codeChallenge)) throw new NativeSignInError("UNAVAILABLE");
    return config.codeChallenge;
  });
  let binding: Promise<string> | null = null;
  const smsBinding = () => (binding ??= createBinding().catch(error => { binding = null; throw error; }));
  const post = async (path: string, body: Record<string, string>, signal: AbortSignal) => {
    try { return await api.request<Record<string, unknown>>(`${BASE}/${path}`, { method: "POST", body, auth: "none", replayPolicy: "never", signal, timeoutMs: 15000 }); }
    catch (error) { throw mapError(error); }
  };
  const authorizationCode = (body: Record<string, unknown>) => {
    if (typeof body.authorization_code !== "string" || !/^[\x21-\x7e]{1,4096}$/u.test(body.authorization_code)) throw new NativeSignInError("UNAVAILABLE");
    return body.authorization_code;
  };
  async function complete(session: NativeSignInSession, path: string, fields: Record<string, string>, signal: AbortSignal) {
    let registered = false;
    try {
      await session.signInWithNativeChallenge(async (challenge, inner) => {
        const body = await post(path, { client_id: MOBILE_OIDC_CLIENT_ID, response_type: "code", code_challenge: challenge, code_challenge_method: "S256", ...fields }, inner);
        registered = body.registered === true;
        return authorizationCode(body);
      }, signal);
    } catch (error) { throw mapError(error); }
    // A used SMS code is gone; the next code needs a new binding as well.
    binding = null;
    return { registered };
  }
  return {
    async availability(signal: AbortSignal): Promise<NativeSignInAvailability> {
      let value: Record<string, unknown>;
      try { value = await api.request<Record<string, unknown>>(`${BASE}/availability`, { auth: "none", replayPolicy: "safe-read", signal }); }
      catch (error) { throw mapError(error); }
      const policy = value.policy as Record<string, unknown> | undefined;
      if (typeof value.password !== "boolean" || typeof value.sms !== "boolean" || !policy || typeof policy.version !== "string"
        || typeof policy.termsUrl !== "string" || !policy.termsUrl.startsWith("https://") || typeof policy.privacyUrl !== "string" || !policy.privacyUrl.startsWith("https://"))
        throw new NativeSignInError("UNAVAILABLE");
      return { password: value.password, sms: value.sms, policy: { version: policy.version, termsUrl: policy.termsUrl, privacyUrl: policy.privacyUrl } };
    },
    async sendCode(phone: string, purpose: "login" | "reset", signal: AbortSignal): Promise<NativeSmsChallenge> {
      const body = await post("sms", { client_id: MOBILE_OIDC_CLIENT_ID, login_hint: phone, purpose, sms_binding: await smsBinding() }, signal);
      const { sms_challenge: id, expires_in: expires, resend_after: resend } = body;
      if (typeof id !== "string" || !/^[\w-]{43}$/u.test(id) || !Number.isInteger(expires) || !Number.isInteger(resend)
        || (expires as number) < 1 || (expires as number) > 300 || (resend as number) < 1 || (resend as number) > 300) throw new NativeSignInError("UNAVAILABLE");
      return { challengeId: id, expiresInSeconds: expires as number, resendAfterSeconds: resend as number };
    },
    async signInWithCode(session: NativeSignInSession, input: { phone: string; challengeId: string; code: string; consentVersion: string | null }, signal: AbortSignal) {
      return complete(session, "challenge", { login_hint: input.phone, sms_challenge: input.challengeId, sms_code: input.code, sms_binding: await smsBinding(),
        ...(input.consentVersion ? { consent: input.consentVersion } : {}) }, signal);
    },
    async signInWithPassword(session: NativeSignInSession, input: { phone: string; password: string }, signal: AbortSignal) {
      return complete(session, "challenge", { login_hint: input.phone, password: input.password, scope: "openid profile email" }, signal);
    },
    async resetPassword(session: NativeSignInSession, input: { phone: string; challengeId: string; code: string; newPassword: string }, signal: AbortSignal) {
      return complete(session, "password-reset", { login_hint: input.phone, sms_challenge: input.challengeId, sms_code: input.code, sms_binding: await smsBinding(),
        new_password: input.newPassword }, signal);
    },
  };
}
export type NativeSignIn = ReturnType<typeof createNativeSignIn>;
