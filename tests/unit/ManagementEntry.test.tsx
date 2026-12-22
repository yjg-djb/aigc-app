import { cleanup, render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ManagementEntry } from "../../src/app/features/management/ManagementEntry";
const mocks = vi.hoisted(() => ({ store: vi.fn(), access: vi.fn(), request: vi.fn() }));
vi.mock("../../src/app/features/auth/useAuthSession", () => ({ useAuthSession: () => ({ ready: true, session: { user: { id: "merchant-a" }, assuranceLevel: "aal2" } }) }));
vi.mock("../../src/app/services/identity", () => ({ isIdentityConfigured: true, requestMfa: vi.fn(), signIn: vi.fn(), signOut: vi.fn() }));
vi.mock("../../src/app/features/merchant/api", () => ({ getMerchantStore: mocks.store }));
vi.mock("../../src/app/features/admin/api", () => ({ getPlatformAccess: mocks.access, getPlatformOverview: mocks.request }));
vi.mock("../../src/app/services/httpClient", () => ({ apiRequest: mocks.request }));
afterEach(() => { cleanup(); vi.clearAllMocks(); });
describe("separate management entry authorization", () => {
  it("renders only store navigation after the server grants an owned store", async () => {
    mocks.store.mockResolvedValue({ id: "store-a", name: "甲店", status: "active" });
    mocks.request.mockResolvedValue({ authorized: true, revision: "revision-1", store: { id: "store-a", name: "甲店", status: "active" } });
    render(<MemoryRouter initialEntries={["/manage/store"]}><ManagementEntry /></MemoryRouter>);
    expect(await screen.findByRole("navigation", { name: "店铺管理导航" })).toBeTruthy();
    expect(screen.queryByRole("link", { name: "全平台订单" })).toBeNull(); expect(mocks.access).not.toHaveBeenCalled();
  });
  it("fails closed when a store user enters the platform URL", async () => {
    mocks.access.mockRejectedValue(new Error("当前管理员角色没有执行此操作的权限"));
    render(<MemoryRouter initialEntries={["/manage/platform"]}><ManagementEntry /></MemoryRouter>);
    expect(await screen.findByRole("alert")).toHaveTextContent("没有执行此操作的权限");
    expect(screen.queryByRole("navigation")).toBeNull(); expect(mocks.request).not.toHaveBeenCalled();
  });
  it("does not mount an inaccessible section via a deep link", async () => {
    mocks.access.mockResolvedValue({ roles: ["finance_operator"], permissions: ["platform.dashboard.read", "platform.finance.read"] });
    render(<MemoryRouter initialEntries={["/manage/platform/rights"]}><ManagementEntry /></MemoryRouter>);
    expect(await screen.findByRole("alert")).toHaveTextContent("无权访问");
    expect(screen.queryByRole("link", { name: "品牌与 IP 授权" })).toBeNull();
  });
  it.each(["platform.ai.read", "platform.observability.read", "platform.audit.read"] as const)(
    "grants the governance entry to scoped roles with %s",
    async permission => {
      mocks.access.mockResolvedValue({ roles: ["ai_operator"], permissions: ["platform.dashboard.read", permission] });
      render(<MemoryRouter initialEntries={["/manage/platform"]}><ManagementEntry /></MemoryRouter>);
      expect(await screen.findByRole("link", { name: "规则 · 任务 · 审计" })).toBeTruthy();
    },
  );
});
