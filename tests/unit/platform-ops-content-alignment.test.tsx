import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter, useNavigate } from "react-router";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  apiRequest: vi.fn(),
  getPlatformOverview: vi.fn(),
  getPlatformAccess: vi.fn(),
  listPlatformRoles: vi.fn(),
  getPolicySummary: vi.fn(),
  listPolicies: vi.fn(),
  listAuditEvents: vi.fn(),
  listTakeoverPlans: vi.fn(),
  changePlatformRole: vi.fn(),
  changeTakeoverPlan: vi.fn(),
  createPolicyRule: vi.fn(),
  transitionPolicy: vi.fn(),
  listContentSafetyCases: vi.fn(),
  listContentSafetyEvents: vi.fn(),
  moderateContentSafetyCase: vi.fn(),
  listRealNameVerifications: vi.fn(),
  reviewRealNameVerification: vi.fn(),
  listCreatorCertifications: vi.fn(),
  reviewCreatorCertification: vi.fn(),
  getAdminUserTrust: vi.fn(),
  updateAdminUserRiskControls: vi.fn(),
}));

vi.mock("../../src/app/services/httpClient", () => ({
  apiRequest: mocks.apiRequest,
  apiRequestWithMetadata: async (path: string, init?: RequestInit) => ({ data: await mocks.apiRequest(path, init) }),
  apiBlobRequest: vi.fn(),
}));
vi.mock("../../src/app/features/admin/api", () => ({
  getPlatformOverview: mocks.getPlatformOverview,
  getPlatformAccess: mocks.getPlatformAccess,
  listPlatformRoles: mocks.listPlatformRoles,
  getPolicySummary: mocks.getPolicySummary,
  listPolicies: mocks.listPolicies,
  listAuditEvents: mocks.listAuditEvents,
  listTakeoverPlans: mocks.listTakeoverPlans,
  changePlatformRole: mocks.changePlatformRole,
  changeTakeoverPlan: mocks.changeTakeoverPlan,
  createPolicyRule: mocks.createPolicyRule,
  transitionPolicy: mocks.transitionPolicy,
}));
vi.mock("../../src/app/features/admin/OperationsObservabilityPanel", () => ({ OperationsObservabilityPanel: () => null }));
vi.mock("../../src/app/features/admin/RefundReviewPanel", () => ({ RefundReviewPanel: ({ provider }: { provider: string }) => <div>refund-panel:{provider}</div> }));
vi.mock("../../src/app/features/admin/WechatpayRefundPanel", () => ({ WechatpayRefundPanel: ({ provider }: { provider: string }) => <div>wechat-refund-panel:{provider}</div> }));
vi.mock("../../src/app/features/admin/PrivateRecoveryPanel", () => ({ PrivateRecoveryPanel: () => <div>private-recovery</div> }));
vi.mock("../../src/app/features/content/api", () => ({
  listContentSafetyCases: mocks.listContentSafetyCases,
  listContentSafetyEvents: mocks.listContentSafetyEvents,
  moderateContentSafetyCase: mocks.moderateContentSafetyCase,
}));
vi.mock("../../src/app/features/management/trustApi", () => ({
  listRealNameVerifications: mocks.listRealNameVerifications,
  reviewRealNameVerification: mocks.reviewRealNameVerification,
  listCreatorCertifications: mocks.listCreatorCertifications,
  reviewCreatorCertification: mocks.reviewCreatorCertification,
  getAdminUserTrust: mocks.getAdminUserTrust,
  updateAdminUserRiskControls: mocks.updateAdminUserRiskControls,
}));

import { createPostgresPlatformSupervisionRepository } from "../../server/storage/postgres/platform-supervision-repository.ts";
import { readPublicContentEntity } from "../../server/storage/postgres/public-content-entity-repository.ts";
import { createContentCommunityService } from "../../server/orchestration/content-community-service.ts";
import { createPostgresCrowdfundingRepository } from "../../server/storage/postgres/crowdfunding-repository.ts";
import { createCrowdfundingService } from "../../server/orchestration/crowdfunding-service.ts";
import { DEFAULT_COMMUNITY_SETTINGS } from "../../server/context/community-settings.ts";

