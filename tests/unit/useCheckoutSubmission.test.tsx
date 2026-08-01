import { act, renderHook } from "@testing-library/react";
import { useState } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";

import type { CartLineState } from "../../src/app/domain/cart";
import { PRODUCTS, type ProductItem } from "../../src/app/domain/catalog";
import { useCheckoutSubmission } from "../../src/app/hooks/useCheckoutSubmission";
import type { ApiOrder, CheckoutPreflight, ProductVariant } from "../../src/app/services/api";
import { ApiRequestError } from "../../src/app/services/api/errors";
import type { DisplayOrder } from "../../src/app/utils/commerce";

const serviceMocks = vi.hoisted(() => ({
  createOrder: vi.fn(),
}));

vi.mock("../../src/app/services/api", () => serviceMocks);

const variant: ProductVariant = {
  id: "variant-checkout",
  product_id: "remote-checkout",
  name: "银色 · M",
  attributes: { color: "银色", size: "M" },
  price: 680,
  stock: 8,
};
const product: ProductItem = {
  ...PRODUCTS[0],
  remoteId: "remote-checkout",
  variants: [variant],
  selectedVariant: variant,
  quantity: 2,
  cartLineId: "cart-line-purchased",
};
const localOrder: DisplayOrder = {
  id: "#LOCAL-CHECKOUT",
  title: "本机订单",
  status: "待支付",
  step: 0,
  date: "2026-07-26",
  delivery: "支付后开始处理订单",
  price: "¥1,360",
  material: "925银",
  size: "M",
  tracking: "待更新",
  itemIds: [product.id],
  img: product.img,
};
const existingOrder: DisplayOrder = {
  ...localOrder,
  id: "#EXISTING",
  title: "已有订单",
};
const initialCartLines: CartLineState[] = [
  {
    key: "cart-line-purchased",
    productId: product.id,
    variantId: variant.id,
    quantity: 2,
    remoteCartId: "remote-cart-purchased",
  },
  {
    key: "cart-line-kept",
    productId: PRODUCTS[1].id,
    quantity: 1,
  },
];
const serverOrder: ApiOrder = {
  id: "order-server",
  order_no: "SERVER-20260726",
  status: "pending_payment",
  payment_status: "unpaid",
  subtotal: 1360,
  shipping_fee: 0,
  discount: 0,
  total: 1360,
  currency: "CNY",
  created_at: "2026-07-26T08:00:00.000Z",
  order_items: [{
    id: "order-line-server",
    product_id: product.remoteId,
    variant_id: variant.id,
    product_name: product.title,
    product_image: product.img,
    unit_price: 680,
    quantity: 2,
    customization: {
      material: product.material,
      size: product.size,
      variant_name: variant.name,
    },
    line_total: 1360,
  }],
};
const idempotencyKey = "11111111-1111-4111-8111-111111111111";
const checkoutPreflight: CheckoutPreflight = {
  ready:true,
  checked_at:"2026-07-30T12:00:00.000Z",
  currency:"CNY",
  subtotal:1360,
  shipping_fee:0,
  total:1360,
  lines:[{
    line_key:"cart-line-purchased",
    product_id:product.remoteId as string,
    variant_id:variant.id,
    status:"ready",
    code:null,
    message:null,
    quantity:2,
    unit_price:680,
    line_total:1360,
    stock:8,
    price_version:"22222222-2222-4222-8222-222222222222",
    delivery_min_days:7,
    delivery_max_days:14,
    after_sales_summary:"质量问题可申请售后复核",
    shipping_method:"标准可追踪配送",
    shipping_fee:0,
  }],
};

type HarnessOptions = {
  cloudModeEnabled?: boolean;
  hasCloudIdentity?: boolean;
  onOrderCompleted?: (order: DisplayOrder) => void;
  showNotice?: (message: string) => void;
};

function useCheckoutHarness({
  cloudModeEnabled = true,
  hasCloudIdentity = true,
  onOrderCompleted = vi.fn(),
  showNotice = vi.fn(),
}: HarnessOptions = {}) {
  const [cartLines, setCartLines] = useState<CartLineState[]>(initialCartLines);
  const [orders, setOrders] = useState<DisplayOrder[]>([existingOrder]);
  const { completeCheckout } = useCheckoutSubmission({
    catalogProducts: [product],
    cloudModeEnabled,
    hasCloudIdentity,
    onOrderCompleted,
    setCartLines,
    setOrders,
    showNotice,
  });
  return { cartLines, completeCheckout, orders };
}

