import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { buildProductReviewChangeDiff, normalizeProductReviewQueueQuery } from "../../server/context/product-governance.ts";
import { createPostgresProductGovernanceRepository } from "../../server/storage/postgres/product-governance-repository.ts";
import { createMemoryProductGovernanceRepository } from "../../server/storage/memory/product-governance-repository.ts";
import {
  normalizeCategoryCreate,
  normalizeCategoryUpdate,
} from "../../server/context/category-governance.ts";
import { createPostgresCategoryGovernanceRepository } from "../../server/storage/postgres/category-governance-repository.ts";
import { ProductReviewCommerceSection } from "../../src/app/features/catalog/ProductReviewCommerceSection";
import {
  describeAppDisplayMode,
  detectProductReviewWarnings,
} from "../../src/app/features/catalog/productReviewInspection";
import { ProductReviewDetail } from "../../src/app/features/catalog/ProductReviewQueueSections";
import type { ProductReviewQueueItem } from "../../src/app/features/catalog/types";
import {
  parseStoreReviewSearchParams,
  PlatformStoreReviewPage,
} from "../../src/app/components/PlatformStoreReviewPage";
import { StoreGovernanceDetailSections } from "../../src/app/features/merchant/StoreGovernanceSections";
import { PlatformCategoryManager } from "../../src/app/features/management/PlatformCategoryManager";

const merchantApiMocks = vi.hoisted(() => ({
  getStoreGovernanceDetail: vi.fn(),
  listStoreApplications: vi.fn(),
  listStoreGovernanceHistory: vi.fn(),
  reviewStoreApplication: vi.fn(),
  updateStoreQualification: vi.fn(),
}));
const trustApiMocks = vi.hoisted(() => ({
  listAdminStoreRenewals: vi.fn(),
  reviewAdminStoreRenewal: vi.fn(),
}));
const categoryApiMocks = vi.hoisted(() => ({
  listManagedCategories: vi.fn(),
  createManagedCategory: vi.fn(),
  updateManagedCategory: vi.fn(),
}));

vi.mock("../../src/app/features/merchant/api", () => merchantApiMocks);
vi.mock("../../src/app/features/management/trustApi", () => trustApiMocks);
vi.mock("../../src/app/features/admin/categoryApi", () => categoryApiMocks);
vi.mock("../../src/app/features/management/PrivateTrustImage", () => ({
  PrivateTrustImage: () => <span>入驻营业执照</span>,
}));

function makeReviewItem(overrides: Partial<ProductReviewQueueItem> = {}): ProductReviewQueueItem {
  return {
    id: "c2000000-0000-4000-8000-000000000011",
    store_id: "c1000000-0000-4000-8000-000000000011",
    store_name: "星环工坊",
    sku: "CASE-01",
    name: "胡桃木手机壳",
    category: "手机壳",
    description: "胡桃木背板支持精雕与刻字",
    cover_url: "https://cdn.example.test/cover.webp",
    base_price: 168,
    customizable: true,
    status: "pending_review",
    submitted_at: "2026-12-30T08:00:00.000Z",
    reviewed_at: null,
    review_reason: null,
    current_review_version_id: "c9000000-0000-4000-8000-000000000011",
    updated_at: "2026-12-30T08:00:00.000Z",
    catalog_attributes: {},
    variants: [
      {
        id: "v-1",
        name: "极夜黑 / M",
        sku: "CASE-BLK-M",
        price: 168,
        stock: 25,
        image_url: "https://cdn.example.test/variant-black.webp",
        attributes: { color: "极夜黑", size: "M" },
      },
    ],
    product_template: {
      id: "t1000000-0000-4000-8000-000000000011",
      status: "active",
      fixed_attributes: [{ label: "摄像头孔位", value: "原款固定" }],
      editable_attributes: [{ label: "背板图案", options: ["极简线描", "徽章"] }],
      manufacturing_rules: {
        allowed_processes: ["激光刻字", "激光雕刻", "热转印", "热升华", "手工雕刻"],
        required_materials: ["胡桃木"],
        forbidden_changes: ["外壳结构"],
        quality_checks: ["表面平整"],
      },
      design_zones: [
        {
          kind: "area",
          option: "手机壳背板",
          view: "back",
          max_width_cm: 6.5,
          max_height_cm: 12,
          processes: ["激光雕刻"],
          photo: { url: "https://cdn.example.test/zone-back.webp" },
        },
        {
          kind: "band",
          option: "戒圈内壁",
          side: "inner",
          max_characters: 10,
          letter_height_mm: 1.5,
          processes: ["激光刻字"],
        },
      ],
    },
    manufacturing_profile: {
      status: "active",
      process: ["激光刻字", "激光雕刻", "热转印", "热升华", "手工雕刻"],
      materials: ["胡桃木"],
    },
    manufacturing_binding: { status: "ready", issues: [] },
    brand_id: "b1000000-0000-4000-8000-000000000011",
    brand_info: { id: "b1000000-0000-4000-8000-000000000011", name: "星环原创", status: "active", owner_entity_name: "星环设计有限公司" },
    ip_license_id: "l1000000-0000-4000-8000-000000000011",
    ip_license_info: {
      id: "l1000000-0000-4000-8000-000000000011",
      ip_name: "深空联名",
      status: "active",
      licensor_name: "深空影业",
      license_reference: "IP-2026-09",
      expires_at: "9999-12-31T15:59:59.999Z",
    },
    ...overrides,
  };
}

