import { describe, expect, it } from "vitest";
import { decodeAfterSaleListCursor, encodeAfterSaleListCursor, normalizeAfterSaleListQuery } from "../../server/context/after-sales.ts";

const actor = "90000000-0000-4000-8000-000000000040", id = "90000000-0000-4000-8000-000000000041", at = "2026-10-28T00:00:00.123456Z";

describe("after-sale queue reason filter", () => {
  it("narrows by a reason code and leaves the unfiltered query unchanged", () => {
    expect(normalizeAfterSaleListQuery({ status: null, orderId: null, reasonCode: " size_mismatch ", cursor: null, limit: null }, actor, "merchant"))
      .toEqual({ status: "all", orderId: null, reasonCode: "size_mismatch", cursor: null, limit: 20 });
    expect(normalizeAfterSaleListQuery({ status: null, orderId: null, reasonCode: "", cursor: null, limit: null }, actor, "merchant"))
      .toEqual({ status: "all", orderId: null, cursor: null, limit: 20 });
  });

  it("refuses a reason code that is not a plain code", () => {
    for (const reasonCode of ["Size", "size-mismatch", "a".repeat(41), "x' or 1=1", "%"])
      expect(() => normalizeAfterSaleListQuery({ status: null, orderId: null, reasonCode, cursor: null, limit: null }, actor, "merchant"))
        .toThrowError(expect.objectContaining({ code: "AFTER_SALE_REASON_FILTER_INVALID" }));
  });

  it("binds a filtered cursor to its reason, and keeps cursors issued without a filter valid", () => {
    const filtered = encodeAfterSaleListCursor(at, id, actor, "merchant", "all", null, "quality_issue");
    expect(decodeAfterSaleListCursor(filtered, actor, "merchant", "all", null, "quality_issue")).toEqual({ at, id });
    expect(() => decodeAfterSaleListCursor(filtered, actor, "merchant", "all", null, "other")).toThrowError(expect.objectContaining({ code: "AFTER_SALE_CURSOR_INVALID" }));
    expect(() => decodeAfterSaleListCursor(filtered, actor, "merchant", "all", null)).toThrowError(expect.objectContaining({ code: "AFTER_SALE_CURSOR_INVALID" }));
    const unfiltered = encodeAfterSaleListCursor(at, id, actor, "merchant", "all", null);
    expect(decodeAfterSaleListCursor(unfiltered, actor, "merchant", "all", null, null)).toEqual({ at, id });
  });
});
