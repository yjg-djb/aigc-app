import { describe, expect, it } from "vitest";
import { createDemoOrders } from "../../src/app/data/demoOrders";

describe("demo orders", () => {
  it("keeps active delivery dates relative to the current demo date", () => {
    const reference = new Date(2026, 6, 28, 12, 0, 0);
    const orders = createDemoOrders(reference);

    expect(orders).toMatchObject([
      {
        id: "#2026-0342",
        date: "2026-07-21",
        delivery: "预计 2026-08-05 到达",
      },
      {
        id: "#2026-0287",
        date: "2026-07-14",
        delivery: "预计 2026-07-30 到达",
      },
      {
        id: "#2026-0201",
        date: "2026-06-28",
        delivery: "2026-07-14 已签收",
      },
    ]);
  });
});
