import { describe, expect, it, vi } from "vitest";
import { createAfterSaleClient } from "../../clients/after-sales/client.ts";
import { createAfterSaleApplicationController } from "../../clients/after-sales/controller.ts";
import { decodeAfterSaleRefundEligibility } from "../../clients/after-sales/contract.ts";
import { deferred, eligibility, fulfillmentId, id, input, key, orderId, request } from "../fixtures/after-sale-client.ts";

function setup() {
  let current = true;
  const read = vi.fn(async (path: string): Promise<unknown> => path.endsWith("refund-eligibility") ? eligibility : request);
  const write = vi.fn(async () => ({ data: request, status: 201, idempotencyKey: key, idempotencyReplayed: false }));
  const client = createAfterSaleClient({ read, write }, orderId, () => current), createKey = vi.fn(() => key);
  const controller = createAfterSaleApplicationController(client, { isCurrent: () => current, createKey });
  return { client, controller, read, write, createKey, leave: () => { current = false; } };
}
describe("refund eligibility client contract", () => {
  it("keeps only the current order/fulfillment's server projection", () => {
    expect(decodeAfterSaleRefundEligibility({ ...eligibility, payment_id: "private" }, orderId, fulfillmentId)).toEqual(eligibility);
  });
  it.each([{ order_id: key }, { fulfillment_id: key }, { eligible: "true" }, { eligible: false }, { reason: "unknown" }, { available_amount: -1 },
    { available_amount: null }, { available_amount: "15" }, { available_amount: 0.001 }, { available_amount: Number.MAX_VALUE }, { refunded_amount: false },
    { pending_refund_amount: undefined }, { active_request_id: id }, { as_of: "bad" }, { currency: "" }])("rejects malformed or mismatched financial state %j", value => {
    expect(() => decodeAfterSaleRefundEligibility({ ...eligibility, ...value }, orderId, fulfillmentId)).toThrow();
  });
  it("retains unknown money as null for blocked payment evidence", () => {
    expect(decodeAfterSaleRefundEligibility({ ...eligibility, eligible: false, reason: "PAYMENT_SOURCE_NOT_FOUND", available_amount: null }, orderId, fulfillmentId)).toMatchObject({ available_amount: null, eligible: false });
  });
});
describe("explicit after-sale application", () => {
  it("preflights and verifies receipt plus exact detail, without sending a client amount", async () => {
    const s = setup(); await expect(s.controller.submit({ ...input, requestedAmount: 999 } as typeof input)).resolves.toEqual(request);
    expect(s.read.mock.calls.map(call => call[0])).toEqual([`/api/after-sales/fulfillments/${fulfillmentId}/refund-eligibility`, `/api/after-sales/${id}`]);
    expect(s.write).toHaveBeenCalledWith("/api/after-sales", { ...input, reasonCode: "other", evidence: {}, idempotency_key: key }, key);
  });
  it.each(["AFTER_SALE_ALREADY_ACTIVE", "AFTER_SALE_NO_REFUNDABLE_AMOUNT", "PAYMENT_SOURCE_NOT_FOUND"])("does not submit when the current server says %s", async reason => {
    const s = setup(); s.read.mockResolvedValue({ ...eligibility, eligible: false, reason, active_request_id: reason === "AFTER_SALE_ALREADY_ACTIVE" ? id : null });
    await expect(s.controller.submit(input)).rejects.toMatchObject({ code: reason }); expect(s.write).not.toHaveBeenCalled();
  });
  it("coalesces same-tick duplicate submits into one intent and one POST", async () => {
    const s = setup(), pending = deferred<unknown>(); s.read.mockReturnValueOnce(pending.promise);
    const a = s.controller.submit(input), b = s.controller.submit(input); expect(a).toBe(b);
    pending.resolve(eligibility); await a; expect(s.write).toHaveBeenCalledOnce(); expect(s.createKey).toHaveBeenCalledOnce();
  });
  it("keeps an unknown write's exact key and body; an active ticket cannot block replay", async () => {
    const s = setup(); s.write.mockRejectedValueOnce(new TypeError("Lost receipt"));
    await expect(s.controller.submit(input)).rejects.toThrow("Lost receipt");
    await expect(s.controller.submit({ ...input, reason: "Different reason" })).rejects.toMatchObject({ code: "AFTER_SALE_PENDING_INTENT" });
    expect(s.write).toHaveBeenCalledOnce(); await expect(s.controller.submit(input)).resolves.toEqual(request);
    expect(s.createKey).toHaveBeenCalledOnce(); expect(s.write.mock.calls[0]).toEqual(s.write.mock.calls[1]);
    expect(s.read.mock.calls.filter(call => call[0].endsWith("refund-eligibility"))).toHaveLength(1);
  });
  it("treats failure after an accepted write as uncertain, even a 404 detail read", async () => {
    const s = setup(); s.read.mockResolvedValueOnce(eligibility).mockRejectedValueOnce(Object.assign(Error("read failed"), { status: 404 }));
    await expect(s.controller.submit(input)).rejects.toMatchObject({ pending: true });
    await s.controller.submit(input); expect(s.createKey).toHaveBeenCalledOnce(); expect(s.write).toHaveBeenCalledTimes(2);
  });
  it("a definite POST conflict requires another eligibility read before a new explicit attempt", async () => {
    const s = setup(); s.write.mockRejectedValueOnce(Object.assign(Error("Active application"), { status: 409 }));
    await expect(s.controller.submit(input)).rejects.toThrow(); await s.controller.submit(input);
    expect(s.createKey).toHaveBeenCalledTimes(2); expect(s.read.mock.calls.filter(call => call[0].endsWith("refund-eligibility"))).toHaveLength(2);
  });
  it("preflight failure does not create an uncertain write or lock edited input", async () => {
    const s = setup(); s.read.mockRejectedValueOnce(Error("Offline")); await expect(s.controller.submit(input)).rejects.toThrow();
    const edited = { ...input, reason: "Edited synthetic reason" }; s.write.mockResolvedValue({ data: { ...request, reason: edited.reason }, status: 201, idempotencyKey: key, idempotencyReplayed: false });
    s.read.mockResolvedValueOnce(eligibility).mockResolvedValueOnce({ ...request, reason: edited.reason }); await s.controller.submit(edited); expect(s.write).toHaveBeenCalledOnce();
  });
  it("does not require a refundable balance for exchanges and reships", async () => {
    for (const requestType of ["exchange", "reship"] as const) {
      const s = setup(); s.write.mockResolvedValue({ data: { ...request, request_type: requestType }, status: 201, idempotencyKey: key, idempotencyReplayed: false });
      s.read.mockResolvedValue({ ...request, request_type: requestType }); await s.controller.submit({ ...input, requestType });
      expect(s.read).toHaveBeenCalledOnce(); expect(s.read).toHaveBeenCalledWith(`/api/after-sales/${id}`);
    }
  });
  it("fences account changes during preflight before a POST", async () => {
    const s = setup(), pending = deferred<unknown>(); s.read.mockReturnValueOnce(pending.promise); const operation = s.controller.submit(input);
    s.leave(); pending.resolve(eligibility); await expect(operation).rejects.toMatchObject({ code: "AFTER_SALE_SESSION_CHANGED" }); expect(s.write).not.toHaveBeenCalled();
  });
  it.each([{ idempotencyKey: null }, { idempotencyReplayed: null }, { data: { ...request, fulfillment_id: key } }, { data: { ...request, request_type: "exchange" } }])("withholds success for an invalid receipt %j", async value => {
    const s = setup(); s.write.mockResolvedValue({ data: request, status: 201, idempotencyKey: key, idempotencyReplayed: false, ...value } as Awaited<ReturnType<typeof s.write>>);
    await expect(s.controller.submit(input)).rejects.toMatchObject({ pending: true }); expect(s.read).toHaveBeenCalledOnce();
  });
  it.each([{ id: key }, { order_id: key }, { fulfillment_id: key }, { version: 0 }, { requested_amount: 99 }, { reason: "Other reason" }])("withholds success for a mismatched authority read %j", async value => {
    const s = setup(); s.read.mockResolvedValueOnce(eligibility).mockResolvedValueOnce({ ...request, ...value });
    await expect(s.controller.submit(input)).rejects.toMatchObject({ pending: true });
  });
});
