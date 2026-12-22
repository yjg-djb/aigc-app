import { describe, expect, it } from "vitest";
import {
  matchProductVariantByAttributes,
  physicalVariantConstraintLines,
  type ProductVariantSpecRow,
} from "../../server/context/product-variant-matching.ts";
import { compileDesignerGeneration } from "../../server/context/designer-generation.ts";
import { compileDesignerInput, type DesignerInputSource } from "../../server/storage/postgres/designer-continuation-input.ts";
import { createMemoryProductGovernanceRepository } from "../../server/storage/memory/product-governance-repository.ts";
import { buildVisualPhotoGroups, variantFormToInput, variantToForm } from "../../src/app/features/catalog/MerchantProductVariantManager.tsx";
import type { ProductVariant } from "../../src/app/features/catalog/types.ts";

const VARIANTS: readonly ProductVariantSpecRow[] = [
  {
    id: "10000000-0000-4000-8000-000000000001",
    name: "极夜黑 · 宽松 · S",
    image_url: "https://cdn.example.test/ski-black.png",
    attributes: { color: "极夜黑", 版型: "宽松", size: "S" },
    stock: 0,
  },
  {
    id: "10000000-0000-4000-8000-000000000002",
    name: "极夜黑 · 宽松 · M",
    image_url: "https://cdn.example.test/ski-black.png",
    attributes: { color: "极夜黑", 版型: "宽松", size: "M" },
    stock: 15,
  },
  {
    id: "10000000-0000-4000-8000-000000000003",
    name: "冰川蓝 · 三层压胶 · M",
    image_url: "https://cdn.example.test/ski-blue.png",
    attributes: { 颜色: "冰川蓝", 材质: "三层压胶", 尺码: "M" },
    stock: 8,
  },
];

const SESSION_DESIGN = {
  mode: "live" as const,
  status: "ready_to_generate" as const,
  reply: "已整理好图案方向",
  nextQuestion: "",
  missingFields: [],
  brief: {
    theme: "极地雪山徽章",
    style: "极简机能",
    colors: ["冰蓝点缀"],
    personalization: [],
    useCase: "滑雪",
    constraints: ["保持正面拉链清晰"],
    designElements: ["左胸徽章"],
  },
  concepts: [
    {
      id: "c1",
      title: "左胸刺绣徽章",
      summary: "简洁雪山刺绣",
      keywords: ["雪山"],
      palette: ["冰蓝"],
      designMoves: ["左胸徽章刺绣"],
      generationPrompt: "在左胸位置添加极简雪山徽章刺绣",
    },
  ],
  generationPrompt: "在左胸位置添加极简雪山徽章刺绣",
};

