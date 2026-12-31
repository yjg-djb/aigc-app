// @vitest-environment node
import { randomUUID } from "node:crypto";
import { describe, expect, it } from "vitest";
import { normalizeAiGuideResult } from "../../server/context/ai-guide.ts";
import { designStyleOptions } from "../../server/context/design-styles.ts";
import {
  canonicalDesignZoneProcess,
  chooseComposition,
  designZones,
  zoneGeometryIssue,
} from "../../server/context/design-zones.ts";
import {
  estimateRealtimeCustomizationFee,
  parseDesignerCommerceRules,
  type RealtimePricingConfig,
} from "../../server/context/designer-commerce-rules.ts";
import {
  clarificationGuide,
  generationCapabilities,
  guidanceForComposition,
  preflightGuide,
} from "../../server/context/designer-generation-preflight.ts";
import {
  buyerQuoteRules,
  evaluateShadowRealtimePricing,
  extractCustomizationMeasurement,
  priceDesignerSelection,
} from "../../server/context/designer-purchase-price.ts";
import { compileDesignerGeneration } from "../../server/context/designer-generation.ts";
import { DESIGNER_GUIDE_INSTRUCTIONS } from "../../server/engines/designer-guide-prompt.ts";
import {
  canonicalCraftKey,
  deduplicateManufacturingProcesses,
  manufacturingGuideView,
  publicCustomizationView,
  resolveManufacturingConstraints,
  restoreManufacturingConstraints,
} from "../../server/context/manufacturing-constraints.ts";
import {
  evaluateManufacturingBinding,
  normalizeProductTemplate,
  type ManagedProduct,
  type ManufacturingProfile,
  type ProductTemplate,
} from "../../server/context/merchant-catalog.ts";
import { buildProductReviewCommerce } from "../../server/context/product-review-commerce.ts";
import { publicCustomizationSchema } from "../../server/storage/postgres/catalog-read-repository.ts";
import { designerGuide } from "../fixtures/designer-guide.ts";

const PHOTO = {
  url: "https://staging.fcztcx.com/mobile-candidate/static/phone-case-walnut.png",
  sha256: "a".repeat(64),
  mime_type: "image/png" as const,
};

const PHONE_BACK_ZONE = {
  kind: "area" as const,
  option: "手机壳背板",
  view: "back" as const,
  center_x: 320,
  center_y: 480,
  max_width_cm: 6.5,
  max_height_cm: 12,
  px_per_cm: 40,
  processes: ["激光雕刻"],
  photo: PHOTO,
};

const RING_INNER_ZONE = {
  kind: "band" as const,
  option: "内侧",
  side: "inner" as const,
  view: "front" as const,
  center_x: 575,
  center_y: 586,
  radius_x: 350,
  radius_y: 158,
  letter_height_px: 36,
  letter_height_mm: 1,
  max_arc_degrees: 50,
  max_characters: 10,
  processes: ["镭射刻字"],
  photo: PHOTO,
};

