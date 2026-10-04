import { describe, expect, it } from "vitest";
import { normalizeAfterSaleAction } from "../../server/context/after-sales.ts";
const key = "a4300000-0000-4000-8000-000000000014";
const body = { action: "approve", note: "Reviewed synthetic evidence", idempotency_key: key };
describe("after-sale approved amount input", () => {
  it.each([true, false, [], [12], {}, "NaN", "Infinity", "1e2", "0x10", "1.001", 1.001, NaN, Infinity, -1, Number.MAX_SAFE_INTEGER].map(value => ({ value })))("rejects non-monetary approval $value", ({ value }) => {
    expect(() => normalizeAfterSaleAction({ ...body, approvedAmount: value }, key)).toThrowError(expect.objectContaining({ statusCode: 400, code: "AFTER_SALE_APPROVED_AMOUNT_INVALID" }));
  });
  it.each([0, 0.29, 40.25, 100, "0.29", "001.20", " 40.25 "])("preserves exact valid cents %j", value => {
    expect(normalizeAfterSaleAction({ ...body, approved_amount: value }, key).approvedAmount).toBe(Number(value));
  });
  it.each([undefined, null, ""])("retains an absent approval for %j", value => {
    expect(normalizeAfterSaleAction({ ...body, action: "submit_return", approvedAmount: value }, key).approvedAmount).toBeNull();
  });
});