import { PublicationReview } from "../../src/app/features/management/PublicationReview";
import { PublicationMedia } from "../../src/app/features/management/PublicationMedia";
import { ContentSafetyPanel } from "../../src/app/features/content/ContentSafetyPanel";
import { OrderReviewModerationTab } from "../../src/app/features/content/OrderReviewModerationTab";
import { CommunitySettingsPage, PlatformCrowdfundingReview } from "../../src/app/features/crowdfunding/PlatformCrowdfundingPages";
import { ManagementOverview } from "../../src/app/features/management/ManagementOverview";
import { UserManagement } from "../../src/app/features/management/UserManagement";
import { RealNameReviewQueue } from "../../src/app/features/management/UserTrustWorkspace";
import { PlatformFinance } from "../../src/app/features/management/PlatformFinance";
import { AiTaskList } from "../../src/app/features/management/AiTaskList";
import { AiManualTasks } from "../../src/app/features/management/AiManualTasks";
import { PlatformAdminCenterPage } from "../../src/app/features/admin/PlatformAdminCenterPage";

const UUID_1 = "11111111-1111-4111-8111-111111111111";
const UUID_2 = "22222222-2222-4222-8222-222222222222";
const UUID_3 = "33333333-3333-4333-8333-333333333333";

function NavTrigger({ to, label }: { to: string; label: string }) {
  const navigate = useNavigate();
  return <button type="button" onClick={() => navigate(to)}>{label}</button>;
}

beforeEach(() => {
  vi.clearAllMocks();
  mocks.apiRequest.mockResolvedValue({ items: [], next_cursor: null, has_more: false });
  mocks.listContentSafetyCases.mockResolvedValue({ items: [], next_cursor: null, has_more: false });
  mocks.listContentSafetyEvents.mockResolvedValue({ items: [], next_cursor: null, has_more: false });
  mocks.listRealNameVerifications.mockResolvedValue([]);
  mocks.listCreatorCertifications.mockResolvedValue([]);
  mocks.getPlatformAccess.mockResolvedValue({ actor_id: UUID_1, roles: ["super_admin"], permissions: ["*"], source: "postgres", aal: "aal2" });
  mocks.getPlatformOverview.mockResolvedValue({ checked_at: "2026-12-31T00:00:00.000Z", queues: { stores: 1, store_renewals: 2, products: 3, after_sales: 4 } });
  mocks.listPlatformRoles.mockResolvedValue({ items: [] });
  mocks.getPolicySummary.mockResolvedValue({ summary: {} });
  mocks.listPolicies.mockResolvedValue({ items: [] });
  mocks.listAuditEvents.mockResolvedValue({ items: [] });
  mocks.listTakeoverPlans.mockResolvedValue({ items: [] });
});

afterEach(() => {
  cleanup();
  window.history.replaceState({}, "", "/");
});

