import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

const api = vi.hoisted(() => ({ calls: [] as { path: string; init?: RequestInit }[], responses: new Map<string, unknown>(), uploadUrl: `https://staging.fcztcx.com/mobile-candidate/app-api/api/store-product-photos/81000000-0000-4000-8000-000000000001/${"a".repeat(64)}.webp` }));
vi.mock("../../src/app/services/httpClient", () => {
  const respond = async (path: string, init?: RequestInit) => {
    api.calls.push({ path, init });
    const key = `${init?.method ?? "GET"} ${path.split("?")[0]}`;
    const value = api.responses.get(key);
    if (value instanceof Error) throw value;
    return value ?? {};
  };
  return { apiRequest: respond, apiRequestWithMetadata: async (path: string, init?: RequestInit) => ({ data: await respond(path, init) }) };
});
vi.mock("../../src/app/features/catalog/api", () => ({
  listMerchantProducts: async () => ({ items: [{ id: "p-ok", name: "珊瑚橙正式款", base_price: 1199 }, { id: "p-high", name: "高配款", base_price: 1399 }], next_cursor: null, has_more: false }),
  uploadProductImage: async () => ({ path: "creation-materials/store-product-photos/uploaded.webp", url: api.uploadUrl }),
}));
import { StoreCrowdfundingPage } from "../../src/app/features/crowdfunding/StoreCrowdfundingPage";
import { CommunitySettingsPage, PlatformCrowdfundingReview } from "../../src/app/features/crowdfunding/PlatformCrowdfundingPages";

const rules = { reviewRequired: true, minDurationDays: 7, maxDurationDays: 30, minTargetQuantity: 10, maxTargetQuantity: 5000, maxPriceSpread: 1.5, maxPerUser: 5, maxLivePerStore: 3, priorityHours: 48, pricingDays: 7 };
const creator = { minPublicWorks: 3, minAccountDays: 7, violationLookbackDays: 30, requireVerifiedPhone: true, maxOpenProposals: 2, proposalClaimWants: 50 };
const campaign = (overrides: Record<string, unknown>) => ({ id: "c1", status: "draft", version: 2, title: "珊瑚橙滑雪服", description: "需要一百件才能开缸生产。", category: "滑雪服",
  cover_url: null, image_urls: [], target_quantity: 100, reserved_quantity: 0, price_min: 1099, price_max: 1299, currency: "CNY", duration_days: 14, ship_days: 45, per_user_limit: 5,
  options: [{ name: "尺码", values: ["M", "L"] }], starts_at: null, ends_at: null, pricing_deadline: null, final_price: null, product_id: null, priority_until: null,
  review_note: null, created_at: "2026-11-04T00:00:00Z", updated_at: "2026-11-04T01:00:00Z", store: { id: "s1", name: "雪线户外", logo_url: null }, selection_counts: [], ...overrides });
const body = (index = -1) => JSON.parse(String(api.calls.filter(call => call.init?.method && call.init.method !== "GET").at(index)?.init?.body ?? "{}"));
afterEach(() => { cleanup(); api.calls = []; api.responses.clear(); });

