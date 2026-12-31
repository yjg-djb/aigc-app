import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const orderMocks = vi.hoisted(() => ({
  getCurrentSession: vi.fn(),
  readMerchantDesign: vi.fn(),
  saveMerchantDesign: vi.fn(),
  listMerchantProducts: vi.fn(),
  createProduct: vi.fn(),
  updateMerchantProduct: vi.fn(),
  listProductCategorySchemas: vi.fn(),
  listMerchantPolicyOptions: vi.fn(),
  listMerchantProductVariants: vi.fn(),
  createMerchantProductVariant: vi.fn(),
  updateMerchantProductVariant: vi.fn(),
  deleteMerchantProductVariant: vi.fn(),
  generateMerchantProductVariants: vi.fn(),
  uploadProductImage: vi.fn(),
  importProducts: vi.fn(),
}));

vi.mock("../../src/app/services/identity", () => ({
  getCurrentSession: orderMocks.getCurrentSession,
  onAuthStateChange: () => () => undefined,
}));
vi.mock("../../src/app/features/orders/merchantDesignDownloadApi", () => ({
  readMerchantDesign: orderMocks.readMerchantDesign,
  saveMerchantDesign: orderMocks.saveMerchantDesign,
}));
vi.mock("../../src/app/features/catalog/api", () => ({
  listMerchantProducts: orderMocks.listMerchantProducts,
  createProduct: orderMocks.createProduct,
  updateMerchantProduct: orderMocks.updateMerchantProduct,
  listProductCategorySchemas: orderMocks.listProductCategorySchemas,
  listMerchantPolicyOptions: orderMocks.listMerchantPolicyOptions,
  listMerchantProductVariants: orderMocks.listMerchantProductVariants,
  createMerchantProductVariant: orderMocks.createMerchantProductVariant,
  updateMerchantProductVariant: orderMocks.updateMerchantProductVariant,
  deleteMerchantProductVariant: orderMocks.deleteMerchantProductVariant,
  generateMerchantProductVariants: orderMocks.generateMerchantProductVariants,
  uploadProductImage: orderMocks.uploadProductImage,
  importProducts: orderMocks.importProducts,
}));
vi.mock("../../src/app/features/merchant/MerchantManufacturingPanel", () => ({ MerchantManufacturingPanel: () => null }));
vi.mock("../../src/app/features/merchant/MerchantInventoryCenter", () => ({ MerchantInventoryCenter: () => null }));

import {
  classifyVariantEditReviewTier,
  normalizeVariant,
  normalizeVariantGeneration,
  variantAttributeSignature,
} from "../../server/context/product-governance.ts";
import {
  deduplicateEditableAttributes,
  deduplicateManufacturingProcesses,
  publicCustomizationView,
  resolveManufacturingConstraints,
} from "../../server/context/manufacturing-constraints.ts";
import { normalizeProductTemplate, type ManagedProduct, type ManufacturingProfile } from "../../server/context/merchant-catalog.ts";
import { displayProductProfile } from "../../server/context/display-product-profile.ts";
import { tryOnSlotFromClues } from "../../server/context/display-try-on.ts";
import { wearableProductPlacement } from "../../server/context/wearable-product-profile.ts";
import {
  applyProductDisplayMode,
  readProductDisplayMode,
  validateProductNameVisualWidth,
  validateSpecOptionVisualWidth,
  visualCharCount,
} from "../../src/app/features/merchant/appInputLimits";
import { OrderCustomizationSummary, extractOrderCustomization } from "../../src/app/features/orders/OrderCustomizationSummary";
import { MerchantProductVariantManager } from "../../src/app/features/catalog/MerchantProductVariantManager";
import { StoreProductManagerPage } from "../../src/app/components/StoreProductManagerPage";
import { StoreGovernanceDetailSections } from "../../src/app/features/merchant/StoreGovernanceSections";

const ITEM_ID = "b5000000-0000-4000-8000-000000000006";
const STORE_ID = "c1000000-0000-4000-8000-000000000001";
const PROD_ID = "c2000000-0000-4000-8000-000000000002";
const CAT_ID = "ca000000-0000-4000-8000-000000000001";

