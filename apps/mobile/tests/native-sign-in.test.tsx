import { act, cleanup, fireEvent, render } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { MobileApiError } from "../src/platform/network/apiError";
import { createNativeSignIn, NativeSignInError, type NativeSignIn, type NativeSignInAvailability } from "../src/platform/auth/nativeSignIn";
import { NativeSignInForm } from "../src/features/account/NativeSignInForm";
import { nativeSignInCopy as copy, nativeSignInErrors } from "../src/shared/messages/nativeSignIn";

afterEach(() => { cleanup(); vi.useRealTimers(); });
const availability: NativeSignInAvailability = { password: true, sms: true, policy: { version: "2026-10", termsUrl: "https://example.invalid/t", privacyUrl: "https://example.invalid/p" } };

describe("in-app sign-in adapter", () => {
  const session = { signInWithNativeChallenge: vi.fn(async (authorize: (c: string, s: AbortSignal) => Promise<string>, signal: AbortSignal) => {
    expect(await authorize("P".repeat(43), signal)).toBe("code-1");
  }) };
  it("binds SMS codes to one per-form value, sends the PKCE challenge only at sign-in and keeps the gateway contract", async () => {
    const calls: { path: string; body: Record<string, string> }[] = [];
    const api = { request: vi.fn(async (path: string, options: { body?: Record<string, string> }) => {
      calls.push({ path, body: options.body ?? {} });
      if (path.endsWith("/sms")) return { sms_challenge: "S".repeat(43), expires_in: 300, resend_after: 60 };
      return { authorization_code: "code-1", registered: true };
    }), requestWithMetadata: vi.fn() };
    const signIn = createNativeSignIn({ api: api as never, createBinding: async () => "B".repeat(43) });
    const sent = await signIn.sendCode("+8613800138000", "login", new AbortController().signal);
    expect(sent).toEqual({ challengeId: "S".repeat(43), expiresInSeconds: 300, resendAfterSeconds: 60 });
    expect(calls[0]).toEqual({ path: "/api/mobile-auth/sms", body: { client_id: "ido-mobile", login_hint: "+8613800138000", purpose: "login", sms_binding: "B".repeat(43) } });
    const result = await signIn.signInWithCode(session, { phone: "+8613800138000", challengeId: sent.challengeId, code: "123456", consentVersion: "2026-10" }, new AbortController().signal);
    expect(result).toEqual({ registered: true });
    expect(calls[1]!.body).toEqual({ client_id: "ido-mobile", response_type: "code", code_challenge: "P".repeat(43), code_challenge_method: "S256",
      login_hint: "+8613800138000", sms_challenge: "S".repeat(43), sms_code: "123456", sms_binding: "B".repeat(43), consent: "2026-10" });
    await signIn.signInWithPassword(session, { phone: "+8613800138000", password: "pass2026" }, new AbortController().signal);
    expect(calls[2]!.body).toMatchObject({ password: "pass2026", scope: "openid profile email" }); expect(calls[2]!.body.sms_binding).toBeUndefined();
  });
  it("maps gateway error codes and never treats a missing code as success", async () => {
    for (const [code, expected] of [["INVALID_CODE", "INVALID_CODE"], ["SLOW_DOWN", "RATE_LIMITED"], ["INSUFFICIENT_AUTHORIZATION", "SECOND_FACTOR"], ["SOMETHING", "UNAVAILABLE"]] as const) {
      const api = { request: async () => { throw new MobileApiError({ kind: "server", code, message: "x", status: 400 }); }, requestWithMetadata: vi.fn() };
      const signIn = createNativeSignIn({ api: api as never, createBinding: async () => "B".repeat(43) });
      await expect(signIn.sendCode("+8613800138000", "login", new AbortController().signal)).rejects.toMatchObject({ code: expected });
    }
    const empty = createNativeSignIn({ api: { request: async () => ({}), requestWithMetadata: vi.fn() } as never, createBinding: async () => "B".repeat(43) });
    const noCode = { signInWithNativeChallenge: async (authorize: (c: string, s: AbortSignal) => Promise<string>, signal: AbortSignal) => { await authorize("P".repeat(43), signal); } };
    await expect(empty.signInWithPassword(noCode, { phone: "+8613800138000", password: "x" }, new AbortController().signal)).rejects.toBeInstanceOf(NativeSignInError);
  });
});

