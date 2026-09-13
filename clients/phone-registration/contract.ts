export type PublicRegistrationDomain = "consumer" | "store";
export interface RegistrationPolicy { version: string; termsUrl: string; privacyUrl: string }
export type RegistrationAvailability = { available: false; policy: null } | { available: true; policy: RegistrationPolicy };
export interface RegistrationChallenge { challengeId: string; expiresInSeconds: number; resendAfterSeconds: number }
export interface RegistrationInput { phone: string; challengeId: string; code: string; password: string; policyVersion: string }
export interface RegistrationResult { registered: true; domain: PublicRegistrationDomain; next: "sign_in" | "store_authorization_required" }
export interface PhoneRegistrationAdapter {
  readonly domain: PublicRegistrationDomain;
  availability(signal: AbortSignal): Promise<RegistrationAvailability>;
  sms(phone: string, signal: AbortSignal): Promise<RegistrationChallenge>;
  complete(input: RegistrationInput, signal: AbortSignal): Promise<RegistrationResult>;
}
export function registrationPath(domain: PublicRegistrationDomain, action: "availability" | "sms" | "complete") {
  if ((domain !== "consumer" && domain !== "store") || !["availability", "sms", "complete"].includes(action)) throw Error("注册入口不存在。");
  return `/api/auth/registration/${domain}/${action}`;
}
export function parseAvailability(value: unknown): RegistrationAvailability {
  const data = value as Partial<RegistrationAvailability> | null;
  if (data?.available === false) return { available: false, policy: null };
  if (data?.available === true && data.policy && /^[A-Za-z0-9._-]{1,64}$/u.test(data.policy.version)) {
    for (const address of [data.policy.termsUrl, data.policy.privacyUrl]) {
      if (typeof address !== "string") throw Error("注册服务配置无效。");
      const url = new URL(address);
      if (url.protocol !== "https:" || url.username || url.password || url.hash) throw Error("注册协议地址无效。");
    }
    return data as RegistrationAvailability;
  }
  throw Error("注册服务暂不可用，请稍后重试。");
}
export function parseChallenge(value: unknown): RegistrationChallenge {
  const data = value as RegistrationChallenge | null;
  if (!data || typeof data.challengeId !== "string" || !/^[\w-]{43}$/u.test(data.challengeId)
    || data.expiresInSeconds !== 300 || data.resendAfterSeconds !== 60) throw Error("验证码发送结果无效，请稍后重试。");
  return data;
}
export function parseRegistration(value: unknown, domain: PublicRegistrationDomain): RegistrationResult {
  const data = value as RegistrationResult | null;
  if (data?.registered !== true || data.domain !== domain || data.next !== (domain === "consumer" ? "sign_in" : "store_authorization_required")) throw Error("注册结果待确认，请稍后重试。");
  return data;
}