describe("useCheckoutSubmission", () => {
  beforeEach(() => {
    serviceMocks.createOrder.mockReset().mockResolvedValue(serverOrder);
  });

  it("blocks cloud submission before calling the API when identity is unavailable", async () => {
    const showNotice = vi.fn();
    const onOrderCompleted = vi.fn();
    const { result } = renderHook(() => useCheckoutHarness({
      hasCloudIdentity: false,
      onOrderCompleted,
      showNotice,
    }));

    let completed = true;
    await act(async () => {
      completed = await result.current.completeCheckout(
        localOrder,
        [product],
        "address-checkout",
        "wechat",
        idempotencyKey,
        checkoutPreflight,
      );
    });

    expect(completed).toBe(false);
    expect(serviceMocks.createOrder).not.toHaveBeenCalled();
    expect(result.current.orders).toEqual([existingOrder]);
    expect(result.current.cartLines).toEqual(initialCartLines);
    expect(onOrderCompleted).not.toHaveBeenCalled();
    expect(showNotice).toHaveBeenCalledWith("登录状态已失效，请重新登录后提交订单");
  });

  it("keeps orders and cart intact when the server rejects creation", async () => {
    serviceMocks.createOrder.mockRejectedValue(new ApiRequestError(
      "服务端库存已变化",
      409,
      { code: "ORDER_STATE_CONFLICT" },
    ));
    const showNotice = vi.fn();
    const onOrderCompleted = vi.fn();
    const { result } = renderHook(() => useCheckoutHarness({
      onOrderCompleted,
      showNotice,
    }));

    let completed = true;
    await act(async () => {
      completed = await result.current.completeCheckout(
        localOrder,
        [product],
        "address-checkout",
        "wechat",
        idempotencyKey,
        checkoutPreflight,
      );
    });

    expect(completed).toBe(false);
    expect(result.current.orders).toEqual([existingOrder]);
    expect(result.current.cartLines).toEqual(initialCartLines);
    expect(onOrderCompleted).not.toHaveBeenCalled();
    expect(showNotice).toHaveBeenCalledWith("服务端库存已变化");
  });

  it("keeps the cart after response loss and safely reconciles with the same order key", async () => {
    serviceMocks.createOrder
      .mockRejectedValueOnce(new ApiRequestError(
        "请求等待时间过长，服务器可能仍在处理",
        0,
        { code:"REQUEST_TIMEOUT", retryable:true },
      ))
      .mockResolvedValueOnce(serverOrder);
    const showNotice = vi.fn();
    const onOrderCompleted = vi.fn();
    const { result } = renderHook(() => useCheckoutHarness({
      onOrderCompleted,
      showNotice,
    }));

    await act(async () => {
      expect(await result.current.completeCheckout(
        localOrder,
        [product],
        "address-checkout",
        "wechat",
        idempotencyKey,
        checkoutPreflight,
      )).toBe(false);
    });
    expect(result.current.cartLines).toEqual(initialCartLines);
    expect(showNotice).toHaveBeenLastCalledWith(
      "请求等待时间过长，服务器可能仍在处理；再次提交会核对原订单，不会重复下单",
    );

    await act(async () => {
      expect(await result.current.completeCheckout(
        localOrder,
        [product],
        "address-checkout",
        "wechat",
        idempotencyKey,
        checkoutPreflight,
      )).toBe(true);
    });
    expect(serviceMocks.createOrder).toHaveBeenCalledTimes(2);
    expect(serviceMocks.createOrder.mock.calls[0]?.[0].idempotencyKey).toBe(idempotencyKey);
    expect(serviceMocks.createOrder.mock.calls[1]?.[0].idempotencyKey).toBe(idempotencyKey);
    expect(result.current.cartLines).toEqual([initialCartLines[1]]);
  });

  it("uses the server-priced order and clears only purchased cart lines", async () => {
    const showNotice = vi.fn();
    const onOrderCompleted = vi.fn();
    const { result } = renderHook(() => useCheckoutHarness({
      onOrderCompleted,
      showNotice,
    }));

    let completed = false;
    await act(async () => {
      completed = await result.current.completeCheckout(
        localOrder,
        [product],
        "address-checkout",
        "wechat",
        idempotencyKey,
        checkoutPreflight,
      );
    });

    expect(completed).toBe(true);
    expect(serviceMocks.createOrder).toHaveBeenCalledWith({
      items: [{
        product_id: product.remoteId,
        variant_id: variant.id,
        quantity: 2,
        expected_price_version:"22222222-2222-4222-8222-222222222222",
        customization: {
          material: product.material,
          size: "M",
          variant_name: variant.name,
          color: "银色",
        },
      }],
      addressId: "address-checkout",
      idempotencyKey,
      note: "支付偏好：微信支付",
    });
    expect(result.current.orders[0]).toMatchObject({
      id: "#SERVER-20260726",
      remoteId: "order-server",
      price: "¥1,360",
    });
    expect(result.current.cartLines).toEqual([initialCartLines[1]]);
    expect(onOrderCompleted).toHaveBeenCalledWith(result.current.orders[0]);
    expect(showNotice).toHaveBeenCalledWith("订单已提交并同步，当前状态为待支付");
  });

  it("creates a local demonstration order without calling the cloud API", async () => {
    const showNotice = vi.fn();
    const onOrderCompleted = vi.fn();
    const { result } = renderHook(() => useCheckoutHarness({
      cloudModeEnabled: false,
      hasCloudIdentity: false,
      onOrderCompleted,
      showNotice,
    }));
    const localProduct = { ...product, remoteId: undefined };

    let completed = false;
    await act(async () => {
      completed = await result.current.completeCheckout(
        localOrder,
        [localProduct],
        "local-address",
        "alipay",
        idempotencyKey,
        checkoutPreflight,
      );
    });

    expect(completed).toBe(true);
    expect(serviceMocks.createOrder).not.toHaveBeenCalled();
    expect(result.current.orders).toEqual([localOrder, existingOrder]);
    expect(result.current.cartLines).toEqual([initialCartLines[1]]);
    expect(onOrderCompleted).toHaveBeenCalledWith(localOrder);
    expect(showNotice).toHaveBeenCalledWith("已创建本机演示订单");
  });
});