function fakeSignIn(overrides: Partial<NativeSignIn> = {}) {
  return {
    availability: vi.fn(), sendCode: vi.fn(async () => ({ challengeId: "S".repeat(43), expiresInSeconds: 300, resendAfterSeconds: 60 })),
    signInWithCode: vi.fn(async () => ({ registered: true })), signInWithPassword: vi.fn(async () => ({ registered: false })),
    resetPassword: vi.fn(async () => ({ registered: false })), ...overrides,
  } as unknown as NativeSignIn & Record<string, ReturnType<typeof vi.fn>>;
}
const session = { signInWithNativeChallenge: vi.fn() };
const consent = `${copy.consentPrefix}${copy.terms}${copy.and}${copy.privacy}`;
const flush = () => act(async () => { await Promise.resolve(); await Promise.resolve(); });

describe("one-page sign-in form", () => {
  it("going to the background keeps a sent code and its resend countdown, but clears passwords", async () => {
    const { nativeEvents } = await import("./native-test-boundary.tsx");
    const signIn = fakeSignIn();
    const view = render(<NativeSignInForm signIn={signIn} session={session} availability={availability} onOtherMethod={() => undefined} />);
    fireEvent.change(view.getByLabelText(copy.phone), { target: { value: "13800138000" } });
    fireEvent.click(view.getByRole("button", { name: copy.send })); await flush();
    fireEvent.change(view.getByLabelText(copy.code), { target: { value: "123456" } });
    act(() => { for (const callback of nativeEvents.activity) callback("background"); });
    act(() => { for (const callback of nativeEvents.activity) callback("active"); });
    expect(view.queryByRole("button", { name: copy.send })).toBeNull();
    expect((view.getByLabelText(copy.code) as HTMLInputElement).value).toBe("123456");
  });
  it("SMS sign-in needs a sent code and consent, then signs in (registering a new phone)", async () => {
    const signIn = fakeSignIn();
    const view = render(<NativeSignInForm signIn={signIn} session={session} availability={availability} onOtherMethod={() => undefined} />);
    fireEvent.change(view.getByLabelText(copy.phone), { target: { value: "138 0013 8000" } });
    fireEvent.click(view.getByRole("button", { name: copy.submitCode }));
    expect(view.getByText(copy.requestCodeFirst)).toBeDefined();
    fireEvent.click(view.getByRole("button", { name: copy.send })); await flush();
    expect(signIn.sendCode).toHaveBeenCalledWith("+8613800138000", "login", expect.any(AbortSignal));
    expect(view.getByRole("button", { name: copy.resend(60) })).toBeDefined();
    fireEvent.change(view.getByLabelText(copy.code), { target: { value: "12a3456" } });
    fireEvent.click(view.getByRole("button", { name: copy.submitCode }));
    expect(view.getByText(copy.consentRequired)).toBeDefined();
    expect(signIn.signInWithCode).not.toHaveBeenCalled();
    fireEvent.click(view.getByRole("button", { name: consent })); fireEvent.click(view.getByRole("button", { name: copy.submitCode })); await flush();
    expect(signIn.signInWithCode).toHaveBeenCalledWith(session, { phone: "+8613800138000", challengeId: "S".repeat(43), code: "123456", consentVersion: "2026-10" }, expect.any(AbortSignal));
    expect(view.getByText(copy.registered)).toBeDefined();
  });
  it("a refused code is cleared and must be requested again", async () => {
    const signIn = fakeSignIn({ signInWithCode: vi.fn(async () => { throw new NativeSignInError("INVALID_CODE"); }) as never });
    const view = render(<NativeSignInForm signIn={signIn} session={session} availability={availability} onOtherMethod={() => undefined} />);
    fireEvent.change(view.getByLabelText(copy.phone), { target: { value: "13800138000" } });
    fireEvent.click(view.getByRole("button", { name: copy.send })); await flush();
    fireEvent.change(view.getByLabelText(copy.code), { target: { value: "123456" } }); fireEvent.click(view.getByRole("button", { name: consent }));
    fireEvent.click(view.getByRole("button", { name: copy.submitCode })); await flush();
    expect(view.getByText(nativeSignInErrors.INVALID_CODE)).toBeDefined();
    expect((view.getByLabelText(copy.code) as HTMLInputElement).value).toBe("");
    fireEvent.change(view.getByLabelText(copy.code), { target: { value: "654321" } }); fireEvent.click(view.getByRole("button", { name: copy.submitCode }));
    expect(view.getByText(copy.requestCodeFirst)).toBeDefined();
  });
  it("password sign-in clears the password from the form; reset enforces the consumer rule", async () => {
    const signIn = fakeSignIn();
    const view = render(<NativeSignInForm signIn={signIn} session={session} availability={availability} onOtherMethod={() => undefined} />);
    fireEvent.click(view.getByRole("button", { name: copy.passwordTab }));
    fireEvent.change(view.getByLabelText(copy.phone), { target: { value: "13800138000" } });
    fireEvent.change(view.getByLabelText(copy.password), { target: { value: "pass2026" } });
    fireEvent.click(view.getByRole("button", { name: copy.submitPassword })); await flush();
    expect(signIn.signInWithPassword).toHaveBeenCalledWith(session, { phone: "+8613800138000", password: "pass2026" }, expect.any(AbortSignal));
    expect((view.getByLabelText(copy.password) as HTMLInputElement).value).toBe("");
    fireEvent.click(view.getByRole("button", { name: copy.forgot }));
    expect(view.getByText(copy.resetTitle)).toBeDefined();
    fireEvent.click(view.getByRole("button", { name: copy.send })); await flush();
    expect(signIn.sendCode).toHaveBeenCalledWith("+8613800138000", "reset", expect.any(AbortSignal));
    fireEvent.change(view.getByLabelText(copy.code), { target: { value: "123456" } });
    fireEvent.change(view.getByLabelText(copy.newPassword), { target: { value: "onlyletters" } });
    fireEvent.click(view.getByRole("button", { name: copy.submitReset }));
    expect(view.getByText(copy.weakPassword)).toBeDefined();
    fireEvent.change(view.getByLabelText(copy.newPassword), { target: { value: "newpass2026" } });
    fireEvent.click(view.getByRole("button", { name: copy.submitReset })); await flush();
    expect(signIn.resetPassword).toHaveBeenCalledWith(session, { phone: "+8613800138000", challengeId: "S".repeat(43), code: "123456", newPassword: "newpass2026" }, expect.any(AbortSignal));
  });
  it("without SMS only the password tab is offered, with no reset; other methods stay reachable", () => {
    const other = vi.fn();
    const view = render(<NativeSignInForm signIn={fakeSignIn()} session={session} availability={{ ...availability, sms: false }} onOtherMethod={other} />);
    expect(view.queryByRole("button", { name: copy.codeTab })).toBeNull(); expect(view.getByRole("button", { name: copy.passwordTab })).toBeDefined();
    expect(view.getByText(copy.smsComing)).toBeDefined();
    expect(view.queryByRole("button", { name: copy.forgot })).toBeNull();
    fireEvent.click(view.getByRole("button", { name: copy.otherMethod }));
    expect(other).toHaveBeenCalledTimes(1);
  });
});

