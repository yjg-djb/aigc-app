import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

import { CartQuantityControl } from "../../src/app/components/CartQuantityControl";

describe("CartQuantityControl", () => {
  it("enforces quantity bounds and emits the next valid quantity", () => {
    const onChange = vi.fn();
    const { rerender } = render(
      <CartQuantityControl label="测试商品" quantity={1} max={3} onChange={onChange} />,
    );

    expect(screen.getByRole("button", { name: "减少数量：测试商品" })).toBeDisabled();
    fireEvent.click(screen.getByRole("button", { name: "增加数量：测试商品" }));
    expect(onChange).toHaveBeenLastCalledWith(2);

    rerender(<CartQuantityControl label="测试商品" quantity={3} max={3} onChange={onChange} />);
    expect(screen.getByRole("button", { name: "增加数量：测试商品" })).toBeDisabled();
    fireEvent.click(screen.getByRole("button", { name: "减少数量：测试商品" }));
    expect(onChange).toHaveBeenLastCalledWith(2);
  });
});