beforeEach(() => {
  for (const fn of Object.values(merchantApiMocks)) fn.mockReset();
  for (const fn of Object.values(trustApiMocks)) fn.mockReset();
  for (const fn of Object.values(categoryApiMocks)) fn.mockReset();
  trustApiMocks.listAdminStoreRenewals.mockResolvedValue([]);
});

afterEach(() => {
  cleanup();
  window.history.replaceState({}, "", "/");
});

describe("Track A1: 3-mode customization pricing, shadow calibration & readable change diff", () => {
  it("renders included + shadow calibration, fixed + shadow, and live realtime pricing cleanly without rounded-[22px]", () => {
    const versionId = "c9000000-0000-4000-8000-000000000099";

    // Shadow calibration on included mode
    const { container, rerender } = render(
      <ProductReviewCommerceSection
        versionId={versionId}
        value={{
          review_version_id: versionId,
          status: "configured",
          mode: "included",
          fee_minor: 0,
          scope: "含基础刻字",
          realtime_pricing: {
            enabled: true,
            customer_visible: false,
            fallback_mode: "included",
            fallback_fee_minor: 0,
            craft_fees_minor: { 激光刻字: 1000 },
            lettering: { included_chars: 6, extra_char_minor: 200 },
          },
        }}
      />,
    );
    const section = screen.getByRole("region", { name: "本次提交的定制计价" });
    expect(section.className).toContain("rounded-xl");
    expect(section.className).not.toContain("rounded-[22px]");
    expect(container.querySelector(".rounded-full")).toBeNull();
    expect(section).toHaveTextContent("售价已含定制费");
    expect(section).toHaveTextContent("后台影子试算中");
    expect(section).toHaveTextContent("激光刻字");
    expect(section).toHaveTextContent("¥10.00");
    expect(section).toHaveTextContent("免费包含 6 字");
    expect(screen.getByRole("button", { name: "查看定制计价说明" })).toBeInTheDocument();

    // Live realtime mode
    rerender(
      <ProductReviewCommerceSection
        versionId={versionId}
        value={{
          review_version_id: versionId,
          status: "configured",
          mode: "realtime",
          fee_minor: 2000,
          scope: "按工艺与面积实时计价",
          realtime_pricing: {
            enabled: true,
            customer_visible: true,
            fallback_mode: "fixed",
            fallback_fee_minor: 2000,
            craft_fees_minor: { 激光雕刻: 1500, 电脑刺绣: 2500 },
            area_tiers_minor: { small: 500, medium: 1500, large: 3000 },
          },
        }}
      />,
    );
    expect(section).toHaveTextContent("实时定制计价（已对买家生效）");
    expect(section).toHaveTextContent("固定定制费 ¥20.00");
    expect(section).toHaveTextContent("激光雕刻");
    expect(section).toHaveTextContent("电脑刺绣");
    expect(section).toHaveTextContent("小尺寸 ≤10cm");
    expect(section).toHaveTextContent("¥30.00");
  });

  it("emits human-readable Chinese commerce_rules diffs in buildProductReviewChangeDiff instead of 1 项配置 -> 1 项配置", () => {
    const baseComparable = {
      sku: "SKU-1",
      name: "胡桃木手机壳",
      category: "手机壳",
      description: "测试描述",
      cover_url: "https://cdn.example.test/a.webp",
      base_price: 168,
      customizable: true,
    };
    const diffs = buildProductReviewChangeDiff(
      {
        ...baseComparable,
        customization_schema: {
          commerce_rules: { version: 1, mode: "included", fee_minor: 0, scope: "含基础定制" },
        },
      },
      {
        ...baseComparable,
        customization_schema: {
          commerce_rules: {
            version: 1,
            mode: "realtime",
            fee_minor: 1500,
            scope: "按工艺实时计价",
            realtime_pricing: {
              enabled: true,
              customer_visible: true,
              fallback_mode: "fixed",
              fallback_fee_minor: 1500,
              craft_fees_minor: { 激光雕刻: 1200 },
              area_tiers_minor: { small: 300, medium: 800, large: 1800 },
            },
          },
        },
      },
    );
    const commerceDiff = diffs.find(d => d.field === "commerce_rules");
    expect(commerceDiff).toBeDefined();
    expect(commerceDiff?.label).toBe("定制计价规则");
    expect(commerceDiff?.before).toContain("售价已含定制费");
    expect(commerceDiff?.after).toContain("实时定制计价（对买家生效");
    expect(commerceDiff?.after).toContain("激光雕刻 ¥12.00");
    expect(diffs.some(d => d.before.includes("1 项配置"))).toBe(false);
  });
});