it("bound-account password form cannot edit its phone or enter registration and completes only after reset", async () => {
  const signIn = fakeSignIn(), complete = vi.fn();
  const view = render(<NativeSignInForm signIn={signIn} session={session} availability={availability} onOtherMethod={() => undefined}
    resetAccount={{ phone: "+8613800138000", onComplete: complete }} />);
  expect(view.queryByRole("button", { name: copy.backToSignIn })).toBeNull();
  expect(view.queryByRole("button", { name: copy.codeTab })).toBeNull();
  fireEvent.change(view.getByLabelText(copy.phone), { target: { value: "13900139000" } });
  fireEvent.click(view.getByRole("button", { name: copy.send })); await flush();
  expect(signIn.sendCode).toHaveBeenCalledWith("+8613800138000", "reset", expect.any(AbortSignal));
  fireEvent.change(view.getByLabelText(copy.code), { target: { value: "123456" } });
  fireEvent.change(view.getByLabelText(copy.newPassword), { target: { value: "Synthetic2026" } });
  fireEvent.click(view.getByRole("button", { name: "确认修改密码" })); await flush();
  expect(signIn.resetPassword).toHaveBeenCalledWith(session, expect.objectContaining({ phone: "+8613800138000", newPassword: "Synthetic2026" }), expect.any(AbortSignal));
  expect(signIn.signInWithCode).not.toHaveBeenCalled();
  expect(complete).toHaveBeenCalledTimes(1);
  expect((view.getByLabelText(copy.newPassword) as HTMLInputElement).value).toBe("");
});