describe("Track C · 1. Publication Review alignment & upgraded media preview", () => {
  it("queries both withdrawn and deleted statuses for withdrawn tab and projects review metadata", async () => {
    const queries: { sql: string; params?: readonly unknown[] }[] = [];
    const fakeDb = {
      query: vi.fn(async (sql: string, params?: readonly unknown[]) => {
        queries.push({ sql, params });
        return { rows: [] };
      }),
      run: vi.fn(),
    };
    const repo = createPostgresPlatformSupervisionRepository(fakeDb as never);
    await repo.publications({ status: "withdrawn", query: "", cursor: null, limit: 30 });
    expect(queries[0]?.sql).toContain("publication_status in ('withdrawn','deleted')");
    expect(queries[0]?.sql).toContain("publication_review_note");
    expect(queries[0]?.sql).toContain("content_kind");
    expect(queries[0]?.sql).toContain("related_product_ids");
    expect(queries[0]?.sql).toContain("publication_reviewed_at");

    await repo.publications({ status: "appeals", query: "", cursor: null, limit: 30 });
    expect(queries[1]?.sql).toContain("publication_review_note");
    expect(queries[1]?.sql).toContain("related_product_ids");
  });

  it("renders deleted as 已撤回, shows prior rejection reason and linked products, and upgrades media preview", async () => {
    mocks.apiRequest.mockResolvedValueOnce({
      items: [
        {
          id: UUID_1,
          user_id: UUID_2,
          author_name: "林创作者",
          public_title: "丝绸方巾作品",
          public_body: "原创插画设计稿",
          cover_asset_ref: "/api/content-assets/cover.webp",
          video_asset_ref: "/api/content-assets/demo.mov",
          publication_status: "deleted",
          moderation_status: "active",
          publication_version: 2,
          publication_policy_decision: "review",
          publication_review_note: "封面含有站外二维码",
          publication_reviewed_at: "2026-12-30T10:00:00.000Z",
          content_kind: "video",
          related_product_ids: [UUID_3],
          appeal_id: "ap-1",
          appeal_reason: "已重新裁切封面二维码",
          appeal_created_at: "2026-12-31T01:00:00.000Z",
          updated_at: "2026-12-31T01:00:00.000Z",
        },
      ],
      has_more: false,
      next_cursor: null,
    });

    render(
      <MemoryRouter>
        <PublicationReview canModerate canConfigure={false} />
      </MemoryRouter>,
    );

    expect(await screen.findByText("丝绸方巾作品")).toBeInTheDocument();
    expect(screen.getAllByText("已撤回").length).toBeGreaterThanOrEqual(2);
    expect(screen.getByText(/原驳回原因：/)).toBeInTheDocument();
    expect(screen.getByText(/封面含有站外二维码/)).toBeInTheDocument();
    expect(screen.getByText(/关联商品（1 件）/)).toBeInTheDocument();
    expect(screen.getByText(UUID_3.slice(0, 8))).toBeInTheDocument();

    const video = screen.getByLabelText("作品提交的审核视频") as HTMLVideoElement;
    expect(video.hasAttribute("playsinline")).toBe(true);
    expect(video.getAttribute("poster")).toContain("/api/content-assets/cover.webp");

    // Image click-to-zoom lightbox + Escape close
    fireEvent.click(screen.getByRole("button", { name: "点击放大查看审核封面" }));
    expect(screen.getByRole("dialog", { name: "作品封面大图预览" })).toBeInTheDocument();
    fireEvent.keyDown(window, { key: "Escape" });
    expect(screen.queryByRole("dialog", { name: "作品封面大图预览" })).not.toBeInTheDocument();

    // Video decode error fallback exposes direct link
    fireEvent.error(video);
    expect(screen.getByRole("link", { name: /新窗口打开 \/ 下载核验视频/ })).toHaveAttribute(
      "href",
      expect.stringContaining("/api/content-assets/demo.mov"),
    );
  });

  it("blocks unsafe protocol-relative URLs in PublicationMedia", () => {
    render(<PublicationMedia reference="//evil.example/video.mp4" kind="video" />);
    expect(screen.getByRole("status")).toHaveTextContent(/无法直接解码此视频|勿仅凭文字通过审核/);
    expect(screen.queryByRole("link")).toBeNull();
  });
});

