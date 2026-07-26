import { describe, expect, it } from "vitest";

import { createActionIdempotencyStore } from "../../src/app/domain/actionIdempotency";

describe("order action idempotency attempts", () => {
  it("reuses one key for the same failed action payload", () => {
    let sequence = 0;
    const store = createActionIdempotencyStore(() => `key-${++sequence}`);
    const first = store.begin("platform_order", "order-1", {
      action: "ship",
      note: "已复核",
      tracking: { carrier: "顺丰", number: "SF12345" },
    });
    const retry = store.begin("platform_order", "order-1", {
      tracking: { number: "SF12345", carrier: "顺丰" },
      note: "已复核",
      action: "ship",
    });

    expect(retry.idempotencyKey).toBe(first.idempotencyKey);
  });

  it("uses a new key when action content changes", () => {
    let sequence = 0;
    const store = createActionIdempotencyStore(() => `key-${++sequence}`);
    const first = store.begin("store_fulfillment", "fulfillment-1", {
      action: "start_processing",
      note: "第一版备注",
    });
    const changed = store.begin("store_fulfillment", "fulfillment-1", {
      action: "start_processing",
      note: "第二版备注",
    });

    expect(changed.idempotencyKey).not.toBe(first.idempotencyKey);
  });

  it("retires the key only after a successful action", () => {
    let sequence = 0;
    const store = createActionIdempotencyStore(() => `key-${++sequence}`);
    const first = store.begin("platform_order", "order-1", { action: "complete" });
    store.complete(first);
    const next = store.begin("platform_order", "order-1", { action: "complete" });

    expect(next.idempotencyKey).not.toBe(first.idempotencyKey);
  });
});
