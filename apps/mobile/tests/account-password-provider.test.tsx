import { act, cleanup, render, waitFor } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import type { MobileApiClient } from "../src/platform/network/apiClient.ts";
import { createMobileApiClient } from "../src/platform/network/apiClient.ts";
const fixture = vi.hoisted(() => ({ client: null as MobileApiClient | null, readSummary: vi.fn(), changePassword: vi.fn(), nativePassword: vi.fn() }));
vi.mock("../src/platform/auth/mobileOidcAdapter.ts", () => ({ mobileOidcAdapter: { readSummary: fixture.readSummary, changePassword: fixture.changePassword, signInWithNativeChallenge: fixture.nativePassword }, describeMobileSessionError: () => "密码操作未完成" }));
vi.mock("../src/shared/api/mobileApi.ts", () => ({ registerMobileApiSessionProvider: vi.fn(), mobileApi: {
  request: (...args: Parameters<MobileApiClient["request"]>) => fixture.client!.request(...args),
  requestWithMetadata: (...args: Parameters<MobileApiClient["requestWithMetadata"]>) => fixture.client!.requestWithMetadata(...args),
} }));
import { MobileSessionProvider, useMobileSession } from "../src/platform/auth/MobileSessionProvider.tsx";
afterEach(() => { cleanup(); vi.resetAllMocks(); fixture.client = null; });

async function mountSession() {
  const summary = { present: true, sessionBinding: "synthetic-password-current-account", expiresAt: "2026-12-01T00:00:00Z" };
  const raw = { profile: { display_name: "Synthetic account", bio: null, avatar_url: null, version: 1, account_status: "active", updated_at: null },
    preferences: { auto_save_creations: true, publish_public_by_default: false, personalized_recommendations: false, analytics_consent: false, discoverable_profile: false, version: 1, updated_at: null }, exports: [], deletion: null };
  fixture.readSummary.mockImplementation(async () => ({ ...summary }));
  const fetcher = vi.fn(async () => new Response(JSON.stringify(raw), { status: 200, headers: { "Content-Type": "application/json", "X-Request-Id": "password-account-verified" } }));
  fixture.client = createMobileApiClient({ configuration: { status: "configured", baseUrl: "https://synthetic.invalid", timeoutMs: 1000 }, metadata: { platform: "ios", version: "synthetic" },
    sessionProvider: { readAccessSession: async () => ({ accessToken: "synthetic-token", sessionBinding: summary.sessionBinding }), recoverAccessSession: async () => null }, fetchImplementation: fetcher });
  let session!: ReturnType<typeof useMobileSession>;
  function Probe() { session = useMobileSession(); return <output>{session.status}</output>; }
  render(<MobileSessionProvider><Probe /></MobileSessionProvider>);
  await waitFor(() => expect(session.status).toBe("authenticated"));
  return { current: () => session, summary, fetcher };
}

it("revalidates the account after password completion, with serial identity operations", async () => {
  const { current, summary, fetcher } = await mountSession();
  let release!: () => void;
  fixture.changePassword.mockImplementation(async () => { await new Promise<void>(resolve => { release = resolve; }); summary.sessionBinding = "oidc-session:password-verified-account"; return { ...summary }; });
  let pending!: Promise<void>;
  act(() => { pending = current().changePassword(); });
  await waitFor(() => expect(current().operation).toBe("change-password"));
  await expect(current().changePassword()).rejects.toThrow();
  const reads = fetcher.mock.calls.length;
  await act(async () => { release(); await pending; });
  expect(current().status).toBe("authenticated");
  expect(current().sessionBinding).toBe(summary.sessionBinding);
  expect(current().message).toContain("密码已修改");
  expect(fetcher.mock.calls.length).toBeGreaterThan(reads);
  expect(fixture.changePassword).toHaveBeenCalledTimes(1);
});

it("preserves the verified account when password action is cancelled", async () => {
  const { current, summary } = await mountSession();
  fixture.changePassword.mockRejectedValue(new Error("cancelled"));
  await act(async () => { await expect(current().changePassword()).rejects.toThrow(); });
  expect(current().status).toBe("authenticated");
  expect(current().operation).toBeNull();
  expect(current().sessionBinding).toBe(summary.sessionBinding);
  expect(current().accountRead.status).toBe("ready");
  expect(current().message).not.toContain("密码已修改");
});

it("does not announce completion when authoritative account reread fails", async () => {
  const { current, summary, fetcher } = await mountSession();
  fixture.changePassword.mockImplementation(async () => { summary.sessionBinding = "oidc-session:password-followup-failure"; return { ...summary }; });
  fetcher.mockResolvedValue(new Response(JSON.stringify({ code: "TEMPORARY_UNAVAILABLE" }), { status: 503, headers: { "Content-Type": "application/json", "X-Request-Id": "failed-account-read" } }));
  await act(async () => { await expect(current().changePassword()).rejects.toThrow(); });
  expect(current().status).toBe("unverified");
  expect(current().account).toBeNull();
  expect(current().message).not.toContain("密码已修改");
});


it("keeps the password page and verified account for a rejected SMS code", async () => {
  const { NativeSignInError } = await import("../src/platform/auth/nativeSignIn.ts");
  const { current, summary } = await mountSession();
  fixture.nativePassword.mockRejectedValue(new NativeSignInError("INVALID_CODE"));
  await act(async () => { await expect(current().changePasswordWithNativeChallenge({ sessionBinding: summary.sessionBinding, phone: "+8613800138000" }, async () => "unused", new AbortController().signal)).rejects.toMatchObject({ code: "INVALID_CODE" }); });
  expect(current().status).toBe("authenticated");
  expect(current().accountRead.status).toBe("ready");
  expect(current().account).not.toBeNull();
  expect(current().operation).toBeNull();
  expect(current().sessionBinding).toBe(summary.sessionBinding);
});

it.each(["PASSWORD_CHANGED_CONFIRMATION_REQUIRED", "PASSWORD_RESULT_UNCONFIRMED", "PASSWORD_SESSION_CLEANUP_FAILED"] as const)("requires verification when password operation returns %s", async code => {
  const { NativeSignInError } = await import("../src/platform/auth/nativeSignIn.ts");
  const { nativeSignInErrors } = await import("../src/shared/messages/nativeSignIn.ts");
  const { current, summary } = await mountSession();
  fixture.nativePassword.mockRejectedValue(new NativeSignInError(code));
  await act(async () => { await expect(current().changePasswordWithNativeChallenge({ sessionBinding: summary.sessionBinding, phone: "+8613800138000" }, async () => "unused", new AbortController().signal)).rejects.toMatchObject({ code }); });
  expect(current().status).toBe("unverified");
  expect(current().account).toBeNull();
  expect(current().message).toBe(nativeSignInErrors[code]);
});
