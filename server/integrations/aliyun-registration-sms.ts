import { createHash, createHmac, randomBytes } from "node:crypto";
import type { MobileSmsDelivery } from "../auth/mobileSmsChallenge.ts";
import { registrationJson } from "./registration-http.ts";

const sha = (value: string) => createHash("sha256").update(value).digest("hex");
/** ACS3 signer, kept pure so the published Aliyun example can be used as a golden test. */
export function registrationSmsAuthorization(input: { keyId: string; secret: string; headers: Record<string,string>; body: string; query?: string }) {
  const names = Object.keys(input.headers).sort();
  const canonical = ["POST", "/", input.query ?? "", names.map(name => `${name}:${input.headers[name]!.trim()}\n`).join(""), names.join(";"), sha(input.body)].join("\n");
  const signature = createHmac("sha256", input.secret).update(`ACS3-HMAC-SHA256\n${sha(canonical)}`).digest("hex");
  return `ACS3-HMAC-SHA256 Credential=${input.keyId},SignedHeaders=${names.join(";")},Signature=${signature}`;
}
export function createAliyunRegistrationSms(options: { keyId: string; secret: string; securityToken?: string; signName: string; templateCode: string; transport?: typeof fetch }): MobileSmsDelivery {
  if (!/^[A-Za-z0-9]{8,128}$/u.test(options.keyId) || options.secret.length < 16 || !options.signName.trim()
    || !/^SMS_\d+$/u.test(options.templateCode)) throw Error("REGISTRATION_SMS_CONFIGURATION_INVALID");
  return { async sendVerificationCode({ phone, code, expiresInSeconds }) {
    if (!/^\+861[3-9]\d{9}$/u.test(phone) || !/^\d{6}$/u.test(code) || expiresInSeconds !== 300) throw Error("REGISTRATION_SMS_INPUT_INVALID");
    const body = new URLSearchParams({ PhoneNumbers: phone.slice(3), SignName: options.signName, TemplateCode: options.templateCode, TemplateParam: JSON.stringify({ code }) }).toString();
    const headers: Record<string,string> = { host: "dysmsapi.aliyuncs.com", "x-acs-action": "SendSms", "x-acs-version": "2017-05-25",
      "x-acs-date": new Date().toISOString().replace(/\.\d{3}Z$/u, "Z"), "x-acs-signature-nonce": randomBytes(16).toString("hex"),
      "x-acs-content-sha256": sha(body), ...(options.securityToken ? { "x-acs-security-token": options.securityToken } : {}) };
    // SendSms is not idempotent. An ambiguous timeout must never trigger automatic resending.
    try {
      const response = await (options.transport ?? fetch)("https://dysmsapi.aliyuncs.com/", { method: "POST", body, redirect: "error", credentials: "omit", signal: AbortSignal.timeout(8000),
        headers: { ...headers, "content-type": "application/x-www-form-urlencoded", authorization: registrationSmsAuthorization({ keyId: options.keyId, secret: options.secret, headers, body }) } });
      const result = await registrationJson(response) as { Code?: unknown };
      if (result?.Code !== "OK") throw Error("REJECTED");
    } catch { throw Error("REGISTRATION_SMS_UNAVAILABLE"); }
  } };
}
