import { describe, expect, it } from "vitest";
import { buildCompletedCreationPayload } from "../../src/app/domain/createCompletion";
import { requireValidCreationPayload } from "../../src/app/domain/creation";
import type { ProductItem } from "../../src/app/domain/catalog";
import type { ManufacturingValidation } from "../../src/app/domain/productDesign";

const validation: ManufacturingValidation = {
  producible: true,
  confidence: "high",
  passedChecks: ["版本已应用", "制造规则通过"],
  risks: [],
  requiredActions: ["量产前打样"],
  source: "rules",
};

const catalogProduct: ProductItem = {
  id: 7,
  remoteId: "product-remote",
  title: "目录商品",
  type: "滑雪服",
  creator: "测试店铺",
  lvl: "Lv.3",
  canProduce: true,
  custom: 80,
  price: "¥1,299",
  remixes: 0,
  rating: 4.8,
  reviews: 10,
  material: "三层防水布",
  size: "M",
  tag: "支持定制",
  story: "目录故事",
  img: "https://example.com/product.webp",
};

const template = {
  id: "ski-template",
  kind: "clothing" as const,
  title: "城市科技滑雪服",
  productType: "滑雪服",
  source: "测试店铺",
  img: "https://example.com/template.webp",
  productId: "product-remote",
};

function validInput() {
  return {
    selectedTemplate: template,
    products: [catalogProduct],
    generatedDesign: {
      imageUrl: "https://example.com/applied.webp",
      generationId: "generation-applied",
      mode: "live" as const,
    },
    designSessionId: "session-1",
    manufacturingValidation: validation,
    selectedConcept: {
      id: "strategy-1",
      summary: "未来科技设计方向",
      generationPrompt: "保持版型，使用黑色与冰蓝",
    },
    prompt: "未来科技感",
    referenceName: "reference.png",
    attributes: {
      material: "三层防水布",
      color: "黑色",
      accent: "冰蓝",
      size: "M",
      position: "胸前",
      engraving: "ZDY",
      view: "正面",
    },
  };
}

describe("create completion boundary", () => {
  it("requires a template, active session, applied design, and manufacturing approval", () => {
    expect(buildCompletedCreationPayload({
      ...validInput(),
      selectedTemplate: null,
    })).toMatchObject({ ok: false, reason: "template_missing" });
    expect(buildCompletedCreationPayload({
      ...validInput(),
      designSessionId: "",
    })).toMatchObject({ ok: false, reason: "session_missing" });
    expect(buildCompletedCreationPayload({
      ...validInput(),
      generatedDesign: null,
    })).toMatchObject({ ok: false, reason: "design_missing" });
    expect(buildCompletedCreationPayload({
      ...validInput(),
      manufacturingValidation: { ...validation, producible: false },
    })).toMatchObject({ ok: false, reason: "manufacturing_blocked" });
  });

  it("matches the authoritative catalog product by remote product ID", () => {
    const result = buildCompletedCreationPayload(validInput());
    expect(result).toMatchObject({
      ok: true,
      payload: {
        item: {
          id: 7,
          remoteId: "product-remote",
          title: "城市科技滑雪服",
          price: "¥1,299",
          img: "https://example.com/applied.webp",
          material: "三层防水布",
          tag: "AI定制",
        },
        generationId: "generation-applied",
        designSessionId: "session-1",
        strategyId: "strategy-1",
        manufacturingValidation: validation,
        attrs: {
          prompt: "保持版型，使用黑色与冰蓝",
          reference: "reference.png",
        },
      },
    });
  });

  it("creates a stable local product instead of borrowing an unrelated catalog item", () => {
    const first = buildCompletedCreationPayload({
      ...validInput(),
      selectedTemplate: { ...template, productId: undefined },
      products: [{ ...catalogProduct, type: "戒指", creator: "其他店铺" }],
    });
    const second = buildCompletedCreationPayload({
      ...validInput(),
      selectedTemplate: { ...template, productId: undefined },
      products: [],
    });

    expect(first.ok && first.payload.item).toMatchObject({
      id: expect.any(Number),
      title: "城市科技滑雪服",
      creator: "测试店铺",
      price: "¥899",
      remixes: 0,
    });
    expect(second.ok && second.payload.item.id)
      .toBe(first.ok ? first.payload.item.id : null);
    expect(first.ok && first.payload.item.id).toBeLessThan(0);
  });

  it("rejects an incomplete server response instead of silently using local data", () => {
    const completed = buildCompletedCreationPayload(validInput());
    if (!completed.ok) throw new Error("测试载荷构建失败");

    expect(requireValidCreationPayload(completed.payload)).toEqual(completed.payload);
    expect(() => requireValidCreationPayload({ item: { title: "缺少字段" } }))
      .toThrow("服务器返回的作品数据不完整，请重试");
  });
});
