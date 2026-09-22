import { StrictMode } from "react";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter } from "react-router";
import { afterEach, expect, it, vi } from "vitest";
const identity = vi.hoisted(() => ({ configured: true, signIn: vi.fn(), ready: true }));
vi.mock("../../src/app/services/identity", () => ({ get isIdentityConfigured() { return identity.configured; }, signIn: identity.signIn, signOut: vi.fn(), requestMfa: vi.fn() }));
vi.mock("../../src/app/features/auth/useAuthSession", () => ({ useAuthSession: () => ({ session: null, ready: identity.ready }) }));
vi.mock("../../src/app/features/management/ManagementOverview", () => ({ ManagementOverview: () => null }));
vi.mock("../../src/app/features/auth/PhoneRegistrationForm", () => ({ PhoneRegistrationForm: ({ domain }: { domain: string }) => <p>registration:{domain}</p> }));
import { ManagementEntry } from "../../src/app/features/management/ManagementEntry";
afterEach(() => { cleanup(); sessionStorage.clear(); identity.signIn.mockReset(); identity.configured = true; identity.ready = true; });
const open = async (path: string) => { render(<StrictMode><MemoryRouter initialEntries={[path]}><ManagementEntry /></MemoryRouter></StrictMode>); await screen.findByRole("heading", { level: 1 }); };
it.each(["/manage", "/manage/store", "/manage/platform", "/manage/store/orders"])("goes directly to authentication once from %s without collecting credentials twice", async path => {
  await open(path);
  await waitFor(() => expect(identity.signIn).toHaveBeenCalledOnce());
  expect(identity.signIn).toHaveBeenCalledWith();
  expect(screen.queryByRole("textbox")).not.toBeInTheDocument();
});
it("does not automatically log back in after an explicit logout", async () => {
  await open("/manage/platform?signed-out=1");
  expect(identity.signIn).not.toHaveBeenCalled();
  expect(screen.getByRole("status")).toHaveTextContent("你已退出登录");
  fireEvent.click(screen.getByRole("button", { name: "继续登录" }));
  expect(identity.signIn).toHaveBeenCalledOnce();
  expect(screen.queryByRole("button", { name: "立即注册" })).not.toBeInTheDocument();
});
it("does not redirect again after browser Back or cancellation", async () => {
  await open("/manage/store"); await waitFor(() => expect(identity.signIn).toHaveBeenCalledOnce());
  cleanup(); await open("/manage/store"); expect(identity.signIn).toHaveBeenCalledOnce();
  fireEvent.click(screen.getByRole("button", { name: "继续登录" })); expect(identity.signIn).toHaveBeenCalledTimes(2);
});
it("leaves failed authentication visible for an explicit retry", async () => {
  identity.signIn.mockRejectedValueOnce(new Error("登录连接失败，请重试。"));
  await open("/manage/platform"); expect(await screen.findByRole("alert")).toHaveTextContent("登录连接失败");
  expect(identity.signIn).toHaveBeenCalledOnce();
  fireEvent.click(screen.getByRole("button", { name: "继续登录" })); expect(identity.signIn).toHaveBeenCalledTimes(2);
});
it("never redirects or renders public registration for platform registration", async () => {
  await open("/manage/platform/register"); expect(screen.getByRole("heading", { name: "平台账号仅限内部授权" })).toBeInTheDocument();
  expect(identity.signIn).not.toHaveBeenCalled();
});
it("keeps store registration reachable without automatic login", async () => {
  await open("/manage/store/register"); expect(screen.getByText("registration:store")).toBeInTheDocument(); expect(identity.signIn).not.toHaveBeenCalled();
});
it("keeps configuration failures visible without starting authentication", async () => {
  identity.configured = false; await open("/manage/store"); expect(screen.getByRole("button", { name: "继续登录" })).toBeDisabled(); expect(identity.signIn).not.toHaveBeenCalled();
});
