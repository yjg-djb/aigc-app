import { createElement, useEffect, useState, type ReactNode } from "react";
import { cleanup, fireEvent, render, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  decodePublicProductDetail,
  decodePublicProductPage,
} from "../src/shared/catalog/publicCatalogDecoder";
import { createDesignerPurchaseClient } from "../src/shared/ai/designerPurchaseClient";
import { productDetailPresentation } from "../src/features/market/productDetailPresentation";
import { ProductDetailInformation } from "../src/features/market/ProductDetailInformation";
import { useProductVariantPresentation } from "../src/features/market/useProductVariantPresentation";
import { ProductVariantPicker } from "../src/features/market/ProductVariantPicker";
import { ProductVariantRail } from "../src/features/market/ProductVariantRail";
import {
  effectiveUnitPrice,
  formatEffectiveUnitPrice,
  productAttributes,
  type BasicAttributes,
  type ProductAttributes,
} from "../src/features/create/productAttributes";
import { readProductAttributes, resetProductAttributesCacheForTest } from "../src/features/create/useProductAttributes";
import { ProductAttributePanel } from "../src/features/create/ProductAttributePanel";
import { CreateConfirmSheet } from "../src/features/create/CreateConfirmSheet";
import { formatTemplatePrice, shopTemplatesFromProducts } from "../src/features/create/shopTemplates";
import type {
  PublicProduct,
  PublicProductCustomizationRules,
  PublicProductDetail,
  PublicProductListItem,
  PublicProductVariant,
} from "../src/shared/catalog/publicCatalogTypes";
import { designerUuid as id } from "./designer-fixtures";

const harness = vi.hoisted(() => {
  Object.assign(globalThis, { require: () => 1 });
  return {
    mobileApiStatus: "configured" as "configured" | "unconfigured",
    getProductDetail: vi.fn(),
    request: vi.fn(),
    write: vi.fn(),
  };
});