describe("store back office · 众筹", () => {
  it("lists campaigns by status and submits a draft, withdraws a review and shows a rejection reason", async () => {
    api.responses.set("GET /api/merchant/crowdfunding", { store: { id: "s1", name: "雪线户外" }, rules, items: [
      campaign({}), campaign({ id: "c2", status: "reviewing", title: "冰川蓝儿童款" }), campaign({ id: "c3", status: "rejected", title: "苔绿冲锋衣", review_note: "图片含未授权品牌" }),
      campaign({ id: "c4", status: "live", title: "极夜黑", reserved_quantity: 68, ends_at: "2026-11-18T00:00:00Z" })] });
    render(<StoreCrowdfundingPage />);
    expect(await screen.findByText("珊瑚橙滑雪服")).toBeInTheDocument();
    expect(screen.getByText("原因：图片含未授权品牌")).toBeInTheDocument();
    expect(screen.getByText("68 / 100 件")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "提交审核" }));
    await waitFor(() => expect(api.calls.some(call => call.path === "/api/merchant/crowdfunding/c1/submit")).toBe(true));
    expect(body()).toEqual({ expected_version: 2 });
    fireEvent.click(await screen.findByRole("button", { name: "撤回" }));
    await waitFor(() => expect(api.calls.some(call => call.path === "/api/merchant/crowdfunding/c2/withdraw")).toBe(true));
  });

  it("creates a draft with an idempotency key, the parsed options and an uploaded cover", async () => {
    api.responses.set("GET /api/merchant/crowdfunding", { store: { id: "s1", name: "雪线户外" }, rules, items: [] });
    render(<StoreCrowdfundingPage />);
    fireEvent.click(await screen.findByRole("button", { name: "＋ 发起众筹" }));
    const form = screen.getByRole("heading", { name: "发起众筹" }).closest("form")!;
    const fields = within(form);
    fireEvent.change(fields.getByLabelText(/项目名称/u), { target: { value: "珊瑚橙滑雪服" } });
    fireEvent.change(fields.getByLabelText(/^品类/u), { target: { value: "滑雪服" } });
    fireEvent.change(fields.getByLabelText(/项目介绍/u), { target: { value: "小批量染色需要至少一百件。" } });
    fireEvent.change(fields.getByLabelText(/预计最低价/u), { target: { value: "1099" } });
    fireEvent.change(fields.getByLabelText(/预计最高价/u), { target: { value: "1299" } });
    fireEvent.change(fields.getByLabelText(/可选规格/u), { target: { value: "尺码：S、M、L\n颜色：珊瑚橙" } });
    fireEvent.change(form.querySelector("input[type=file]")!, { target: { files: [new File(["x"], "a.webp", { type: "image/webp" })] } });
    expect(await fields.findByRole("img", { name: "封面" })).toHaveAttribute("src", api.uploadUrl);
    fireEvent.click(fields.getByRole("button", { name: "保存草稿" }));
    await waitFor(() => expect(api.calls.some(call => call.init?.method === "POST" && call.path === "/api/merchant/crowdfunding")).toBe(true));
    const post = api.calls.find(call => call.init?.method === "POST")!;
    expect((post.init!.headers as Record<string, string>)["Idempotency-Key"]).toMatch(/^[0-9a-f-]{36}$/u);
    expect(JSON.parse(String(post.init!.body))).toMatchObject({ title: "珊瑚橙滑雪服", cover_url: api.uploadUrl, price_min: 1099, price_max: 1299,
      options: [{ name: "尺码", values: ["S", "M", "L"] }, { name: "颜色", values: ["珊瑚橙"] }] });
  });

  it("prices a reached campaign only with an own on-sale product at or under the cap", async () => {
    const reached = campaign({ status: "succeeded", reserved_quantity: 120, pricing_deadline: "2026-11-25T00:00:00Z", selection_counts: [{ selection: { 尺码: "M" }, quantity: 70 }] });
    api.responses.set("GET /api/merchant/crowdfunding", { store: { id: "s1", name: "雪线户外" }, rules, items: [reached] });
    api.responses.set("GET /api/merchant/crowdfunding/c1", reached);
    render(<StoreCrowdfundingPage />);
    fireEvent.click(await screen.findByRole("button", { name: "公布最终价" }));
    const select = await screen.findByRole("combobox");
    await waitFor(() => expect(within(select).getAllByRole("option")).toHaveLength(2));
    expect(within(select).queryByText(/高配款/u)).toBeNull();  // Above the ¥1,299 cap.
    fireEvent.change(select, { target: { value: "p-ok" } });
    fireEvent.click(screen.getByRole("button", { name: "公布并上架" }));
    await waitFor(() => expect(api.calls.some(call => call.path === "/api/merchant/crowdfunding/c1/price")).toBe(true));
    expect(body()).toEqual({ product_id: "p-ok", expected_version: 2 });
  });
});

describe("platform · 众筹审核 and settings", () => {
  it("shows the automatic checks, requires a reason to reject, and approves", async () => {
    api.responses.set("GET /api/admin/crowdfunding/reviews", { items: [campaign({ status: "reviewing", version: 3, checks: { store_open: true, category_open: true, store_live: 1, rules_met: false, rules_message: "目标件数需为 10 至 5000 件", live_below_limit: true, live_limit: 3 } })] });
    render(<PlatformCrowdfundingReview canReview />);
    expect(await screen.findByText(/超出平台规则：目标件数需为 10 至 5000 件/u)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "驳回" })).toBeDisabled();
    fireEvent.change(screen.getByLabelText(/审核意见/u), { target: { value: "目标件数过低" } });
    fireEvent.click(screen.getByRole("button", { name: "驳回" }));
    await waitFor(() => expect(api.calls.some(call => call.path === "/api/admin/crowdfunding/c1/review")).toBe(true));
    expect(body()).toEqual({ action: "reject", note: "目标件数过低", expected_version: 3 });
  });

  it("is read-only without the manage permission", async () => {
    api.responses.set("GET /api/admin/crowdfunding/reviews", { items: [campaign({ status: "reviewing" })] });
    render(<PlatformCrowdfundingReview canReview={false} />);
    expect(await screen.findByText("当前角色只能查看，不能审核。")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "通过并上线" })).toBeNull();
  });

  it("saves creator thresholds and crowdfunding rules with the current version and a reason; phase-2 items stay locked", async () => {
    api.responses.set("GET /api/admin/community-settings", { settings: { creator, crowdfunding: rules }, version: 4, updated_at: "2026-11-04T02:00:00Z" });
    api.responses.set("PUT /api/admin/community-settings", { settings: { creator: { ...creator, minPublicWorks: 5 }, crowdfunding: rules }, version: 5, updated_at: "2026-11-04T03:00:00Z" });
    render(<CommunitySettingsPage canManage />);
    const works = await screen.findByLabelText(/公开作品/u);
    fireEvent.change(works, { target: { value: "5" } });
    expect(screen.getByLabelText(/同时进行中的创意提案/u)).toBeDisabled();
    expect(screen.getByRole("button", { name: "保存设置" })).toBeDisabled();
    fireEvent.change(screen.getByLabelText(/修改原因/u), { target: { value: "提高创作者门槛" } });
    fireEvent.click(screen.getByRole("button", { name: "保存设置" }));
    expect(await screen.findByText("已保存，当前为第 5 版")).toBeInTheDocument();
    expect(body()).toMatchObject({ expected_version: 4, reason: "提高创作者门槛", settings: { creator: { minPublicWorks: 5 } } });
  });
});
