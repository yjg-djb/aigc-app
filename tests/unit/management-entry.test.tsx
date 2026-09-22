import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter } from "react-router";
import { afterEach, expect, it, vi } from "vitest";
const identity = vi.hoisted(() => ({ configured: true, signIn: vi.fn(), ready: true }));
vi.mock("../../src/app/services/identity", () => ({ get isIdentityConfigured() { return identity.configured; }, signIn: identity.signIn, signOut: vi.fn(), requestMfa: vi.fn() }));
vi.mock("../../src/app/features/auth/useAuthSession", () => ({ useAuthSession: () => ({ session: null, ready: identity.ready }) }));
vi.mock("../../src/app/features/management/ManagementOverview", () => ({ ManagementOverview: () => null }));
vi.mock("../../src/app/features/auth/PhoneRegistrationForm", () => ({ PhoneRegistrationForm: ({ domain, initialPhone, onBack }: { domain: string; initialPhone: string; onBack: (phone: string) => void }) => <><p>registration:{domain}</p><p>{initialPhone}</p><button onClick={() => onBack(initialPhone)}>返回登录</button></> }));
import { ManagementEntry } from "../../src/app/features/management/ManagementEntry";
afterEach(() => { cleanup(); identity.signIn.mockReset(); identity.configured = true; identity.ready = true; });
const open = async (path: string) => { render(<MemoryRouter initialEntries={[path]}><ManagementEntry /></MemoryRouter>); await screen.findByRole("heading", { level: 1 }); };
it.each(["/manage", "/manage/", "/manage/store"])("keeps public entry %s exclusively for stores", async path => {
  await open(path);
  expect(screen.getByRole("heading", { name: "登录店铺账号" })).toBeInTheDocument();
  expect(screen.queryByRole("heading", { name: "平台管理登录" })).not.toBeInTheDocument();
  expect(screen.getByLabelText("手机号或已有账号")).toBeInTheDocument();
  expect(screen.queryAllByRole("link").every(link => link.getAttribute("href")?.startsWith("/manage/store"))).toBe(true);
});
it("keeps the internal direct link functional with no registration or store switch", async () => {
  await open("/manage/platform");
  expect(screen.getByRole("heading", { name: "平台管理登录" })).toBeInTheDocument();
  expect(screen.queryByRole("link")).not.toBeInTheDocument();
  fireEvent.change(screen.getByLabelText("内部管理账号"), { target: { value: "ido-platform-admin" } });
  fireEvent.click(screen.getByRole("button", { name: "继续登录" }));
  expect(identity.signIn).toHaveBeenCalledWith("ido-platform-admin");
});
it("never renders a platform registration form", async () => {
  await open("/manage/platform/register");
  expect(screen.getByRole("heading", { name: "平台账号仅限内部授权" })).toBeInTheDocument();
  expect(screen.queryByText(/registration:/u)).not.toBeInTheDocument();
});
it("switches the form in place, preserves the phone, and does not authenticate when switching", async () => {
  await open("/manage");
  fireEvent.change(screen.getByLabelText("手机号或已有账号"), { target: { value: "13800138000" } });
  fireEvent.click(screen.getByRole("button", { name: "立即注册" }));
  expect(screen.getByRole("heading", { name: "注册店铺账号" })).toHaveFocus();
  expect(screen.getByText("13800138000")).toBeInTheDocument();
  fireEvent.click(screen.getByRole("button", { name: "返回登录" }));
  expect(screen.getByLabelText("手机号或已有账号")).toHaveValue("13800138000");
  expect(identity.signIn).not.toHaveBeenCalled();
});
it("shows an inline error for empty accounts without starting authentication", async () => {
  await open("/manage"); fireEvent.click(screen.getByRole("button", { name: "继续登录" }));
  expect(screen.getByRole("alert")).toHaveTextContent("请输入手机号或已有账号。");
  expect(screen.getByLabelText("手机号或已有账号")).toHaveAttribute("aria-invalid", "true");
  expect(identity.signIn).not.toHaveBeenCalled();
});
it("keeps unavailable login in the same form with a usable registration switch", async () => {
  identity.configured = false; await open("/manage");
  expect(screen.getByRole("button", { name: "继续登录" })).toBeDisabled();
  expect(screen.getByRole("status")).toHaveTextContent("登录服务暂未开放");
  fireEvent.click(screen.getByRole("button", { name: "立即注册" }));
  expect(screen.getByText("registration:store")).toBeInTheDocument();
});
it("prevents repeated login taps and lets users retry an actual failure", async () => {
  let fail!: (reason: Error) => void;
  identity.signIn.mockImplementationOnce(() => new Promise((_, reject) => { fail = reject; }));
  await open("/manage/store");
  fireEvent.change(screen.getByLabelText("手机号或已有账号"), { target: { value: "13800138000" } });
  fireEvent.click(screen.getByRole("button", { name: "继续登录" }));
  const busy = screen.getByRole("button", { name: "正在前往登录…" });
  expect(busy).toBeDisabled(); fireEvent.click(busy); expect(identity.signIn).toHaveBeenCalledOnce();
  fail(new Error("登录未完成，请重试。"));
  await screen.findByRole("alert");
  await waitFor(() => expect(screen.getByRole("button", { name: "继续登录" })).toBeEnabled());
});
