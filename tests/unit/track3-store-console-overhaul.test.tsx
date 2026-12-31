import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const identityMocks = vi.hoisted(() => ({
  configured: true,
  signIn: vi.fn(),
  signOut: vi.fn(),
  requestMfa: vi.fn(),
  reauthenticate: vi.fn(),
}));

const catalogMocks = vi.hoisted(() => ({
  createMerchantProductVariant: vi.fn(),
  createProduct: vi.fn(),
  deleteMerchantProductVariant: vi.fn(),
  generateMerchantProductVariants: vi.fn(),
  importProducts: vi.fn(),
  listMerchantPolicyOptions: vi.fn(),
  listMerchantProductVariants: vi.fn(),
  listMerchantProducts: vi.fn(),
  listProductCategorySchemas: vi.fn(),
  updateMerchantProductVariant: vi.fn(),
  updateMerchantProduct: vi.fn(),
  uploadProductImage: vi.fn(),
}));

const merchantMocks = vi.hoisted(() => ({
  getManufacturingProfile: vi.fn(),
  getMerchantStore: vi.fn(),
  getProductTemplate: vi.fn(),
  saveManufacturingProfile: vi.fn(),
  saveProductTemplate: vi.fn(),
}));

vi.mock("../../src/app/services/identity", () => ({
  get isIdentityConfigured() { return identityMocks.configured; },
  signIn: identityMocks.signIn,
  signOut: identityMocks.signOut,
  requestMfa: identityMocks.requestMfa,
  reauthenticate: identityMocks.reauthenticate,
}));
vi.mock("../../src/app/features/catalog/api", () => catalogMocks);
vi.mock("../../src/app/features/merchant/api", () => merchantMocks);
vi.mock("../../src/app/features/merchant/MerchantInventoryCenter", () => ({ MerchantInventoryCenter: () => null }));

import { InfoTip } from "../../src/app/components/InfoTip";
import { ManagementAuthPage } from "../../src/app/features/management/ManagementAuthPage";
import { ManagementConsoleFrame } from "../../src/app/features/management/ManagementConsoleFrame";
import {
  DEFAULT_REALTIME_PRICING_FORM,
  EMPTY_COMMERCE_RULE_FORM,
  commerceRulePatch,
  commerceRuleUiIssue,
  readCommerceRuleForm,
  type CommerceRuleForm,
} from "../../src/app/features/catalog/merchantCommerceRules";
import { MerchantCommerceRulesFields } from "../../src/app/features/catalog/MerchantCommerceRulesFields";
import { StoreProductManagerPage } from "../../src/app/components/StoreProductManagerPage";
import { MerchantOrderConsoleView } from "../../src/app/components/MerchantOrderConsoleView";
import { parseDesignerCommerceRules } from "../../server/context/designer-commerce-rules";

const STORE = {
  id: "c1000000-0000-4000-8000-000000000001",
  name: "具象工坊",
  slug: "juxiang-studio",
  store_type: "merchant" as const,
  status: "active" as const,
};

const CATEGORY = {
  id: "ca000000-0000-4000-8000-000000000001",
  parent_id: null,
  name: "潮流服饰",
  slug: "apparel",
  allows_products: true,
  status: "active" as const,
  sort_order: 1,
  manufacturing_requirements: { allowed_materials: [], allowed_processes: [], required_limitations: [], required_quality_checks: [] },
  attributes: [],
};

beforeEach(() => {
  sessionStorage.clear();
  vi.clearAllMocks();
  identityMocks.configured = true;
  catalogMocks.listMerchantProducts.mockResolvedValue({ items: [], next_cursor: null, has_more: false });
  catalogMocks.listProductCategorySchemas.mockResolvedValue({ items: [CATEGORY], next_cursor: null, has_more: false });
  catalogMocks.listMerchantPolicyOptions.mockResolvedValue({
    checked_at: "2026-12-30T00:00:00.000Z",
    store_id: STORE.id,
    collection: "all",
    brands: [],
    brand_has_more: false,
    brand_next_cursor: null,
    licenses: [],
    license_has_more: false,
    license_next_cursor: null,
  });
  catalogMocks.listMerchantProductVariants.mockResolvedValue({ items: [], next_cursor: null, has_more: false });
  merchantMocks.getManufacturingProfile.mockResolvedValue({
    id: "mp-1",
    store_id: STORE.id,
    equipment: [],
    materials: ["纯棉"],
    process: ["刺绣", "激光刻字", "UV彩印"],
    limitations: [],
    quality_checks: [],
    status: "active",
    version: 1,
    created_at: "",
    updated_at: "",
  });
  merchantMocks.getProductTemplate.mockResolvedValue({
    product: { id: "p-1", name: "重磅落肩短袖", status: "draft", customizable: true },
    template: null,
    manufacturingProfile: null,
    manufacturingBinding: { status: "blocked", issues: [{ code: "TEMPLATE_MISSING", message: "尚未配置模板" }] },
  });
});