describe("Defect A: process synonym separation & canonical design zone alignment", () => {
  it("separates lettering (激光刻字/镭射刻字) from pattern engraving (激光雕刻图案/激光雕刻/镭射雕刻/雕刻)", () => {
    expect(canonicalCraftKey("激光刻字")).toBe("激光刻字");
    expect(canonicalCraftKey("镭射刻字")).toBe("激光刻字");
    expect(canonicalCraftKey("激光雕刻图案")).toBe("激光雕刻图案");
    expect(canonicalCraftKey("激光雕刻")).toBe("激光雕刻图案");
    expect(canonicalCraftKey("镭射雕刻")).toBe("激光雕刻图案");
    // Distinct real crafts must NEVER be merged into 激光雕刻!
    expect(canonicalCraftKey("手工雕刻")).toBe("手工雕刻");
    expect(canonicalCraftKey("表面微雕")).toBe("表面微雕");
    expect(canonicalCraftKey("手工刻字")).toBe("手工刻字");
    expect(canonicalCraftKey("手工雕刻")).not.toBe(canonicalCraftKey("激光雕刻"));
    expect(canonicalCraftKey("手工刻字")).not.toBe(canonicalCraftKey("激光刻字"));
    expect(canonicalCraftKey("激光刻字")).not.toBe(canonicalCraftKey("激光雕刻"));

    expect(canonicalCraftKey("刺绣")).toBe("电脑刺绣");
    expect(canonicalCraftKey("机绣")).toBe("电脑刺绣");
    expect(canonicalCraftKey("贴布绣")).toBe("贴片刺绣");
    expect(canonicalCraftKey("UV彩印")).toBe("UV 打印");
    expect(canonicalCraftKey("UV打印")).toBe("UV 打印");
    expect(canonicalCraftKey("uv印刷")).toBe("UV 打印");

    expect(
      deduplicateManufacturingProcesses([
        "激光刻字",
        "镭射刻字",
        "手工刻字",
        "激光雕刻",
        "手工雕刻",
        "激光雕刻图案",
        "电脑刺绣",
        "刺绣",
        "机绣",
        "UV 彩印",
        "UV打印",
        "uv印刷",
      ]),
    ).toEqual(["激光刻字", "手工刻字", "激光雕刻", "手工雕刻", "电脑刺绣", "UV 彩印"]);
  });

  it("canonicalizes area and lettering aliases in canonicalDesignZoneProcess, zoneGeometryIssue, and designZones", () => {
    expect(canonicalDesignZoneProcess("激光雕刻", "area")).toBe("激光雕刻图案");
    expect(canonicalDesignZoneProcess("雕刻", "area")).toBe("激光雕刻图案");
    expect(canonicalDesignZoneProcess("刺绣", "area")).toBe("电脑刺绣");
    expect(canonicalDesignZoneProcess("贴布绣", "area")).toBe("贴片刺绣");
    expect(canonicalDesignZoneProcess("UV 彩印", "area")).toBe("UV 打印");
    expect(canonicalDesignZoneProcess("UV打印", "area")).toBe("UV 打印");
    expect(canonicalDesignZoneProcess("镭射刻字", "band")).toBe("激光刻字");
    expect(canonicalDesignZoneProcess("激光雕刻", "band")).toBe("激光雕刻");

    expect(zoneGeometryIssue(PHONE_BACK_ZONE)).toBeNull();
    expect(zoneGeometryIssue(RING_INNER_ZONE)).toBeNull();
    expect(zoneGeometryIssue({ ...PHONE_BACK_ZONE, processes: ["雕刻", "刺绣", "UV 彩印", "贴布绣"] })).toBeNull();

    // Alias duplicates and area/lettering mismatches are rejected.
    expect(zoneGeometryIssue({ ...PHONE_BACK_ZONE, processes: ["激光雕刻", "激光雕刻图案"] })).toBe("processes");
    expect(zoneGeometryIssue({ ...PHONE_BACK_ZONE, processes: ["刺绣", "电脑刺绣"] })).toBe("processes");
    expect(zoneGeometryIssue({ ...PHONE_BACK_ZONE, processes: ["镭射刻字"] })).toBe("processes");
    expect(zoneGeometryIssue({ ...PHONE_BACK_ZONE, processes: ["激光刻字", "镭射刻字"] })).toBe("processes");
    expect(zoneGeometryIssue({ ...RING_INNER_ZONE, processes: ["激光雕刻"] })).toBe("processes");

    const parsedArea = designZones([{ ...PHONE_BACK_ZONE, processes: ["雕刻", "刺绣", "UV打印"] }]);
    expect(parsedArea).toHaveLength(1);
    expect(parsedArea[0]?.processes).toEqual(["激光雕刻图案", "电脑刺绣", "UV 打印"]);
    expect(parsedArea[0]?.geometry.processes).toEqual(["激光雕刻图案", "电脑刺绣", "UV 打印"]);

    const parsedBand = designZones([RING_INNER_ZONE]);
    expect(parsedBand).toHaveLength(1);
    expect(parsedBand[0]?.processes).toEqual(["激光刻字"]);
  });

  it("matches profile, template, and zone processes canonically in merchant-catalog", () => {
    const storeId = randomUUID();
    const product: ManagedProduct = {
      id: randomUUID(),
      store_id: storeId,
      name: "胡桃木手机壳",
      category: "手机壳",
      category_id: null,
      status: "active",
      customizable: true,
      variants: [],
    };
    const profile: ManufacturingProfile = {
      id: "prof-1",
      store_id: storeId,
      equipment: ["激光雕刻机", "UV平板机"],
      materials: ["胡桃木+TPU"],
      process: ["激光雕刻", "UV 彩印", "刺绣"],
      limitations: [],
      quality_checks: ["外观检查"],
      status: "active",
      version: 1,
      created_at: "2026-12-30T00:00:00.000Z",
      updated_at: "2026-12-30T00:00:00.000Z",
    };

    const normalized = normalizeProductTemplate(
      {
        title: "胡桃木手机壳模板",
        base_model: "原款",
        status: "active",
        fixed_attributes: [{ key: "shell", label: "壳体结构", value: "全包防摔" }],
        editable_attributes: [],
        manufacturing_rules: {
          allowed_processes: ["激光雕刻图案", "UV 打印"],
          required_materials: ["胡桃木+TPU"],
          forbidden_changes: ["摄像头开孔"],
          quality_checks: ["外观检查"],
          design_zones: [PHONE_BACK_ZONE],
        },
      },
      product,
      profile,
    );

    expect(normalized.manufacturing_rules.design_zones?.[0]?.processes).toEqual(["激光雕刻图案"]);

    const template: ProductTemplate = {
      ...normalized,
      id: "tpl-1",
      store_id: storeId,
      product_id: product.id,
      template_key: `merchant-product:${product.id}`,
      category: product.category,
      version: 1,
      created_at: "2026-12-30T00:00:00.000Z",
      updated_at: "2026-12-30T00:00:00.000Z",
    };
    expect(evaluateManufacturingBinding(product, profile, template)).toEqual({ status: "ready", issues: [] });

    // Lettering-only profile must NOT authorize pattern engraving templates.
    const letteringOnlyProfile: ManufacturingProfile = { ...profile, process: ["激光刻字"] };
    expect(() =>
      normalizeProductTemplate(
        {
          title: "冲突模板",
          status: "active",
          manufacturing_rules: { allowed_processes: ["激光雕刻"], required_materials: [] },
        },
        product,
        letteringOnlyProfile,
      ),
    ).toThrowError(expect.objectContaining({ code: "TEMPLATE_PROFILE_MISMATCH" }));
    expect(evaluateManufacturingBinding(product, letteringOnlyProfile, template)).toMatchObject({
      status: "blocked",
      issues: expect.arrayContaining([expect.objectContaining({ code: "PROCESS_UNSUPPORTED" })]),
    });
  });
});

