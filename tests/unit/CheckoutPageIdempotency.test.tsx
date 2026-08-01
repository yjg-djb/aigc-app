import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

import { CheckoutPage, type CheckoutProductItem } from "../../src/app/components/CheckoutPage";
import type { ApiAddress } from "../../src/app/services/api";

const item: CheckoutProductItem = {
  id: 1,
  title: "测试商品",
  type: "戒指",
  material: "925银",
  size: "12号",
  price: "¥680",
  img: "/test-product.jpg",
};
const address: ApiAddress = {
  id: "address-checkout",
  recipient: "测试用户",
  phone: "13800000000",
  province: "上海市",
  city: "上海市",
  district: "静安区",
  detail: "测试路 1 号",
  is_default: true,
};

describe("CheckoutPage order idempotency", () => {
  it("reuses one UUID when the same mounted checkout retries", async () => {
    const onDone = vi.fn().mockResolvedValue(false);
    render(
      <CheckoutPage
        payload={{ items:[item] }}
        fallbackItem={item}
        addresses={[address]}
        onBack={vi.fn()}
        onDone={onDone}
        onCustomize={vi.fn()}
        onCreateAddress={vi.fn()}
        onDeleteAddress={vi.fn()}
        onUpdateAddress={vi.fn()}
      />,
    );

    fireEvent.click(screen.getByRole("button", {
      name: "我已确认定制规格、制作周期与售后说明",
    }));
    const submit = screen.getByRole("button", { name:"提交订单" });

    fireEvent.click(submit);
    await waitFor(() => expect(onDone).toHaveBeenCalledTimes(1));
    await waitFor(() => expect(submit).toBeEnabled());
    fireEvent.click(submit);
    await waitFor(() => expect(onDone).toHaveBeenCalledTimes(2));

    const firstKey = onDone.mock.calls[0][3];
    const secondKey = onDone.mock.calls[1][3];
    expect(firstKey).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i);
    expect(secondKey).toBe(firstKey);
  });
});
