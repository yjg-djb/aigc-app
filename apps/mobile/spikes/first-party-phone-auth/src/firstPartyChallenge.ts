/** IDO native challenge profile v1 (experimental, not wired into sign-in).
 * A challenge is not an authenticated session. Only the existing OIDC adapter
 * may exchange its final code and persist tokens after provider acceptance.
 */
export type FirstPartyChallengeResult =
  | { readonly kind: "code"; readonly authorizationCode: string }
  | { readonly kind: "otp"; readonly authSession: string; readonly expiresIn: number }
  | { readonly kind: "rejected" }
  | { readonly kind: "interaction-required" }
  | { readonly kind: "expired" }
  | { readonly kind: "rate-limited" };

export class FirstPartyChallengeError extends Error {
  readonly code: "PROTOCOL" | "BUSY" | "CANCELLED" | "EXPIRED" | "INVALID_INPUT" | "UNAVAILABLE";
  constructor(code: FirstPartyChallengeError["code"]) {
    super("应用内认证未完成，请重新尝试或联系支持。");
    this.name = "FirstPartyChallengeError";
    this.code = code;
  }
}

const opaque = (value: unknown): value is string => typeof value === "string"
  && value.length >= 1 && value.length <= 4096 && !/\s/u.test(value)
  && !Array.from(value).some(character => character.charCodeAt(0) < 32 || character.charCodeAt(0) === 127);

/** Strict IDO profile parser; never propagate provider descriptions or raw bodies. */
export function parseFirstPartyChallenge(status: number, body: unknown): FirstPartyChallengeResult {
  if (!body || typeof body !== "object" || Array.isArray(body)) throw new FirstPartyChallengeError("PROTOCOL");
  const data = body as Record<string, unknown>;
  if ("access_token" in data || "refresh_token" in data || "id_token" in data) throw new FirstPartyChallengeError("PROTOCOL");
  if (status === 200 && opaque(data.authorization_code) && !("error" in data) && !("auth_session" in data)) {
    return { kind: "code", authorizationCode: data.authorization_code };
  }
  if ("authorization_code" in data) throw new FirstPartyChallengeError("PROTOCOL");
  if (status === 403 && data.error === "insufficient_authorization") {
    if (data.challenge !== "totp") return { kind: "interaction-required" };
    if (!opaque(data.auth_session) || typeof data.expires_in !== "number"
      || !Number.isSafeInteger(data.expires_in) || data.expires_in < 1 || data.expires_in > 300) {
      throw new FirstPartyChallengeError("PROTOCOL");
    }
    return { kind: "otp", authSession: data.auth_session, expiresIn: data.expires_in };
  }
  if (status === 403 && data.error === "redirect_to_web") return { kind: "interaction-required" };
  if (status === 400 && data.error === "invalid_session") return { kind: "expired" };
  if (status === 400 && data.error === "invalid_grant") return { kind: "rejected" };
  if (status === 429) return { kind: "rate-limited" };
  throw new FirstPartyChallengeError("PROTOCOL");
}

export type FirstPartyChallengeRequest =
  | { readonly kind: "password"; readonly username: string; readonly password: string; readonly codeChallenge: string }
  | { readonly kind: "otp"; readonly authSession: string; readonly otp: string };

export type FirstPartyChallengeTransport = (request: FirstPartyChallengeRequest, signal: AbortSignal) => Promise<FirstPartyChallengeResult>;

/** Owns only a short-lived challenge; no password, token, or account state is retained.
 * Provider enforces expiry/replay/rate/MFA policy; client checks are UX safeguards.
 */
export function createFirstPartyChallengeFlow(transport: FirstPartyChallengeTransport, now = Date.now) {
  let generation = 0;
  let active: AbortController | null = null;
  let challenge: { authSession: string; expiresAt: number } | null = null;
  async function send(request: FirstPartyChallengeRequest): Promise<FirstPartyChallengeResult> {
    if (active) throw new FirstPartyChallengeError("BUSY");
    const captured = generation;
    const controller = new AbortController();
    active = controller;
    challenge = null;
    try {
      const result = await transport(request, controller.signal);
      if (generation !== captured) throw new FirstPartyChallengeError("CANCELLED");
      if (result.kind === "otp") challenge = { authSession: result.authSession, expiresAt: now() + result.expiresIn * 1000 };
      return result;
    } catch (error) {
      if (generation !== captured) throw new FirstPartyChallengeError("CANCELLED");
      if (error instanceof FirstPartyChallengeError) throw error;
      // Transport exceptions can contain request bodies. Do not attach a cause.
      throw new FirstPartyChallengeError("UNAVAILABLE");
    } finally {
      if (active === controller) active = null;
    }
  }
  return {
    password(username: string, password: string, codeChallenge: string) {
      if (!username.trim() || username.length > 320 || !password || password.length > 4096
        || !/^[A-Za-z0-9_-]{43}$/u.test(codeChallenge)) return Promise.reject(new FirstPartyChallengeError("INVALID_INPUT"));
      return send({ kind: "password", username: username.trim(), password, codeChallenge });
    },
    otp(otp: string) {
      if (active) return Promise.reject(new FirstPartyChallengeError("BUSY"));
      if (!challenge || challenge.expiresAt <= now()) {
        challenge = null;
        return Promise.reject(new FirstPartyChallengeError("EXPIRED"));
      }
      if (!/^[0-9]{6,8}$/u.test(otp)) return Promise.reject(new FirstPartyChallengeError("INVALID_INPUT"));
      return send({ kind: "otp", authSession: challenge.authSession, otp });
    },
    cancel() {
      generation++;
      challenge = null;
      active?.abort();
      active = null;
    },
  };
}