describe("Defect B & C: merchant-locked single safe zone + buyer process visibility", () => {
  const storeId = randomUUID();
  const product: ManagedProduct = {
    id: randomUUID(),
    store_id: storeId,
    name: "极简胡桃木手机壳",
    category: "手机壳",
    category_id: null,
    status: "active",
    customizable: true,
    variants: [],
  };
  const profile: ManufacturingProfile = {
    id: "prof-phone",
    store_id: storeId,
    equipment: ["光纤激光机"],
    materials: ["胡桃木+TPU"],
    process: ["激光雕刻"],
    limitations: ["仅限单色雕刻"],
    quality_checks: ["线条清晰度"],
    status: "active",
    version: 1,
    created_at: "2026-12-30T00:00:00.000Z",
    updated_at: "2026-12-30T00:00:00.000Z",
  };

  it("supports a phone case with only 激光雕刻, single safe zone, zero buyer position options, and hidden buyer processes", () => {
    const saved = normalizeProductTemplate(
      {
        title: "胡桃木背板精雕",
        base_model: "原款",
        status: "active",
        fixed_attributes: [{ key: "hole", label: "开孔位置", value: "原款摄像头孔位" }],
        editable_attributes: [],
        manufacturing_rules: {
          allowed_processes: ["激光雕刻"],
          required_materials: ["胡桃木+TPU"],
          forbidden_changes: ["摄像头开孔"],
          quality_checks: ["线条清晰度"],
          design_zones: [PHONE_BACK_ZONE],
          expose_processes_to_buyer: false,
        },
      },
      product,
      profile,
    );
    expect(saved.manufacturing_rules.expose_processes_to_buyer).toBe(false);
    expect(saved.manufacturing_rules.design_zones).toHaveLength(1);

    const constraints = resolveManufacturingConstraints({
      template: {
        status: "active",
        fixed_attributes: saved.fixed_attributes,
        editable_attributes: saved.editable_attributes,
        manufacturing_rules: saved.manufacturing_rules,
      },
      profile,
      category: null,
    });

    // AI & production retain full constraints and safe zone.
    expect(constraints.source).toBe("product_template");
    expect(constraints.allowedProcesses).toEqual(["激光雕刻"]);
    expect(constraints.designZones?.map(z => z.option)).toEqual(["手机壳背板"]);
    expect(constraints.designZones?.[0]?.processes).toEqual(["激光雕刻图案"]);
    expect(constraints.exposeProcessesToBuyer).toBe(false);

    // Round-trip snapshot restore preserves zone and visibility flag.
    expect(restoreManufacturingConstraints(JSON.parse(JSON.stringify(constraints)))).toEqual(constraints);

    // Buyer-facing APP panel hides factory process (and returns null when no buyer options exist).
    expect(publicCustomizationView(constraints)).toBeNull();

    // Design styles and generation capabilities resolve cleanly with real merchant craft names.
    expect(designStyleOptions(constraints).map(s => s.name)).toEqual(["极简线描", "单色版画"]);
    expect(generationCapabilities(constraints).measuredPositions).toEqual([
      { position: "手机壳背板", kind: "area", processes: ["激光雕刻"] },
    ]);

    // Composition & preflight work end-to-end with empty buyer attributes!
    const baseGuide = designerGuide("原木色");
    const readyGuide = {
      ...baseGuide,
      brief: { ...baseGuide.brief, designElements: ["图案：极简山峰线描"], colors: ["原木色"] },
    };
    const decision = chooseComposition({
      zones: constraints.designZones!,
      allowedProcesses: constraints.allowedProcesses,
      editableAttributes: constraints.editableAttributes,
      attributes: {},
      brief: readyGuide.brief,
      generationPrompt: "用激光雕刻在背板做极简山峰线描",
      productType: "手机壳",
      briefSawAttributes: true,
    });
    expect(decision).toMatchObject({
      command: {
        process: "激光雕刻图案",
        zone: { kind: "area", option: "手机壳背板", processes: ["激光雕刻图案"] },
        render: { prompt: expect.stringContaining("激光雕刻图案") },
      },
    });

    const preflight = preflightGuide(readyGuide, constraints, {
      source: "verified_product",
      manufacturing: manufacturingGuideView(constraints),
      attributes: {},
      productType: "手机壳",
    });
    expect(preflight).toEqual({ result: readyGuide, guidance: null });
  });

  it("exposes friendly process display labels when expose_processes_to_buyer=true, keeps options when false, and preserves legacy when undefined", () => {
    const baseRows = (rulesPatch: Record<string, unknown>, editable: unknown[] = []) => ({
      template: {
        status: "active",
        fixed_attributes: [],
        editable_attributes: editable,
        manufacturing_rules: {
          allowed_processes: ["激光雕刻", "UV彩印"],
          required_materials: [],
          forbidden_changes: [],
          quality_checks: [],
          ...rulesPatch,
        },
      },
      profile: { status: "active", materials: [], process: ["激光雕刻图案", "UV 打印"], limitations: [] },
      category: null,
    });

    // expose_processes_to_buyer: false + non-empty buyer options -> processes: [], options kept.
    const hiddenWithOptions = resolveManufacturingConstraints(
      baseRows({ expose_processes_to_buyer: false }, [{ label: "图案风格", options: ["极简", "复古"] }]),
    );
    expect(publicCustomizationView(hiddenWithOptions)).toEqual({
      verified_by_store: true,
      processes: [],
      options: [{ label: "图案风格", options: ["极简", "复古"] }],
    });

    // expose_processes_to_buyer: true + process_display_labels -> canonical friendly names!
    const friendly = resolveManufacturingConstraints(
      baseRows({
        expose_processes_to_buyer: true,
        process_display_labels: { 激光雕刻图案: "精雕纹理", "UV 打印": "高清彩绘" },
      }),
    );
    expect(publicCustomizationView(friendly)).toEqual({
      verified_by_store: true,
      processes: ["精雕纹理", "高清彩绘"],
      options: [],
    });

    // expose_processes_to_buyer omitted (legacy) -> raw deduped processes unchanged.
    const legacy = resolveManufacturingConstraints(baseRows({}));
    expect(publicCustomizationView(legacy)).toEqual({
      verified_by_store: true,
      processes: ["激光雕刻", "UV彩印"],
      options: [],
    });
  });

  it("still enforces strict position matching when editable_attributes explicitly declares a position picker", () => {
    const withPositionPicker = {
      template: {
        status: "active",
        fixed_attributes: [],
        editable_attributes: [{ label: "定制位置", options: ["背面"] }],
        manufacturing_rules: {
          allowed_processes: ["激光雕刻"],
          required_materials: ["胡桃木+TPU"],
          design_zones: [PHONE_BACK_ZONE],
        },
      },
      profile,
      category: null,
    };
    // "手机壳背板" is not in 定制位置 options ["背面"], so it is dropped!
    expect(resolveManufacturingConstraints(withPositionPicker).designZones).toBeUndefined();
    expect(() =>
      normalizeProductTemplate(
        {
          title: "位置不匹配模板",
          status: "active",
          editable_attributes: [{ key: "pos", label: "定制位置", options: ["背面"] }],
          manufacturing_rules: {
            allowed_processes: ["激光雕刻"],
            required_materials: ["胡桃木+TPU"],
            design_zones: [PHONE_BACK_ZONE],
          },
        },
        product,
        profile,
      ),
    ).toThrowError(expect.objectContaining({ code: "TEMPLATE_DESIGN_ZONES_INVALID" }));

    // Non-position editable attribute (e.g. font only on a single locked inner ring zone) still keeps the zone!
    const ringLockedWithFont = resolveManufacturingConstraints({
      template: {
        status: "active",
        fixed_attributes: [],
        editable_attributes: [{ label: "刻字字体", options: ["无衬线"] }],
        manufacturing_rules: {
          allowed_processes: ["激光刻字"],
          required_materials: ["925 银"],
          design_zones: [RING_INNER_ZONE],
        },
      },
      profile: { status: "active", materials: ["925 银"], process: ["激光刻字"], limitations: [] },
      category: null,
    });
    expect(ringLockedWithFont.designZones?.map(z => z.option)).toEqual(["内侧"]);
  });
});