beforeEach(() => {
  vi.clearAllMocks();
  window.history.replaceState({}, "", "/manage/store/orders");
  orderMocks.getCurrentSession.mockResolvedValue({
    access_token: "store-aal1-token",
    assuranceLevel: "aal1",
    user: { app_metadata: { role: "merchant" } },
  });
  orderMocks.readMerchantDesign.mockResolvedValue({
    blob: new Blob(["png-bytes"], { type: "image/png" }),
    extension: "png",
    filename: `order-design-${ITEM_ID}.png`,
  });
  orderMocks.listMerchantProducts.mockResolvedValue({ items: [], next_cursor: null, has_more: false });
  orderMocks.listProductCategorySchemas.mockResolvedValue({
    items: [{
      id: CAT_ID, parent_id: null, name: "平台首饰", slug: "jewelry", allows_products: true, status: "active", sort_order: 1,
      manufacturing_requirements: { allowed_materials: [], allowed_processes: [], required_limitations: [], required_quality_checks: [] },
      attributes: [],
    }],
    next_cursor: null,
    has_more: false,
  });
  orderMocks.listMerchantPolicyOptions.mockResolvedValue({
    checked_at: "2026-12-22T00:00:00.000Z", store_id: STORE_ID, collection: "all",
    brands: [], brand_has_more: false, brand_next_cursor: null,
    licenses: [], license_has_more: false, license_next_cursor: null,
  });
  orderMocks.listMerchantProductVariants.mockResolvedValue({ items: [], next_cursor: null, has_more: false });
});

afterEach(() => {
  cleanup();
  window.history.replaceState({}, "", "/");
  vi.restoreAllMocks();
});

describe("Batch 1: Orders customization summary & aal1 preview/download", () => {
  it("formats customization in plain Chinese without raw JSON and previews confirmed design with aal1 session", async () => {
    const createUrl = vi.fn(() => "blob:preview-1");
    const revokeUrl = vi.fn();
    vi.stubGlobal("URL", Object.assign(URL, { createObjectURL: createUrl, revokeObjectURL: revokeUrl }));

    const parsed = extractOrderCustomization({
      designer_purchase: { designVersionId: "v-1", quoteVersion: "q-1" },
      process: "激光刻字",
      "定制·刻字": "平安喜乐",
      "定制·字体": "无衬线",
      attributes: { color: "银色", size: "14号" },
    });
    expect(parsed.hasDesignerPurchase).toBe(true);
    expect(parsed.craft).toBe("激光刻字");
    expect(parsed.spec).toContain("颜色 银色");
    expect(parsed.spec).toContain("尺码 14号");
    expect(parsed.entries).toEqual(expect.arrayContaining([
      { label: "刻字内容", value: "平安喜乐" },
      { label: "字体", value: "无衬线" },
    ]));

    const view = render(
      <OrderCustomizationSummary
        item={{
          id: ITEM_ID,
          product_name: "素圈银戒",
          variant_name: "925银 / 14号",
          customization: {
            designer_purchase: { designVersionId: "v-1", quoteVersion: "q-1" },
            process: "激光刻字",
            "定制·刻字": "平安喜乐",
          },
        }}
        eligible
      />,
    );

    const previewBtn = await screen.findByRole("button", { name: "放大预览素圈银戒定制确认图" });
    expect(view.container.textContent).not.toContain("{");
    expect(view.container.textContent).not.toContain("designVersionId");
    expect(view.container.textContent).toContain("激光刻字");
    expect(view.container.textContent).toContain("平安喜乐");

    fireEvent.click(previewBtn);
    expect(screen.getByRole("dialog", { name: "定制生产图预览" })).toBeInTheDocument();
    view.unmount();
    expect(revokeUrl).toHaveBeenCalledWith("blob:preview-1");
  });
});

