import { createHmac, randomBytes, randomInt, randomUUID } from "node:crypto";
import { normalizeMobilePhone, type MobileSmsDelivery } from "./mobileSmsChallenge.ts";
import { PhoneRegistrationError, registrationDomain, type PhoneIdentityRegistrar, type PhoneRegistrationStore } from "../context/phone-registration.ts";

export interface RegistrationPolicy { readonly version: string; readonly termsUrl: string; readonly privacyUrl: string }
const fail = (code: string, status: number, message: string): never => { throw new PhoneRegistrationError(code, status, message); };
function object(value: unknown, keys: string[]): Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value) || Object.keys(value).sort().join() !== keys.sort().join())
    return fail("REGISTRATION_INPUT_INVALID", 400, "请检查注册信息。");
  return value as Record<string, unknown>;
}
function phone(value: unknown) {
  if (typeof value !== "string") return fail("REGISTRATION_PHONE_INVALID", 400, "请输入有效的中国大陆手机号。");
  try { return normalizeMobilePhone(value); } catch { return fail("REGISTRATION_PHONE_INVALID", 400, "请输入有效的中国大陆手机号。"); }
}
export function createPhoneRegistrationService(options: { store: PhoneRegistrationStore; delivery: MobileSmsDelivery;
  registrar: PhoneIdentityRegistrar; pepper: Uint8Array; policy: RegistrationPolicy; now?: () => number }) {
  if (options.pepper.byteLength < 32 || !/^[A-Za-z0-9._-]{1,64}$/u.test(options.policy.version)) throw Error("REGISTRATION_CONFIGURATION_INVALID");
  for (const address of [options.policy.termsUrl, options.policy.privacyUrl]) {
    const url = new URL(address);
    if (url.protocol !== "https:" || url.username || url.password || url.hash) throw Error("REGISTRATION_POLICY_URL_INVALID");
  }
  const now = options.now ?? Date.now, pepper = Buffer.from(options.pepper);
  const hash = (...parts: string[]) => createHmac("sha256", pepper).update(JSON.stringify(parts)).digest("hex");
  return {
    availability(domainInput: unknown) { registrationDomain(domainInput); return { available: true, policy: options.policy }; },
    async request(domainInput: unknown, body: unknown, network: string) {
      const domain = registrationDomain(domainInput), input = object(body, ["phone"]), number = phone(input.phone);
      if (!network || network.length > 256) return fail("REGISTRATION_UNAVAILABLE", 503, "注册服务暂不可用。");
      // The same phone/network quotas cover both public domains; switching domains cannot double the SMS budget.
      const quotas = [
        { key: hash("phone-minute", number), period: 60_000, limit: 1 },
        { key: hash("phone-hour", number), period: 3_600_000, limit: 5 },
        { key: hash("phone-day", number), period: 86_400_000, limit: 10 },
        { key: hash("network-hour", network), period: 3_600_000, limit: 30 },
        { key: hash("global-hour"), period: 3_600_000, limit: 500 },
      ];
      if (!await options.store.reserve(quotas, now())) return fail("REGISTRATION_RATE_LIMITED", 429, "验证码发送较频繁，请稍后再试。");
      const id = randomBytes(32).toString("base64url"), code = randomInt(1_000_000).toString().padStart(6, "0");
      await options.store.challenge({ id, domain, phone: number, digest: hash("sms", domain, id, code), expires: now() + 300_000 });
      try { await options.delivery.sendVerificationCode({ phone: number, code, expiresInSeconds: 300 }); }
      catch { await options.store.cancel(id); return fail("REGISTRATION_SMS_UNAVAILABLE", 503, "验证码未能发送，请稍后重试。"); }
      return { challengeId: id, expiresInSeconds: 300, resendAfterSeconds: 60 };
    },
    async register(domainInput: unknown, body: unknown) {
      const domain = registrationDomain(domainInput), input = object(body, ["phone", "challengeId", "code", "password", "policyVersion"]);
      const number = phone(input.phone);
      if (typeof input.challengeId !== "string" || !/^[\w-]{43}$/u.test(input.challengeId)
        || typeof input.code !== "string" || !/^\d{6}$/u.test(input.code)) return fail("REGISTRATION_CODE_INVALID", 400, "验证码无效或已过期，请重新获取。");
      if (typeof input.password !== "string" || input.password.length < 12 || input.password.length > 128
        || !/[A-Z]/u.test(input.password) || !/[a-z]/u.test(input.password) || !/\d/u.test(input.password) || !/[^A-Za-z0-9]/u.test(input.password)) return fail("REGISTRATION_PASSWORD_INVALID", 400, "密码需为 12–128 位，包含大写字母、小写字母、数字和符号。");
      if (input.policyVersion !== options.policy.version) return fail("REGISTRATION_CONSENT_REQUIRED", 400, "请阅读并同意当前用户协议和隐私政策。");
      const fingerprint = hash("request", domain, input.challengeId, number, input.code, input.password, options.policy.version);
      const claim = await options.store.claim({ id: input.challengeId, domain, phone: number,
        digest: hash("sms", domain, input.challengeId, input.code), fingerprint, policyVersion: options.policy.version, now: now(), lease: randomUUID() });
      if (typeof claim === "string") {
        const errors = { invalid: [400, "验证码无效或已过期，请重新获取。"], exists: [409, "该手机号已注册，请登录或找回密码。"],
          busy: [409, "注册正在确认，请稍后使用相同信息重试。"], changed: [409, "本次注册信息已变更，请重新获取验证码。"] } as const;
        return fail("REGISTRATION_" + claim.toUpperCase(), errors[claim][0], errors[claim][1]);
      }
      if (!claim.subject) {
        try {
          const { subject } = await options.registrar.ensure({ domain, phone: number, password: input.password, registrationId: claim.id });
          if (!/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/u.test(subject)) throw Error("REGISTRATION_SUBJECT_INVALID");
          await options.store.complete(claim, subject);
        } catch {
          await options.store.uncertain(claim);
          return fail("REGISTRATION_CONFIRMATION_REQUIRED", 503, "注册结果待确认，请稍后使用相同信息重试。请勿重复创建账号。");
        }
      }
      // No token, role, APP profile conversion or store grant is returned by registration.
      return { registered: true, domain, next: domain === "consumer" ? "sign_in" : "store_authorization_required" } as const;
    },
  };
}