afterEach(() => {
  cleanup();
  sessionStorage.clear();
});

describe("Track 3: InfoTip clickable help popover", () => {
  it("toggles on click, stops label click propagation, and closes on Escape and outside click", () => {
    const onCheckbox = vi.fn();
    render(
      <div>
        <button type="button">外部区域</button>
        <label>
          <input type="checkbox" onChange={onCheckbox} />
          字段开关
          <InfoTip label="测试字段" text="这是一段折叠起来的说明文字。" />
        </label>
      </div>,
    );

    const tipBtn = screen.getByRole("button", { name: "查看测试字段说明" });
    expect(tipBtn).toHaveAttribute("aria-expanded", "false");
    expect(screen.queryByRole("tooltip")).toBeNull();

    fireEvent.click(tipBtn);
    expect(tipBtn).toHaveAttribute("aria-expanded", "true");
    expect(screen.getByRole("tooltip")).toHaveTextContent("这是一段折叠起来的说明文字。");
    expect(onCheckbox).not.toHaveBeenCalled();

    fireEvent.keyDown(document, { key: "Escape" });
    expect(screen.queryByRole("tooltip")).toBeNull();

    fireEvent.click(tipBtn);
    expect(screen.getByRole("tooltip")).toBeInTheDocument();
    fireEvent.mouseDown(screen.getByRole("button", { name: "外部区域" }));
    expect(screen.queryByRole("tooltip")).toBeNull();
  });
});

describe("Track 3: Zero-flash login transition & official logo brand preservation", () => {
  it("renders zero-flash transition card on initial load without flashing the login form", async () => {
    // Keep signIn pending to inspect the transition card
    identityMocks.signIn.mockImplementation(() => new Promise(() => undefined));
    render(
      <MemoryRouter initialEntries={["/manage/store"]}>
        <ManagementAuthPage domain="store" />
      </MemoryRouter>,
    );

    expect(screen.getByRole("heading", { level: 1 })).toHaveTextContent("具象 · 正在安全验证登录…");
    const logo = screen.getByAltText("具象 Logo") as HTMLImageElement;
    expect(logo.getAttribute("src")).toBe("/brand/ido-mobile-app-icon.png");
    expect(screen.queryByRole("button", { name: "继续登录" })).toBeNull();
    expect(screen.queryByText(/Make Ideas Real/u)).toBeNull();
    await waitFor(() => expect(identityMocks.signIn).toHaveBeenCalledOnce());
  });

  it("renders clean minimalist 具象 login card on signed-out with official logo and zero IDO text", () => {
    const { container } = render(
      <MemoryRouter initialEntries={["/manage/store?signed-out=1"]}>
        <ManagementAuthPage domain="store" />
      </MemoryRouter>,
    );

    expect(screen.getByRole("heading", { level: 1 })).toHaveTextContent("具象 · 商家中心");
    const logo = screen.getByAltText("具象 Logo") as HTMLImageElement;
    expect(logo.getAttribute("src")).toBe("/brand/ido-mobile-app-icon.png");
    expect(container.textContent).not.toContain("IDO");
    expect(container.textContent).not.toContain("Make Ideas Real");
    expect(screen.getByRole("button", { name: "继续登录" })).toBeInTheDocument();
  });

  it("keeps official logo image in ManagementConsoleFrame with 具象运营管理 and rounded-md badges", () => {
    const { container } = render(
      <MemoryRouter>
        <ManagementConsoleFrame
          scope="store"
          heading="具象工坊"
          entries={[["overview", "店铺看板"], ["products", "商品管理"], ["orders", "订单与履约"]]}
          section="products"
          base="/manage/store"
          note={null}
          badges={{ orders: "3" }}
          onSignOut={vi.fn()}
        >
          <p>正文</p>
        </ManagementConsoleFrame>
      </MemoryRouter>,
    );

    const logo = screen.getByAltText("具象 Logo") as HTMLImageElement;
    expect(logo.getAttribute("src")).toBe("/brand/ido-mobile-app-icon.png");
    expect(container.textContent).toContain("具象运营管理");
    expect(container.textContent).not.toContain("IDO 运营管理");
    expect(container.querySelector(".rounded-full")).toBeNull();
    expect(screen.getByRole("link", { name: "商品管理" })).toHaveAttribute("aria-current", "page");
  });
});

