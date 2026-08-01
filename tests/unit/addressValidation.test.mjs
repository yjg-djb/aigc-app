import { describe, expect, it } from "vitest";

import {
  normalizeAddressInput,
  validateAddressInput,
} from "../../server/routes/library.mjs";

describe("address validation", () => {
  it("normalizes structured fields and accepts a complete address", () => {
    const input = normalizeAddressInput({
      recipient:" 测试用户 ",
      phone:"13800138000",
      province:" 广东省 ",
      city:" 深圳市 ",
      district:" 南山区 ",
      detail:" 科苑路 15 号 ",
      isDefault:true,
    });

    expect(input).toEqual({
      recipient:"测试用户",
      phone:"13800138000",
      province:"广东省",
      city:"深圳市",
      district:"南山区",
      detail:"科苑路 15 号",
      is_default:true,
    });
    expect(validateAddressInput(input)).toBe("");
  });

  it("rejects missing regions, invalid phones, and short details", () => {
    const base = normalizeAddressInput({
      recipient:"测试用户",
      phone:"13800138000",
      province:"广东省",
      city:"深圳市",
      district:"南山区",
      detail:"科苑路 15 号",
    });

    expect(validateAddressInput({ ...base, district:"" })).toContain("省、市、区");
    expect(validateAddressInput({ ...base, phone:"12345" })).toContain("手机号");
    expect(validateAddressInput({ ...base, detail:"1号" })).toContain("5–100");
  });
});