describe("Track A2: Product review inspection guardrails, manufacturing binding & UI alignment", () => {
  it("eliminates craft and display-mode false positives while flagging long names and empty design zones", () => {
    // Distinct crafts + empty catalog_attributes ("不参与展示") must produce ZERO actionable warnings!
    const cleanItem = makeReviewItem();
    const cleanWarnings = detectProductReviewWarnings(cleanItem);
    expect(cleanWarnings.filter(w => w.severity !== "info")).toHaveLength(0);

    // Spelling-only duplicates ARE still caught
    const dupItem = makeReviewItem({
      product_template: {
        ...cleanItem.product_template!,
        manufacturing_rules: {
          ...cleanItem.product_template!.manufacturing_rules!,
          allowed_processes: ["UV打印", "UV 彩印"],
        },
      },
    });
    expect(detectProductReviewWarnings(dupItem).some(w => w.code === "DUPLICATE_OR_SYNONYM_CRAFTS")).toBe(true);

    // Store Console product_types are recognized
    expect(describeAppDisplayMode({ catalog_attributes: { product_type: "硬壳外套" } })).toMatchObject({ label: "人物穿戴 · 外套", configured: true });
    expect(describeAppDisplayMode({ catalog_attributes: { product_type: "滑雪服" } })).toMatchObject({ label: "人物穿戴 · 外套", configured: true });
    expect(describeAppDisplayMode({ catalog_attributes: { product_type: "内搭" } })).toMatchObject({ label: "人物穿戴 · 上装", configured: true });
    expect(describeAppDisplayMode({ catalog_attributes: { product_type: "手环" } })).toMatchObject({ label: "人物穿戴 · 手部", configured: true });
    expect(describeAppDisplayMode({ catalog_attributes: {} })).toMatchObject({ label: "不参与展示", configured: true });

    // Name exceeding 10 full-width chars warns cleanly
    const longNameItem = makeReviewItem({ name: "超长定制胡桃木手机壳限定尊享版" });
    expect(detectProductReviewWarnings(longNameItem).some(w => w.code === "PRODUCT_NAME_TOO_LONG")).toBe(true);

    // Customizable item with empty design_zones emits informational notice
    const noZoneItem = makeReviewItem({
      product_template: { ...cleanItem.product_template!, design_zones: [] },
    });
    const noZoneWarnings = detectProductReviewWarnings(noZoneItem);
    expect(noZoneWarnings).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          code: "DESIGN_ZONES_EMPTY",
          severity: "info",
          detail: "未配置安全区（AI 将按整图生成，建议对平面图文/刻字商品配置安全区）",
        }),
      ]),
    );
  });

  it("joins manufacturing_profile and computes manufacturing_binding in Postgres and Memory review queues", async () => {
    const queries: string[] = [];
    const fakeDb = {
      query: vi.fn(async (sql: string) => {
        queries.push(sql);
        return {
          rows: [{
            items: [{
              id: "c2000000-0000-4000-8000-000000000011",
              store_id: "c1000000-0000-4000-8000-000000000011",
              store_name: "星环工坊",
              sku: "CASE-01",
              name: "胡桃木手机壳",
              category: "手机壳",
              description: "描述",
              cover_url: null,
              base_price: 168,
              customizable: true,
              status: "pending_review",
              submitted_at: "2026-12-30T08:00:00.000Z",
              reviewed_at: null,
              review_reason: null,
              current_review_version_id: "c9000000-0000-4000-8000-000000000011",
              updated_at: "2026-12-30T08:00:00.000Z",
              product_template: {
                id: "t1",
                status: "active",
                fixed_attributes: [],
                editable_attributes: [],
                manufacturing_rules: { allowed_processes: ["激光雕刻"], required_materials: ["胡桃木"] },
                design_zones: [],
              },
              manufacturing_profile: {
                status: "active",
                process: ["激光刻字"],
                materials: ["925 银"],
              },
              proposed_variants: [],
              live_variants: [],
              change_request: false,
            }],
            counts: { pending_review: 1, active: 0, rejected: 0, suspended: 0 },
          }],
        };
      }),
      run: vi.fn(),
    };
    const pgRepo = createPostgresProductGovernanceRepository(fakeDb as never);
    const actorId = "11111111-1111-4111-8111-111111111111";
    const pgPage = await pgRepo.listReviewQueue(
      actorId,
      normalizeProductReviewQueueQuery({ status: "pending_review", cursor: null, limit: 20 }, actorId),
    );
    expect(queries[0]).toContain("left join manufacturing_profiles mp on mp.store_id=p.store_id");
    expect(pgPage.items[0]?.manufacturing_profile).toEqual({
      status: "active",
      process: ["激光刻字"],
      materials: ["925 银"],
    });
    expect(pgPage.items[0]?.manufacturing_binding).toMatchObject({
      status: "blocked",
      issues: expect.arrayContaining([
        expect.objectContaining({ code: "PROCESS_UNSUPPORTED" }),
        expect.objectContaining({ code: "MATERIAL_UNSUPPORTED" }),
      ]),
    });

    // Memory repository parity
    const memRepo = createMemoryProductGovernanceRepository({
      stores: [{ id: "c1000000-0000-4000-8000-000000000011", owner_id: actorId, name: "星环工坊", status: "active" }],
      products: [{
        id: "c2000000-0000-4000-8000-000000000011",
        store_id: "c1000000-0000-4000-8000-000000000011",
        sku: "CASE-01",
        name: "胡桃木手机壳",
        category: "手机壳",
        category_id: null,
        brand_id: null,
        ip_license_id: null,
        catalog_attributes: {},
        resource_type: "product",
        description: "描述",
        cover_url: null,
        gallery: [],
        base_price: 168,
        currency: "CNY",
        delivery_min_days: 3,
        delivery_max_days: 7,
        after_sales_summary: "",
        shipping_method: "",
        shipping_fee: 0,
        price_version: "v1",
        price_updated_at: "2026-12-30T08:00:00.000Z",
        customizable: true,
        customization_schema: {},
        status: "pending_review",
        metadata: {},
        submitted_at: "2026-12-30T08:00:00.000Z",
        reviewed_at: null,
        reviewed_by: null,
        review_reason: null,
        current_review_version_id: null,
        approved_review_version_id: null,
        created_at: "2026-12-30T08:00:00.000Z",
        updated_at: "2026-12-30T08:00:00.000Z",
      }],
      manufacturingProfiles: [{
        store_id: "c1000000-0000-4000-8000-000000000011",
        status: "active",
        process: ["激光雕刻"],
        materials: ["胡桃木"],
      }],
      templates: [{
        product_id: "c2000000-0000-4000-8000-000000000011",
        store_id: "c1000000-0000-4000-8000-000000000011",
        status: "active",
        manufacturing_rules: { allowed_processes: ["激光雕刻"], required_materials: ["胡桃木"] },
      }],
    });
    const memPage = await memRepo.listReviewQueue(
      actorId,
      normalizeProductReviewQueueQuery({ status: "pending_review", cursor: null, limit: 20 }, actorId),
    );
    expect(memPage.items[0]?.manufacturing_binding).toEqual({ status: "ready", issues: [] });
  });

  it("renders Chinese variant labels & thumbnails, safe zones with kind/view/thumbnail, AI binding status, cross-links, and no rounded-full or raw jargon", () => {
    const item = makeReviewItem({ change_request: true });
    const { container, rerender } = render(
      <MemoryRouter>
        <ProductReviewDetail
          item={item}
          reason=""
          busy={false}
          canReview
          onReasonChange={vi.fn()}
          onReview={vi.fn()}
        />
      </MemoryRouter>,
    );

    expect(screen.getByText("颜色：极夜黑 / 尺码：M")).toBeInTheDocument();
    expect(screen.getByAltText("极夜黑 / M")).toBeInTheDocument();
    expect(screen.getByText("表面图案区域")).toBeInTheDocument();
    expect(screen.getByText("背面")).toBeInTheDocument();
    expect(screen.getByText("环形刻字")).toBeInTheDocument();
    expect(screen.getByText("内侧")).toBeInTheDocument();
    expect(screen.getByAltText("手机壳背板 区域底图")).toBeInTheDocument();
    expect(screen.getByText("AI 绑定正常")).toBeInTheDocument();
    expect(screen.getByText(/摄像头孔位：原款固定/)).toBeInTheDocument();
    expect(screen.queryByText(/摄像头孔位=原款固定/)).toBeNull();
    expect(screen.queryByText(/规则 2/)).toBeNull();
    expect(container.querySelector(".rounded-full")).toBeNull();

    // Cross-links
    expect(screen.getByRole("link", { name: "星环工坊" })).toHaveAttribute(
      "href",
      `/manage/platform/stores?q=${encodeURIComponent("星环工坊")}`,
    );
    expect(screen.getByRole("link", { name: "星环原创" })).toHaveAttribute("href", "/manage/platform/rights");
    expect(screen.getByRole("link", { name: "深空联名" })).toHaveAttribute("href", "/manage/platform/rights");

    // Empty safe zones & blocked binding
    const blockedItem = makeReviewItem({
      product_template: { ...item.product_template!, design_zones: [] },
      manufacturing_binding: {
        status: "blocked",
        issues: [{ code: "PROFILE_NOT_ACTIVE", message: "制造档案未启用" }],
      },
    });
    rerender(
      <MemoryRouter>
        <ProductReviewDetail
          item={blockedItem}
          reason=""
          busy={false}
          canReview
          onReasonChange={vi.fn()}
          onReview={vi.fn()}
        />
      </MemoryRouter>,
    );
    expect(screen.getByText("未设置安全区 · AI 走整图生成")).toBeInTheDocument();
    expect(screen.getByText("AI 绑定受阻")).toBeInTheDocument();
    expect(screen.getByText("制造档案未启用")).toBeInTheDocument();
  });
});

