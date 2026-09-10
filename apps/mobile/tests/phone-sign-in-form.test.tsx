import { act, cleanup, fireEvent, render, waitFor } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { PhoneSignInForm } from "../spikes/first-party-phone-auth/src/PhoneSignInForm";
import type { PhoneSignInAdapter } from "../spikes/first-party-phone-auth/src/phoneSignInContract";
import { nativeEvents } from "./native-test-boundary";

afterEach(cleanup);
function adapter(): PhoneSignInAdapter {
  return { passwordAvailable: true, smsAvailable: true,
    requestSms: vi.fn(async () => ({ challengeId: "synthetic-id", expiresInSeconds: 300, resendAfterSeconds: 60 })),
    submit: vi.fn(async () => {}),
  };
}
it("does not submit or send SMS on entry; unavailable SMS stays disabled", () => {
  const port = adapter(); port.smsAvailable = false;
  const view = render(<PhoneSignInForm adapter={port} />);
  fireEvent.click(view.getByRole("button", { name: "验证码登录" }));
  fireEvent.click(view.getByRole("button", { name: "获取验证码" }));
  expect(port.requestSms).not.toHaveBeenCalled(); expect(port.submit).not.toHaveBeenCalled();
  expect(view.getByText("短信登录暂未开放。")).toBeDefined();
});
it("validates phone before any SMS request", () => {
  const port = adapter(); const view = render(<PhoneSignInForm adapter={port} />);
  fireEvent.click(view.getByRole("button", { name: "获取验证码" }));
  expect(port.requestSms).not.toHaveBeenCalled(); expect(view.getByText("请输入有效的中国大陆手机号。")).toBeDefined();
});
it("submits password exactly once and clears the password field", async () => {
  const port = adapter(); const view = render(<PhoneSignInForm adapter={port} />);
  fireEvent.click(view.getByRole("button", { name: "密码登录" }));
  fireEvent.change(view.getByLabelText("手机号"), { target: { value: "13800138000" } });
  fireEvent.change(view.getByLabelText("密码"), { target: { value: " synthetic-password " } });
  fireEvent.click(view.getByRole("button", { name: "登录" }));
  await waitFor(() => expect(port.submit).toHaveBeenCalledTimes(1));
  expect(port.submit).toHaveBeenCalledWith({ method: "password", phone: "+8613800138000", password: " synthetic-password " }, expect.any(AbortSignal));
  expect((view.getByLabelText("密码") as HTMLInputElement).value).toBe("");
});
it("OTP is tied to the requested phone and cannot survive a phone change", async () => {
  const port = adapter(); const view = render(<PhoneSignInForm adapter={port} />);
  fireEvent.change(view.getByLabelText("手机号"), { target: { value: "13800138000" } });
  fireEvent.click(view.getByRole("button", { name: "获取验证码" }));
  await waitFor(() => expect(view.getByText("60 秒后可重新获取")).toBeDefined());
  fireEvent.change(view.getByLabelText("手机号"), { target: { value: "13900139000" } });
  fireEvent.change(view.getByLabelText("短信验证码"), { target: { value: "123456" } });
  fireEvent.click(view.getByRole("button", { name: "登录" }));
  expect(port.submit).not.toHaveBeenCalled(); expect(view.getByText("请先获取验证码，过期后需重新获取。")).toBeDefined();
});
it("backgrounding cancels a pending request and clears visible credentials", async () => {
  const port = adapter(); port.submit = vi.fn(() => new Promise(() => {}));
  const view = render(<PhoneSignInForm adapter={port} />);
  fireEvent.click(view.getByRole("button", { name: "密码登录" }));
  fireEvent.change(view.getByLabelText("手机号"), { target: { value: "13800138000" } });
  fireEvent.change(view.getByLabelText("密码"), { target: { value: "synthetic-password" } });
  fireEvent.click(view.getByRole("button", { name: "登录" }));
  act(() => { for (const notify of nativeEvents.activity) notify("background"); });
  expect(vi.mocked(port.submit).mock.calls[0]![1].aborted).toBe(true);
  expect((view.getByLabelText("密码") as HTMLInputElement).value).toBe("");
  view.unmount();
  expect(nativeEvents.activity.size).toBe(0);
});
it("provider error text is never rendered", async () => {
  const port = adapter(); port.requestSms = vi.fn(async () => { throw Error("synthetic-private-payload"); });
  const view = render(<PhoneSignInForm adapter={port} />);
  fireEvent.change(view.getByLabelText("手机号"), { target: { value: "13800138000" } });
  fireEvent.click(view.getByRole("button", { name: "获取验证码" }));
  await waitFor(() => expect(view.getByText("登录操作未完成，请检查输入或稍后重试。")).toBeDefined());
  expect(view.queryByText("synthetic-private-payload")).toBeNull();
});