vi.mock("react-native", async importOriginal => {
  const native = await importOriginal<Record<string, unknown>>();
  function View({
    children,
    testID,
    onLayout,
  }: {
    children?: ReactNode;
    testID?: string;
    onLayout?: (event: { nativeEvent: { layout: { width: number; height: number } } }) => void;
  }) {
    useEffect(() => {
      onLayout?.({ nativeEvent: { layout: { width: 390, height: 760 } } });
    }, [onLayout]);
    return createElement("div", { "data-testid": testID }, children);
  }
  return {
    ...native,
    View,
    ImageBackground: View,
    FlatList: ({
      data,
      renderItem,
      ListHeaderComponent,
      ListFooterComponent,
    }: {
      data: readonly unknown[];
      renderItem: (payload: { item: unknown; index: number }) => ReactNode;
      ListHeaderComponent?: ReactNode;
      ListFooterComponent?: ReactNode;
    }) => createElement(
      "div",
      null,
      ListHeaderComponent,
      data.map((item, index) => createElement("div", { key: index }, renderItem({ item, index }))),
      ListFooterComponent,
    ),
    Modal: ({ visible, children }: { visible?: boolean; children?: ReactNode }) =>
      visible ? createElement("div", { role: "dialog" }, children) : null,
  };
});
vi.mock("../src/shared/ui/RemoteImage", () => ({
  RemoteImage: ({ uri, label }: { uri: string; label: string }) => createElement("img", { src: uri, alt: label }),
}));
vi.mock("../src/shared/ui/RemoteImage.tsx", () => ({
  RemoteImage: ({ uri, label }: { uri: string; label: string }) => createElement("img", { src: uri, alt: label }),
}));
vi.mock("../src/shared/accessibility/useReducedMotion.ts", () => ({ useReducedMotion: () => true }));
vi.mock("../src/shared/accessibility/useReducedMotion", () => ({ useReducedMotion: () => true }));
vi.mock("../src/platform/auth/MobileSessionProvider.tsx", () => ({
  useMobileSession: () => ({
    status: "authenticated",
    operation: null,
    sessionBinding: "synthetic-pricing-sync-account-A",
    busy: false,
    accountRead: { status: "ready" },
    account: { profile: { accountStatus: "active" } },
    verify: vi.fn(),
  }),
}));
vi.mock("../src/shared/config/mobileRuntime.ts", () => ({
  get mobileApiConfiguration() {
    return harness.mobileApiStatus === "configured"
      ? { status: "configured" as const, baseUrl: "https://synthetic.invalid" }
      : { status: "unconfigured" as const };
  },
}));
vi.mock("../src/shared/api/mobileApi.ts", () => ({
  mobileApi: { request: harness.request, requestWithMetadata: harness.write },
}));
vi.mock("../src/shared/catalog/publicCatalogRepository.ts", async importOriginal => {
  const actual = await importOriginal<typeof import("../src/shared/catalog/publicCatalogRepository.ts")>();
  return {
    ...actual,
    createPublicCatalogRepository: () => ({ getProductDetail: harness.getProductDetail }),
  };
});
vi.mock("../src/shared/ui/ShareSheet.tsx", () => ({ ShareSheet: () => null }));
vi.mock("../src/shared/ui/ShareSheet", () => ({ ShareSheet: () => null }));
vi.mock("../src/features/content/PublicEntityDetailScreen", () => ({ PublicEntityDetailScreen: () => null }));
vi.mock("../src/features/create/useCreateViews", () => ({
  useCreateViews: (template: { image: unknown }) => ({
    count: 1,
    index: 0,
    source: template.image,
    loading: false,
    error: false,
    select: vi.fn(),
    retry: vi.fn(),
  }),
}));
vi.mock("../src/features/create/useShopTemplates.ts", () => ({
  useShopTemplates: () => ({
    items: [{
      id: PRODUCT_ID,
      productId: PRODUCT_ID,
      title: "光影扭结戒指",
      productType: "珠宝饰品",
      category: "recommended",
      source: "素工银饰",
      sourceType: "店铺",
      image: { uri: "https://synthetic.invalid/ring-cover.png" },
      priceText: "¥144 起",
    }],
    loading: false,
    error: null,
    mode: "recommended",
    setMode: vi.fn(),
    query: "",
    setQuery: vi.fn(),
    requiresLogin: false,
    nextCursor: null,
    more: vi.fn(),
    retry: vi.fn(),
    shuffle: vi.fn(),
  }),
}));
vi.mock("../src/features/agents/useAgentWorkspace.ts", () => ({
  useAgentWorkspace: () => ({
    client: null,
    task: null,
    history: [],
    loading: false,
    busy: false,
    error: null,
    historyError: null,
    progress: null,
    terms: null,
    refresh: vi.fn(),
    dismissError: vi.fn(),
    openTask: vi.fn(),
    confirm: vi.fn(),
  }),
  canvasPending: () => false,
  canvasFailureHeld: () => false,
}));
vi.mock("../src/features/materials/useCreativeMaterials.ts", () => ({
  useCreativeMaterials: () => ({ items: [], busy: false, album: vi.fn(), open: vi.fn(), clear: vi.fn() }),
}));
vi.mock("../src/features/materials/MaterialSelection.tsx", () => ({ MaterialSelection: () => null }));
vi.mock("../src/features/create/useDesignerSession.ts", () => ({
  useDesignerSession: () => {
    const [attributes, setAttributes] = useState<BasicAttributes>({});
    const [draft, setDraft] = useState("");
    return {
      session: null,
      loading: false,
      busy: false,
      error: null,
      draftError: null,
      uncertain: false,
      startingGeneration: false,
      outgoingMessage: null,
      workspaceProjectId: undefined,
      workspaceTaskId: undefined,
      workspaceRevision: 0,
      draft,
      setDraft,
      attributes,
      setAttributes,
      submit: vi.fn(),
      chooseConcept: vi.fn(),
      refresh: vi.fn(),
    };
  },
}));