describe("Track A3: Platform Store Review deep-links, capability library, return address warning & label mapping", () => {
  it("parses deep-link query params and lands on the exact tab, qualification filter, and store", async () => {
    expect(parseStoreReviewSearchParams("?status=active&qualification=renewal_pending")).toEqual({
      status: "active",
      qualification: "renewal_pending",
      q: "",
    });
    expect(parseStoreReviewSearchParams("?q=星环工坊")).toEqual({
      status: "active",
      qualification: "all",
      q: "星环工坊",
    });

    const activeStore = {
      id: "d1000000-0000-4000-8000-000000000077",
      name: "星环工坊",
      store_type: "merchant" as const,
      logo_url: null,
      description: "测试店铺",
      status: "active" as const,
      application_entity_name: "星环设计有限公司",
      submitted_at: "2026-12-01T00:00:00.000Z",
      qualification_type: "business_license",
      qualification_expires_at: "2028-01-01T00:00:00.000Z",
      qualification_state: "current" as const,
      updated_at: "2026-12-01T00:00:00.000Z",
    };
    merchantApiMocks.listStoreApplications.mockResolvedValue({ items: [activeStore], next_cursor: null, has_more: false });
    merchantApiMocks.getStoreGovernanceDetail.mockResolvedValue({
      ...activeStore,
      review_revision: "a".repeat(64),
      slug: "star-workshop",
      application: { entity_type: "company", entity_name: "星环设计有限公司", contact_name: "张工", contact_phone: "13800000000", product_categories: ["手机壳"] },
      qualification_number: "91440300123456789X",
      manufacturing_profile: {
        status: "active",
        process: ["激光雕刻", "UV彩印"],
        materials: ["胡桃木", "TPU"],
        equipment: ["激光雕刻机"],
        limitations: ["单色雕刻"],
        quality_checks: ["外观检查"],
      },
    });
    merchantApiMocks.listStoreGovernanceHistory.mockResolvedValue({ items: [], next_cursor: null, has_more: false });

    render(
      <MemoryRouter initialEntries={["/manage/platform/stores?status=active&qualification=renewal_pending"]}>
        <PlatformStoreReviewPage onBack={vi.fn()} layout="console" />
      </MemoryRouter>,
    );

    await waitFor(() => {
      expect(merchantApiMocks.listStoreApplications).toHaveBeenCalledWith({
        status: "active",
        qualification: "renewal_pending",
        cursor: undefined,
        limit: 20,
      });
    });

    cleanup();

    render(
      <MemoryRouter initialEntries={["/manage/platform/stores?q=星环工坊"]}>
        <PlatformStoreReviewPage onBack={vi.fn()} layout="console" />
      </MemoryRouter>,
    );

    await waitFor(() => {
      expect(merchantApiMocks.listStoreApplications).toHaveBeenCalledWith({
        status: "active",
        cursor: undefined,
        limit: 20,
      });
    });
    expect(screen.getByLabelText("筛选已加载店铺")).toHaveValue("星环工坊");
    expect(await screen.findByRole("region", { name: "店铺制造能力库" })).toHaveTextContent("激光雕刻");
  });

  it("shows return address warning, store capability library, Chinese qualification label in read-only view, and clean input placeholder", () => {
    const baseStore = {
      id: "d1000000-0000-4000-8000-000000000088",
      name: "极简银饰",
      slug: "silver",
      store_type: "brand" as const,
      status: "active" as const,
      review_revision: "a".repeat(64),
      application: {
        entity_type: "company" as const,
        entity_name: "极简银饰有限公司",
        contact_name: "陈工",
        contact_phone: "13900000000",
        product_categories: ["首饰"],
      },
      return_address: null,
      qualification_type: "business_license",
      qualification_number: "91440300987654321X",
      qualification_expires_at: "2028-12-31T00:00:00.000Z",
      manufacturing_profile: {
        status: "active" as const,
        process: ["激光刻字"],
        materials: ["925 银"],
        equipment: ["激光打标机"],
        limitations: [],
        quality_checks: ["表面抛光"],
      },
    };

    // Read-only view: qualification_type mapped via managementLabel ("营业执照")
    const { container, rerender } = render(
      <StoreGovernanceDetailSections
        item={baseStore}
        loading={false}
        error=""
        busy={false}
        canReview={false}
        canGovern={false}
        reason=""
        qualificationType=""
        qualificationNumber=""
        qualificationExpiresAt=""
        qualificationReason=""
        onRetry={vi.fn()}
        onReasonChange={vi.fn()}
        onQualificationTypeChange={vi.fn()}
        onQualificationNumberChange={vi.fn()}
        onQualificationExpiresAtChange={vi.fn()}
        onQualificationReasonChange={vi.fn()}
        onReview={vi.fn()}
        onSaveQualification={vi.fn()}
      />,
    );
    expect(screen.getByText("未填写默认退货地址（可能影响售后退货履约）")).toBeInTheDocument();
    expect(screen.getByRole("region", { name: "店铺制造能力库" })).toHaveTextContent("925 银");
    expect(screen.getByText(/营业执照/)).toBeInTheDocument();
    expect(screen.queryByText("business_license")).toBeNull();
    expect(container.querySelector(".rounded-full")).toBeNull();

    // Editable view: no raw English "business_license" in placeholder
    rerender(
      <StoreGovernanceDetailSections
        item={baseStore}
        loading={false}
        error=""
        busy={false}
        canReview
        canGovern
        reason=""
        qualificationType="营业执照"
        qualificationNumber="91440300987654321X"
        qualificationExpiresAt="2028-12-31"
        qualificationReason=""
        onRetry={vi.fn()}
        onReasonChange={vi.fn()}
        onQualificationTypeChange={vi.fn()}
        onQualificationNumberChange={vi.fn()}
        onQualificationExpiresAtChange={vi.fn()}
        onQualificationReasonChange={vi.fn()}
        onReview={vi.fn()}
        onSaveQualification={vi.fn()}
      />,
    );
    const qualInput = screen.getByLabelText("资质类型") as HTMLInputElement;
    expect(qualInput.placeholder).not.toContain("business_license");
  });
});