describe("Batch 1: Server variant key normalization, craft dedup, no store leakage & relaxed templates", () => {
  it("normalizes Chinese variant keys to canonical English keys without false compliance re-review", () => {
    const normalized = normalizeVariant({
      name: "极夜黑 / M",
      price: 199,
      stock: 10,
      attributes: { 颜色: "极夜黑", 尺码: "M", 材质: "纯棉", 适配型号: "标准款" },
      manufacturing_spec: { material: "纯棉", process: "压胶", sale_paused: false },
    });
    expect(normalized.attributes).toEqual({ color: "极夜黑", size: "M", material: "纯棉", model: "标准款" });
    expect(normalized.manufacturing_spec).not.toHaveProperty("process");

    expect(variantAttributeSignature({ 颜色: "极夜黑", 尺寸: "M" })).toBe(variantAttributeSignature({ color: "极夜黑", size: "M" }));

    const generated = normalizeVariantGeneration({
      axes: [{ key: "颜色", label: "颜色", values: ["极夜黑"] }, { key: "尺码", label: "尺码", values: ["M"] }],
      price: 199,
      stock: 5,
      idempotency_key: "f3000000-0000-4000-8000-000000000003",
    });
    expect(generated.candidates[0]!.attributes).toEqual({ color: "极夜黑", size: "M" });

    // Legacy active SKU with Chinese keys + dead process edited for stock only -> exempt!
    const legacyVariant = {
      name: "极夜黑 / M",
      sku: "SKU-1",
      barcode: null,
      image_url: null,
      attributes: { 颜色: "极夜黑", 尺寸: "M", 材质: "纯棉" },
      price: 199,
      stock: 5,
      low_stock_threshold: 2,
      weight_grams: null,
      manufacturing_spec: { material: "纯棉", process: "旧工艺", sale_paused: false },
    };
    const nextVariant = {
      ...legacyVariant,
      attributes: { color: "极夜黑", size: "M", material: "纯棉" },
      stock: 12,
      manufacturing_spec: { material: "纯棉", sale_paused: false },
    };
    expect(classifyVariantEditReviewTier(legacyVariant, nextVariant, 199)).toMatchObject({
      tier: "exempt",
      reviewRequiredFields: [],
    });
  });

  it("never leaks store-level crafts onto products without an active template and deduplicates synonym crafts & physical specs", () => {
    const profile = {
      status: "active",
      materials: ["925 银", "纯棉"],
      process: ["激光刻字", "镭射刻字", "激光雕刻", "激光雕刻图案", "电脑刺绣", "刺绣", "UV彩印", "UV 打印"],
      limitations: [],
    };
    const noTemplate = resolveManufacturingConstraints({ template: null, profile, category: null });
    expect(noTemplate.source).toBe("store_profile");
    expect(noTemplate.allowedProcesses).toEqual(["激光刻字", "激光雕刻", "电脑刺绣", "UV彩印"]);
    // Buyer-facing APP panel receives null when product has no active template!
    expect(publicCustomizationView(noTemplate)).toBeNull();

    expect(deduplicateManufacturingProcesses(["激光刻字", "镭射刻字", "激光雕刻", "激光雕刻图案", "刺绣", "电脑刺绣"])).toEqual([
      "激光刻字",
      "激光雕刻",
      "刺绣",
    ]);

    expect(deduplicateEditableAttributes([
      { label: "颜色", options: ["黑", "白"] },
      { label: "材质", options: ["纯棉"] },
      { label: "电镀颜色", options: ["银色", "金色"] },
      { label: "刻字", options: ["内侧"] },
    ])).toEqual([
      { label: "电镀颜色", options: ["银色", "金色"] },
      { label: "刻字", options: ["内侧"] },
    ]);
  });

  it("allows activating product templates on draft/rejected/active products with realistic field subsets while validating integrity", () => {
    const profile: ManufacturingProfile = {
      id: "mp-1", store_id: STORE_ID,
      equipment: [], materials: ["925 银"], process: ["激光刻字", "表面微雕"],
      limitations: [], quality_checks: [], status: "active", version: 1, created_at: "", updated_at: "",
    };
    const draftProduct: ManagedProduct = {
      id: PROD_ID, store_id: STORE_ID, name: "极简素戒", category: "戒指", category_id: CAT_ID,
      status: "draft", customizable: true, variants: [],
    };

    // Minimal valid subset: only allowed_processes, draft product, omitted base_model!
    const saved = normalizeProductTemplate({
      status: "active",
      fixed_attributes: [],
      editable_attributes: [],
      manufacturing_rules: { allowed_processes: ["激光刻字"], required_materials: [], forbidden_changes: [], quality_checks: [] },
    }, draftProduct, profile);
    expect(saved.status).toBe("active");
    expect(saved.base_model).toBe("极简素戒");
    expect(saved.manufacturing_rules.allowed_processes).toEqual(["激光刻字"]);

    // Still rejects empty both crafts and editable attributes
    expect(() => normalizeProductTemplate({
      status: "active",
      fixed_attributes: [],
      editable_attributes: [],
      manufacturing_rules: { allowed_processes: [], required_materials: [], forbidden_changes: [], quality_checks: [] },
    }, draftProduct, profile)).toThrowError(expect.objectContaining({ code: "TEMPLATE_INCOMPLETE" }));

    // Still rejects non-customizable or archived products
    expect(() => normalizeProductTemplate({
      status: "active",
      manufacturing_rules: { allowed_processes: ["激光刻字"] },
    }, { ...draftProduct, customizable: false }, profile)).toThrowError(expect.objectContaining({ code: "TEMPLATE_PRODUCT_NOT_ACTIVE" }));

    // Still rejects crafts not declared in store profile
    expect(() => normalizeProductTemplate({
      status: "active",
      manufacturing_rules: { allowed_processes: ["3D打印"] },
    }, draftProduct, profile)).toThrowError(expect.objectContaining({ code: "TEMPLATE_PROFILE_MISMATCH" }));
  });
});