describe("Track C · 2. Content Safety categories, Chinese timeline, reactive tab & order link", () => {
  it("renders all 5 added APP report categories and Chinese timeline labels, and reacts to router ?tab= changes", async () => {
    const cases = [
      { key: "nudity", label: "色情低俗" },
      { key: "harassment", label: "骚扰辱骂" },
      { key: "hate", label: "仇恨歧视" },
      { key: "violence", label: "暴力血腥" },
      { key: "fraud", label: "虚假欺诈" },
    ].map((entry, idx) => ({
      id: `a2000000-0000-4000-8000-00000000000${idx + 1}`,
      resource_type: "creation" as const,
      resource_id: `a8000000-0000-4000-8000-00000000000${idx + 1}`,
      category: entry.key,
      details: `${entry.label}测试说明`,
      status: "pending" as const,
      moderation_status: "active" as const,
      owner_id: UUID_1,
      content_title: `案件-${entry.label}`,
      content_body: "正文",
      resolution: null,
      pending_appeal_id: null,
      pending_appeal_reason: null,
      pending_appeal_created_at: null,
      created_at: "2026-12-31T00:00:00.000Z",
      updated_at: "2026-12-31T00:00:00.000Z",
      resolved_at: null,
    }));
    mocks.listContentSafetyCases.mockResolvedValue({ items: cases, next_cursor: null, has_more: false });
    mocks.listContentSafetyEvents.mockResolvedValue({
      items: [
        {
          id: "ev-1",
          resource_type: "creation",
          resource_id: cases[0]!.resource_id,
          actor_role: "platform",
          action: "start_review",
          from_status: "active",
          to_status: "reviewing",
          reason: "nudity",
          report_id: cases[0]!.id,
          appeal_id: null,
          created_at: "2026-12-31T01:00:00.000Z",
        },
      ],
      next_cursor: null,
      has_more: false,
    });

    render(
      <MemoryRouter initialEntries={["/manage/platform/content"]}>
        <NavTrigger to="/manage/platform/content?tab=reviews" label="跳转到评价审核" />
        <ContentSafetyPanel canModerate />
      </MemoryRouter>,
    );

    for (const label of ["色情低俗", "骚扰辱骂", "仇恨歧视", "暴力血腥", "虚假欺诈"]) {
      expect(await screen.findByText(`作品 · ${label}`)).toBeInTheDocument();
    }

    fireEvent.click(screen.getByRole("button", { name: /案件-色情低俗/ }));
    expect(await screen.findByText("正常展示 → 复核中 · 平台审核")).toBeInTheDocument();
    expect(screen.queryByText("active → reviewing · platform")).toBeNull();

    // Reactive URL sync switches to buyer reviews tab when navigating to ?tab=reviews
    fireEvent.click(screen.getByRole("button", { name: "跳转到评价审核" }));
    expect(await screen.findByRole("tab", { name: "买家商品评价审核" })).toHaveAttribute("aria-selected", "true");
  });

  it("adds a clickable order cross-link in OrderReviewModerationTab", async () => {
    mocks.apiRequest.mockResolvedValueOnce({
      items: [
        {
          id: "rev-1",
          order_id: UUID_1,
          order_no: "OD202612310088",
          order_item_id: UUID_2,
          product_id: UUID_3,
          product_name: "定制真丝围巾",
          product_image: null,
          variant_name: "墨绿",
          reviewer_name: "买家甲",
          rating: 5,
          body: "质感非常好",
          status: "pending_review",
          moderation_note: null,
          published_at: "2026-12-31T00:00:00.000Z",
          user_id: UUID_1,
          created_at: "2026-12-31T00:00:00.000Z",
          moderated_at: null,
        },
      ],
      has_more: false,
      next_cursor: null,
    });

    render(
      <MemoryRouter>
        <OrderReviewModerationTab canModerate />
      </MemoryRouter>,
    );

    const orderLink = await screen.findByRole("link", { name: /OD202612310088/ });
    expect(orderLink).toHaveAttribute("href", "/manage/platform/orders?q=OD202612310088");
  });
});