describe("Track A4: Platform Category Manager manufacturing_requirements & clean UI", () => {
  it("normalizes, deduplicates, and updates category manufacturing_requirements in backend context and repository", async () => {
    const key = "e1000000-0000-4000-8000-000000000001";
    const created = normalizeCategoryCreate(
      {
        name: "定制首饰",
        reason: "新增首饰分类并配置默认工艺",
        idempotency_key: key,
        manufacturing_requirements: {
          allowed_processes: ["激光刻字", "镭射刻字", "激光雕刻", "手工雕刻"],
          allowed_materials: ["925 银", "925 银", "钛钢"],
          required_limitations: ["最多 10 字"],
          required_quality_checks: ["表面抛光"],
        },
      },
      key,
    );
    expect(created.manufacturingRequirements).toEqual({
      allowed_processes: ["激光刻字", "激光雕刻", "手工雕刻"],
      allowed_materials: ["925 银", "钛钢"],
      required_limitations: ["最多 10 字"],
      required_quality_checks: ["表面抛光"],
    });

    // Rejects >30 items
    expect(() =>
      normalizeCategoryCreate(
        {
          name: "超限分类",
          reason: "测试边界限制",
          idempotency_key: key,
          manufacturing_requirements: {
            allowed_materials: Array.from({ length: 31 }, (_, i) => `材料${i}`),
          },
        },
        key,
      ),
    ).toThrow(/最多填写 30 项/);

    // Allows updating ONLY manufacturing_requirements
    const updateKey = "e2000000-0000-4000-8000-000000000002";
    const updatedInput = normalizeCategoryUpdate(
      {
        expected_updated_at: "2026-12-30T00:00:00.000Z",
        reason: "补充品类默认兜底工艺",
        idempotency_key: updateKey,
        manufacturing_requirements: {
          allowed_processes: ["刺绣", "电脑刺绣", "热转印"],
          allowed_materials: ["纯棉"],
        },
      },
      updateKey,
    );
    expect(updatedInput.manufacturingRequirements?.allowed_processes).toEqual(["刺绣", "热转印"]);

    // Postgres repository projects manufacturing_requirements
    const fakeDb = {
      query: vi.fn(async () => ({
        rows: [{
          id: "ca000000-0000-4000-8000-000000000010",
          name: "定制首饰",
          slug: "jewelry",
          allows_products: true,
          status: "active",
          sort_order: 1,
          manufacturing_requirements: {
            allowed_processes: ["激光刻字", "镭射刻字"],
            allowed_materials: ["925 银"],
            required_limitations: [],
            required_quality_checks: [],
          },
          product_count: 2,
          live_product_count: 1,
          updated_at: "2026-12-30T00:00:00.000Z",
        }],
      })),
      run: vi.fn(),
    };
    const repo = createPostgresCategoryGovernanceRepository(fakeDb as never);
    const list = await repo.listCategories();
    expect(list[0]?.manufacturing_requirements).toEqual({
      allowed_processes: ["激光刻字"],
      allowed_materials: ["925 银"],
      required_limitations: [],
      required_quality_checks: [],
    });
  });

  it("edits category AI fallback crafts & materials via ChipField and hides internal system slug", async () => {
    const user = userEvent.setup();
    const category = {
      id: "ca000000-0000-4000-8000-000000000099",
      name: "定制手机壳",
      slug: "category-deadbeef",
      allows_products: true,
      status: "active" as const,
      sort_order: 1,
      manufacturing_requirements: {
        allowed_processes: ["UV彩印"],
        allowed_materials: ["亚克力"],
        required_limitations: ["避免高温"],
        required_quality_checks: ["边角无毛刺"],
      },
      product_count: 0,
      live_product_count: 0,
      updated_at: "2026-12-30T00:00:00.000Z",
    };
    categoryApiMocks.listManagedCategories.mockResolvedValue([category]);
    categoryApiMocks.updateManagedCategory.mockResolvedValue({
      ...category,
      manufacturing_requirements: {
        ...category.manufacturing_requirements,
        allowed_processes: ["UV彩印", "激光雕刻"],
      },
    });

    const { container } = render(<PlatformCategoryManager canManage />);
    expect(await screen.findByText("定制手机壳")).toBeInTheDocument();
    expect(screen.getByText(/AI 兜底工艺：UV彩印/)).toBeInTheDocument();
    expect(container.querySelector(".rounded-full")).toBeNull();

    await user.click(screen.getByRole("button", { name: "编辑" }));
    const panel = screen.getByRole("complementary", { name: "分类详情" });
    expect(within(panel).queryByText(/系统标识/)).toBeNull();
    expect(within(panel).queryByText("category-deadbeef")).toBeNull();
    expect(within(panel).getByRole("button", { name: "查看品类默认 AI 兜底能力说明" })).toBeInTheDocument();

    await user.click(within(panel).getByRole("button", { name: "添加默认支持工艺：激光雕刻" }));
    fireEvent.change(within(panel).getByRole("textbox", { name: /操作说明/u }), {
      target: { value: "补充手机壳默认激光雕刻兜底工艺" },
    });
    await user.click(within(panel).getByRole("button", { name: "保存修改" }));

    expect(categoryApiMocks.updateManagedCategory).toHaveBeenCalledWith(
      category,
      {
        manufacturing_requirements: {
          allowed_processes: ["UV彩印", "激光雕刻"],
          allowed_materials: ["亚克力"],
          required_limitations: ["避免高温"],
          required_quality_checks: ["边角无毛刺"],
        },
        reason: "补充手机壳默认激光雕刻兜底工艺",
      },
      expect.any(String),
    );
  });
});