describe("Track 3: 3-Mode Customization Pricing serializer & UI", () => {
  it("serializes realtime mode with backward-compatible fallback when customerVisible is false, and mode='realtime' when true", () => {
    const draft: CommerceRuleForm = {
      ...EMPTY_COMMERCE_RULE_FORM,
      mode: "realtime",
      scope: "支持左胸刺绣或激光刻字",
      dirty: true,
      realtime: {
        ...DEFAULT_REALTIME_PRICING_FORM,
        customerVisible: false,
        fallbackMode: "fixed",
        fallbackFee: "20",
        craftFees: [{ craft: "刺绣", fee: "15" }],
        areaSmallFee: "5",
        areaMediumFee: "15",
        areaLargeFee: "30",
        letteringIncludedChars: "8",
        letteringExtraCharFee: "2",
      },
    };
    expect(commerceRuleUiIssue(draft)).toBeNull();

    const hiddenPatch = commerceRulePatch(draft, { printable_regions: ["front"] });
    expect(hiddenPatch.customization_schema).toEqual({
      printable_regions: ["front"],
      commerce_rules: {
        version: 1,
        mode: "fixed",
        fee_minor: 2000,
        scope: "支持左胸刺绣或激光刻字",
        realtime_pricing: {
          enabled: true,
          customer_visible: false,
          fallback_mode: "fixed",
          fallback_fee_minor: 2000,
          craft_fees_minor: { 刺绣: 1500 },
          area_tiers_minor: { small: 500, medium: 1500, large: 3000 },
          lettering: { included_chars: 8, extra_char_minor: 200 },
        },
      },
    });
    // Cross-validate directly against authoritative server parser!
    expect(parseDesignerCommerceRules((hiddenPatch.customization_schema as { commerce_rules: unknown }).commerce_rules)).toMatchObject({
      mode: "fixed",
      fee_minor: 2000,
      realtime_pricing: { enabled: true, customer_visible: false },
    });

    // Round-trip back into form state
    const restoredHidden = readCommerceRuleForm(hiddenPatch.customization_schema);
    expect(restoredHidden.mode).toBe("realtime");
    expect(restoredHidden.realtime?.customerVisible).toBe(false);
    expect(restoredHidden.realtime?.fallbackMode).toBe("fixed");
    expect(restoredHidden.realtime?.fallbackFee).toBe("20");
    expect(restoredHidden.realtime?.craftFees).toEqual([{ craft: "刺绣", fee: "15" }]);

    // Now enable customer_visible -> emits top-level mode: "realtime"
    const visibleDraft: CommerceRuleForm = {
      ...draft,
      realtime: { ...draft.realtime!, customerVisible: true },
    };
    const visiblePatch = commerceRulePatch(visibleDraft);
    expect((visiblePatch.customization_schema as { commerce_rules: Record<string, unknown> }).commerce_rules).toMatchObject({
      version: 1,
      mode: "realtime",
      fee_minor: 2000,
      realtime_pricing: expect.objectContaining({ enabled: true, customer_visible: true }),
    });
    expect(parseDesignerCommerceRules((visiblePatch.customization_schema as { commerce_rules: unknown }).commerce_rules)).toMatchObject({
      mode: "realtime",
      fee_minor: 2000,
      realtime_pricing: { enabled: true, customer_visible: true },
    });
    const restoredVisible = readCommerceRuleForm(visiblePatch.customization_schema);
    expect(restoredVisible.mode).toBe("realtime");
    expect(restoredVisible.realtime?.customerVisible).toBe(true);
  });

  it("renders 3 modes cleanly in MerchantCommerceRulesFields with customer_visible default OFF", async () => {
    const user = userEvent.setup();
    let current: CommerceRuleForm = { ...EMPTY_COMMERCE_RULE_FORM };
    const { rerender } = render(
      <MerchantCommerceRulesFields
        value={current}
        disabled={false}
        availableCrafts={["刺绣", "激光刻字"]}
        onChange={next => {
          current = next;
          rerender(
            <MerchantCommerceRulesFields
              value={current}
              disabled={false}
              availableCrafts={["刺绣", "激光刻字"]}
              onChange={v => { current = v; }}
            />,
          );
        }}
      />,
    );

    await user.selectOptions(screen.getByLabelText("定制购买方式"), "realtime");
    expect(screen.getByLabelText("小面积（元）")).toBeInTheDocument();
    expect(screen.getByLabelText("起步含字数")).toBeInTheDocument();
    const toggle = screen.getByLabelText("对买家端启用实时计价") as HTMLInputElement;
    expect(toggle.checked).toBe(false);
    expect(screen.getByRole("button", { name: "+ 刺绣" })).toBeInTheDocument();
  });
});

