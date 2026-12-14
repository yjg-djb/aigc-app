import { cleanup, fireEvent, render, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { MobileAccountReadState } from "../src/platform/auth/accountReadState";
import * as nativeSignInModule from "../src/platform/auth/nativeSignIn";
import { nativeSignInCopy } from "../src/shared/messages/nativeSignIn";
import { zhCN } from "../src/shared/messages/zh-CN";
import { phoneSignInCopy } from "../src/shared/messages/phoneSignIn";

const state = vi.hoisted(() => ({
  status: "signed-out", busy: false, operation: null as string | null, message: "当前未登录。",
  accountRead: { status: "authentication-required", code: "AUTHENTICATION_REQUIRED" } as MobileAccountReadState,
  signIn: vi.fn(), verify: vi.fn(),
}));
vi.mock("../src/platform/auth/MobileSessionProvider", () => ({ useMobileSession: () => state }));
vi.mock("react-native", async importOriginal => ({
  ...await importOriginal<Record<string, unknown>>(),
  ActivityIndicator: ({ accessible }: { accessible?: boolean }) => <span role="status" aria-hidden={accessible === false} />,
}));

import { SignInPanel } from "../src/features/account/SignInPanel";

beforeEach(() => {
  vi.stubGlobal("require", () => 1);
  state.status = "signed-out"; state.busy = false; state.operation = null; state.message = "当前未登录。";
  state.accountRead = { status: "authentication-required", code: "AUTHENTICATION_REQUIRED", message: state.message, retryable: false, traceId: null };
  state.signIn.mockReset(); state.verify.mockReset();
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

it("shows a usable sign-in entry without treating first-time signed-out state as an error", () => {
  const view = render(<SignInPanel onBack={() => undefined} />);
  expect(view.queryByLabelText("手机号")).toBeNull();
  expect(view.queryByLabelText("密码")).toBeNull();
  expect(view.queryByText(phoneSignInCopy.passwordUnavailable)).toBeNull();
  expect(state.signIn).not.toHaveBeenCalled();
  expect(view.queryByText(zhCN.signIn.error)).toBeNull();
  expect(view.queryByText("Request ID")).toBeNull();
  fireEvent.click(view.getByRole("button", { name: phoneSignInCopy.submit }));
  expect(state.signIn).toHaveBeenCalledTimes(1);
  expect(state.verify).not.toHaveBeenCalled();
});

it("disables the action during provider login instead of starting duplicate browser requests", () => {
  state.busy = true; state.operation = "sign-in";
  const view = render(<SignInPanel onBack={() => undefined} />);
  fireEvent.click(view.getByRole("button", { name: zhCN.signIn.busy }));
  expect(state.signIn).not.toHaveBeenCalled();
});

it("verifies a retained session while keeping change-account and return navigation explicit", () => {
  state.status = "unverified";
  const back = vi.fn();
  const view = render(<SignInPanel onBack={back} pendingDestination="购物车" />);
  expect(state.signIn).not.toHaveBeenCalled();
  expect(state.verify).not.toHaveBeenCalled();
  expect(view.getByText("购物车")).toBeDefined();
  fireEvent.click(view.getByRole("button", { name: zhCN.signIn.verify }));
  expect(state.verify).toHaveBeenCalledTimes(1);
  fireEvent.click(view.getByRole("button", { name: zhCN.signIn.changeAccount }));
  expect(state.signIn).not.toHaveBeenCalled();
  expect(view.queryByLabelText("手机号")).toBeNull();
  fireEvent.click(view.getAllByRole("button", { name: zhCN.signIn.returning })[0]!);
  expect(back).not.toHaveBeenCalled();
  fireEvent.click(view.getByRole("button", { name: zhCN.signIn.returning }));
  expect(back).toHaveBeenCalledTimes(1);
});

it("keeps a failed login on screen with retry and user-requested diagnostic details", () => {
  state.message = "身份服务发现失败";
  state.accountRead = { status: "error", code: "DISCOVERY_INVALID", message: state.message, retryable: true, traceId: null };
  const view = render(<SignInPanel onBack={() => undefined} />);
  expect(view.getByText(zhCN.signIn.error)).toBeDefined();
  expect(view.queryByText(state.message)).toBeNull();
  fireEvent.click(view.getByRole("button", { name: zhCN.signIn.details }));
  expect(view.getByText(state.message)).toBeDefined();
  fireEvent.click(view.getByRole("button", { name: phoneSignInCopy.submit }));
  expect(state.signIn).toHaveBeenCalledTimes(1);
});

it("surfaces a server-rejected retained login instead of confusing it with a first-time visitor", () => {
  state.status = "unverified"; state.message = "账号服务拒绝了当前登录";
  state.accountRead = { status: "authentication-required", code: "AUTHENTICATION_REQUIRED", message: state.message, retryable: false, traceId: null };
  const view = render(<SignInPanel onBack={() => undefined} />);
  expect(view.getByText(zhCN.signIn.error)).toBeDefined();
  fireEvent.click(view.getByRole("button", { name: zhCN.signIn.details }));
  expect(view.getByText(state.message)).toBeDefined();
  fireEvent.click(view.getByRole("button", { name: zhCN.signIn.verify }));
  expect(state.verify).toHaveBeenCalledTimes(1);
  expect(state.signIn).not.toHaveBeenCalled();
});

it("keeps protected navigation on the login page and opens authorization only on an explicit tap", () => {
  const view = render(<SignInPanel onBack={() => undefined} pendingDestination="购物车" />);
  expect(state.signIn).not.toHaveBeenCalled();
  fireEvent.click(view.getByRole("button", { name: phoneSignInCopy.submit }));
  expect(state.signIn).toHaveBeenCalledTimes(1);
  state.message = "你已取消登录";
  state.accountRead = { status: "authentication-required", code: "USER_CANCELLED", message: state.message, retryable: false, traceId: null };
  view.rerender(<SignInPanel onBack={() => undefined} pendingDestination="购物车" />);
  expect(state.signIn).toHaveBeenCalledTimes(1);
  fireEvent.click(view.getByRole("button", { name: phoneSignInCopy.submit }));
  expect(state.signIn).toHaveBeenCalledTimes(2);
});

it("does not launch a browser when boot or an outstanding operation completes", () => {
  state.status = "booting";
  const view = render(<SignInPanel onBack={() => undefined} />);
  expect(state.signIn).not.toHaveBeenCalled();
  state.status = "signed-out"; state.busy = true;
  view.rerender(<SignInPanel onBack={() => undefined} />);
  expect(state.signIn).not.toHaveBeenCalled();
  state.busy = false;
  view.rerender(<SignInPanel onBack={() => undefined} />);
  expect(state.signIn).not.toHaveBeenCalled();
});
it("asks for credentials only in the hosted login form instead of collecting the identifier twice", () => {
  const view = render(<SignInPanel onBack={() => undefined} />);
  expect(view.queryByLabelText(phoneSignInCopy.identifier)).toBeNull();
  expect(view.queryByRole("textbox")).toBeNull();
  expect(view.getByText(phoneSignInCopy.browserHint)).toBeDefined();
  expect(state.signIn).not.toHaveBeenCalled();
  fireEvent.click(view.getByRole("button", { name: "登录", exact: true }));
  expect(state.signIn).toHaveBeenCalledWith();
});

it.each(["error", "authentication-required"] as const)("treats cancelled login as a neutral outcome with %s classification", status => {
  state.accountRead = { status, code: "USER_CANCELLED", message: "cancelled", retryable: false, traceId: null };
  const back = vi.fn();
  const view = render(<SignInPanel onBack={back} pendingDestination="购物车" />);
  expect(view.queryByText(zhCN.signIn.error)).toBeNull();
  expect(view.getByText(phoneSignInCopy.cancelled)).toBeDefined();
  expect(view.getByText("购物车")).toBeDefined();
  expect(state.signIn).not.toHaveBeenCalled();
  fireEvent.click(view.getByRole("button", { name: zhCN.signIn.returning }));
  expect(back).toHaveBeenCalledOnce();
  expect(state.signIn).not.toHaveBeenCalled();
});

it("keeps verification in the app after a cancelled account switch", () => {
  state.status = "unverified";
  state.accountRead = { status: "error", code: "USER_CANCELLED", message: "cancelled", retryable: false, traceId: null };
  const view = render(<SignInPanel onBack={() => undefined} />);
  fireEvent.click(view.getByRole("button", { name: zhCN.signIn.verify }));
  expect(state.verify).toHaveBeenCalledOnce();
  expect(state.signIn).not.toHaveBeenCalled();
  expect(view.queryByText(zhCN.signIn.error)).toBeNull();
});
it("returns from registration to login before leaving the protected destination", async () => {
  const { mobilePhoneRegistration } = await import("../src/platform/auth/phoneRegistration.ts");
  const availability = vi.spyOn(mobilePhoneRegistration, "availability").mockResolvedValue({ available: false, policy: null });
  const back = vi.fn(), view = render(<SignInPanel onBack={back} pendingDestination="购物车" />);
  fireEvent.click(view.getByRole("button", { name: "没有账号？手机号注册" }));
  await view.findByText(/短信注册暂未开放/u);
  expect(view.queryByLabelText("设置密码")).toBeNull();
  fireEvent.click(view.getByRole("button", { name: "返回登录" }));
  expect(back).not.toHaveBeenCalled(); expect(state.signIn).not.toHaveBeenCalled();
  expect(view.getByRole("button", { name: "登录", exact: true })).toBeDefined();
  fireEvent.click(view.getByRole("button", { name: zhCN.signIn.returning })); expect(back).toHaveBeenCalledOnce();
  availability.mockRestore();
});

const nativeAvailability: nativeSignInModule.NativeSignInAvailability = {
  password: true,
  sms: true,
  policy: { version: "2026-10", termsUrl: "https://example.invalid/t", privacyUrl: "https://example.invalid/p" },
};

function stubNativeAvailability() {
  return vi.spyOn(nativeSignInModule, "createNativeSignIn").mockReturnValue({
    availability: vi.fn(async () => nativeAvailability),
    sendCode: vi.fn(),
    signInWithCode: vi.fn(),
    signInWithPassword: vi.fn(),
    resetPassword: vi.fn(),
  });
}

it("renders the native in-app form without browser 'other method' for signed-out visitors when available", async () => {
  const spy = stubNativeAvailability();
  const view = render(<SignInPanel onBack={() => undefined} />);
  await waitFor(() => expect(view.getByRole("button", { name: nativeSignInCopy.submitCode })).toBeDefined());
  expect(view.queryByText(nativeSignInCopy.otherMethod)).toBeNull();
  expect(view.queryByText(nativeSignInCopy.expiredBanner)).toBeNull();
  expect(state.signIn).not.toHaveBeenCalled();
  spy.mockRestore();
});

it("keeps expired retained sessions on the in-app native phone form with an expiry banner instead of browser fallback", async () => {
  const spy = stubNativeAvailability();
  state.status = "unverified";
  state.message = "账号服务拒绝了当前登录";
  state.accountRead = { status: "authentication-required", code: "AUTHENTICATION_REQUIRED", message: state.message, retryable: false, traceId: null };
  const view = render(<SignInPanel onBack={() => undefined} />);
  await waitFor(() => expect(view.getByRole("button", { name: nativeSignInCopy.submitCode })).toBeDefined());
  expect(view.getByText(nativeSignInCopy.expiredBanner)).toBeDefined();
  expect(view.queryByText(nativeSignInCopy.otherMethod)).toBeNull();
  expect(view.queryByRole("button", { name: zhCN.signIn.verify })).toBeNull();
  expect(state.signIn).not.toHaveBeenCalled();
  spy.mockRestore();
});

it("shows the expiry banner on mid-session re-authentication or refresh rejection without browser fallback", async () => {
  const spy = stubNativeAvailability();
  state.status = "signed-out";
  state.accountRead = { status: "authentication-required", code: "REFRESH_REJECTED", message: "expired", retryable: false, traceId: null };
  const view = render(<SignInPanel onBack={() => undefined} />);
  await waitFor(() => expect(view.getByText(nativeSignInCopy.expiredBanner)).toBeDefined());
  expect(view.queryByText(nativeSignInCopy.otherMethod)).toBeNull();
  spy.mockRestore();
});

it("keeps transient offline retained sessions on in-app verify while allowing switch to native form", async () => {
  const spy = stubNativeAvailability();
  state.status = "unverified";
  state.accountRead = { status: "offline", code: "NETWORK_UNAVAILABLE", message: "offline", retryable: true, traceId: null };
  const view = render(<SignInPanel onBack={() => undefined} />);
  await waitFor(() => expect(spy).toHaveBeenCalled());
  expect(view.getByRole("button", { name: zhCN.signIn.verify })).toBeDefined();
  fireEvent.click(view.getByRole("button", { name: zhCN.signIn.changeAccount }));
  await waitFor(() => expect(view.getByRole("button", { name: nativeSignInCopy.submitCode })).toBeDefined());
  expect(state.signIn).not.toHaveBeenCalled();
  spy.mockRestore();
});
