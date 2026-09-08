import { describe, expect, it } from "vitest";
import { createPaymentRecoveryOwner } from "../../apps/mobile/src/shared/payments/paymentRecoveryOwner.ts";

describe("same-session payment reference owner", () => {
  const binding = "synthetic-session-owner";
  const reference = () => ({ sessionBinding: binding, creationUnconfirmed: true,
    intent: { orderId: "order-a", provider: "alipay", idempotencyKey: "original-payment-key", orderString: "must-not-retain" },
    accessToken: "must-not-retain", paymentStatus: "paid", parameters: { signature: "must-not-retain" } });
  it("copies only original reference fields and cannot be mutated through caller or reader aliases", () => {
    const owner = createPaymentRecoveryOwner(binding), input = reference(); owner.save("order-a", input);
    input.intent.idempotencyKey = "changed";
    const read = owner.read("order-a")!;
    expect(read).toEqual({ sessionBinding: binding, creationUnconfirmed: true,
      intent: { orderId: "order-a", provider: "alipay", idempotencyKey: "original-payment-key" } });
    Object.assign(read.intent, { idempotencyKey: "changed-by-reader" });
    expect(owner.read("order-a")?.intent.idempotencyKey).toBe("original-payment-key");
  });
  it("rejects other session/order writes and permanently rejects delayed writes after disposal", () => {
    const owner = createPaymentRecoveryOwner(binding); owner.save("order-b", reference());
    owner.save("order-a", { ...reference(), sessionBinding: "other-session-owner" });
    expect(owner.read("order-a")).toBeNull(); expect(owner.read("order-b")).toBeNull();
    owner.save("order-a", reference()); owner.dispose(); owner.save("order-a", reference());
    expect(owner.matches(binding)).toBe(false); expect(owner.read("order-a")).toBeNull();
    const anonymous = createPaymentRecoveryOwner(null); anonymous.save("order-a", reference()); expect(anonymous.read("order-a")).toBeNull();
  });
});
