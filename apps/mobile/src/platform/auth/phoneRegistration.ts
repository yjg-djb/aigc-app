import { Linking } from "react-native";
import { mobileApi } from "../../shared/api/mobileApi.ts";
import { parseAvailability, parseChallenge, parseRegistration, registrationPath, type PhoneRegistrationAdapter } from "../../../../../clients/phone-registration/contract.ts";
export { createRegistrationController, type RegistrationField } from "../../../../../clients/phone-registration/controller.ts";
export type { PhoneRegistrationAdapter } from "../../../../../clients/phone-registration/contract.ts";

export const mobilePhoneRegistration: PhoneRegistrationAdapter = {
  domain: "consumer",
  async availability(signal) { return parseAvailability(await mobileApi.request(registrationPath("consumer", "availability"), { auth: "none", signal, replayPolicy: "never" })); },
  async sms(phone, signal) { return parseChallenge(await mobileApi.request(registrationPath("consumer", "sms"), { method: "POST", body: { phone }, auth: "none", signal, replayPolicy: "never" })); },
  async complete(input, signal) { return parseRegistration(await mobileApi.request(registrationPath("consumer", "complete"), { method: "POST", body: input, auth: "none", signal, replayPolicy: "never", timeoutMs: 30_000 }), "consumer"); },
};
export async function openRegistrationPolicy(address: string) {
  const url = new URL(address);
  if (url.protocol !== "https:" || url.username || url.password || url.hash) throw Error("注册协议地址无效。");
  await Linking.openURL(url.href);
}
