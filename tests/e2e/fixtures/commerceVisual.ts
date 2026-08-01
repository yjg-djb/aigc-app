import type { Page } from "@playwright/test";

export const visualOrderId = "11111111-1111-4111-8111-111111111111";
export const visualAfterSaleId = "22222222-2222-4222-8222-222222222222";

export const visualCheckoutItem = {
  id: 9101,
  title: "雾岩模块化城市夹克",
  type: "服装 / 外套",
  creator: "IDO LAB",
  lvl: "认证商家",
  canProduce: true,
  custom: 96,
  price: "¥699",
  remixes: 428,
  rating: 4.9,
  reviews: 52,
  material: "三层防泼水面料",
  size: "M / 雾岩灰",
  tag: "可制造",
  story: "以城市通勤为基础，可替换拼片、滚边和个人编号。",
  img: "/product-assets/fashion-collection/longsleeve-lilac.webp",
  quantity: 1,
};

export const visualOrder = {
  id: visualOrderId,
  order_no: "IDO202607310018",
  user_id: "visual-consumer",
  address_id: "visual-address",
  status: "shipped",
  payment_status: "paid",
  subtotal: 699,
  shipping_fee: 0,
  discount: 0,
  total: 699,
  currency: "CNY",
  note: "支付偏好：微信支付",
  created_at: "2026-07-30T08:20:00.000Z",
  updated_at: "2026-07-31T08:20:00.000Z",
  tracking_carrier: "顺丰速运",
  tracking_no: "SF****8066",
  addresses: {
    recipient: "周**",
    phone: "138****8066",
    province: "上海市",
    city: "上海市",
    district: "静安区",
    detail: "收货信息已脱敏",
  },
  order_items: [{
    id: "visual-order-item",
    product_id: "visual-product",
    store_id: "visual-store",
    fulfillment_id: "visual-fulfillment",
    product_name: visualCheckoutItem.title,
    product_image: visualCheckoutItem.img,
    sku: "IDO-JACKET-M-GREY",
    unit_price: 699,
    quantity: 1,
    customization: {
      material: visualCheckoutItem.material,
      size: visualCheckoutItem.size,
      variant_name: "M / 雾岩灰",
    },
    line_total: 699,
  }],
  order_fulfillments: [{
    id: "visual-fulfillment",
    order_id: visualOrderId,
    store_id: "visual-store",
    store_name: "IDO LAB 店铺",
    status: "shipped",
    subtotal: 699,
    currency: "CNY",
    production_stage: "shipped",
    consumer_note: "质检已完成，商品已交付顺丰。",
    tracking_carrier: "顺丰速运",
    tracking_no: "SF****8066",
    created_at: "2026-07-30T08:20:00.000Z",
    updated_at: "2026-07-31T08:20:00.000Z",
  }],
};

const visualAfterSale = {
  id: visualAfterSaleId,
  request_no: "AS202607310018",
  order_id: visualOrderId,
  fulfillment_id: "visual-fulfillment",
  order_item_id: "visual-order-item",
  user_id: "visual-consumer",
  store_id: "visual-store",
  request_type: "return_refund",
  status: "refund_processing",
  reason_code: "quality",
  reason: "收到后发现右袖滚边有轻微压痕，希望复核。",
  requested_amount: 699,
  approved_amount: 699,
  merchant_response: "已核对图片证据，同意进入平台退款确认。",
  platform_decision: "材料完整，退款已提交支付渠道。",
  version: 4,
  response_due_at: "2026-08-01T08:00:00.000Z",
  refund_due_at: "2026-08-03T08:00:00.000Z",
  refund_requested_at: "2026-07-31T08:00:00.000Z",
  created_at: "2026-07-31T03:00:00.000Z",
  updated_at: "2026-07-31T08:00:00.000Z",
  orders: { order_no:visualOrder.order_no, status:"shipped" },
  order_fulfillments: {
    store_name: "IDO LAB 店铺",
    status: "shipped",
    subtotal: 699,
  },
  after_sale_events: [{
    id: "visual-after-sale-event",
    request_id: visualAfterSaleId,
    from_status: "approved_pending_refund",
    to_status: "refund_processing",
    actor_role: "platform",
    note: "退款已提交渠道，等待最终到账结果。",
    created_at: "2026-07-31T08:00:00.000Z",
  }],
  refund_receipt: {
    receipt_no: "RR202607310018",
    status: "processing",
    amount: 699,
    currency: "CNY",
    channel_label: "微信支付",
    reference_masked: "WX****8066",
    updated_at: "2026-07-31T08:00:00.000Z",
  },
};

const visualMessages = [{
  id: "33333333-3333-4333-8333-333333333333",
  request_id: visualAfterSaleId,
  sender_role: "merchant",
  audience: "participants",
  body: "我们已完成图片和质检记录核对，退款材料已提交平台。",
  attachments: [],
  created_at: "2026-07-31T06:30:00.000Z",
}, {
  id: "44444444-4444-4444-8444-444444444444",
  request_id: visualAfterSaleId,
  sender_role: "platform",
  audience: "participants",
  body: "平台已提交渠道退款。到账时间以支付渠道最终回执为准。",
  attachments: [],
  created_at: "2026-07-31T08:00:00.000Z",
}];

export async function seedVisualCheckoutRoute(page: Page) {
  await page.addInitScript(item => {
    window.history.replaceState({
      marker:"ido-app-navigation-v1",
      scope:"demo",
      tab:"market",
      depth:1,
      route:{ view:"checkout", data:{ items:[item], source:"visual-regression" } },
    }, "", `/?demo=1&tab=market&view=checkout&items=${item.id}&source=visual-regression`);
  }, visualCheckoutItem);
}

export async function mockVisualOrderRoutes(page: Page) {
  await page.route(`**/api/orders/${visualOrderId}`, route => (
    route.fulfill({ json:visualOrder })
  ));
  await page.route("**/api/after-sales?*", route => (
    route.fulfill({ json:{ items:[visualAfterSale] } })
  ));
  await page.route(`**/api/after-sales/${visualAfterSaleId}/messages**`, route => {
    const url = new URL(route.request().url());
    if (url.pathname.endsWith("/read")) {
      return route.fulfill({ json:{ unread_count:0 } });
    }
    return route.fulfill({
      json:{ items:visualMessages, next_cursor:null, unread_count:1 },
    });
  });
}