describe("Track C · 3. Creator Badge alignment & Crowdfunding platform visibility/takedown", () => {
  it("preserves approved manual 认证创作者 badge even when auto creatorQualified is false, and uses 具象创作者 fallback", async () => {
    const fakeDb = {
      query: vi.fn(async (sql: string) => {
        if (sql.includes("from identity cross join follow_target")) {
          return {
            rows: [
              {
                profile: {
                  type: "creator",
                  id: UUID_1,
                  title: "IDO 创作者",
                  subtitle: "",
                  image_url: null,
                  badge: "创作者",
                  creator_id: UUID_1,
                  store_id: null,
                  counts: { works: 1, products: 0, followers: 0 },
                  viewer: { following: false },
                },
                items: [],
              },
            ],
          };
        }
        if (sql.includes("public_creator_badge(uuid)")) return { rows: [{ ok: false }] };
        if (sql.includes("to_regclass('public.creator_certifications')")) return { rows: [{ ok: true }] };
        if (sql.includes("from public.creator_certifications")) return { rows: [{ certified: true }] };
        return { rows: [] };
      }),
      run: vi.fn(),
    };

    const page = await readPublicContentEntity(fakeDb as never, null, "creator", UUID_1, {
      tab: "content",
      limit: 20,
      cursor: null,
      sort: "newest",
      q: null,
      offset: 0,
    });
    expect(page?.profile.badge).toBe("认证创作者");
    expect(page?.profile.title).toBe("具象创作者");

    // Service must NOT strip 认证创作者 even when creatorQualified returns false
    const community = { creatorQualified: vi.fn(async () => false) };
    const service = createContentCommunityService({ getPublicEntity: vi.fn(async () => page) } as never, undefined, undefined, community);
    const result = await service.getPublicEntity(null, "creator", UUID_1, {});
    expect(result.profile.badge).toBe("认证创作者");
    expect(community.creatorQualified).not.toHaveBeenCalled();

    // Non-certified author with default "创作者" falls back to creatorQualified check
    const uncertifiedPage = { ...page!, profile: { ...page!.profile, badge: "创作者" } };
    const service2 = createContentCommunityService({ getPublicEntity: vi.fn(async () => uncertifiedPage) } as never, undefined, undefined, community);
    const stripped = await service2.getPublicEntity(null, "creator", UUID_1, {});
    expect(stripped.profile.badge).toBe("");
    expect(community.creatorQualified).toHaveBeenCalledWith(UUID_1);
  });

  it("supports admin crowdfunding ?status=live|ended|all filtering and platform takedown governance", async () => {
    const queries: string[] = [];
    const fakeTx = {
      query: vi.fn(async (sql: string) => {
        queries.push(sql);
        if (sql.includes("from public.crowdfunding_campaigns where id=$1 for update")) {
          return { rows: [{ id: UUID_1, status: "live", version: 5 }] };
        }
        if (sql.includes("jsonb_build_object('id',campaign.id")) {
          return { rows: [{ item: { id: UUID_1, status: "cancelled", version: 6, review_note: "核实存在侵权图片" } }] };
        }
        return { rows: [] };
      }),
    };
    const fakeDb = {
      query: vi.fn(async (sql: string) => {
        queries.push(sql);
        return { rows: [] };
      }),
      run: vi.fn(async <T,>(fn: (tx: typeof fakeTx) => Promise<T>) => fn(fakeTx)),
    };

    const repo = createPostgresCrowdfundingRepository(fakeDb as never);
    await repo.listReviewQueue("live");
    expect(queries.at(-1)).toContain("campaign.status in ('live','succeeded')");
    await repo.listReviewQueue("ended");
    expect(queries.at(-1)).toContain("campaign.status in ('priced','failed','cancelled','rejected')");

    const authorize = vi.fn(async () => undefined);
    const service = createCrowdfundingService(
      {
        ...repo,
        readSettings: vi.fn(async () => ({ settings: DEFAULT_COMMUNITY_SETTINGS, version: 1, updated_at: null })),
      } as never,
      vi.fn(async () => undefined),
      { authorize } as never,
    );
    const principal = { accountId: UUID_2, role: "admin" } as never;
    const cancelled = await service.cancel(principal, UUID_1, { reason: "核实存在侵权图片", expected_version: 5 });
    expect(authorize).toHaveBeenCalledWith(principal, "platform.market.manage");
    expect(cancelled).toMatchObject({ id: UUID_1, status: "cancelled", version: 6 });
    expect(queries.some(q => q.includes("insert into public.crowdfunding_events"))).toBe(true);
  });

  it("renders status filter tabs, progress bar, pricing_deadline warning, store link, deduplicated images, and takedown flow", async () => {
    const liveCampaign = {
      id: UUID_1,
      status: "succeeded",
      version: 4,
      title: "手工羊毛大衣众筹",
      description: "限量百件手工缝制",
      category: "外套",
      cover_url: "https://cdn.example.test/cover.webp",
      image_urls: ["https://cdn.example.test/cover.webp", "https://cdn.example.test/detail.webp"],
      target_quantity: 100,
      reserved_quantity: 120,
      price_min: 1200,
      price_max: 1500,
      currency: "CNY",
      duration_days: 14,
      ship_days: 30,
      per_user_limit: 2,
      options: [],
      starts_at: "2026-12-01T00:00:00.000Z",
      ends_at: "2026-12-15T00:00:00.000Z",
      pricing_deadline: "2026-12-22T00:00:00.000Z",
      final_price: null,
      product_id: null,
      priority_until: null,
      review_note: null,
      created_at: "2026-11-30T00:00:00.000Z",
      updated_at: "2026-12-15T00:00:00.000Z",
      store: { id: UUID_2, name: "山谷织造", logo_url: null },
      selection_counts: [],
    };
    mocks.apiRequest.mockImplementation(async (path: string, init?: RequestInit) => {
      if (init?.method === "POST" && path.endsWith("/cancel")) return { ...liveCampaign, status: "cancelled", version: 5 };
      if (path.includes("status=live")) return { items: [liveCampaign] };
      return { items: [] };
    });

    render(
      <MemoryRouter>
        <PlatformCrowdfundingReview canReview />
      </MemoryRouter>,
    );

    await screen.findByText("没有待审核的众筹。");
    fireEvent.click(screen.getByRole("button", { name: "进行中" }));
    expect(await screen.findByRole("heading", { name: "手工羊毛大衣众筹" })).toBeInTheDocument();
    expect(screen.getByText("120 / 100 件（100%）")).toBeInTheDocument();
    expect(screen.getByText(/待店铺定价提醒/)).toBeInTheDocument();
    expect(screen.getByRole("link", { name: /山谷织造/ })).toHaveAttribute("href", `/manage/platform/stores?q=${encodeURIComponent("山谷织造")}`);
    // Gallery deduplicates cover_url when repeated in image_urls (only 2 thumbnails rendered)
    expect(screen.getAllByRole("button", { name: /查看大图/ })).toHaveLength(2);
    fireEvent.click(screen.getByRole("button", { name: "查看大图 1" }));
    expect(screen.getByRole("dialog", { name: "图片大图预览" })).toBeInTheDocument();
    fireEvent.keyDown(window, { key: "Escape" });
    expect(screen.queryByRole("dialog", { name: "图片大图预览" })).not.toBeInTheDocument();

    fireEvent.change(screen.getByLabelText(/违规下架原因/), { target: { value: "核实存在侵权素材" } });
    fireEvent.click(screen.getByRole("button", { name: "下架并终止众筹" }));
    await waitFor(() =>
      expect(mocks.apiRequest).toHaveBeenCalledWith(
        `/api/admin/crowdfunding/${UUID_1}/cancel`,
        expect.objectContaining({ method: "POST" }),
      ),
    );
  });

  it("links CommunitySettingsPage to manual Creator Certification queue with InfoTip", async () => {
    mocks.apiRequest.mockResolvedValueOnce({ settings: DEFAULT_COMMUNITY_SETTINGS, version: 1, updated_at: null });
    render(
      <MemoryRouter>
        <CommunitySettingsPage canManage={false} />
      </MemoryRouter>,
    );
    const link = await screen.findByRole("link", { name: /前往创作者人工认证审核/ });
    expect(link).toHaveAttribute("href", "/manage/platform/users?tab=creator");
    expect(screen.getByRole("button", { name: /查看创作者标识与人工认证关系说明/ })).toBeInTheDocument();
  });
});