it.each([
  ["PASSWORD_RESET_CONFIRMATION_REQUIRED", { passwordChanged: true }, "PASSWORD_CHANGED_CONFIRMATION_REQUIRED"],
  ["INSUFFICIENT_AUTHORIZATION", { passwordChanged: true }, "PASSWORD_CHANGED_CONFIRMATION_REQUIRED"],
  ["PASSWORD_RESET_OUTCOME_UNKNOWN", { confirmationRequired: true, outcome: "unknown" }, "PASSWORD_RESULT_UNCONFIRMED"],
] as const)("preserves password mutation uncertainty from %s", async (code, details, expected) => {
  const api = { request: async () => { throw new MobileApiError({ kind: "server", code, details, message: "not exposed", status: 503 }); }, requestWithMetadata: vi.fn() };
  const signIn = createNativeSignIn({ api: api as never, createBinding: async () => "B".repeat(43) });
  const authorizeSession = { signInWithNativeChallenge: async (authorize: (c: string, s: AbortSignal) => Promise<string>, signal: AbortSignal) => { await authorize("P".repeat(43), signal); } };
  await expect(signIn.resetPassword(authorizeSession, { phone: "+8613800138000", code: "123456", challengeId: "S".repeat(43), newPassword: "Synthetic2026" }, new AbortController().signal)).rejects.toMatchObject({ code: expected });
});

it("bound password SMS cooldown survives background and late cancelled reset never calls completion", async () => {
  const { nativeEvents } = await import("./native-test-boundary.tsx");
  vi.useFakeTimers();
  let finish!: () => void;
  const signIn = fakeSignIn({ resetPassword: vi.fn(() => new Promise(resolve => { finish = () => resolve({ registered: false }); })) }), complete = vi.fn();
  const view = render(<NativeSignInForm signIn={signIn} session={session} availability={availability} onOtherMethod={() => undefined} resetAccount={{ phone: "+8613800138000", onComplete: complete }} />);
  fireEvent.click(view.getByRole("button", { name: copy.send })); await flush();
  fireEvent.click(view.getByRole("button", { name: copy.resend(60) }));
  expect(signIn.sendCode).toHaveBeenCalledTimes(1);
  act(() => { vi.advanceTimersByTime(10000); for (const callback of nativeEvents.activity) callback("background"); });
  expect(view.getByRole("button", { name: copy.resend(50) })).toBeDefined();
  act(() => { for (const callback of nativeEvents.activity) callback("active"); });
  fireEvent.change(view.getByLabelText(copy.code), { target: { value: "123456" } });
  fireEvent.change(view.getByLabelText(copy.newPassword), { target: { value: "Synthetic2026" } });
  fireEvent.click(view.getByRole("button", { name: "确认修改密码" })); await flush();
  view.unmount();
  await act(async () => { finish(); });
  expect(complete).not.toHaveBeenCalled();
  expect(signIn.resetPassword.mock.calls[0]?.[2].aborted).toBe(true);
});

it("discards a code response arriving after leaving the password page", async () => {
  let finish!: () => void;
  const signIn = fakeSignIn({ sendCode: vi.fn(() => new Promise(resolve => { finish = () => resolve({ challengeId: "S".repeat(43), expiresInSeconds: 300, resendAfterSeconds: 60 }); })) });
  const view = render(<NativeSignInForm signIn={signIn} session={session} availability={availability} onOtherMethod={() => undefined} resetAccount={{ phone: "+8613800138000", onComplete: vi.fn() }} />);
  fireEvent.click(view.getByRole("button", { name: copy.send }));
  view.unmount(); await act(async () => finish());
  expect(signIn.sendCode.mock.calls[0]?.[2].aborted).toBe(true);
});
