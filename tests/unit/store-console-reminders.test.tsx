import { cleanup, render, screen, within } from "@testing-library/react";
import { MemoryRouter } from "react-router";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ManagementEntry } from "../../src/app/features/management/ManagementEntry";
import { StoreProfile } from "../../src/app/features/management/StoreProfile";

const mocks = vi.hoisted(() => ({ store: vi.fn(), request: vi.fn() }));
vi.mock("../../src/app/features/auth/useAuthSession", () => ({ useAuthSession: () => ({ ready: true, session: { user: { id: "merchant-a" }, assuranceLevel: "aal2" } }) }));
vi.mock("../../src/app/services/identity", () => ({ isIdentityConfigured: true, requestMfa: vi.fn(), signIn: vi.fn(), signOut: vi.fn(), onAuthStateChange: () => () => true }));
vi.mock("../../src/app/components/MerchantOrderManagementPage", () => ({ MerchantOrderManagementPage: () => <p>订单页</p> }));
vi.mock("../../src/app/features/merchant/api", () => ({ getMerchantStore: mocks.store, updateMerchantStore: vi.fn() }));
vi.mock("../../src/app/features/admin/api", () => ({ getPlatformAccess: vi.fn(), getPlatformOverview: vi.fn() }));
vi.mock("../../src/app/services/httpClient", () => ({ apiRequest: mocks.request }));
afterEach(() => { cleanup(); vi.clearAllMocks(); });

const inDays = (days: number) => new Date(Date.now() + days * 86_400_000).toISOString();
const store = (expires: string | null) => ({ id: "store-a", name: "甲店", status: "active", store_type: "brand", description: "店铺简介", logo_url: null, qualification_type: "营业执照", qualification_expires_at: expires });

function serve(afterSales: string[]) {
  mocks.request.mockImplementation(async (path: string) => {
    if (path.startsWith("/api/merchant/after-sales")) return { items: afterSales.map(id => ({ id })), next_cursor: null };
    if (path.startsWith("/api/merchant/orders")) return { items: [], has_more: false };
    return { authorized: true, revision: "r1", store: { id: "store-a", name: "甲店", status: "active" } };
  });
}

describe("store console reminders", () => {
  it("warns across the console before the qualification expires and badges pending after-sale requests", async () => {
    mocks.store.mockResolvedValue(store(inDays(10))); serve(["r1", "r2"]);
    render(<MemoryRouter initialEntries={["/manage/store/orders"]}><ManagementEntry /></MemoryRouter>);
    expect(await screen.findByText(/店铺资质将于 .* 到期（还剩 10 天）/u)).toBeTruthy();
    expect(screen.getByRole("button", { name: "查看资质" })).toBeTruthy();
    const navigation = await screen.findByRole("navigation", { name: "店铺管理导航" });
    expect(await within(navigation).findByLabelText("2 个待处理")).toBeTruthy();
    expect(mocks.request).toHaveBeenCalledWith("/api/merchant/after-sales?status=pending_merchant&limit=50");
  });

  it("raises an alert once the qualification is missing and stays quiet while it is current", async () => {
    mocks.store.mockResolvedValue(store(null)); serve([]);
    render(<MemoryRouter initialEntries={["/manage/store/orders"]}><ManagementEntry /></MemoryRouter>);
    expect(await screen.findByRole("alert")).toHaveTextContent("平台尚未登记店铺资质");
    cleanup();
    mocks.store.mockResolvedValue(store(inDays(120))); serve([]);
    render(<MemoryRouter initialEntries={["/manage/store/orders"]}><ManagementEntry /></MemoryRouter>);
    await screen.findByRole("navigation", { name: "店铺管理导航" });
    expect(screen.queryByText(/店铺资质/u)).toBeNull();
  });

  it("shows the qualification status on the store profile", () => {
    render(<StoreProfile store={store(inDays(-2)) as never} onChanged={() => undefined} />);
    expect(screen.getByText("营业执照")).toBeTruthy();
    expect(screen.getByText("已过期")).toBeTruthy();
  });
});
