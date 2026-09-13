import { PhoneRegistrationError } from "../core/phone-registration-error.ts";
export { PhoneRegistrationError } from "../core/phone-registration-error.ts";
export type RegistrationDomain = "consumer" | "store";
export interface RegistrationClaim {
  readonly id: string; readonly domain: RegistrationDomain; readonly phone: string;
  readonly fingerprint: string; readonly lease: string; readonly subject: string | null;
}
export interface PhoneRegistrationStore {
  reserve(keys: readonly { key: string; period: number; limit: number }[], now: number): Promise<boolean>;
  challenge(input: { id: string; domain: RegistrationDomain; phone: string; digest: string; expires: number }): Promise<void>;
  cancel(id: string): Promise<void>;
  claim(input: { id: string; domain: RegistrationDomain; phone: string; digest: string; fingerprint: string;
    policyVersion: string; now: number; lease: string }): Promise<RegistrationClaim | "invalid" | "exists" | "busy" | "changed">;
  complete(claim: RegistrationClaim, subject: string): Promise<void>;
  uncertain(claim: RegistrationClaim): Promise<void>;
}
export interface PhoneIdentityRegistrar {
  /** Idempotent reconciliation only; never overwrites an existing user's password or roles. */
  ensure(input: { domain: RegistrationDomain; phone: string; password: string; registrationId: string }): Promise<{ subject: string }>;
}
export function registrationDomain(value: unknown): RegistrationDomain {
  if (value !== "consumer" && value !== "store") throw new PhoneRegistrationError("REGISTRATION_NOT_FOUND", 404, "注册入口不存在。");
  return value;
}
