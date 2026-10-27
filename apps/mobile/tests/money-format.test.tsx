import { expect, it } from "vitest";
import { formatMoney, formatMoneyMinor } from "../src/shared/commerce/money.ts";

it("formats every APP price the same way: ¥1,199, cents only when present", () => {
  expect(formatMoney(1199)).toBe("¥1,199");
  expect(formatMoney(159)).toBe("¥159");
  expect(formatMoney(1199.5)).toBe("¥1,199.50");
  expect(formatMoney(0)).toBe("¥0");
  expect(formatMoney(1234567.891)).toBe("¥1,234,567.89");
  expect(formatMoney(12, "USD")).toBe("USD 12");
  expect(formatMoney(-30.5)).toBe("-¥30.50");
  expect(formatMoney(Number.NaN)).toBe("—");
});

it("reads minor units (fen) without floating-point leftovers", () => {
  expect(formatMoneyMinor(15900)).toBe("¥159");
  expect(formatMoneyMinor(119950)).toBe("¥1,199.50");
  expect(formatMoneyMinor(1)).toBe("¥0.01");
  expect(formatMoneyMinor(29)).toBe("¥0.29");
});
