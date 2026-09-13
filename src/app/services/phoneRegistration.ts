import { parseAvailability, parseChallenge, parseRegistration, registrationPath, type PhoneRegistrationAdapter, type PublicRegistrationDomain } from "../../../clients/phone-registration/contract.ts";
import { sendPublicRegistrationRequest } from "./httpTransport";
export function createWebPhoneRegistration(domain: PublicRegistrationDomain): PhoneRegistrationAdapter {
  const request = async (action: "availability" | "sms" | "complete", body: unknown, signal: AbortSignal) => {
    const lifetime = AbortSignal.any([signal, AbortSignal.timeout(30_000)]);
    const response = await sendPublicRegistrationRequest(registrationPath(domain, action), action === "availability" ? "GET" : "POST", body, lifetime);
    const data = await response.json();
    if (!response.ok) throw Error(typeof data?.message === "string" ? data.message : "注册服务暂不可用，请稍后重试。");
    return data as unknown;
  };
  return { domain, availability: async signal => parseAvailability(await request("availability", undefined, signal)),
    sms: async (phone, signal) => parseChallenge(await request("sms", { phone }, signal)),
    complete: async (input, signal) => parseRegistration(await request("complete", input, signal), domain) };
}