describe("Deliverable 2: 3-mode customization pricing & shadow realtime pricing engine", () => {
  const areaRealtimeConfig: RealtimePricingConfig = {
    enabled: true,
    customer_visible: true,
    fallback_mode: "fixed",
    fallback_fee_minor: 2000,
    craft_fees_minor: {
      激光雕刻图案: 1500,
      电脑刺绣: 2500,
      "UV 打印": 1200,
    },
    area_tiers_minor: {
      small: 500,
      medium: 1500,
      large: 3000,
    },
  };

  const letteringRealtimeConfig: RealtimePricingConfig = {
    enabled: true,
    customer_visible: true,
    fallback_mode: "included",
    fallback_fee_minor: 0,
    craft_fees_minor: {
      激光刻字: 1000,
    },
    lettering: {
      included_chars: 6,
      extra_char_minor: 300,
    },
  };

  it("estimates area tiers (<=10 small, <=25 medium, >25 large), lettering extra chars, and canonical craft fees", () => {
    // Canonical craft alias "激光雕刻" matches "激光雕刻图案" (1500) + small (<=10cm: 500) = 2000
    expect(
      estimateRealtimeCustomizationFee(areaRealtimeConfig, { process: "激光雕刻", widthCm: 8, heightCm: 10 }),
    ).toEqual({
      totalFeeMinor: 2000,
      craftFeeMinor: 1500,
      sizeOrLetterFeeMinor: 500,
      tier: "small",
      breakdown: [
        { label: "工艺费（激光雕刻图案）", amountMinor: 1500 },
        { label: "面积阶梯费（小尺寸 ≤10cm）", amountMinor: 500 },
      ],
    });

    // Medium tier (maxDim = 25) with alias "刺绣" -> 2500 + 1500 = 4000
    expect(
      estimateRealtimeCustomizationFee(areaRealtimeConfig, { process: "刺绣", widthCm: 25, heightCm: 12 }),
    ).toMatchObject({
      totalFeeMinor: 4000,
      craftFeeMinor: 2500,
      sizeOrLetterFeeMinor: 1500,
      tier: "medium",
    });

    // Large tier (maxDim = 26 > 25) with alias "UV彩印" -> 1200 + 3000 = 4200
    expect(
      estimateRealtimeCustomizationFee(areaRealtimeConfig, { process: "UV彩印", widthCm: 20, heightCm: 26 }),
    ).toMatchObject({
      totalFeeMinor: 4200,
      craftFeeMinor: 1200,
      sizeOrLetterFeeMinor: 3000,
      tier: "large",
    });

    // Lettering within included_chars -> only craft fee
    expect(
      estimateRealtimeCustomizationFee(letteringRealtimeConfig, { process: "镭射刻字", charCount: 6 }),
    ).toEqual({
      totalFeeMinor: 1000,
      craftFeeMinor: 1000,
      sizeOrLetterFeeMinor: 0,
      tier: "lettering",
      breakdown: [{ label: "工艺费（激光刻字）", amountMinor: 1000 }],
    });

    // Lettering exceeding included_chars (10 chars -> 4 extra * 300 = 1200)
    expect(
      estimateRealtimeCustomizationFee(letteringRealtimeConfig, { process: "激光刻字", charCount: 10 }),
    ).toEqual({
      totalFeeMinor: 2200,
      craftFeeMinor: 1000,
      sizeOrLetterFeeMinor: 1200,
      tier: "lettering",
      breakdown: [
        { label: "工艺费（激光刻字）", amountMinor: 1000 },
        { label: "超字数附加费（+4字）", amountMinor: 1200 },
      ],
    });

    // No dimensions / no charCount -> base tier
    expect(
      estimateRealtimeCustomizationFee(areaRealtimeConfig, { process: "激光雕刻" }),
    ).toMatchObject({
      totalFeeMinor: 1500,
      craftFeeMinor: 1500,
      sizeOrLetterFeeMinor: 0,
      tier: "base",
    });
  });

  it("supports Mode 1 (included), Mode 2 (fixed), Shadow Realtime, and Live Realtime in priceDesignerSelection", () => {
    const baseInput = { basePrice: "199.00", shippingFee: "10.00", currency: "CNY", quantity: 2 };

    // Mode 1: included
    const includedRules = { version: 1, mode: "included", fee_minor: 0, scope: "含基础定制" };
    expect(priceDesignerSelection({ ...baseInput, rules: includedRules })).toMatchObject({
      basePriceMinor: 19900,
      customizationFeeMinor: 0,
      unitPriceMinor: 19900,
      subtotalMinor: 39800,
      shippingFeeMinor: 1000,
      totalMinor: 40800,
    });
    expect(evaluateShadowRealtimePricing(includedRules, { process: "激光雕刻", widthCm: 8, heightCm: 8 })).toBeNull();

    // Mode 2: fixed
    const fixedRules = { version: 1, mode: "fixed", fee_minor: 1500, scope: "固定定制费" };
    expect(priceDesignerSelection({ ...baseInput, rules: fixedRules })).toMatchObject({
      customizationFeeMinor: 1500,
      unitPriceMinor: 21400,
      subtotalMinor: 42800,
      totalMinor: 43800,
    });

    // Mode 3a: shadow calibration mode (customer_visible: false) — buyer STILL pays legacy fee_minor!
    const shadowFixedRules = {
      version: 1,
      mode: "fixed",
      fee_minor: 2000,
      scope: "一口价试运行，后台影子核价",
      realtime_pricing: { ...areaRealtimeConfig, customer_visible: false },
    };
    const shadowPrice = priceDesignerSelection({
      ...baseInput,
      rules: shadowFixedRules,
      measuredCustomization: { process: "电脑刺绣", widthCm: 28, heightCm: 20 },
    });
    expect(shadowPrice).toMatchObject({
      customizationFeeMinor: 2000,
      unitPriceMinor: 21900,
      subtotalMinor: 43800,
      totalMinor: 44800,
    });
    expect(shadowPrice).not.toHaveProperty("realtimeBreakdown");
    expect(shadowPrice.rules).not.toHaveProperty("realtime_pricing");
    const buyerRules = buyerQuoteRules(shadowPrice);
    expect(buyerRules).toEqual({ version: 1, mode: "fixed", scope: shadowFixedRules.scope, fee_minor: 2000 });
    expect(publicCustomizationSchema({ other: "preserved", commerce_rules: shadowFixedRules }))
      .toEqual({ other: "preserved", commerce_rules: buyerRules });

    const shadowDiff = evaluateShadowRealtimePricing(shadowFixedRules, {
      process: "电脑刺绣",
      widthCm: 28,
      heightCm: 20,
    });
    expect(shadowDiff).toEqual({
      paidCustomFeeMinor: 2000,
      estimatedFeeMinor: 5500,
      deltaMinor: 3500,
      craftFeeMinor: 2500,
      sizeOrLetterFeeMinor: 3000,
      tier: "large",
      customerVisible: false,
      breakdown: [
        { label: "工艺费（电脑刺绣）", amountMinor: 2500 },
        { label: "面积阶梯费（大尺寸 >25cm）", amountMinor: 3000 },
      ],
    });

    // Mode 3b: live customer realtime mode (mode: "realtime", customer_visible: true)
    const liveRealtimeRules = {
      version: 1,
      mode: "realtime",
      fee_minor: 2000,
      scope: "按工艺与面积实时计价",
      realtime_pricing: areaRealtimeConfig,
    };
    // With measurement -> authoritative realtime fee (2500 + 1500 = 4000 / unit)
    const livePrice = priceDesignerSelection({
      ...baseInput,
      rules: liveRealtimeRules,
      measuredCustomization: { process: "刺绣", widthCm: 18, heightCm: 12 },
    });
    expect(livePrice).toMatchObject({
      basePriceMinor: 19900,
      customizationFeeMinor: 4000,
      unitPriceMinor: 23900,
      subtotalMinor: 47800,
      shippingFeeMinor: 1000,
      totalMinor: 48800,
      realtimeBreakdown: [
        { label: "工艺费（电脑刺绣）", amountMinor: 2500 },
        { label: "面积阶梯费（中尺寸 ≤25cm）", amountMinor: 1500 },
      ],
    });

    expect(buyerQuoteRules(livePrice)).toEqual({ version: 1, mode: "fixed", fee_minor: 4000, scope: liveRealtimeRules.scope });
    expect(priceDesignerSelection({ ...baseInput, rules: liveRealtimeRules, measuredCustomization: { widthCm: 18, heightCm: 12 } }).customizationFeeMinor).toBe(2000);
    // Without measurement -> safely falls back to fallback_fee_minor (2000 / unit)
    const fallbackPrice = priceDesignerSelection({ ...baseInput, rules: liveRealtimeRules });
    expect(fallbackPrice).toMatchObject({
      customizationFeeMinor: 2000,
      unitPriceMinor: 21900,
      totalMinor: 44800,
    });

    // Product review projection exposes realtime mode & pricing breakdown directly for reviewers.
    const reviewProduct = {
      id: "c2000000-0000-4000-8000-000000000002",
      store_id: "c1000000-0000-4000-8000-000000000001",
      status: "pending_review",
      current_review_version_id: "c9000000-0000-4000-8000-000000000009",
    };
    const reviewProjection = buildProductReviewCommerce(reviewProduct, {
      id: reviewProduct.current_review_version_id,
      product_id: reviewProduct.id,
      store_id: reviewProduct.store_id,
      status: "pending",
      snapshot_product_id: reviewProduct.id,
      snapshot_store_id: reviewProduct.store_id,
      schema_type: "object",
      rules_present: true,
      rules: liveRealtimeRules,
    });
    expect(reviewProjection).toEqual({
      review_version_id: reviewProduct.current_review_version_id,
      status: "configured",
      mode: "realtime",
      fee_minor: 2000,
      scope: "按工艺与面积实时计价",
      realtime_pricing: {
        enabled: true,
        customer_visible: true,
        fallback_mode: "fixed",
        fallback_fee_minor: 2000,
        craft_fees_minor: {
          激光雕刻图案: 1500,
          电脑刺绣: 2500,
          "UV 打印": 1200,
        },
        area_tiers_minor: {
          small: 500,
          medium: 1500,
          large: 3000,
        },
      },
    });
  });

  it("strictly validates realtime_pricing bounds and consistency", () => {
    const tooManyCrafts = Object.fromEntries(Array.from({ length: 21 }, (_, idx) => [`工艺${idx}`, 100]));
    const invalidRules: unknown[] = [
      // Missing realtime_pricing when mode === "realtime"
      { version: 1, mode: "realtime", fee_minor: 0, scope: "实时" },
      // customer_visible=false in live realtime mode
      { version: 1, mode: "realtime", fee_minor: 2000, scope: "实时", realtime_pricing: { ...areaRealtimeConfig, customer_visible: false } },
      // customer_visible=true in shadow fixed mode
      { version: 1, mode: "fixed", fee_minor: 2000, scope: "固定", realtime_pricing: { ...areaRealtimeConfig, customer_visible: true } },
      // fee_minor !== fallback_fee_minor
      { version: 1, mode: "realtime", fee_minor: 1000, scope: "实时", realtime_pricing: areaRealtimeConfig },
      // fallback_mode mismatch in shadow mode
      { version: 1, mode: "included", fee_minor: 0, scope: "含定制", realtime_pricing: { ...areaRealtimeConfig, customer_visible: false, fallback_mode: "fixed", fallback_fee_minor: 0 } },
      // enabled !== true
      { version: 1, mode: "realtime", fee_minor: 2000, scope: "实时", realtime_pricing: { ...areaRealtimeConfig, enabled: false } },
      // >20 craft fee entries
      { version: 1, mode: "realtime", fee_minor: 2000, scope: "实时", realtime_pricing: { ...areaRealtimeConfig, craft_fees_minor: tooManyCrafts } },
      // Negative / non-integer craft fee or >100_000_000
      { version: 1, mode: "realtime", fee_minor: 2000, scope: "实时", realtime_pricing: { ...areaRealtimeConfig, craft_fees_minor: { 刺绣: -1 } } },
      { version: 1, mode: "realtime", fee_minor: 2000, scope: "实时", realtime_pricing: { ...areaRealtimeConfig, craft_fees_minor: { 刺绣: 12.5 } } },
      { version: 1, mode: "realtime", fee_minor: 2000, scope: "实时", realtime_pricing: { ...areaRealtimeConfig, craft_fees_minor: { 刺绣: 100_000_001 } } },
      // Negative area tier
      { version: 1, mode: "realtime", fee_minor: 2000, scope: "实时", realtime_pricing: { ...areaRealtimeConfig, area_tiers_minor: { small: -1, medium: 0, large: 0 } } },
      // included_chars out of 0..100 bounds
      { version: 1, mode: "realtime", fee_minor: 0, scope: "实时", realtime_pricing: { ...letteringRealtimeConfig, lettering: { included_chars: 101, extra_char_minor: 100 } } },
      { version: 1, mode: "realtime", fee_minor: 0, scope: "实时", realtime_pricing: { ...letteringRealtimeConfig, lettering: { included_chars: -1, extra_char_minor: 100 } } },
      // disabled with realtime_pricing
      { version: 1, mode: "disabled", fee_minor: 0, scope: "", realtime_pricing: { ...areaRealtimeConfig, customer_visible: false } },
    ];

    for (const candidate of invalidRules) {
      expect(() => parseDesignerCommerceRules(candidate)).toThrow();
    }
  });
});

