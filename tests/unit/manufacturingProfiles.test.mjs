import { describe, expect, it } from "vitest";
import { normalizeManufacturingProfileInput } from "../../server/services/manufacturing-profiles.mjs";

describe("manufacturing profile normalization", () => {
  it("deduplicates newline and comma separated capability items", () => {
    const profile = normalizeManufacturingProfileInput({
      equipment: "数码印花机\n工业绣花机\n数码印花机",
      materials: ["三层防水面料"],
      process: "数码印花, 刺绣",
      limitations: "不可改变整体版型",
      quality_checks: "图案避开压胶线，图案避开压胶线",
      status: "draft",
    }, "store-1");

    expect(profile.equipment).toEqual(["数码印花机", "工业绣花机"]);
    expect(profile.process).toEqual(["数码印花", "刺绣"]);
    expect(profile.shop_id).toBe("store-1");
    expect(profile.quality_checks).toEqual(["图案避开压胶线"]);
  });

  it("does not allow an incomplete profile to become active", () => {
    expect(() => normalizeManufacturingProfileInput({
      equipment: ["数码印花机"],
      materials: [],
      process: ["数码印花"],
      limitations: ["不可改变版型"],
      status: "active",
    }, "store-1")).toThrow("启用制造档案前必须完整填写");
  });
});
