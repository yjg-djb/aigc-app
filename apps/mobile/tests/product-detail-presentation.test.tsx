import { expect, it } from "vitest";
import { productDetailPresentation } from "../src/features/market/productDetailPresentation";

it("removes legacy seed annotations without changing authoritative product or fulfillment data", () => {
  const detail = {
    product: { description: "连帽廓形与拼接细节。 【体验商品】图片由 AI 生成；价格、规格和库存为流程测试数据，不提供真实发货。", basePrice: 1199 },
    commerce: { deliveryDays: { minimum: 0, maximum: 0 }, shipping: { method: "体验商品，不实际配送", fee: 0 }, afterSalesSummary: "仅用于测试流程，无真实商品或发货。" },
  };
  const before = JSON.stringify(detail), result = productDetailPresentation(detail);
  expect(result.description).toBe("连帽廓形与拼接细节。"); expect(result.services).toEqual([]);
  expect(JSON.stringify(detail)).toBe(before);
});

it("keeps actual product and service copy once, including paid shipping and delivery range", () => {
  const result = productDetailPresentation({ product: { description: "防水透气，适合户外运动。" },
    commerce: { deliveryDays: { minimum: 7, maximum: 14 }, shipping: { method: "顺丰配送", fee: 12 }, afterSalesSummary: "按订单售后政策提供服务。" } });
  expect(result.description).toBe("防水透气，适合户外运动。");
  expect(result.services).toEqual([
    { label: "交付", value: "预计 7–14 天" }, { label: "配送", value: "顺丰配送 · 运费 ¥12" }, { label: "服务", value: "按订单售后政策提供服务。" },
  ]);
});

it("handles missing description without inventing a delivery estimate", () => {
  const result = productDetailPresentation({ product: { description: null },
    commerce: { deliveryDays: { minimum: 0, maximum: 0 }, shipping: { method: "标准配送", fee: 0 }, afterSalesSummary: "" } });
  expect(result.description).toBe(""); expect(result.services).toEqual([{ label: "配送", value: "标准配送 · 包邮" }]);
});

it("does not turn absent fulfillment metadata into a free-shipping promise", () => {
  const result = productDetailPresentation({ product: { description: null },
    commerce: { deliveryDays: { minimum: 0, maximum: 0 }, shipping: { method: "  ", fee: 0 }, afterSalesSummary: "" } });
  expect(result.delivery).toBeNull(); expect(result.shipping).toBeNull(); expect(result.service).toBeNull();
  expect(result.services).toEqual([]);
});

it("surfaces merchant material, size reference, and customization rules while hiding legacy placeholders", () => {
  const real = productDetailPresentation({
    product: {
      description: "纯色防摔耳机保护壳，不含耳机本体。",
      currency: "CNY",
      customizable: true,
      metadata: { material: "液态硅胶", size: "适配 AirPods Pro 2 / AirPods 4" },
      customizationRules: { mode: "fixed", feeMinor: 1500, scope: "支持正面图案 UV 打印或极简刻字" },
    },
    commerce: { deliveryDays: { minimum: 3, maximum: 5 }, shipping: { method: "快递", fee: 0 }, afterSalesSummary: "质量问题包换" },
  });
  expect(real.material).toBe("液态硅胶");
  expect(real.sizeReference).toBe("适配 AirPods Pro 2 / AirPods 4");
  expect(real.customizationFee).toBe("每件另收定制费 ¥15");
  expect(real.customizationScope).toBe("支持正面图案 UV 打印或极简刻字");

  const placeholder = productDetailPresentation({
    product: {
      description: "测试",
      customizable: true,
      metadata: { material: "可选材质", size: "多规格" },
      customizationRules: { mode: "disabled", feeMinor: 0, scope: "暂停定制" },
    },
    commerce: { deliveryDays: { minimum: 0, maximum: 0 }, shipping: { method: "", fee: 0 }, afterSalesSummary: "" },
  });
  expect(placeholder.material).toBeNull();
  expect(placeholder.sizeReference).toBeNull();
  expect(placeholder.customizationFee).toBeNull();
  expect(placeholder.customizationScope).toBeNull();

  const included = productDetailPresentation({
    product: {
      description: "纯银扭结戒指",
      currency: "CNY",
      customizable: true,
      customizationRules: { mode: "included", feeMinor: 0, scope: "支持内圈刻字" },
    },
    commerce: { deliveryDays: { minimum: 3, maximum: 5 }, shipping: { method: "顺丰", fee: 0 }, afterSalesSummary: "" },
  });
  expect(included.customizationFee).toBeNull();
  expect(included.customizationScope).toBe("支持内圈刻字");

  const realtime = productDetailPresentation({
    product: {
      description: "重工刺绣夹克",
      currency: "CNY",
      customizable: true,
      customizationRules: { mode: "realtime", feeMinor: 0, scope: "按刺绣面积与针数实时计价" },
    },
    commerce: { deliveryDays: { minimum: 7, maximum: 14 }, shipping: { method: "顺丰", fee: 0 }, afterSalesSummary: "" },
  });
  expect(realtime.customizationFee).toBe("按定制工艺与尺寸实时计价");
  expect(realtime.customizationScope).toBe("按刺绣面积与针数实时计价");
});