import { ProductDetailOverview } from "../src/features/market/PublicProductDetailScreen";
import { DiscoverScreen } from "../src/features/discover/DiscoverScreen";
import { CreateScreen } from "../src/features/create/CreateScreen";

const PRODUCT_ID = "80000000-0000-4000-8000-000000000101";
const STORE_ID = "80000000-0000-4000-8000-000000000102";
const VARIANT_SILVER_ID = "80000000-0000-4000-8000-000000000103";
const VARIANT_GOLD_ID = "80000000-0000-4000-8000-000000000104";

function rawProductBase(customizationSchema: Record<string, unknown>) {
  return {
    id: PRODUCT_ID,
    store_id: STORE_ID,
    name: "光影扭结戒指",
    category: "珠宝饰品",
    resource_type: "product",
    description: "极简扭结造型，支持内圈定制。",
    cover_url: "https://synthetic.invalid/ring-cover.png",
    gallery: [],
    base_price: 129,
    currency: "CNY",
    delivery_min_days: 3,
    delivery_max_days: 5,
    after_sales_summary: "质量问题包换",
    shipping_method: "顺丰快递",
    shipping_fee: 0,
    price_version: "pv-1",
    price_updated_at: "2026-12-30T00:00:00.000Z",
    customizable: true,
    customization_schema: customizationSchema,
    metadata: {},
    stores: { id: STORE_ID, name: "素工银饰", store_type: "merchant", status: "active" },
  };
}

function rawProductDetail(customizationSchema: Record<string, unknown>) {
  return {
    customization: null,
    product: rawProductBase(customizationSchema),
    variants: {
      total: 2,
      items: [
        {
          id: VARIANT_SILVER_ID,
          product_id: PRODUCT_ID,
          name: "925 纯银",
          image_url: "https://synthetic.invalid/silver.png",
          attributes: { 材质: "925 纯银" },
          price: 129,
          price_version: "pv-1",
          stock: 12,
        },
        {
          id: VARIANT_GOLD_ID,
          product_id: PRODUCT_ID,
          name: "18K 镀金",
          image_url: "https://synthetic.invalid/gold.png",
          attributes: { 材质: "18K 镀金" },
          price: 269,
          price_version: "pv-1",
          stock: 8,
        },
      ],
      next_cursor: null,
    },
    commerce: {
      checked_at: "2026-12-30T00:00:00.000Z",
      delivery_min_days: 3,
      delivery_max_days: 5,
      after_sales_summary: "质量问题包换",
      shipping_method: "顺丰快递",
      shipping_fee: 0,
      price_version: "pv-1",
      price_updated_at: "2026-12-30T00:00:00.000Z",
    },
    reviews: { average: 5, total: 0, items: [], next_cursor: null },
  };
}

beforeEach(() => {
  harness.mobileApiStatus = "configured";
  harness.getProductDetail.mockReset();
  harness.request.mockReset();
  harness.write.mockReset();
});

afterEach(() => {
  cleanup();
  resetProductAttributesCacheForTest();
});

