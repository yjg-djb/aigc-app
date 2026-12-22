import type { ReactNode } from "react";
import { act, cleanup, fireEvent, render, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

const boundary = vi.hoisted(() => ({
  session: { status: "authenticated", operation: null as string | null, busy: false, sessionBinding: "settings-session-A", message: "", signOut: vi.fn<() => Promise<void>>() },
  openSettings: vi.fn<() => Promise<void>>(),
  alert: vi.fn(),
}));
vi.mock("../src/platform/auth/MobileSessionProvider.tsx", () => ({ useMobileSession: () => boundary.session }));
vi.mock("../src/shared/ui/AppModal.tsx", () => ({
  AppModal: ({ visible, children }: { visible: boolean; children: ReactNode }) => visible ? <div role="dialog">{children}</div> : null,
  SheetSurface: ({ children }: { children: ReactNode }) => <div>{children}</div>,
}));
vi.mock("../src/shared/ui/AppIcon.tsx", () => ({ AppIcon: () => null }));
vi.mock("react-native", async original => ({ ...await original<Record<string, unknown>>(),
  Linking: { openSettings: boundary.openSettings }, Alert: { alert: boundary.alert },
  Pressable: ({ children, onPress, accessibilityRole, accessibilityLabel, disabled }: { children?: ReactNode; onPress?: () => void; accessibilityRole?: string; accessibilityLabel?: string; disabled?: boolean }) => <button role={accessibilityRole} aria-label={accessibilityLabel} onClick={onPress} disabled={disabled}>{children}</button>,
}));
import { ProfileSettingsSheet, SettingsSignOut } from "../src/features/profile/ProfileSettingsSheet.tsx";

beforeEach(() => {
  boundary.session.status = "authenticated"; boundary.session.sessionBinding = "settings-session-A";
  boundary.session.busy = false; boundary.session.operation = null; boundary.session.message = "";
  boundary.session.signOut.mockReset().mockResolvedValue(); boundary.openSettings.mockReset().mockResolvedValue(); boundary.alert.mockReset();
});
afterEach(cleanup);
const actions = () => ({ onClose: vi.fn(), onAccount: vi.fn(), onRealName: vi.fn(), onAddresses: vi.fn() });
const confirm = () => boundary.alert.mock.calls.at(-1)![2].find((button: { style?: string }) => button.style === "destructive").onPress();

it("groups settings into Account and General cards, removes redundant entries and closes before navigating", () => {
  const calls = actions();
  const view = render(
    <ProfileSettingsSheet
      {...calls}
      visible
      reducedMotion
      maxHeight={700}
      realNameStatus="approved"
      notificationSummary="已开 2 项"
      preferences={<span>关注提醒</span>}
    />,
  );
  expect(view.getByText("账号")).toBeDefined();
  expect(view.getByText("通用")).toBeDefined();
  expect(view.getByText("已开 2 项")).toBeDefined();
  expect(view.queryByText("创作偏好")).toBeNull();
  expect(view.queryByText("浏览记录")).toBeNull();
  expect(view.queryByText("消息中心")).toBeNull();
  expect(view.queryByText("声音与振动")).toBeNull();
  expect(view.queryByText("账号、隐私与安全")).toBeNull();
  expect(view.getByRole("button", { name: "退出登录" })).toBeDefined();
  for (const [name, callback] of [
    ["账号与安全", calls.onAccount],
    ["实名与认证，已认证", calls.onRealName],
    ["收货地址", calls.onAddresses],
  ] as const) {
    fireEvent.click(view.getByRole("button", { name }));
    expect(callback).toHaveBeenCalledOnce();
    expect(calls.onClose.mock.invocationCallOrder.at(-1)!).toBeLessThan(callback.mock.invocationCallOrder[0]!);
  }
});

it("navigates to in-sheet notifications sub-view, merges OS notification settings, and resets on close", async () => {
  const calls = actions();
  const view = render(
    <ProfileSettingsSheet
      {...calls}
      visible
      reducedMotion
      maxHeight={700}
      notificationSummary="已开启"
      preferences={<span>应用内关注开关</span>}
    />,
  );
  expect(view.queryByText(/系统推送尚未启用/)).toBeNull();
  expect(view.queryByText("关于与合规")).toBeNull();
  expect(view.getByRole("button", { name: "关于具象" })).toBeDefined();

  // Main sheet does not call OS settings directly; tapping 消息通知 enters the sub-view.
  fireEvent.click(view.getByRole("button", { name: "消息通知" }));
  expect(boundary.openSettings).not.toHaveBeenCalled();
  expect(view.getByText("应用内提醒")).toBeDefined();
  expect(view.getByText("应用内关注开关")).toBeDefined();
  expect(view.getByText("系统推送")).toBeDefined();
  expect(view.getByText("去设置")).toBeDefined();
  expect(view.queryByText("声音与振动")).toBeNull();

  // Single merged 系统通知与声音 row opens OS settings and reports failure cleanly.
  fireEvent.click(view.getByRole("button", { name: "系统通知与声音" }));
  await waitFor(() => expect(boundary.openSettings).toHaveBeenCalledOnce());
  await act(async () => {});
  boundary.openSettings.mockRejectedValueOnce(new Error("OS settings unavailable"));
  fireEvent.click(view.getByRole("button", { name: "系统通知与声音" }));
  await waitFor(() => expect(view.getByText(/无法打开手机设置/)).toBeDefined());
  expect(boundary.openSettings).toHaveBeenCalledTimes(2);

  // Back button returns to main sheet; closing while on sub-view resets to main when reopened.
  fireEvent.click(view.getByRole("button", { name: "返回设置" }));
  expect(view.getByRole("button", { name: "账号与安全" })).toBeDefined();

  fireEvent.click(view.getByRole("button", { name: "消息通知" }));
  expect(view.getByText("系统推送")).toBeDefined();
  view.rerender(<ProfileSettingsSheet {...calls} visible={false} reducedMotion maxHeight={700} preferences={<span>应用内关注开关</span>} />);
  view.rerender(<ProfileSettingsSheet {...calls} visible reducedMotion maxHeight={700} preferences={<span>应用内关注开关</span>} />);
  expect(view.getByRole("button", { name: "账号与安全" })).toBeDefined();
  expect(view.queryByText("系统推送")).toBeNull();
});

it("requires sign-out confirmation and rejects a stale account confirmation", async () => {
  const view = render(<SettingsSignOut onSignedOut={vi.fn()} />);
  fireEvent.click(view.getByRole("button", { name: "退出登录" })); expect(boundary.session.signOut).not.toHaveBeenCalled();
  expect(boundary.alert.mock.calls[0]![2].some((button: { style?: string }) => button.style === "cancel")).toBe(true);
  boundary.session = { ...boundary.session, sessionBinding: "settings-session-B" };
  view.rerender(<SettingsSignOut onSignedOut={vi.fn()} />);
  await act(async () => confirm()); expect(boundary.session.signOut).not.toHaveBeenCalled();
});

it("waits for session authority before closing, preserves an error and permits retry", async () => {
  const onSignedOut = vi.fn(); const view = render(<SettingsSignOut onSignedOut={onSignedOut} />);
  fireEvent.click(view.getByRole("button", { name: "退出登录" })); await act(async () => confirm());
  expect(onSignedOut).not.toHaveBeenCalled(); expect(view.getByText(/退出登录未完成/)).toBeDefined();
  fireEvent.click(view.getByRole("button", { name: "退出登录" })); await act(async () => confirm());
  expect(boundary.session.signOut).toHaveBeenCalledTimes(2);
  boundary.session.status = "signed-out";
  view.rerender(<SettingsSignOut onSignedOut={onSignedOut} />);
  await waitFor(() => expect(onSignedOut).toHaveBeenCalledOnce());
});

it("does not submit duplicate sign-outs while the first request is pending", async () => {
  let finish!: () => void; boundary.session.signOut.mockImplementationOnce(() => new Promise<void>(resolve => { finish = resolve; }));
  const view = render(<SettingsSignOut onSignedOut={vi.fn()} />);
  fireEvent.click(view.getByRole("button", { name: "退出登录" })); const confirmation = confirm;
  act(() => { confirmation(); confirmation(); });
  expect(boundary.session.signOut).toHaveBeenCalledOnce(); await act(async () => finish());
});
