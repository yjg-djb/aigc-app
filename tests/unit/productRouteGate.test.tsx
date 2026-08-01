import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";

import { ProductRouteGate } from "../../src/app/components/ProductRouteGate";

afterEach(cleanup);

describe("ProductRouteGate", () => {
  it("distinguishes a missing product from a catalog outage", () => {
    render(
      <ProductRouteGate
        loading={false}
        unavailable={false}
        onBack={vi.fn()}
        onRetry={vi.fn()}
      />,
    );

    expect(screen.getByRole("heading", { name: "商品不存在或已下架" })).toBeVisible();
    expect(screen.queryByRole("button", { name: "重新读取商品" })).not.toBeInTheDocument();
  });

  it("offers an explicit retry only when the catalog is unavailable", async () => {
    const retry = vi.fn().mockResolvedValue(undefined);
    const user = userEvent.setup();
    render(
      <ProductRouteGate
        loading={false}
        unavailable
        onBack={vi.fn()}
        onRetry={retry}
      />,
    );

    expect(screen.getByRole("heading", { name: "商品目录暂时无法读取" })).toBeVisible();
    await user.click(screen.getByRole("button", { name: "重新读取商品" }));
    expect(retry).toHaveBeenCalledOnce();
  });
});