describe("Deliverable 3: natural designer preflight guidance copy", () => {
  it("avoids robotic 先不开始生成 phrasing while keeping guidance valid and actionable", () => {
    const constraints = resolveManufacturingConstraints({
      template: {
        status: "active",
        fixed_attributes: [],
        editable_attributes: [{ label: "刻字位置", options: ["内侧"] }, { label: "刻字字体", options: ["无衬线"] }],
        manufacturing_rules: { allowed_processes: ["激光刻字"], required_materials: ["925 银"], design_zones: [RING_INNER_ZONE] },
      },
      profile: { status: "active", materials: ["925 银"], process: ["激光刻字"], limitations: [] },
      category: null,
    });
    const base = designerGuide();
    const reasons = [
      "FONT_NOT_INSTALLED",
      "FONT_LACKS_SCRIPT",
      "TEXT_INVALID",
      "PROCESS_NOT_ALLOWED",
      "STYLE_NOT_SUPPORTED_BY_PROCESS",
      "COLORS_EXCEED_PROCESS_LIMIT",
      "MANUFACTURING_BOUNDARY_CHANGED",
      "NO_DESIGN_ZONES",
    ];
    for (const reason of reasons) {
      const guidance = guidanceForComposition(
        { fallback: reason },
        constraints,
        { personalization: ["刻字：平安"], designElements: ["文字：平安"] },
      );
      expect(guidance).not.toBeNull();
      expect(guidance!.reply).not.toContain("先不开始生成");
      expect(normalizeAiGuideResult(clarificationGuide(base, guidance!)).status).toBe("needs_clarification");
    }
  });
});

