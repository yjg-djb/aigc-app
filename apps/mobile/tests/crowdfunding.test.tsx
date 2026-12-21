import { act, cleanup, fireEvent, render, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("react-native", async importOriginal => ({ ...await importOriginal<typeof import("react-native")>(), ...await import("./market-test-native.tsx") }));

const h = vi.hoisted(() => ({
  session: { status: "authenticated", sessionBinding: "binding-crowdfunding-tests-01", signIn: vi.fn(), verify: vi.fn() } as Record<string, unknown>,
  login: null as null | (() => void),
  list: null as unknown, listFilters: [] as string[],
  detail: null as unknown, reserve: vi.fn(async () => true),
}));
vi.mock("../src/platform/auth/MobileSessionProvider.tsx", () => ({ useMobileSession: () => h.session }));
vi.mock("../src/platform/navigation/LoginRedirect.tsx", () => ({ useLoginRedirect: () => h.login }));
vi.mock("../src/shared/ui/RemoteImage.tsx", () => ({ RemoteImage: ({ label }: { label: string }) => <span>{label}</span> }));
vi.mock("../src/shared/ui/ShareSheet.tsx", () => ({ ShareSheet: () => null }));
vi.mock("../src/shared/ui/ConsumerSheet.tsx", () => ({ ConsumerSheet: ({ visible, children, title }: { visible: boolean; children: unknown; title: string }) => visible ? <section aria-label={title}>{children as never}</section> : null }));
vi.mock("../src/features/market/useCrowdfunding.ts", () => ({
  useCrowdfundingList: (filter: string) => { h.listFilters.push(filter); return h.list; },
  useCrowdfundingDetail: () => ({ ...(h.detail as object), reserve: h.reserve }),
}));

import { CrowdfundingDetailScreen } from "../src/features/market/CrowdfundingDetailScreen.tsx";
import { MarketCrowdfundingSection } from "../src/features/market/MarketCrowdfundingSection.tsx";
import { createCrowdfundingRepository, type Campaign } from "../src/shared/catalog/crowdfundingRepository.ts";
import { ToastProvider } from "../src/shared/ui/ToastProvider.tsx";

const C1 = "95000000-0000-4000-8000-000000000001", S1 = "92000000-0000-4000-8000-000000000001", P1 = "94000000-0000-4000-8000-000000000001";
const later = new Date(Date.now() + 6 * 86400000 + 3600000).toISOString();
const raw = (overrides: Record<string, unknown> = {}) => ({ id: C1, status: "live", title: "珊瑚橙滑雪服 · 限量配色", description: "小批量染色需要至少一百件。", category: "滑雪服",
  cover_url: "/api/store-product-photos/s/a.webp", image_urls: [], target_quantity: 100, reserved_quantity: 68, price_min: 1099, price_max: 1299, currency: "CNY",
  duration_days: 14, ship_days: 45, per_user_limit: 3, options: [{ name: "尺码", values: ["M", "L"] }, { name: "颜色", values: ["珊瑚橙"] }], starts_at: "2026-11-04T00:00:00Z",
  ends_at: later, pricing_deadline: null, final_price: null, product_id: null, priority_until: null, version: 3, store: { id: S1, name: "雪线户外", logo_url: null }, viewer_reservation: null, ...overrides });
const campaign = (overrides: Record<string, unknown> = {}): Campaign => {
  const client = { requestWithMetadata: async () => ({ status: 200, data: raw(overrides), requestId: "r" }) };
  return createCrowdfundingRepository(client as never, { publicAssetOrigin: "https://api.example" }).detail(C1) as unknown as Campaign;
};
afterEach(() => { cleanup(); vi.clearAllMocks(); h.listFilters = []; h.login = null; h.session = { ...h.session, status: "authenticated" }; });

describe("crowdfunding reads", () => {
  it("decodes campaigns strictly and states a reservation instead of a delta", async () => {
    const calls: unknown[] = [];
    const client = { requestWithMetadata: vi.fn(async (path: string, options: unknown) => { calls.push([path, options]);
      if (path.endsWith("/reservation")) return { status: 200, data: { campaign_id: C1, status: "live", reserved_quantity: 70, reservation: { quantity: 2, selection: { 尺码: "M", 颜色: "珊瑚橙" } } } };
      return path.startsWith("/api/crowdfunding?") ? { status: 200, data: { filter: "live", items: [raw()], next_cursor: null } } : { status: 200, data: raw({ status: "draft" }) }; }) };
    const repository = createCrowdfundingRepository(client as never, { publicAssetOrigin: "https://api.example" });
    const page = await repository.list("live");
    expect(page.items[0]).toMatchObject({ id: C1, reservedQuantity: 68, coverUrl: "https://api.example/api/store-product-photos/s/a.webp", store: { name: "雪线户外" } });
    await expect(repository.detail(C1)).rejects.toMatchObject({ code: "INVALID_CROWDFUNDING_RESPONSE" });  // A draft is never public.
    await expect(repository.reserve(C1, { quantity: 2, selection: { 尺码: "M", 颜色: "珊瑚橙" } })).resolves.toEqual({ reservedQuantity: 70, reservation: { quantity: 2, selection: { 尺码: "M", 颜色: "珊瑚橙" } } });
    expect(calls.at(-1)).toEqual([`/api/crowdfunding/${C1}/reservation`, { method: "PUT", auth: "required", body: { active: true, quantity: 2, selection: { 尺码: "M", 颜色: "珊瑚橙" } } }]);
  });
});

describe("market 众筹 list", () => {
  it("shows progress, what is missing, time left and the estimate, and switches filters", async () => {
    h.list = { read: { status: "ready", data: { items: [await campaign()], nextCursor: null } }, retry: vi.fn(), loadMore: vi.fn(), loadingMore: false, moreFailed: false, capped: false };
    const open = vi.fn();
    const view = render(<MarketCrowdfundingSection onOpenCampaign={open} />);
    const card = view.getByRole("button", { name: "查看众筹珊瑚橙滑雪服 · 限量配色" });
    expect(within(card).getByText("众筹中 · 剩 6 天")).toBeDefined();
    expect(within(card).getByText("还差 32 件")).toBeDefined();
    expect(within(card).getByText("¥1,099")).toBeDefined();
    expect(within(card).getByText("预约支持")).toBeDefined();
    fireEvent.click(card); expect(open).toHaveBeenCalledWith(expect.objectContaining({ id: C1 }));
    fireEvent.click(view.getByRole("button", { name: "已达成" }));
    expect(h.listFilters.at(-1)).toBe("succeeded");
  });

  it("shows concise empty state without redundant explainer copy when no campaigns exist", () => {
    h.list = { read: { status: "ready", data: { items: [], nextCursor: null } }, retry: vi.fn(), loadMore: vi.fn(), loadingMore: false, moreFailed: false, capped: false };
    const browse = vi.fn();
    const view = render(<MarketCrowdfundingSection onOpenCampaign={vi.fn()} onBrowseRecommended={browse} />);
    expect(view.getByText("暂无进行中的众筹")).toBeDefined();
    expect(view.queryByText(/热门定制项目/)).toBeNull();
    fireEvent.click(view.getByRole("button", { name: "去推荐逛逛" }));
    expect(browse).toHaveBeenCalledOnce();
  });
});

describe("campaign page", () => {
  const show = (value: Campaign, extra: Record<string, unknown> = {}) => {
    h.detail = { read: { status: "ready", data: value }, retry: vi.fn(), saving: false, saveError: null, signedIn: true, ...extra };
    const openProduct = vi.fn(), openStore = vi.fn();
    return { view: render(<ToastProvider><CrowdfundingDetailScreen campaignId={C1} onBack={vi.fn()} onOpenProduct={openProduct} onOpenStore={openStore} /></ToastProvider>), openProduct, openStore };
  };

  it("asks a signed-out visitor to sign in before reserving", async () => {
    h.session = { ...h.session, status: "signed-out" }; h.login = vi.fn();
    const { view } = show(await campaign());
    fireEvent.click(view.getByRole("button", { name: /预约支持/u }));
    expect(h.login).toHaveBeenCalledOnce();
    expect(view.queryByRole("region", { name: "预约支持" })).toBeNull();
  });

  it("reserves only with every option chosen, within the per-person limit, and never pays", async () => {
    const { view, openStore } = show(await campaign());
    expect(view.getByText("68")).toBeDefined(); expect(view.getByText("¥1,099–¥1,299")).toBeDefined();
    fireEvent.click(view.getByRole("button", { name: /预约支持/u }));
    const sheet = within(view.getByRole("region", { name: "预约支持" }));
    expect((sheet.getByRole("button", { name: "请选择全部规格" }) as HTMLButtonElement).disabled).toBe(true);  // 颜色 has one value and is preselected; 尺码 is not.
    fireEvent.click(sheet.getByRole("button", { name: "L" }));
    for (let index = 0; index < 5; index++) fireEvent.click(sheet.getByRole("button", { name: "增加件数" }));
    expect(sheet.getByText("3")).toBeDefined();  // Capped at the per-person limit.
    await act(async () => { fireEvent.click(sheet.getByRole("button", { name: "确认预约" })); });
    expect(h.reserve).toHaveBeenCalledWith({ quantity: 3, selection: { 颜色: "珊瑚橙", 尺码: "L" } });
    expect(view.getByText("预约成功，成团后将优先通知")).toBeDefined();
    fireEvent.click(view.getByRole("button", { name: "店铺" })); expect(openStore).toHaveBeenCalledWith(expect.objectContaining({ id: S1 }));
  });

  it("lets a reserver change or cancel, and sends a priced campaign to its product", async () => {
    const reserved = show(await campaign({ viewer_reservation: { quantity: 2, selection: { 尺码: "M", 颜色: "珊瑚橙" } } }));
    expect(reserved.view.getByText("我的预约：M · 珊瑚橙 × 2")).toBeDefined();
    fireEvent.click(reserved.view.getByRole("button", { name: /已预约 · 修改/u }));
    await act(async () => { fireEvent.click(within(reserved.view.getByRole("region", { name: "预约支持" })).getByRole("button", { name: "取消预约" })); });
    expect(h.reserve).toHaveBeenLastCalledWith(null);
    expect(reserved.view.getByText("已取消本次众筹预约")).toBeDefined();
    cleanup();
    const priced = show(await campaign({ status: "priced", final_price: 1199, product_id: P1, priority_until: later, viewer_reservation: { quantity: 1, selection: { 尺码: "M", 颜色: "珊瑚橙" } } }));
    expect(priced.view.getByText("¥1,199")).toBeDefined();
    expect(priced.view.getByText(/预约用户优先购买至/u)).toBeDefined();
    fireEvent.click(priced.view.getByRole("button", { name: "去购买" }));
    expect(priced.openProduct).toHaveBeenCalledWith(P1);
  });

  it("shows an ended campaign without a reserve action", async () => {
    const { view } = show(await campaign({ status: "failed" }));
    expect(view.queryByRole("button", { name: /预约支持/u })).toBeNull();
    expect(view.getAllByText("未达成 · 已结束").length).toBeGreaterThan(0);
  });
});
