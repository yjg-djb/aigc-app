import { expect, it } from "vitest";
import { formatMarketPrice } from "../src/features/market/MarketProductCard.tsx";

it("groups thousands like the rest of the APP (¥1,199) and keeps cents when present", () => {
  expect(formatMarketPrice(199, "CNY")).toBe("¥199");
  expect(formatMarketPrice(1199, "CNY")).toBe("¥1,199");
  expect(formatMarketPrice(1234567.5, "CNY")).toBe("¥1,234,567.50");
  expect(formatMarketPrice(1280, "USD")).toBe("USD 1,280");
});
