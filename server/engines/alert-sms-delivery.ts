import { createHash, randomBytes } from "node:crypto";
import type { AlertDeliveryJob, AlertDeliveryResult } from "../context/observability.ts";
import { registrationSmsAuthorization } from "../integrations/aliyun-registration-sms.ts";

/** Aliyun SendSms alert channel. The message carries only a severity, a category and the alert code:
 * no order, payment, refund or account identifiers. Operators read details in the platform console. */
export interface AlertSmsOptions {
  readonly keyId: string;
  readonly secret: string;
  readonly signName: string;
  readonly templateCode: string;
  readonly phoneNumbers: readonly string[];
  readonly transport?: typeof fetch;
}

const MAX_RECIPIENTS = 10;
const MAX_RESPONSE_BYTES = 64 * 1024;
const PHONE = /^\+861[3-9]\d{9}$/u;
// Provider-side throttling and transient faults; everything else is configuration and must not be retried blindly.
const RETRYABLE_CODES = new Set(["isv.BUSINESS_LIMIT_CONTROL", "Throttling", "Throttling.User", "ServiceUnavailable", "InternalError"]);
const sha = (value: string) => createHash("sha256").update(value).digest("hex");
const elapsed = (started: number) => Math.max(0, Math.round(performance.now() - started));

export function parseAlertSmsPhoneNumbers(value: string): readonly string[] | null {
  const phones = value.split(",").map(item => item.trim()).filter(Boolean);
  return phones.length > 0 && phones.length <= MAX_RECIPIENTS && new Set(phones).size === phones.length && phones.every(phone => PHONE.test(phone)) ? phones : null;
}

export function alertSmsOptionsValid(options: Omit<AlertSmsOptions, "transport">): boolean {
  return /^[A-Za-z0-9]{8,128}$/u.test(options.keyId) && options.secret.length >= 16 && options.signName.trim().length > 0
    && /^SMS_\d+$/u.test(options.templateCode) && parseAlertSmsPhoneNumbers(options.phoneNumbers.join(",")) !== null;
}

/** Template variables, each short ASCII/Chinese text within the provider's per-variable length limit. */
export function alertSmsTemplateParameters(job: AlertDeliveryJob): { readonly level: string; readonly item: string; readonly code: string } {
  const level = job.severity === "critical" ? "严重" : job.severity === "warning" ? "警告" : job.severity === "recovery" ? "已恢复" : "提醒";
  const item = job.alertSourceType === "refund_inventory_remediation" ? "退款库存补偿待处理"
    : job.alertSourceType === "operational" ? (job.objectiveCode.startsWith("payment_") ? "支付异常" : "运行异常") : "服务指标变化";
  const code = job.objectiveCode.replace(/[^A-Za-z0-9_-]/gu, "").slice(0, 32) || "unknown";
  return { level, item, code };
}

async function boundedJson(response: Response): Promise<{ Code?: unknown; BizId?: unknown } | null> {
  if (!response.body) return null;
  const reader = response.body.getReader(), chunks: Uint8Array[] = [];
  let size = 0;
  try {
    for (;;) {
      const item = await reader.read();
      if (item.done) break;
      size += item.value.byteLength;
      if (size > MAX_RESPONSE_BYTES) return null;
      chunks.push(item.value);
    }
    const value: unknown = JSON.parse(Buffer.concat(chunks).toString("utf8"));
    return value && typeof value === "object" ? value as { Code?: unknown; BizId?: unknown } : null;
  } catch { return null; } finally { await reader.cancel().catch(() => undefined); reader.releaseLock(); }
}

export function createAlertSmsDelivery(options: AlertSmsOptions): (job: AlertDeliveryJob) => Promise<AlertDeliveryResult> {
  if (!alertSmsOptionsValid(options)) throw Error("ALERT_SMS_CONFIGURATION_INVALID");
  const phones = options.phoneNumbers.map(phone => phone.slice(3)).join(",");
  return async job => {
    const started = performance.now();
    const body = new URLSearchParams({ PhoneNumbers: phones, SignName: options.signName, TemplateCode: options.templateCode,
      TemplateParam: JSON.stringify(alertSmsTemplateParameters(job)), OutId: job.id }).toString();
    const headers: Record<string, string> = { host: "dysmsapi.aliyuncs.com", "x-acs-action": "SendSms", "x-acs-version": "2017-05-25",
      "x-acs-date": new Date().toISOString().replace(/\.\d{3}Z$/u, "Z"), "x-acs-signature-nonce": randomBytes(16).toString("hex"),
      "x-acs-content-sha256": sha(body) };
    try {
      const response = await (options.transport ?? fetch)("https://dysmsapi.aliyuncs.com/", { method: "POST", body, redirect: "error", credentials: "omit",
        signal: AbortSignal.timeout(10_000), headers: { ...headers, "content-type": "application/x-www-form-urlencoded",
          authorization: registrationSmsAuthorization({ keyId: options.keyId, secret: options.secret, headers, body }) } });
      const result = await boundedJson(response);
      const code = typeof result?.Code === "string" ? result.Code : null;
      const reference = typeof result?.BizId === "string" && /^[A-Za-z0-9^_-]{1,64}$/u.test(result.BizId) ? result.BizId : null;
      if (response.ok && code === "OK") return { delivered: true, retryable: false, errorCode: null, providerReference: reference, durationMs: elapsed(started) };
      const retryable = response.status === 408 || response.status === 429 || response.status >= 500 || (code !== null && RETRYABLE_CODES.has(code));
      const errorCode = code ? `ALERT_SMS_${code.replace(/[^A-Za-z0-9]+/gu, "_").toUpperCase().slice(0, 60)}` : `ALERT_SMS_HTTP_${response.status}`;
      return { delivered: false, retryable, errorCode, providerReference: reference, durationMs: elapsed(started) };
    } catch (error) {
      // SendSms is not idempotent: a timeout may still have sent. A duplicate alert is preferred to a lost one, and the
      // job's bounded maxAttempts caps repeats; OutId lets the provider report correlate any duplicate to this job.
      const timeout = error instanceof Error && error.name === "TimeoutError";
      return { delivered: false, retryable: true, errorCode: timeout ? "ALERT_SMS_TIMEOUT" : "ALERT_SMS_NETWORK_ERROR", providerReference: null, durationMs: elapsed(started) };
    }
  };
}
