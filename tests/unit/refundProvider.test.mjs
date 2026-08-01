import crypto from "node:crypto";

import { describe, expect, it, vi } from "vitest";

import {
  createStripeRefund,
  resolveRefundProviderState,
  toStripeMinorUnits,
  verifyStripeWebhook,
} from "../../server/services/refund-provider.mjs";

const stripeEnv = {
  PAYMENT_REFUND_PROVIDER:"stripe",
  STRIPE_SECRET_KEY:"sk_test_example",
  STRIPE_WEBHOOK_SECRET:"whsec_example",
};

function signedStripeEvent(event, timestamp = 1_800_000_000) {
  const rawBody = JSON.stringify(event);
  const signature = crypto.createHmac("sha256", stripeEnv.STRIPE_WEBHOOK_SECRET)
    .update(`${timestamp}.${rawBody}`)
    .digest("hex");
  return { rawBody, signatureHeader:`t=${timestamp},v1=${signature}`, timestamp };
}

describe("Stripe refund provider adapter", () => {
  it("only reports providers with a finished adapter and all secrets as configured", () => {
    expect(resolveRefundProviderState({
      PAYMENT_REFUND_PROVIDER:"alipay",
      ALIPAY_APP_ID:"app",
      ALIPAY_PRIVATE_KEY:"private",
      ALIPAY_PUBLIC_KEY:"public",
    })).toMatchObject({ configured:false, mode:"adapter_pending", adapter_available:false });
    expect(resolveRefundProviderState(stripeEnv)).toMatchObject({
      provider:"stripe",
      configured:true,
      mode:"live",
      adapter_available:true,
    });
  });

  it("creates an idempotent refund against the original Stripe PaymentIntent", async () => {
    const fetchImpl = vi.fn().mockResolvedValue({
      ok:true,
      status:200,
      headers:{ get:name => name === "request-id" ? "req_123" : null },
      json:async () => ({ id:"re_123", status:"succeeded" }),
    });
    const result = await createStripeRefund({
      refund:{ id:"refund-1", refund_no:"RF001", after_sale_id:"after-1", amount:699, currency:"CNY" },
      payment:{ provider:"stripe", provider_payment_id:"pi_123" },
      env:stripeEnv,
      fetchImpl,
    });

    expect(result).toMatchObject({ provider:"stripe", providerRefundId:"re_123", status:"succeeded" });
    expect(toStripeMinorUnits(699, "CNY")).toBe(69900);
    const [url, request] = fetchImpl.mock.calls[0];
    expect(url).toBe("https://api.stripe.com/v1/refunds");
    expect(request.headers.Authorization).toBe("Bearer sk_test_example");
    expect(request.headers["Idempotency-Key"]).toBe("ido-refund-refund-1");
    expect(request.body).toContain("payment_intent=pi_123");
    expect(request.body).toContain("amount=69900");
  });

  it("rejects cross-provider payments before making a network request", async () => {
    const fetchImpl = vi.fn();
    await expect(createStripeRefund({
      refund:{ id:"refund-1", amount:1, currency:"CNY" },
      payment:{ provider:"manual", provider_payment_id:"pi_123" },
      env:stripeEnv,
      fetchImpl,
    })).rejects.toMatchObject({ code:"REFUND_PAYMENT_PROVIDER_MISMATCH", statusCode:409 });
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it("verifies signature, timestamp and refund event identity before returning a result", () => {
    const signed = signedStripeEvent({
      id:"evt_123",
      type:"refund.updated",
      created:1_800_000_000,
      livemode:false,
      data:{ object:{ id:"re_123", status:"succeeded", metadata:{ ido_refund_id:"refund-1" } } },
    });
    expect(verifyStripeWebhook({
      ...signed,
      env:stripeEnv,
      nowSeconds:signed.timestamp,
    })).toMatchObject({
      provider:"stripe",
      providerEventId:"evt_123",
      providerRefundId:"re_123",
      refundId:"refund-1",
      status:"succeeded",
      ignored:false,
    });
    expect(verifyStripeWebhook({
      ...signed,
      env:{ PAYMENT_REFUND_PROVIDER:"stripe", STRIPE_WEBHOOK_SECRET:stripeEnv.STRIPE_WEBHOOK_SECRET },
      nowSeconds:signed.timestamp,
    })).toMatchObject({ providerEventId:"evt_123", status:"succeeded" });
    expect(() => verifyStripeWebhook({
      ...signed,
      env:stripeEnv,
      nowSeconds:signed.timestamp + 301,
    })).toThrowError(expect.objectContaining({ code:"STRIPE_WEBHOOK_TIMESTAMP_EXPIRED" }));
    expect(() => verifyStripeWebhook({
      rawBody:signed.rawBody,
      signatureHeader:`t=${signed.timestamp},v1=${"0".repeat(64)}`,
      env:stripeEnv,
      nowSeconds:signed.timestamp,
    })).toThrowError(expect.objectContaining({ code:"STRIPE_WEBHOOK_SIGNATURE_INVALID" }));
  });

  it("acknowledges unrelated signed events without treating them as refunds", () => {
    const signed = signedStripeEvent({ id:"evt_other", type:"customer.updated", created:1_800_000_000, data:{ object:{} } });
    expect(verifyStripeWebhook({ ...signed, env:stripeEnv, nowSeconds:signed.timestamp }))
      .toEqual({ ignored:true, provider:"stripe", providerEventId:"evt_other", eventType:"customer.updated" });
  });
});
