import { describe, expect, it } from "vitest";
import { createUnconfiguredPaymentGateway } from "../../server/engines/payment-gateway.mjs";

describe("unconfigured payment gateway", () => {
  it("never reports a fake payment success", async () => {
    const gateway = createUnconfiguredPaymentGateway();
    expect(gateway.configured).toBe(false);
    expect(gateway.state).toEqual({ configured:false,providers:[] });
    expect(gateway.supports("wechat_pay")).toBe(false);
    await expect(gateway.createPayment()).rejects.toMatchObject({
      code:"PAYMENT_NOT_CONFIGURED",
      retryable:false,
      statusCode:503,
    });
    await expect(gateway.createIntent()).rejects.toMatchObject({ code:"PAYMENT_NOT_CONFIGURED" });
    await expect(gateway.queryPayment()).rejects.toMatchObject({ code:"PAYMENT_NOT_CONFIGURED" });
    await expect(gateway.verifyWebhook()).rejects.toMatchObject({ code:"PAYMENT_NOT_CONFIGURED" });
  });
});
