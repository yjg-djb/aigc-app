import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { CreationRouteGate } from "../../src/app/components/CreationRouteGate";

afterEach(cleanup);

describe("CreationRouteGate", () => {
  it("keeps missing and unauthorized creation responses indistinguishable", () => {
    render(
      <CreationRouteGate
        status="not_found"
        onBack={vi.fn()}
        onRetry={vi.fn()}
      />,
    );

    expect(screen.getByRole("heading", { name: "作品不存在或无权访问" })).toBeVisible();
    expect(screen.queryByRole("button", { name: "重新读取作品" })).not.toBeInTheDocument();
  });

  it("offers retry only for a temporary read failure", () => {
    const onRetry = vi.fn().mockResolvedValue(undefined);
    render(
      <CreationRouteGate
        status="unavailable"
        onBack={vi.fn()}
        onRetry={onRetry}
      />,
    );

    fireEvent.click(screen.getByRole("button", { name: "重新读取作品" }));
    expect(onRetry).toHaveBeenCalledOnce();
  });
});