describe("Track C · 4. Dashboard deep-links, reactive URL sync, cross-links & copy cleanup", () => {
  it("sets management.html title to 具象管理后台", () => {
    const html = readFileSync(resolve(process.cwd(), "management.html"), "utf8");
    expect(html).toContain("<title>具象管理后台</title>");
  });

  it("routes overview deep-links for renewals, platform after-sales, and clickable AI failures", async () => {
    mocks.getPlatformOverview.mockResolvedValueOnce({
      checked_at: "2026-12-31T00:00:00.000Z",
      queues: { stores: 1, store_renewals: 2, products: 0, after_sales: 3 },
      today: { orders: 5, sales: 800, new_users: 2, ai_generations: 20, ai_failures: 4 },
    });

    render(
      <MemoryRouter>
        <ManagementOverview scope="platform" base="/manage/platform" />
      </MemoryRouter>,
    );

    expect((await screen.findByText("待审资质续期")).closest("a")).toHaveAttribute(
      "href",
      "/manage/platform/stores?status=active&qualification=renewal_pending",
    );
    expect(screen.getByText("待平台介入售后").closest("a")).toHaveAttribute(
      "href",
      "/manage/platform/after-sales?bucket=pending",
    );
    expect(screen.getByText("新上架及在售变更复审商品")).toBeInTheDocument();
    expect(screen.queryByText(/规则 2/)).toBeNull();
    expect(screen.getByRole("link", { name: "失败 4" })).toHaveAttribute("href", "/manage/platform/ai-tasks");
  });

  it("syncs UserManagement ?tab= and ?q= reactively via React Router", async () => {
    render(
      <MemoryRouter initialEntries={["/manage/platform/users?q=11111111"]}>
        <NavTrigger to="/manage/platform/users?tab=creator" label="切换到创作者认证" />
        <UserManagement canManage canQuota canReadTrust canReviewTrust />
      </MemoryRouter>,
    );

    await waitFor(() => expect(mocks.apiRequest).toHaveBeenCalledWith("/api/admin/users?query=11111111&limit=30"));
    fireEvent.click(screen.getByRole("button", { name: "切换到创作者认证" }));
    expect(await screen.findByRole("tab", { name: "创作者认证审核" })).toHaveAttribute("aria-selected", "true");
  });

  it("fixes stale real-name approval toast to mention 每日免费 AI 额度自动升级", async () => {
    mocks.listRealNameVerifications.mockResolvedValue([
      {
        id: UUID_1,
        user_id: UUID_2,
        display_name: "实名用户A",
        status: "pending",
        masked_real_name: "王*",
        masked_id_number: "4403**********0011",
        front_file_id: UUID_3,
        back_file_id: UUID_3,
        provider: "manual_review",
        submitted_at: "2026-12-31T00:00:00.000Z",
        reviewed_at: null,
        reject_reason: null,
        version: 1,
      },
    ]);
    mocks.reviewRealNameVerification.mockResolvedValue({});

    render(<RealNameReviewQueue canManage />);
    fireEvent.click(await screen.findByRole("button", { name: /通过（升级 L2）/ }));
    fireEvent.click(screen.getByRole("button", { name: /确认核验通过并升级 L2/ }));
    expect(await screen.findByRole("status")).toHaveTextContent("每日免费 AI 额度自动升级");
    expect(screen.getByRole("status").textContent).not.toContain("月度免费 AI 额度");
  });

  it("syncs PlatformFinance ?tab= reactively via React Router", async () => {
    render(
      <MemoryRouter initialEntries={["/manage/platform/finance"]}>
        <NavTrigger to="/manage/platform/finance?tab=wechatpay-refunds" label="跳转微信退款" />
        <PlatformFinance canManage={false} permissions={["platform.finance.read"]} />
      </MemoryRouter>,
    );

    expect(screen.getByRole("button", { name: "结算批次" })).toHaveAttribute("aria-pressed", "true");
    fireEvent.click(screen.getByRole("button", { name: "跳转微信退款" }));
    expect(await screen.findByText("wechat-refund-panel:wechatpay")).toBeInTheDocument();
  });

  it("links AiTaskList user and manual task with generation id, and translates AiManualTasks generation status to Chinese", async () => {
    mocks.apiRequest.mockResolvedValueOnce({
      items: [
        {
          generationId: "gen-abc-123",
          userRef: UUID_1,
          userName: "设计师小李",
          subjectTitle: "水墨卫衣创作",
          kind: "product",
          status: "failed",
          createdAt: "2026-12-31T00:00:00.000Z",
          updatedAt: "2026-12-31T00:05:00.000Z",
          resultAvailable: false,
          errorCode: "AI_PROVIDER_FAILED",
          billing: { estimatedCredits: 5, priceVersion: "v1" },
        },
      ],
      has_more: false,
      next_cursor: null,
    });

    render(
      <MemoryRouter>
        <AiTaskList />
      </MemoryRouter>,
    );

    expect(await screen.findByText("水墨卫衣创作")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: /设计师小李/ })).toHaveAttribute("href", "/manage/platform/users?q=11111111");
    expect(screen.getByRole("link", { name: "去人工处理" })).toHaveAttribute("href", "/manage/platform/ai-tasks?generation=gen-abc-123");

    cleanup();

    const manualTask = {
      id: "task-1",
      title: "生成失败复核工单",
      taskType: "generation_failed",
      status: "open",
      priority: "high",
      version: 1,
      userRef: UUID_1,
      reason: "AI 服务异常",
      assignedTo: null,
      generationId: "gen-abc-123",
      generation: { generationId: "gen-abc-123", status: "failed", attemptCount: 2, retryable: true },
    };
    mocks.apiRequest.mockImplementation(async (path: string) =>
      path.endsWith("/tasks/task-1") ? manualTask : { items: path.includes("/events") ? [] : [manualTask], next_cursor: null },
    );

    render(
      <MemoryRouter initialEntries={["/manage/platform/ai-tasks?generation=gen-abc-123"]}>
        <AiManualTasks canManage />
      </MemoryRouter>,
    );

    expect(await screen.findByText(/正在筛选关联生成任务/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "生成失败复核工单" }));
    expect(await screen.findByRole("link", { name: new RegExp(UUID_1) })).toHaveAttribute("href", "/manage/platform/users?q=11111111");
    expect(screen.getByRole("link", { name: /gen-abc-123/ })).toHaveAttribute("href", "/manage/platform/ai?generation=gen-abc-123");
    expect(screen.getByText(/（失败 · 第 2 次）/)).toBeInTheDocument();
  });

  it("uses Chinese audit reasons, translates audit/takeover labels, and syncs ?tab= in PlatformAdminCenterPage", async () => {
    mocks.listAuditEvents.mockResolvedValue({
      items: [
        {
          id: "aud-1",
          action: "admin_role.assign",
          permission: "platform.roles.manage",
          resource_type: "platform_role",
          resource_id: UUID_2,
          reason: "通过平台治理台分配岗位角色",
          created_at: "2026-12-31T00:00:00.000Z",
        },
      ],
    });
    mocks.changePlatformRole.mockResolvedValue({});

    render(
      <MemoryRouter initialEntries={["/manage/platform/governance"]}>
        <NavTrigger to="/manage/platform/governance?tab=audit" label="跳转到操作审计" />
        <PlatformAdminCenterPage onBack={vi.fn()} layout="console" />
      </MemoryRouter>,
    );

    expect((await screen.findByText("待审资质续期")).closest("a")).toHaveAttribute(
      "href",
      "/manage/platform/stores?status=active&qualification=renewal_pending",
    );

    fireEvent.click(screen.getByRole("button", { name: "角色" }));
    fireEvent.change(screen.getByPlaceholderText("目标平台管理账号编号"), { target: { value: UUID_2 } });
    fireEvent.click(screen.getByRole("button", { name: "分配角色" }));
    await waitFor(() =>
      expect(mocks.changePlatformRole).toHaveBeenCalledWith(
        expect.objectContaining({ reason: "通过平台治理台分配岗位角色" }),
      ),
    );

    fireEvent.click(screen.getByRole("button", { name: "跳转到操作审计" }));
    expect(await screen.findByText("分配平台角色")).toBeInTheDocument();
    expect(screen.getByText("平台角色")).toBeInTheDocument();
    expect(screen.getByText(UUID_2)).toBeInTheDocument();
  });
});
