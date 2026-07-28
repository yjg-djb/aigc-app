import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { CheckoutPage, type CheckoutProductItem } from "../../src/app/components/CheckoutPage";

const product: CheckoutProductItem = {
  id: 1,
  title: "测试商品",
  type: "戒指",
  material: "银",
  size: "12号",
  price: "¥680",
  img: "/product.jpg",
};

describe("CheckoutPage", () => {
  it("reuses the same idempotency key when a failed submission is retried", async () => {
    const user = userEvent.setup();
    const onDone = vi.fn()
      .mockResolvedValueOnce(false)
      .mockResolvedValueOnce(true);

    render(
      <CheckoutPage
        payload={{ items:[product] }}
        fallbackItem={product}
        addresses={[{ id:"address-1", recipient:"测试用户", phone:"13800000000", detail:"测试地址", is_default:true }]}
        onBack={vi.fn()}
        onDone={onDone}
        onCustomize={vi.fn()}
        onCreateAddress={vi.fn()}
      />,
    );

    await user.click(screen.getByRole("button", { name:/我已确认定制规格/ }));
    await user.click(screen.getByRole("button", { name:"提交订单" }));
    await waitFor(() => expect(onDone).toHaveBeenCalledTimes(1));
    await waitFor(() => expect(screen.getByRole("button", { name:"提交订单" })).toBeEnabled());
    await user.click(screen.getByRole("button", { name:"提交订单" }));
    await waitFor(() => expect(onDone).toHaveBeenCalledTimes(2));

    const firstKey = onDone.mock.calls[0][3];
    const secondKey = onDone.mock.calls[1][3];
    expect(firstKey).toMatch(/^[0-9a-f-]{36}$/i);
    expect(secondKey).toBe(firstKey);
  });
});
