// @vitest-environment node
import { afterEach, describe, expect, it, vi } from "vitest";
import type { AlertDeliveryJob } from "../../server/context/observability.ts";
import { createAlertDeliveryEngine } from "../../server/engines/alert-delivery-engine.ts";
import { alertSmsTemplateParameters, parseAlertSmsPhoneNumbers } from "../../server/engines/alert-sms-delivery.ts";

const environment = { ALERT_PROVIDER_CODE: "aliyun-sms", ALERT_SMS_ACCESS_KEY_ID: "SYNTHETICKEYID01", ALERT_SMS_ACCESS_KEY_SECRET: "synthetic-secret-0123456789",
  ALERT_SMS_SIGN_NAME: "合成签名", ALERT_SMS_TEMPLATE_CODE: "SMS_100000001", ALERT_SMS_PHONE_NUMBERS: "+8613800000000, +8613900000000" };
const job = (changes: Partial<AlertDeliveryJob> = {}): AlertDeliveryJob => ({ id: "c1000000-0000-4000-8000-000000000001", alertEventId: "c1000000-0000-4000-8000-000000000002",
  alertSourceType: "operational", deploymentScope: "contract", providerCode: "aliyun-sms", objectiveCode: "payment_anomaly_amount_mismatch", severity: "critical",
  status: "leased", attemptCount: 0, maxAttempts: 5, nextAttemptAt: "2026-10-15T00:00:00.000Z", updatedAt: "2026-10-15T00:00:00.000Z", ...changes });
const reply = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });

afterEach(() => { vi.unstubAllGlobals(); vi.restoreAllMocks(); });

describe("Aliyun SMS alert channel", () => {
  it("fails closed as unconfigured unless every field is valid, without contacting the provider", async () => {
    const transport = vi.fn(); vi.stubGlobal("fetch", transport);
    for (const changes of [{ ALERT_SMS_TEMPLATE_CODE: "" }, { ALERT_SMS_SIGN_NAME: " " }, { ALERT_SMS_ACCESS_KEY_SECRET: "short" },
      { ALERT_SMS_PHONE_NUMBERS: "13800000000" }, { ALERT_SMS_PHONE_NUMBERS: "+8613800000000,+8613800000000" },
      { ALERT_SMS_PHONE_NUMBERS: Array.from({ length: 11 }, (_, i) => `+86138000000${String(i).padStart(2, "0")}`).join(",") }]) {
      const engine = createAlertDeliveryEngine({ ...environment, ...changes });
      expect(engine.state).toEqual({ configured: true, ready: false, providerCode: null, mode: "unconfigured" });
      await expect(engine.deliver(job())).resolves.toMatchObject({ delivered: false, retryable: false, errorCode: "ALERT_ADAPTER_NOT_CONFIGURED" });
    }
    expect(transport).not.toHaveBeenCalled();
    expect(createAlertDeliveryEngine({}).state.mode).toBe("unconfigured"); // The webhook default path is unchanged.
  });

  it("sends one signed SendSms to every recipient with only level, category and code", async () => {
    let request: RequestInit | undefined;
    vi.stubGlobal("fetch", vi.fn(async (url: unknown, init?: RequestInit) => {
      expect(String(url)).toBe("https://dysmsapi.aliyuncs.com/"); request = init;
      return reply({ Code: "OK", BizId: "900000000000000000^0" });
    }));
    const engine = createAlertDeliveryEngine(environment);
    expect(engine.state).toEqual({ configured: true, ready: true, providerCode: "aliyun-sms", mode: "sms" });
    await expect(engine.deliver(job())).resolves.toMatchObject({ delivered: true, retryable: false, errorCode: null, providerReference: "900000000000000000^0" });
    const body = new URLSearchParams(String(request?.body));
    expect(Object.fromEntries(body)).toEqual({ PhoneNumbers: "13800000000,13900000000", SignName: "合成签名", TemplateCode: "SMS_100000001",
      TemplateParam: JSON.stringify({ level: "严重", item: "支付异常", code: "payment_anomaly_amount_mismatch" }), OutId: job().id });
    const headers = new Headers(request?.headers);
    expect(headers.get("x-acs-action")).toBe("SendSms");
    expect(headers.get("authorization")).toMatch(/^ACS3-HMAC-SHA256 Credential=SYNTHETICKEYID01,SignedHeaders=host;x-acs-action;x-acs-content-sha256;x-acs-date;x-acs-signature-nonce;x-acs-version,Signature=[a-f0-9]{64}$/u);
    expect(String(request?.body)).not.toContain("synthetic-secret");
    expect(request?.redirect).toBe("error");
  });

  it("retries provider throttling and transient faults but not configuration rejections", async () => {
    const cases: [Response | Error, { retryable: boolean; errorCode: string }][] = [
      [reply({ Code: "isv.BUSINESS_LIMIT_CONTROL" }), { retryable: true, errorCode: "ALERT_SMS_ISV_BUSINESS_LIMIT_CONTROL" }],
      [reply({ Code: "isv.SMS_TEMPLATE_ILLEGAL" }), { retryable: false, errorCode: "ALERT_SMS_ISV_SMS_TEMPLATE_ILLEGAL" }],
      [reply({ Code: "SignatureDoesNotMatch" }, 400), { retryable: false, errorCode: "ALERT_SMS_SIGNATUREDOESNOTMATCH" }],
      [new Response("busy", { status: 503 }), { retryable: true, errorCode: "ALERT_SMS_HTTP_503" }],
      [Object.assign(new Error("timeout"), { name: "TimeoutError" }), { retryable: true, errorCode: "ALERT_SMS_TIMEOUT" }],
    ];
    for (const [outcome, expected] of cases) {
      vi.stubGlobal("fetch", vi.fn(async () => { if (outcome instanceof Error) throw outcome; return outcome; }));
      await expect(createAlertDeliveryEngine(environment).deliver(job())).resolves.toMatchObject({ delivered: false, ...expected });
    }
  });

  it("maps every alert source to short template variables without identifiers", () => {
    expect(alertSmsTemplateParameters(job({ alertSourceType: "slo", objectiveCode: "api_error_rate", severity: "warning" }))).toEqual({ level: "警告", item: "服务指标变化", code: "api_error_rate" });
    expect(alertSmsTemplateParameters(job({ alertSourceType: "slo", severity: "recovery" })).level).toBe("已恢复");
    expect(alertSmsTemplateParameters(job({ alertSourceType: "refund_inventory_remediation", objectiveCode: "refund_inventory_compensation_review_overdue" })))
      .toEqual({ level: "严重", item: "退款库存补偿待处理", code: "refund_inventory_compensation_re" });
    expect(alertSmsTemplateParameters(job({ objectiveCode: "<a href=x>" })).code).toBe("ahrefx");
    expect(parseAlertSmsPhoneNumbers(" +8613800000000 ,+8618600000000")).toEqual(["+8613800000000", "+8618600000000"]);
    expect(parseAlertSmsPhoneNumbers("")).toBeNull();
  });
});
