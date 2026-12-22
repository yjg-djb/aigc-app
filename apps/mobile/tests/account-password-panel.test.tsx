import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
vi.mock("../src/platform/auth/mobileOidcAdapter.ts", () => ({ describeMobileSessionError: () => "已取消修改密码。" }));
import { AccountPasswordPanel } from "../src/features/account/AccountPasswordPanel.tsx";
const native = vi.hoisted(() => ({ availability: vi.fn(), sendCode: vi.fn(), resetPassword: vi.fn() }));
vi.mock("../src/platform/auth/nativeSignIn.ts", async importOriginal => ({ ...await importOriginal<typeof import("../src/platform/auth/nativeSignIn.ts")>(), createNativeSignIn: () => native }));
afterEach(() => { cleanup(); vi.clearAllMocks(); });
it("awaits the actual password operation before showing success and prevents duplicate presses", async () => {
  let finish!: () => void;
  const changePassword = vi.fn(() => new Promise<void>(resolve => { finish = resolve; }));
  render(<AccountPasswordPanel disabled={false} changePassword={changePassword} />);
  expect(screen.queryByRole("heading", { name: "修改密码" })).toBeNull();
  expect(screen.queryByText("修改密码")).toBeNull();
  fireEvent.click(screen.getByRole("button", { name: "验证身份并修改密码" }));
  expect(screen.queryByText("密码已修改，当前账号已重新验证。")).toBeNull();
  fireEvent.click(screen.getByRole("button", { name: "正在完成密码修改…" }));
  expect(changePassword).toHaveBeenCalledTimes(1);
  await act(async () => finish());
  expect(screen.getByText("密码已修改，当前账号已重新验证。")).toBeTruthy();
});
it("makes cancellation visible and allows retry without reporting success", async () => {
  const changePassword = vi.fn(async () => { throw new Error("cancelled"); });
  render(<AccountPasswordPanel disabled={false} changePassword={changePassword} />);
  fireEvent.click(screen.getByRole("button", { name: "验证身份并修改密码" }));
  await waitFor(() => expect(screen.getByText("已取消修改密码。")).toBeTruthy());
  expect(screen.queryByText("密码已修改，当前账号已重新验证。")).toBeNull();
  expect((screen.getByRole("button", { name: "验证身份并修改密码" }) as HTMLButtonElement).disabled).toBe(false);
});


it("external account verification disables the mounted SMS form without consuming its code or password", async () => {
  const { nativeSignInCopy: copy } = await import("../src/shared/messages/nativeSignIn.ts");
  const phone = "+8613800138000", sessionBinding = "current-password-account-binding";
  native.availability.mockResolvedValue({ password: true, sms: true, policy: { version: "synthetic", termsUrl: "https://example.invalid/t", privacyUrl: "https://example.invalid/p" } });
  native.sendCode.mockResolvedValue({ challengeId: "S".repeat(43), expiresInSeconds: 300, resendAfterSeconds: 60 });
  native.resetPassword.mockResolvedValue({ registered: false });
  const readPasswordAccount = vi.fn(async () => ({ phone, sessionBinding }));
  const changePasswordWithNativeChallenge = vi.fn(async () => undefined), changePassword = vi.fn(async () => undefined);
  const panel = (disabled: boolean) => <AccountPasswordPanel disabled={disabled} sessionBinding={sessionBinding} readPasswordAccount={readPasswordAccount}
    changePasswordWithNativeChallenge={changePasswordWithNativeChallenge} changePassword={changePassword} />;
  const view = render(panel(true));
  await waitFor(() => expect(screen.getByRole("button", { name: copy.send })).toBeTruthy());
  expect((screen.getByRole("button", { name: copy.send }) as HTMLButtonElement).disabled).toBe(true);
  fireEvent.click(screen.getByRole("button", { name: copy.send }));
  expect(native.sendCode).not.toHaveBeenCalled();
  view.rerender(panel(false));
  fireEvent.click(screen.getByRole("button", { name: copy.send }));
  await waitFor(() => expect(screen.getByRole("button", { name: copy.resend(60) })).toBeTruthy());
  fireEvent.change(screen.getByLabelText(copy.code), { target: { value: "123456" } });
  fireEvent.change(screen.getByLabelText(copy.newPassword), { target: { value: "Synthetic2026" } });
  view.rerender(panel(true));
  expect((screen.getByRole("button", { name: "确认修改密码" }) as HTMLButtonElement).disabled).toBe(true);
  // Exercise the hook guard independently of the disabled button (a late keyboard submit).
  fireEvent.keyDown(screen.getByLabelText(copy.newPassword), { key: "Enter" });
  fireEvent.change(screen.getByLabelText(copy.code), { target: { value: "654321" } });
  expect(native.resetPassword).not.toHaveBeenCalled();
  expect((screen.getByLabelText(copy.code) as HTMLInputElement).value).toBe("123456");
  expect((screen.getByLabelText(copy.newPassword) as HTMLInputElement).value).toBe("Synthetic2026");
  view.rerender(panel(false));
  fireEvent.click(screen.getByRole("button", { name: "确认修改密码" }));
  await waitFor(() => expect(native.resetPassword).toHaveBeenCalledTimes(1));
  expect(native.resetPassword).toHaveBeenCalledWith(expect.any(Object), { phone, challengeId: "S".repeat(43), code: "123456", newPassword: "Synthetic2026" }, expect.any(AbortSignal));
  expect(native.sendCode).toHaveBeenCalledTimes(1);
  expect(screen.getByText("密码已修改，当前账号已重新验证。")).toBeTruthy();
});