describe("Phase 4 server & Store Console variant-attribute chain", () => {
  it("matches merchant variants across English/Chinese aliases and extra axes while preferring in-stock SKUs", () => {
    const matchedBlue = matchProductVariantByAttributes(VARIANTS, {
      tone: "冰川蓝",
      material: "三层压胶",
      size: "M",
      "定制·工艺": "贴片刺绣",
    });
    expect(matchedBlue?.id).toBe("10000000-0000-4000-8000-000000000003");

    const matchedBlack = matchProductVariantByAttributes(VARIANTS, { tone: "极夜黑", 版型: "宽松" });
    expect(matchedBlack?.id).toBe("10000000-0000-4000-8000-000000000002");

    const mismatched = matchProductVariantByAttributes(VARIANTS, { tone: "火山红" });
    expect(mismatched).toBeNull();

    const lines = physicalVariantConstraintLines(matchedBlue);
    expect(lines).toHaveLength(1);
    expect(lines[0]).toContain("冰川蓝 · 三层压胶 · M");
    expect(lines[0]).toContain("不得擅自更改颜色或面料");
  });

  it("compiles locked physical SKU constraints and variant reference image in designer generation", () => {
    const command = compileDesignerGeneration(
      {
        id: "20000000-0000-4000-8000-000000000001",
        version: 2,
        template: {
          id: "t-ski",
          title: "防风滑雪服",
          productType: "滑雪服",
          productId: "30000000-0000-4000-8000-000000000001",
          storeId: "40000000-0000-4000-8000-000000000001",
          storeName: "北境雪线",
        },
        design: SESSION_DESIGN,
      },
      {
        idempotencyKey: "50000000-0000-4000-8000-000000000001",
        expectedVersion: 2,
        expectedPriceVersion: "creative-v1",
      },
      undefined,
      undefined,
      undefined,
      VARIANTS[2],
    );
    const creative = (command.input as { creative_agent: { creative: { constraints: string[] } } }).creative_agent.creative;
    expect(creative.constraints.some(line => line.includes("冰川蓝 · 三层压胶 · M"))).toBe(true);

    const source: DesignerInputSource = {
      id: "20000000-0000-4000-8000-000000000001",
      owner: "60000000-0000-4000-8000-000000000001",
      version: 2,
      template: {
        id: "t-ski",
        title: "防风滑雪服",
        productType: "滑雪服",
        productId: "30000000-0000-4000-8000-000000000001",
        storeId: "40000000-0000-4000-8000-000000000001",
        storeName: "北境雪线",
      },
      attributes: { tone: "冰川蓝", material: "三层压胶", size: "M" },
      design: SESSION_DESIGN,
      turn: { attributes: { tone: "冰川蓝", material: "三层压胶", size: "M" } },
      catalog: {
        productId: "30000000-0000-4000-8000-000000000001",
        storeId: "40000000-0000-4000-8000-000000000001",
        productType: "滑雪服",
        address: "https://cdn.example.test/default-cover.png",
        attributes: {},
        metadata: {},
        variants: VARIANTS,
      },
      previous: null,
      manufacturing: null,
      materials: [],
    };
    const decision = compileDesignerInput(source, source.owner, {
      idempotencyKey: "50000000-0000-4000-8000-000000000002",
      expectedVersion: 2,
      expectedPriceVersion: "creative-v1",
    });
    expect(decision.kind).toBe("generate");
    if (decision.kind === "generate") {
      expect(decision.snapshot.referenceCatalog).toEqual({
        productId: "30000000-0000-4000-8000-000000000001",
        storeId: "40000000-0000-4000-8000-000000000001",
        address: "https://cdn.example.test/ski-blue.png",
        variantId: "10000000-0000-4000-8000-000000000003",
      });
    }
  });

  it("treats variant-only uploaded photos as in-use in product governance repository", async () => {
    const storeId = "40000000-0000-4000-8000-000000000001";
    const otherStore = "40000000-0000-4000-8000-000000000002";
    const actorId = "60000000-0000-4000-8000-000000000001";
    const repo = createMemoryProductGovernanceRepository({
      stores: [{ id: storeId, owner_id: actorId, name: "北境雪线", status: "active" }],
    });
    const created = await repo.createProduct(storeId, actorId, {
      idempotency_key: "70000000-0000-4000-8000-000000000001",
      payload: {
        sku: "SKI-1",
        name: "防风滑雪服",
        category: "滑雪服",
        category_id: null,
        brand_id: null,
        ip_license_id: null,
        catalog_attributes: {},
        resource_type: "product",
        description: "防水防风",
        cover_url: `https://api.example.test/api/store-product-photos/${storeId}/${"a".repeat(64)}.webp`,
        gallery: [],
        base_price: 1199,
        currency: "CNY",
        delivery_min_days: 7,
        delivery_max_days: 14,
        after_sales_summary: "质量问题可售后",
        shipping_method: "快递",
        shipping_fee: 0,
        customizable: true,
        customization_schema: {},
        status: "draft",
        metadata: {},
      },
    });
    const variantPhotoPath = `/api/store-product-photos/${storeId}/${"b".repeat(64)}.webp`;
    expect(await repo.isProductPhotoInUse(storeId, variantPhotoPath)).toBe(false);

    await repo.createVariant(
      storeId,
      actorId,
      created.product.id,
      {
        name: "冰川蓝 / M",
        sku: "SKI-1-BLUE-M",
        barcode: null,
        image_url: `https://api.example.test${variantPhotoPath}`,
        attributes: { 颜色: "冰川蓝", 尺寸: "M" },
        price: 1299,
        stock: 10,
        low_stock_threshold: 5,
        weight_grams: null,
        manufacturing_spec: {},
      },
      "70000000-0000-4000-8000-000000000002",
    );
    expect(await repo.isProductPhotoInUse(storeId, variantPhotoPath)).toBe(true);
    expect(await repo.isProductPhotoInUse(otherStore, variantPhotoPath)).toBe(false);
  });

  it("preserves English/Chinese variant attributes, extra axes, and paused state in Store Console form round-trips", () => {
    const existing: ProductVariant = {
      id: "v-1",
      product_id: "p-1",
      name: "冰川蓝 · 三层压胶 · M",
      sku: "SKI-BLUE-M",
      barcode: null,
      image_url: "https://cdn.example.test/ski-blue.png",
      attributes: { color: "冰川蓝", material: "三层压胶", size: "M", 版型: "宽松廓形" },
      price: 1299,
      price_version: "pv-1",
      price_updated_at: "2026-12-08T00:00:00Z",
      stock: 0,
      low_stock_threshold: 5,
      weight_grams: 650,
      manufacturing_spec: { material: "三层压胶", process: "压胶", sale_paused: true, pre_pause_stock: 20 },
      created_at: "2026-12-08T00:00:00Z",
      updated_at: "2026-12-08T00:00:00Z",
    };

    const form = variantToForm(existing);
    expect(form.color).toBe("冰川蓝");
    expect(form.material).toBe("三层压胶");
    expect(form.size).toBe("M");
    expect(form.extraAttributes).toEqual([{ key: "版型", value: "宽松廓形" }]);

    const input = variantFormToInput(form, existing.manufacturing_spec);
    expect(input.attributes).toEqual({ color: "冰川蓝", material: "三层压胶", size: "M", 版型: "宽松廓形" });
    expect(input.image_url).toBe("https://cdn.example.test/ski-blue.png");
    expect(input.manufacturing_spec).toMatchObject({
      material: "三层压胶",
      sale_paused: true,
      pre_pause_stock: 20,
    });
    expect(input.manufacturing_spec).not.toHaveProperty("process");
  });

  it("groups variants by color or material for batch photo sync", () => {
    const base = {
      product_id: "p-ring",
      sku: null,
      barcode: null,
      price: 199,
      price_version: "pv-1",
      price_updated_at: "2026-12-13T00:00:00Z",
      stock: 5,
      low_stock_threshold: 2,
      weight_grams: null,
      manufacturing_spec: {},
      created_at: "2026-12-13T00:00:00Z",
      updated_at: "2026-12-13T00:00:00Z",
    };
    const ringGroups = buildVisualPhotoGroups([
      { ...base, id: "r1", name: "925银 / 12号", image_url: "https://api.fcztcx.com/s.png", attributes: { material: "925银", 圈号: "12号" } },
      { ...base, id: "r2", name: "925银 / 14号", image_url: null, attributes: { material: "925银", 圈号: "14号" } },
      { ...base, id: "r3", name: "18K金 / 12号", image_url: "https://api.fcztcx.com/g.png", attributes: { material: "18K金", 圈号: "12号" } },
    ]);
    expect(ringGroups).toHaveLength(2);
    expect(ringGroups[0]).toMatchObject({ axisLabel: "材质", value: "925银", previewUrl: "https://api.fcztcx.com/s.png", syncedCount: 1 });
    expect(ringGroups[0]!.variants).toHaveLength(2);
    expect(ringGroups[1]).toMatchObject({ axisLabel: "材质", value: "18K金", previewUrl: "https://api.fcztcx.com/g.png", syncedCount: 1 });
  });
});