describe("3-mode customization pricing decoding, silent included mode, and variant price sync", () => {
  it("decodes included, fixed, realtime, and disabled modes while ignoring shadow realtime_pricing without leaking", () => {
    const shadowIncluded = decodePublicProductDetail(rawProductDetail({
      commerce_rules: {
        version: 1,
        mode: "included",
        fee_minor: 0,
        scope: "内圈刻字",
        realtime_pricing: { enabled: false, shadow: true, model: "internal-v1", base_fee_minor: 2500 },
      },
    }));
    expect(shadowIncluded.product.customizationRules).toEqual({
      mode: "included",
      feeMinor: 0,
      scope: "内圈刻字",
    });
    expect(Object.keys(shadowIncluded.product.customizationRules!)).toEqual(["mode", "feeMinor", "scope"]);
    expect(JSON.stringify(shadowIncluded.product.customizationRules)).not.toContain("realtime_pricing");
    expect(JSON.stringify(shadowIncluded.product.customizationRules)).not.toContain("shadow");

    const shadowFixed = decodePublicProductPage({
      items: [{
        ...rawProductBase({
          commerce_rules: {
            version: 1,
            mode: "fixed",
            fee_minor: 1500,
            scope: "支持正面 UV 打印",
            realtime_pricing: { shadow: true, calibration_bucket: "A" },
          },
        }),
        variant_count: 2,
        has_variants: true,
      }],
      next_cursor: null,
    });
    expect(shadowFixed.items[0]?.customizationRules).toEqual({
      mode: "fixed",
      feeMinor: 1500,
      scope: "支持正面 UV 打印",
    });
    expect(Object.keys(shadowFixed.items[0]!.customizationRules!)).toEqual(["mode", "feeMinor", "scope"]);

    const liveRealtime = decodePublicProductDetail(rawProductDetail({
      commerce_rules: {
        version: 1,
        mode: "realtime",
        fee_minor: 500,
        scope: "按面积与工艺实时核算",
        realtime_pricing: { enabled: true, rate_per_cm2_minor: 120 },
      },
    }));
    expect(liveRealtime.product.customizationRules).toEqual({
      mode: "realtime",
      feeMinor: 500,
      scope: "按面积与工艺实时核算",
    });
    expect(Object.keys(liveRealtime.product.customizationRules!)).toEqual(["mode", "feeMinor", "scope"]);

    const invalidBounds = decodePublicProductDetail(rawProductDetail({
      commerce_rules: { version: 1, mode: "realtime", fee_minor: -1, scope: "非法负数" },
    }));
    expect(invalidBounds.product.customizationRules).toBeUndefined();
  });

  it("suppresses redundant included fee text on product detail while keeping fixed and realtime fee notices", () => {
    const baseDetail = (rules: PublicProductCustomizationRules) => ({
      customization: null,
      product: {
        id: PRODUCT_ID,
        storeId: STORE_ID,
        name: "光影扭结戒指",
        category: "珠宝饰品",
        resourceType: "product" as const,
        description: "极简扭结造型",
        coverUrl: null,
        gallery: [],
        basePrice: 129,
        currency: "CNY",
        deliveryDays: { minimum: 3, maximum: 5 },
        afterSalesSummary: "质量问题包换",
        shipping: { method: "顺丰", fee: 0 },
        priceVersion: "pv-1",
        priceUpdatedAt: "2026-12-30T00:00:00.000Z",
        customizable: true,
        customizationRules: rules,
        metadata: {},
        store: { id: STORE_ID, name: "素工银饰", type: "merchant" as const, status: "active" },
      },
      variants: { total: 0, items: [], nextCursor: null, capped: false },
      commerce: {
        checkedAt: "2026-12-30T00:00:00.000Z",
        deliveryDays: { minimum: 3, maximum: 5 },
        afterSalesSummary: "质量问题包换",
        shipping: { method: "顺丰", fee: 0 },
        priceVersion: "pv-1",
        priceUpdatedAt: "2026-12-30T00:00:00.000Z",
      },
      reviews: { average: 5, total: 0, items: [], nextCursor: null, capped: false },
      presentationEvidence: {
        auth: "none" as const,
        scope: "public-product-detail" as const,
        clientRequestId: "c-1",
        requestId: "r-1",
        traceId: null,
      },
    });

    const includedDetail = baseDetail({ mode: "included", feeMinor: 0, scope: "支持内圈刻字" });
    expect(productDetailPresentation(includedDetail).customizationFee).toBeNull();
    const includedView = render(<ProductDetailInformation detail={includedDetail} />);
    expect(includedView.getByText("支持内圈刻字")).toBeDefined();
    expect(includedView.queryByText(/商品价格已包含基础定制费/)).toBeNull();
    cleanup();

    const fixedDetail = baseDetail({ mode: "fixed", feeMinor: 1500, scope: "支持内圈刻字" });
    expect(productDetailPresentation(fixedDetail).customizationFee).toBe("每件另收定制费 ¥15");
    const fixedView = render(<ProductDetailInformation detail={fixedDetail} />);
    expect(fixedView.getByText("每件另收定制费 ¥15")).toBeDefined();
    cleanup();

    const realtimeDetail = baseDetail({ mode: "realtime", feeMinor: 0, scope: "按图案复杂度实时核价" });
    expect(productDetailPresentation(realtimeDetail).customizationFee).toBe("按定制工艺与尺寸实时计价");
    const realtimeView = render(<ProductDetailInformation detail={realtimeDetail} />);
    expect(realtimeView.getByText("按定制工艺与尺寸实时计价")).toBeDefined();
  });

  it("omits redundant zero-yuan 定制服务 row in DiscoverScreen preview quick-buy sheet", () => {
    harness.mobileApiStatus = "unconfigured";
    const view = render(
      <DiscoverScreen
        contentFeedRevision={0}
        onCheckout={vi.fn()}
        onCustomize={vi.fn()}
        onOpen={vi.fn()}
        onOpenContent={vi.fn()}
        onOpenProduct={vi.fn()}
      />,
    );
    fireEvent.click(view.getAllByRole("button", { name: "展开关联产品" })[0]!);
    fireEvent.click(view.getAllByRole("button", { name: /^购买/ })[0]!);
    expect(view.getByText("购买方式")).toBeDefined();
    expect(view.getByText("购买模板成品")).toBeDefined();
    expect(view.getByText("顺丰配送")).toBeDefined();
    expect(view.queryByText("定制服务")).toBeNull();
    expect(view.queryByText("¥0")).toBeNull();
  });

  it("syncs variant price switching + fixed/included/realtime customization fee across CreateScreen, ProductAttributePanel, shopTemplates, and confirm sheet", async () => {
    const variants: PublicProductVariant[] = [
      { id: VARIANT_SILVER_ID, productId: PRODUCT_ID, name: "925 纯银", imageUrl: null, attributes: { 材质: "925 纯银" }, price: 129, priceVersion: "pv-1", stock: 12 },
      { id: VARIANT_GOLD_ID, productId: PRODUCT_ID, name: "18K 镀金", imageUrl: null, attributes: { 材质: "18K 镀金" }, price: 269, priceVersion: "pv-1", stock: 8 },
    ];
    const fixedRules: PublicProductCustomizationRules = { mode: "fixed", feeMinor: 1500, scope: "内圈刻字" };
    const includedRules: PublicProductCustomizationRules = { mode: "included", feeMinor: 0, scope: "内圈刻字" };
    const realtimeRules: PublicProductCustomizationRules = { mode: "realtime", feeMinor: 500, scope: "实时核算" };

    expect(effectiveUnitPrice(129, fixedRules)).toBe(144);
    expect(effectiveUnitPrice(269, fixedRules)).toBe(284);
    expect(effectiveUnitPrice(12, { mode: "fixed", feeMinor: 125, scope: "刻字" })).toBe(13.25);
    expect(effectiveUnitPrice(129, includedRules)).toBe(129);
    expect(effectiveUnitPrice(129, { mode: "disabled", feeMinor: 1500, scope: "" })).toBe(129);
    expect(effectiveUnitPrice(129, null)).toBe(129);
    expect(effectiveUnitPrice(129, realtimeRules)).toBe(134);
    expect(effectiveUnitPrice(129, { mode: "realtime", feeMinor: 0, scope: "实时核算" })).toBe(129);

    expect(formatEffectiveUnitPrice(129, "CNY", fixedRules)).toBe("¥144");
    expect(formatEffectiveUnitPrice(269, "CNY", fixedRules)).toBe("¥284");
    expect(formatEffectiveUnitPrice(129, "CNY", realtimeRules)).toBe("¥134 起");
    expect(formatEffectiveUnitPrice(129, "CNY", includedRules)).toBe("¥129");

    const listBase: PublicProductListItem = {
      id: PRODUCT_ID,
      storeId: STORE_ID,
      name: "光影扭结戒指",
      category: "珠宝饰品",
      resourceType: "product",
      description: null,
      coverUrl: "https://synthetic.invalid/ring-cover.png",
      gallery: [],
      basePrice: 129,
      currency: "CNY",
      deliveryDays: { minimum: 3, maximum: 5 },
      afterSalesSummary: "",
      shipping: { method: "顺丰", fee: 0 },
      priceVersion: "pv-1",
      priceUpdatedAt: "2026-12-30T00:00:00.000Z",
      customizable: true,
      metadata: {},
      variantCount: 2,
      hasVariants: true,
      store: { id: STORE_ID, name: "素工银饰", type: "merchant", status: "active" },
    };
    expect(formatTemplatePrice({ ...listBase, customizationRules: fixedRules })).toBe("¥144 起");
    expect(formatTemplatePrice({ ...listBase, variantCount: 1, hasVariants: false, customizationRules: fixedRules })).toBe("¥144");
    expect(formatTemplatePrice({ ...listBase, variantCount: 1, hasVariants: false, customizationRules: realtimeRules })).toBe("¥134 起");
    expect(shopTemplatesFromProducts([{ ...listBase, customizationRules: fixedRules }])[0]?.priceText).toBe("¥144 起");

    // Verify readProductAttributes carries customizationRules and basePrice from public detail
    const decodedDetail: PublicProductDetail = decodePublicProductDetail(rawProductDetail({
      commerce_rules: { version: 1, mode: "fixed", fee_minor: 1500, scope: "内圈刻字" },
    }));
    const detailRead = {
      value: decodedDetail,
      auth: "none" as const,
      scope: "public-product-detail" as const,
      clientRequestId: "c-1",
      requestId: "r-1",
      traceId: null,
    };
    const loadedModel = await readProductAttributes(
      { getProductDetail: vi.fn().mockResolvedValue(detailRead) },
      PRODUCT_ID,
    );
    expect(loadedModel.customizationRules).toEqual(fixedRules);
    expect(loadedModel.basePrice).toBe(129);

    // Real CreateScreen end-to-end variant price switch with fixed customization fee
    harness.getProductDetail.mockResolvedValue(detailRead);
    const createView = render(<CreateScreen onComplete={vi.fn()} onOpenAccount={vi.fn()} />);
    await waitFor(() => expect(harness.getProductDetail).toHaveBeenCalled());
    fireEvent.click(createView.getByRole("button", { name: "已定规格" }));
    await waitFor(() => expect(createView.getByText("¥144")).toBeDefined());
    fireEvent.click(createView.getByRole("button", { name: "更换规格，光影扭结戒指" }));
    expect(createView.getByText("¥144 起")).toBeDefined();
    fireEvent.click(createView.getByRole("button", { name: "18K 镀金" }));
    expect(createView.getByText("¥284")).toBeDefined();
    fireEvent.click(createView.getByRole("button", { name: "定好了" }));
    fireEvent.click(createView.getByRole("button", { name: "已定规格" }));
    expect(createView.getByText("¥284")).toBeDefined();
    expect(createView.queryByText("¥144")).toBeNull();
    cleanup();

    // Verify ProductAttributePanel + CreateConfirmSheet stay 100% consistent across fixed and realtime modes
    function ConfirmSyncHarness({ model }: { model: ProductAttributes }) {
      const [attrs, setAttrs] = useState<BasicAttributes>({ material: "925 纯银" });
      const matched = model.variantRecords?.find(item => item.attributes.material === attrs.material);
      const specPriceText = matched ? formatEffectiveUnitPrice(matched.price, model.currency ?? "CNY", model.customizationRules) : undefined;
      return (
        <div>
          <ProductAttributePanel
            productId={PRODUCT_ID}
            title="光影扭结戒指"
            value={attrs}
            preloaded={{ model, error: null, retry: vi.fn() }}
            onChange={setAttrs}
            onClose={vi.fn()}
          />
          <CreateConfirmSheet
            title="光影扭结戒指"
            specSummary={attrs.material}
            priceText={specPriceText}
            onDisplay={vi.fn()}
            onOrder={vi.fn()}
            onClose={vi.fn()}
          />
        </div>
      );
    }

    const fixedModel: ProductAttributes = {
      ...productAttributes(variants, PRODUCT_ID),
      basePrice: 129,
      currency: "CNY",
      customizationRules: fixedRules,
    };
    const confirmView = render(<ConfirmSyncHarness model={fixedModel} />);
    expect(confirmView.getAllByText("¥144")).toHaveLength(2);
    fireEvent.click(confirmView.getByRole("button", { name: "18K 镀金" }));
    expect(confirmView.getAllByText("¥284")).toHaveLength(2);
    expect(confirmView.queryByText("¥144")).toBeNull();

    const realtimeModel: ProductAttributes = { ...fixedModel, customizationRules: realtimeRules };
    confirmView.rerender(<ConfirmSyncHarness model={realtimeModel} />);
    expect(confirmView.getAllByText("¥274 起")).toHaveLength(2);
    fireEvent.click(confirmView.getByRole("button", { name: "925 纯银" }));
    expect(confirmView.getAllByText("¥134 起")).toHaveLength(2);
  });

  it("updates ProductDetailOverview and ProductVariantPicker prices immediately when switching primary variant axis", () => {
    const multiAxisVariants: PublicProductVariant[] = [
      { id: "v-s-12", productId: PRODUCT_ID, name: "925 纯银 12号", imageUrl: "https://synthetic.invalid/silver.png", attributes: { material: "925 纯银", size: "12号" }, price: 129, priceVersion: "pv-1", stock: 5 },
      { id: "v-s-14", productId: PRODUCT_ID, name: "925 纯银 14号", imageUrl: "https://synthetic.invalid/silver.png", attributes: { material: "925 纯银", size: "14号" }, price: 129, priceVersion: "pv-1", stock: 5 },
      { id: "v-g-12", productId: PRODUCT_ID, name: "18K 镀金 12号", imageUrl: "https://synthetic.invalid/gold.png", attributes: { material: "18K 镀金", size: "12号" }, price: 269, priceVersion: "pv-1", stock: 5 },
      { id: "v-g-14", productId: PRODUCT_ID, name: "18K 镀金 14号", imageUrl: "https://synthetic.invalid/gold.png", attributes: { material: "18K 镀金", size: "14号" }, price: 299, priceVersion: "pv-1", stock: 5 },
    ];
    const product: PublicProduct = {
      id: PRODUCT_ID,
      storeId: STORE_ID,
      name: "光影扭结戒指",
      category: "珠宝饰品",
      resourceType: "product",
      description: "极简扭结",
      coverUrl: "https://synthetic.invalid/ring-cover.png",
      gallery: [],
      basePrice: 129,
      currency: "CNY",
      deliveryDays: { minimum: 3, maximum: 5 },
      afterSalesSummary: "",
      shipping: { method: "顺丰", fee: 0 },
      priceVersion: "pv-1",
      priceUpdatedAt: "2026-12-30T00:00:00.000Z",
      customizable: true,
      metadata: {},
      variants: multiAxisVariants,
      store: null,
    };
    const detail = {
      product,
      customization: null,
      variants: { total: multiAxisVariants.length, items: multiAxisVariants, nextCursor: null, capped: false },
      commerce: { checkedAt: "2026-12-30T00:00:00.000Z", deliveryDays: product.deliveryDays, afterSalesSummary: "", shipping: product.shipping, priceVersion: product.priceVersion, priceUpdatedAt: product.priceUpdatedAt },
      reviews: { average: 5, total: 0, items: [], nextCursor: null, capped: false },
      presentationEvidence: null,
    } as never;

    function MarketDetailHarness() {
      const [selected, setSelected] = useState<PublicProductVariant | null>(null);
      const presentation = useProductVariantPresentation(multiAxisVariants, selected, setSelected, false);
      return (
        <div>
          <ProductDetailOverview
            detail={detail}
            selectedPrice={presentation.previewPrice}
            selectedPriceFrom={presentation.previewPriceIsRange}
          >
            <ProductVariantRail
              items={presentation.previews}
              selectedKey={presentation.previewKey}
              disabled={false}
              hasMore={false}
              onPreview={presentation.preview}
              onAll={vi.fn()}
            />
          </ProductDetailOverview>
          <ProductVariantPicker
            product={product}
            presentation={presentation}
            selected={selected}
            disabled={false}
            footer={null}
          />
        </div>
      );
    }

    const view = render(<MarketDetailHarness />);
    expect(view.getAllByText("¥129").length).toBeGreaterThanOrEqual(2);

    // Tapping 18K 镀金 on rail narrows to [269, 299] -> immediately displays ¥269 起
    fireEvent.click(view.getByRole("button", { name: "预览18K 镀金" }));
    expect(view.getAllByText("¥269 起").length).toBeGreaterThanOrEqual(2);

    // Picking size 14号 resolves exact SKU -> immediately displays ¥299
    fireEvent.click(view.getByRole("button", { name: "选择尺码：14号" }));
    expect(view.getAllByText("¥299").length).toBeGreaterThanOrEqual(2);

    // Switching back to 925 纯银 (14号 preserved!) -> immediately displays ¥129
    fireEvent.click(view.getByRole("button", { name: "预览925 纯银" }));
    expect(view.getAllByText("¥129").length).toBeGreaterThanOrEqual(2);
  });

  it("decodes realtime purchase-quote in designerPurchaseClient while preserving strict amount validation", async () => {
    const selection = { designVersionId: id(6), variantId: id(9), quantity: 1 };
    const requestWithMetadata = vi.fn().mockResolvedValue({
      status: 200,
      data: {
        quote: {
          ...selection,
          quoteVersion: "c".repeat(64),
          currency: "CNY",
          amountUnit: "CNY_fen",
          rules: { version: 1, mode: "realtime", fee_minor: 500, scope: "按面积与工艺实时核价" },
          basePriceMinor: 12900,
          customizationFeeMinor: 1850,
          unitPriceMinor: 14750,
          subtotalMinor: 14750,
          shippingFeeMinor: 0,
          totalMinor: 14750,
          delivery: { minimumDays: 3, maximumDays: 5, shippingMethod: "顺丰" },
          validity: "revalidate_on_submission",
        },
      },
    });
    const client = createDesignerPurchaseClient({ requestWithMetadata }, vi.fn());
    const decoded = await client.quote(selection);
    expect(decoded.unitPriceMinor).toBe(14750);
    expect(decoded.customizationFeeMinor).toBe(1850);
    expect(decoded.totalMinor).toBe(14750);

    // Still rejects broken arithmetic in realtime mode
    requestWithMetadata.mockResolvedValueOnce({
      status: 200,
      data: {
        quote: {
          ...selection,
          quoteVersion: "c".repeat(64),
          currency: "CNY",
          amountUnit: "CNY_fen",
          rules: { version: 1, mode: "realtime", fee_minor: 500, scope: "按面积与工艺实时核价" },
          basePriceMinor: 12900,
          customizationFeeMinor: 1850,
          unitPriceMinor: 12900,
          subtotalMinor: 12900,
          shippingFeeMinor: 0,
          totalMinor: 12900,
          delivery: { minimumDays: 3, maximumDays: 5, shippingMethod: "顺丰" },
          validity: "revalidate_on_submission",
        },
      },
    });
    await expect(client.quote(selection)).rejects.toThrow();
  });
});