describe("Track 3: 3-Tab Product Editor, inline variant table & Order Console polish", () => {
  it("renders 3-tab editor, APP card preview without URL input, inline variant batch fill, and Tab 3 AI boundaries", async () => {
    const product = {
      id: "p-1",
      store_id: STORE.id,
      name: "重磅落肩短袖",
      category: "潮流服饰",
      category_id: CATEGORY.id,
      resource_type: "product" as const,
      base_price: 199,
      status: "draft" as const,
      customizable: true,
      cover_url: "https://cdn.example.test/tee.png",
      updated_at: "2026-12-30T00:00:00.000Z",
    };
    const v1 = {
      id: "v-1",
      product_id: product.id,
      name: "极夜黑 / M",
      sku: "TEE-BM",
      barcode: null,
      image_url: null,
      attributes: { color: "极夜黑", size: "M" },
      price: 199,
      stock: 5,
      low_stock_threshold: 2,
      weight_grams: null,
      manufacturing_spec: {},
      updated_at: "2026-12-30T00:00:00.000Z",
    };
    catalogMocks.listMerchantProducts.mockResolvedValue({ items: [product], next_cursor: null, has_more: false });
    catalogMocks.listMerchantProductVariants.mockResolvedValue({ items: [v1], next_cursor: null, has_more: false });
    catalogMocks.updateMerchantProductVariant.mockResolvedValue({ ...v1, price: 219, stock: 12 });
    merchantMocks.saveProductTemplate.mockResolvedValue({
      product: { id: product.id, name: product.name, status: "draft", customizable: true },
      template: {
        id: "t-1",
        store_id: STORE.id,
        product_id: product.id,
        template_key: "k1",
        title: "重磅落肩短袖定制模板",
        category: "潮流服饰",
        base_model: "重磅落肩短袖",
        fixed_attributes: [],
        editable_attributes: [],
        manufacturing_rules: {
          allowed_processes: ["刺绣"],
          required_materials: [],
          forbidden_changes: [],
          quality_checks: [],
          expose_processes_to_buyer: false,
        },
        status: "active",
        version: 1,
      },
      manufacturingProfile: null,
      manufacturingBinding: { status: "ready", issues: [] },
    });

    const user = userEvent.setup();
    const { container } = render(
      <StoreProductManagerPage store={STORE} onBack={vi.fn()} onChanged={vi.fn(async () => undefined)} layout="console" />,
    );

    // List view polish: renamed button, zero boilerplate, zero rounded-full
    expect(await screen.findByRole("button", { name: /店铺能力库/u })).toBeInTheDocument();
    expect(screen.queryByText(/已加载全部/u)).toBeNull();
    expect(container.querySelector(".rounded-full")).toBeNull();

    // Open editor -> Tab 1 default
    await user.click(screen.getByRole("button", { name: "编辑" }));
    expect(screen.getByRole("tab", { name: /① 基本信息与详情/u })).toHaveAttribute("aria-selected", "true");
    expect(screen.queryByLabelText("或粘贴已有图片地址")).toBeNull();

    const preview = screen.getByRole("region", { name: "APP 市场卡片预览" });
    expect(within(preview).getByText("重磅落肩短袖")).toBeInTheDocument();
    expect(within(preview).queryByText("刺绣")).toBeNull();

    // Switch to Tab 2 -> inline variant table + inline edit + buyer custom options
    await user.click(screen.getByRole("tab", { name: /② 规格与买家选项/u }));
    expect(await screen.findByText("颜色：极夜黑")).toBeInTheDocument();
    expect(screen.getByText("尺码：M")).toBeInTheDocument();
    expect(screen.getByRole("heading", { name: /买家定制选项/u })).toBeInTheDocument();

    const inlinePrice = screen.getByLabelText("极夜黑 / M 售价");
    await user.clear(inlinePrice);
    await user.type(inlinePrice, "219");
    await user.click(screen.getByRole("button", { name: "保存 极夜黑 / M 价格与库存" }));
    await waitFor(() => expect(catalogMocks.updateMerchantProductVariant).toHaveBeenCalledOnce());
    expect(catalogMocks.updateMerchantProductVariant.mock.calls[0]![2]).toMatchObject({ price: 219, stock: 5 });

    // Switch to Tab 3 -> AI boundaries (default expose_processes_to_buyer=false) + quick safe zone presets + 3-mode pricing
    await user.click(screen.getByRole("tab", { name: /③ AI 边界、安全区与定价/u }));
    const craftGroup = await screen.findByRole("group", { name: "生产工艺边界" });
    await user.click(within(craftGroup).getByRole("button", { name: "添加生产工艺边界：刺绣" }));
    const exposeCheckbox = screen.getByLabelText("在 APP 买家端展示工艺选项") as HTMLInputElement;
    expect(exposeCheckbox.checked).toBe(false);
    expect(screen.getByRole("button", { name: "左胸" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "后背主体" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "手机壳背板" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "戒圈刻字" })).toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "保存 AI 边界与安全区" }));
    await waitFor(() => expect(merchantMocks.saveProductTemplate).toHaveBeenCalledOnce());
    expect(merchantMocks.saveProductTemplate.mock.calls[0]![1]).toMatchObject({
      manufacturing_rules: expect.objectContaining({
        allowed_processes: ["刺绣"],
        expose_processes_to_buyer: false,
      }),
    });

    // 3-mode commerce rules lives inside Tab 3
    expect(screen.getByLabelText("定制购买方式")).toBeInTheDocument();
  });

  it("tucks MerchantOrderConsoleView boilerplate behind InfoTip and removes rounded-full badges", () => {
    const { container } = render(
      <MerchantOrderConsoleView
        ctx={{
          store: STORE,
          status: "all",
          setStatus: vi.fn(),
          query: "",
          setQuery: vi.fn(),
          orders: [
            {
              id: "f-1",
              order_id: "o-1",
              order_no: "OD20261230001",
              order_created_at: "2026-12-30T00:00:00Z",
              subtotal: 199,
              status: "paid",
              item_count: 1,
              first_product_name: "重磅落肩短袖",
              first_product_image: null,
              has_customization: true,
            } as never,
          ],
          loading: false,
          error: "",
          retry: vi.fn(),
          hasMore: false,
          loadingMore: false,
          loadMore: vi.fn(),
          continuationError: "",
          retryMore: vi.fn(),
          detailLoading: false,
          detailError: "",
          selected: null,
          openOrder: vi.fn(),
          closeOrder: vi.fn(),
          note: "",
          setNote: vi.fn(),
          carrier: "",
          setCarrier: vi.fn(),
          trackingNo: "",
          setTrackingNo: vi.fn(),
          busy: false,
          notice: "",
          runAction: vi.fn(),
          openAfterSales: vi.fn(),
          pending: null,
          checking: false,
          retryPending: vi.fn(),
        }}
      />,
    );

    expect(screen.queryByText(/防止发出已退款包裹/u)).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "查看订单履约说明" }));
    expect(screen.getByRole("tooltip")).toHaveTextContent("防止发出已退款包裹");
    expect(container.querySelector(".rounded-full")).toBeNull();
  });
});
