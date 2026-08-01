import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

import { CheckoutPage, type CheckoutProductItem } from "../../src/app/components/CheckoutPage";
import type { ApiAddress, CheckoutPreflight } from "../../src/app/services/api";

const serviceMocks = vi.hoisted(() => ({
  preflightCheckout:vi.fn(),
}));

vi.mock("../../src/app/services/api", async importOriginal => ({
  ...await importOriginal<typeof import("../../src/app/services/api")>(),
  preflightCheckout:serviceMocks.preflightCheckout,
}));

const item: CheckoutProductItem = {
  id:1,
  remoteId:"30000000-0000-4000-8000-000000000053",
  title:"实时核验商品",
  type:"服装",
  material:"棉",
  size:"M",
  price:"¥680",
  img:"/test-product.jpg",
};
const address: ApiAddress = {
  id:"address-checkout",
  recipient:"测试用户",
  phone:"13800000000",
  province:"上海市",
  city:"上海市",
  district:"静安区",
  detail:"测试路 1 号",
  is_default:true,
};
const checked: CheckoutPreflight = {
  ready:true,
  checked_at:"2026-07-30T12:00:00.000Z",
  currency:"CNY",
  subtotal:720,
  shipping_fee:10,
  total:730,
  lines:[{
    line_key:`${item.remoteId}:base`,
    product_id:item.remoteId as string,
    variant_id:null,
    status:"ready",
    code:null,
    message:null,
    quantity:1,
    unit_price:720,
    line_total:720,
    stock:null,
    price_version:"22222222-2222-4222-8222-222222222222",
    delivery_min_days:3,
    delivery_max_days:6,
    after_sales_summary:"质量问题可申请售后复核",
    shipping_method:"标准可追踪配送",
    shipping_fee:10,
  }],
};

describe("CheckoutPage server preflight", () => {
  it("blocks submission until authoritative totals and promises are confirmed", async () => {
    serviceMocks.preflightCheckout.mockResolvedValue(checked);
    const onDone = vi.fn().mockResolvedValue(true);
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

    expect(screen.getByRole("button", { name:"正在核验商品" })).toBeDisabled();
    await screen.findByText("价格与库存已由服务端核验");
    expect(screen.getByText("预计 3-6 天")).toBeInTheDocument();
    expect(screen.getAllByText("运费 ¥10").length).toBeGreaterThan(0);
    expect(screen.getAllByText("¥730").length).toBeGreaterThan(0);

    fireEvent.click(screen.getByRole("button", { name:"我已确认定制规格、制作周期与售后说明" }));
    fireEvent.click(screen.getByRole("button", { name:"提交订单" }));
    await waitFor(() => expect(onDone).toHaveBeenCalledTimes(1));
    expect(onDone.mock.calls[0][4]).toEqual(checked);
  });
});
