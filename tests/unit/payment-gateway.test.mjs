import { describe, expect, it } from "vitest";
import { createUnconfiguredPaymentGateway } from "../../server/engines/payment-gateway.mjs";

describe("unconfigured payment gateway", () => {
  it("never reports a fake payment success", async () => {
    const gateway = createUnconfiguredPaymentGateway();
    expect(gateway.configured).toBe(false);
    await expect(gateway.createPayment()).rejects.toMatchObject({
      code:"PAYMENT_NOT_CONFIGURED",
      retryable:false,
      statusCode:503,
    });
  });
});