describe("Batch 1: APP 展示方式 contract alignment, visual-width limits, Variant Manager UI & 9999- expiry", () => {
  it("aligns APP 展示方式 catalog_attributes exactly with wearable-product-profile, display-try-on, and vehicle-display-source", () => {
    const hand = applyProductDisplayMode("wearable_hand", { color: "银色" });
    expect(hand).toEqual({ color: "银色", product_type: "戒指" });
    expect(hand).not.toHaveProperty("try_on_slot");
    expect(wearableProductPlacement({ source: "favorite", id: PROD_ID, attributes: hand, garmentSlot: null, canSelectGarment: false })).toBe("hand");
    expect(readProductDisplayMode(hand)).toBe("wearable_hand");

    const neck = applyProductDisplayMode("wearable_neck");
    expect(wearableProductPlacement({ source: "favorite", id: PROD_ID, attributes: neck, garmentSlot: null, canSelectGarment: false })).toBe("neck");

    const ear = applyProductDisplayMode("wearable_ear");
    expect(wearableProductPlacement({ source: "favorite", id: PROD_ID, attributes: ear, garmentSlot: null, canSelectGarment: false })).toBe("ear");

    const top = applyProductDisplayMode("wearable_top");
    expect(tryOnSlotFromClues(top.try_on_slot, top.product_type)).toBe("top");
    expect(readProductDisplayMode(top)).toBe("wearable_top");

    const bottom = applyProductDisplayMode("wearable_bottom");
    expect(tryOnSlotFromClues(bottom.try_on_slot, bottom.product_type)).toBe("bottom");

    const outerwear = applyProductDisplayMode("wearable_outerwear");
    expect(tryOnSlotFromClues(outerwear.try_on_slot, outerwear.product_type)).toBe("outerwear");

    const vehicle = applyProductDisplayMode("vehicle_body");
    expect(vehicle).toEqual({ product_type: "车身改色膜" });
    expect(displayProductProfile({ source: "favorite", id: PROD_ID, attributes: vehicle, garmentSlot: null, canSelectGarment: false }))
      .toMatchObject({ subject: "vehicle", placement: "vehicle_body" });
    expect(readProductDisplayMode(vehicle)).toBe("vehicle_body");

    const objectMode = applyProductDisplayMode("object");
    expect(objectMode).not.toHaveProperty("try_on_slot");
    expect(readProductDisplayMode(objectMode)).toBe("object");

    const cleared = applyProductDisplayMode("none", top);
    expect(cleared).toEqual({});
    expect(readProductDisplayMode(cleared)).toBe("none");
  });

  it("enforces visual-width math (2 ASCII = 1 full-width char)", () => {
    expect(visualCharCount("S")).toBe(1);
    expect(visualCharCount("3D打印")).toBe(3);
    expect(visualCharCount("123456789012")).toBe(6);
    expect(visualCharCount("1234567890123")).toBe(7);
    expect(validateSpecOptionVisualWidth("123456789012")).toBeNull();
    expect(validateSpecOptionVisualWidth("1234567890123")).toContain("1–6 个字");
    expect(validateProductNameVisualWidth("弧光解构短袖")).toBeNull();
    expect(validateProductNameVisualWidth("一二三四五六七八九十")).toBeNull();
    expect(validateProductNameVisualWidth("一二三四五六七八九十一")).toContain("2–10 个字");
  });

  it("renders Chinese variant labels on cards, removes dead process field, and validates batch options", async () => {
    orderMocks.listMerchantProductVariants.mockResolvedValue({
      items: [{
        id: "v-1", product_id: PROD_ID, name: "极夜黑 / M", sku: "SKU-1", barcode: null, image_url: null,
        attributes: { color: "极夜黑", size: "M", material: "纯棉", model: "标准款" },
        price: 199, stock: 8, low_stock_threshold: 2, weight_grams: null, manufacturing_spec: {},
        created_at: "2026-12-20T00:00:00Z", updated_at: "2026-12-20T00:00:00Z",
      }],
      next_cursor: null,
      has_more: false,
    });
    const user = userEvent.setup();
    render(
      <MerchantProductVariantManager
        product={{ id: PROD_ID, name: "落肩短袖", category: "T恤", resource_type: "product", base_price: 199, status: "draft" }}
        onChanged={async () => undefined}
      />,
    );
    expect(await screen.findByText("颜色：极夜黑")).toBeInTheDocument();
    expect(screen.getByText("尺码：M")).toBeInTheDocument();
    expect(screen.getByText("材质：纯棉")).toBeInTheDocument();
    expect(screen.getByText("型号：标准款")).toBeInTheDocument();
    expect(screen.queryByText(/color：/u)).toBeNull();

    await user.click(screen.getByRole("button", { name: "新增单个规格" }));
    expect(screen.queryByLabelText("制造工艺")).toBeNull();
    expect(screen.getByLabelText("型号")).toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "批量生成组合" }));
    const colorInput = screen.getByLabelText(/颜色选项/u);
    await user.type(colorInput, "一,二,三,四,五,六,七");
    expect(screen.getByRole("alert")).toHaveTextContent("最多设置 6 个选项");
    expect(screen.getByRole("button", { name: "生成全部规格组合" })).toBeDisabled();
  });

  it("saves APP 展示方式 catalog_attributes and enforces product name visual width in StoreProductConsoleView", async () => {
    orderMocks.createProduct.mockResolvedValue({ id: PROD_ID });
    const user = userEvent.setup();
    render(
      <StoreProductManagerPage
        store={{ id: STORE_ID, name: "微光首饰", slug: "glint", store_type: "merchant", status: "active" }}
        onBack={() => undefined}
        onChanged={async () => undefined}
        layout="console"
      />,
    );
    await user.click(await screen.findByRole("button", { name: /新增商品/u }));
    const nameInput = await screen.findByLabelText("商品名称 *");
    await user.type(nameInput, "这是一个超过十个汉字长度上限的超长商品名称标题");
    expect(screen.getAllByRole("alert")[0]).toHaveTextContent("2–10 个字");
    expect(screen.getByRole("button", { name: "保存草稿" })).toBeDisabled();

    await user.clear(nameInput);
    await user.type(nameInput, "极简素圈银戒");
    expect(screen.getByText("6/10 字")).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "手部" }));
    await user.click(screen.getByRole("button", { name: "保存草稿" }));

    await waitFor(() => expect(orderMocks.createProduct).toHaveBeenCalledOnce());
    expect(orderMocks.createProduct.mock.calls[0]![0]).toMatchObject({
      name: "极简素圈银戒",
      catalog_attributes: { product_type: "戒指" },
    });
    expect(orderMocks.createProduct.mock.calls[0]![0].catalog_attributes).not.toHaveProperty("try_on_slot");
  });

  it("displays 长期有效 for any 9999- qualification expiry in StoreGovernanceDetailSections", () => {
    render(
      <StoreGovernanceDetailSections
        item={{
          id: STORE_ID, name: "测试店", slug: "test-store", store_type: "merchant", status: "active",
          qualification_type: "营业执照", qualification_number: "91110000000000000X",
          qualification_expires_at: "9999-12-31T23:59:59.000Z",
        }}
        loading={false}
        error=""
        busy={false}
        canReview={false}
        canGovern={false}
        reason=""
        qualificationType="营业执照"
        qualificationNumber="91110000000000000X"
        qualificationExpiresAt="9999-12-31"
        qualificationReason=""
        onRetry={() => undefined}
        onReasonChange={() => undefined}
        onQualificationTypeChange={() => undefined}
        onQualificationNumberChange={() => undefined}
        onQualificationExpiresAtChange={() => undefined}
        onQualificationReasonChange={() => undefined}
        onReview={() => undefined}
        onSaveQualification={() => undefined}
      />,
    );
    expect(screen.getAllByText("长期有效").length).toBeGreaterThanOrEqual(1);
    expect(screen.queryByText(/9999/u)).toBeNull();
  });
});