describe("Decoupled real merchant crafts, craft-specific texture, surface lettering & quote measurement chain", () => {
  it("preserves distinct visual render texture and independent pricing for 激光雕刻 vs 手工雕刻 while blocking unsupported crafts", () => {
    const dualCraftConstraints = resolveManufacturingConstraints({
      template: {
        status: "active",
        fixed_attributes: [],
        editable_attributes: [],
        manufacturing_rules: {
          allowed_processes: ["激光雕刻", "手工雕刻"],
          required_materials: ["胡桃木"],
          design_zones: [PHONE_BACK_ZONE],
          expose_processes_to_buyer: false,
        },
      },
      profile: { status: "active", materials: ["胡桃木"], process: ["激光雕刻", "手工雕刻"], limitations: [] },
      category: null,
    });

    expect(generationCapabilities(dualCraftConstraints).measuredPositions).toEqual([
      { position: "手机壳背板", kind: "area", processes: ["激光雕刻", "手工雕刻"] },
    ]);

    const handCarve = chooseComposition({
      zones: dualCraftConstraints.designZones!,
      allowedProcesses: dualCraftConstraints.allowedProcesses,
      editableAttributes: [],
      attributes: {},
      brief: { designElements: ["图案：极简山峰线描，约 6 厘米", "工艺：手工雕刻"], colors: ["原木色"] },
      generationPrompt: "手工雕刻山峰线描",
      productType: "手机壳",
      briefSawAttributes: true,
    });
    expect(handCarve).toMatchObject({
      command: {
        process: "激光雕刻图案", // Python engine physical channel stays 100% valid
        render: { prompt: expect.stringContaining("手工雕刻") },
      },
    });
    expect("command" in handCarve && handCarve.command.render?.prompt).toContain("手工刀韵");

    // Store supporting ONLY 激光雕刻 must REJECT 手工雕刻 even though both map to monochrome etch channel.
    const laserOnly = chooseComposition({
      zones: dualCraftConstraints.designZones!,
      allowedProcesses: ["激光雕刻"],
      editableAttributes: [],
      attributes: {},
      brief: { designElements: ["图案：极简山峰线描", "工艺：手工雕刻"], colors: ["原木色"] },
      generationPrompt: "手工雕刻山峰线描",
      productType: "手机壳",
      briefSawAttributes: true,
    });
    expect(laserOnly).toEqual({ fallback: "PROCESS_NOT_ALLOWED" });

    // Surface engraving phone case seamlessly handles "刻字：Keep Going" via area typesetting instead of rejecting!
    const surface = chooseComposition({
      zones: designZones([{ ...PHONE_BACK_ZONE, processes: ["电脑刺绣", "激光雕刻"] }]),
      allowedProcesses: ["电脑刺绣", "激光雕刻"], editableAttributes: [], attributes: {},
      brief: { personalization: ["刻字：Keep Going"], designElements: [] },
      generationPrompt: "手机壳背面刻字 Keep Going", productType: "手机壳", briefSawAttributes: true,
    });
    expect(surface).toMatchObject({ resolvedProcess: "激光雕刻", command: { process: "激光雕刻图案", text: { text: "Keep Going" } } });
    const phoneCaseLettering = chooseComposition({
      zones: dualCraftConstraints.designZones!,
      allowedProcesses: ["激光雕刻"],
      editableAttributes: [],
      attributes: {},
      brief: { personalization: ["刻字：Keep Going"], designElements: [] },
      generationPrompt: "手机壳背面刻字 Keep Going",
      productType: "手机壳",
      briefSawAttributes: true,
    });
    expect(phoneCaseLettering).toMatchObject({
      command: {
        process: "激光雕刻图案",
        text: { text: "Keep Going", effect: "none" },
      },
    });
  });

  it("supports non-laser lettering crafts (手工刻字) on ring band zones with authentic texture", () => {
    const handLetteringRing = resolveManufacturingConstraints({
      template: {
        status: "active",
        fixed_attributes: [],
        editable_attributes: [],
        manufacturing_rules: {
          allowed_processes: ["手工刻字"],
          required_materials: ["925 银"],
          design_zones: [{ ...RING_INNER_ZONE, processes: ["手工刻字"] }],
          expose_processes_to_buyer: false,
        },
      },
      profile: { status: "active", materials: ["925 银"], process: ["手工刻字"], limitations: [] },
      category: null,
    });

    expect(handLetteringRing.designZones?.[0]?.processes).toEqual(["激光刻字"]);
    expect(generationCapabilities(handLetteringRing).measuredPositions).toEqual([
      { position: "内侧", kind: "band", processes: ["手工刻字"], maxCharacters: 10 },
    ]);

    const decision = chooseComposition({
      zones: handLetteringRing.designZones!,
      allowedProcesses: handLetteringRing.allowedProcesses,
      editableAttributes: [],
      attributes: {},
      brief: { personalization: ["刻字：Forever"], designElements: ["工艺：手工刻字"] },
      generationPrompt: "内侧手工刻字 Forever",
      productType: "戒指",
      briefSawAttributes: true,
    });
    expect(decision).toMatchObject({
      command: {
        process: "激光刻字",
        lettering: { text: "Forever", font: "builtin-latin" },
        render: { prompt: expect.stringContaining("手工刻字") },
      },
    });
  });

  it("locks real craft in compiled generation snapshot and feeds extractCustomizationMeasurement -> priceDesignerSelection while keeping AI dialogue price-free", () => {
    expect(DESIGNER_GUIDE_INSTRUCTIONS).toContain("绝不在对话中提及定制价格、加价或报价");
    expect(DESIGNER_GUIDE_INSTRUCTIONS).not.toContain("工艺、字体以用户在定制选项里的选择为准");

    const handCarveConstraints = resolveManufacturingConstraints({
      template: {
        status: "active",
        fixed_attributes: [],
        editable_attributes: [],
        manufacturing_rules: {
          allowed_processes: ["激光雕刻", "手工雕刻"],
          required_materials: ["胡桃木"],
          design_zones: [PHONE_BACK_ZONE],
          expose_processes_to_buyer: false,
        },
      },
      profile: { status: "active", materials: ["胡桃木"], process: ["激光雕刻", "手工雕刻"], limitations: [] },
      category: null,
    });

    const baseGuide = designerGuide("原木色");
    const readyGuide = {
      ...baseGuide,
      mode: "live" as const,
      brief: { ...baseGuide.brief, designElements: ["图案：极简山峰线描，约 5 厘米", "工艺：手工雕刻"], colors: ["原木色"] },
    };
    const decision = chooseComposition({
      zones: handCarveConstraints.designZones!,
      allowedProcesses: handCarveConstraints.allowedProcesses,
      editableAttributes: [],
      attributes: {},
      brief: readyGuide.brief,
      generationPrompt: "手工雕刻极简山峰",
      productType: "手机壳",
      briefSawAttributes: true,
    });
    expect("command" in decision).toBe(true);

    const compiled = compileDesignerGeneration(
      {
        id: randomUUID(),
        version: 2,
        template: { id: "tpl-1", title: "胡桃木手机壳", productType: "手机壳", productId: randomUUID(), storeId: randomUUID(), storeName: "测试工坊" },
        design: readyGuide,
      },
      { idempotencyKey: randomUUID(), expectedVersion: 2, expectedPriceVersion: "pv-1" },
      undefined,
      handCarveConstraints,
      "command" in decision ? decision.command : undefined,
    );

    const changed = chooseComposition({
      zones: handCarveConstraints.designZones!, allowedProcesses: handCarveConstraints.allowedProcesses,
      editableAttributes: [], attributes: { "定制·工艺": "激光雕刻" }, brief: readyGuide.brief,
      generationPrompt: "手工雕刻极简山峰", productType: "手机壳", briefSawAttributes: false,
    });
    if (!("command" in changed)) throw new Error(changed.fallback);
    const updated = compileDesignerGeneration({
      id: randomUUID(), version: 3, template: { id: "tpl-2", title: "手机壳", productType: "手机壳",
        productId: randomUUID(), storeId: randomUUID(), storeName: "工坊" }, design: readyGuide,
    }, { idempotencyKey: randomUUID(), expectedVersion: 3, expectedPriceVersion: "pv-1" },
    undefined, handCarveConstraints, changed.command, null, changed.resolvedProcess);
    expect(changed.command.render?.prompt).toContain("激光雕刻");
    expect(extractCustomizationMeasurement({ snapshot: { command: updated } })?.process).toBe("激光雕刻");
    const measurement = extractCustomizationMeasurement({ snapshot: { command: compiled } });
    expect(measurement).toMatchObject({ process: "手工雕刻", widthCm: 5, heightCm: 5 });

    const rules = {
      version: 1,
      mode: "realtime",
      fee_minor: 0,
      scope: "支持激光雕刻或手工雕刻",
      realtime_pricing: {
        enabled: true,
        customer_visible: true,
        fallback_mode: "included",
        fallback_fee_minor: 0,
        craft_fees_minor: { 激光雕刻: 0, 手工雕刻: 8000 },
        area_tiers_minor: { small: 0, medium: 1000, large: 2500 },
      },
    };
    const quoted = priceDesignerSelection({
      rules,
      basePrice: "129.00",
      shippingFee: "0.00",
      currency: "CNY",
      quantity: 1,
      measuredCustomization: measurement,
    });
    // 手工雕刻 (¥80) + small tier <= 10cm (¥0) = ¥80 customization fee; unit = ¥209.
    expect(quoted.customizationFeeMinor).toBe(8000);
    expect(quoted.unitPriceMinor).toBe(20900);
  });
});
