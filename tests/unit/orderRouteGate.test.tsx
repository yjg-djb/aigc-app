import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { OrderRouteGate } from "../../src/app/components/OrderRouteGate";

afterEach(cleanup);

describe("OrderRouteGate", () => {
  it("keeps missing and unauthorized order responses indistinguishable", () => {
    render(
      <OrderRouteGate
        status="not_found"
        onBack={vi.fn()}
        onRetry={vi.fn()}
      />,
    );

    expect(screen.getByRole("heading", { name: "订单不存在或无权访问" })).toBeVisible();
    expect(screen.queryByRole("button", { name: "重新读取订单" })).not.toBeInTheDocument();
  });

  it("offers retry only for a temporary read failure", () => {
    const onRetry = vi.fn().mockResolvedValue(undefined);
    render(
      <OrderRouteGate
        status="unavailable"
        onBack={vi.fn()}
        onRetry={onRetry}
      />,
    );

    fireEvent.click(screen.getByRole("button", { name: "重新读取订单" }));
    expect(onRetry).toHaveBeenCalledOnce();
  });
});
