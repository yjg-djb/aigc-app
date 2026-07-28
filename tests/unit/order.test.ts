import { describe, expect, it } from "vitest";

import { ORDER_STEPS } from "../../src/app/order";

describe("ORDER_STEPS", () => {
  it("keeps the complete order lifecycle in UI progression order", () => {
    expect(ORDER_STEPS).toEqual([
      "设计确认",
      "材料准备",
      "开始制作",
      "细节处理",
      "成品确认",
      "配送中",
      "已完成",
    ]);
  });

  it("contains seven non-empty, unique status labels", () => {
    expect(ORDER_STEPS).toHaveLength(7);
    expect(ORDER_STEPS.every(step => step.trim().length > 0)).toBe(true);
    expect(new Set(ORDER_STEPS).size).toBe(ORDER_STEPS.length);
  });
});
