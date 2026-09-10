import { createHmac, randomBytes, randomInt } from "node:crypto";

/** Storage implementation MUST atomically enforce expiry, attempt budgets and
 * one-time consumption across processes. An in-memory implementation is test-only.
 * No SMS provider, HTTP route or token issuer is enabled by this module.
 */
export interface MobileSmsChallengeStore {
  reserve(input: { phone: string; networkKey: string; now: number }): Promise<boolean>;
  put(input: { id: string; phone: string; digest: string; binding: string; expiresAt: number; attempts: number }): Promise<void>;
  consume(input: { id: string; digest: string; binding: string; now: number }): Promise<{ phone: string } | null>;
  remove(id: string): Promise<void>;
}

export interface MobileSmsDelivery {
  /** Use a server-owned reviewed template; never log input or provider response. */
  sendVerificationCode(input: { phone: string; code: string; expiresInSeconds: number }): Promise<void>;
}

export class MobileSmsError extends Error {
  readonly code: "INVALID_INPUT" | "RATE_LIMITED" | "UNAVAILABLE" | "INVALID_CODE";
  constructor(code: MobileSmsError["code"]) {
    super("验证码操作未完成，请检查输入或稍后重试。");
    this.name = "MobileSmsError";
    this.code = code;
  }
}

/** Mainland launch normalization. It does not infer phone from username. */
export function normalizeMobilePhone(value: string): string {
  const normalized = value.trim().replace(/^\+86/u, "");
  if (!/^1[3-9][0-9]{9}$/u.test(normalized)) throw new MobileSmsError("INVALID_INPUT");
  return `+86${normalized}`;
}

export function createMobileSmsChallengeService(options: {
  store: MobileSmsChallengeStore;
  delivery: MobileSmsDelivery;
  /** At least 32 random bytes from server secret management, not a public env. */
  pepper: Uint8Array;
  now?: () => number;
}) {
  if (options.pepper.byteLength < 32) throw new MobileSmsError("UNAVAILABLE");
  const pepper = Buffer.from(options.pepper);
  const now = options.now ?? Date.now;
  const digest = (id: string, code: string) => createHmac("sha256", pepper).update(`${id}:${code}`).digest("hex");
  const validBinding = (binding: string) => /^[A-Za-z0-9_-]{43}$/u.test(binding);
  return {
    async request(phoneInput: string, binding: string, networkKey: string) {
      const phone = normalizeMobilePhone(phoneInput);
      if (!validBinding(binding) || !networkKey || networkKey.length > 256) throw new MobileSmsError("INVALID_INPUT");
      const id = randomBytes(32).toString("base64url");
      const code = randomInt(0, 1_000_000).toString().padStart(6, "0");
      try {
        if (!await options.store.reserve({ phone, networkKey, now: now() })) throw new MobileSmsError("RATE_LIMITED");
        await options.store.put({ id, phone, digest: digest(id, code), binding, expiresAt: now() + 300_000, attempts: 5 });
        try {
          await options.delivery.sendVerificationCode({ phone, code, expiresInSeconds: 300 });
        } catch {
          await options.store.remove(id);
          throw new MobileSmsError("UNAVAILABLE");
        }
        return { challengeId: id, expiresInSeconds: 300, resendAfterSeconds: 60 };
      } catch (error) {
        if (error instanceof MobileSmsError) throw error;
        throw new MobileSmsError("UNAVAILABLE");
      }
    },
    async verify(challengeId: string, code: string, binding: string) {
      if (!/^[A-Za-z0-9_-]{43}$/u.test(challengeId) || !/^[0-9]{6}$/u.test(code) || !validBinding(binding)) throw new MobileSmsError("INVALID_CODE");
      try {
        const consumed = await options.store.consume({ id: challengeId, digest: digest(challengeId, code), binding, now: now() });
        if (!consumed) throw new MobileSmsError("INVALID_CODE");
        // A verified phone is NOT a login. Keycloak must resolve exactly one
        // verified phone binding, enforce account/MFA policy, then issue a code.
        return { verifiedPhone: consumed.phone };
      } catch (error) {
        if (error instanceof MobileSmsError) throw error;
        throw new MobileSmsError("UNAVAILABLE");
      }
    },
  };
}
