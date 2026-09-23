import { act, cleanup, render, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { AppState, nativeEvents } from "./native-test-boundary";
import { MobileApiError } from "../src/platform/network/apiError";

const fixture = vi.hoisted(() => ({ readSummary: vi.fn(), verify: vi.fn(), signIn: vi.fn(), signOut: vi.fn(), dispose: vi.fn() }));
vi.mock("../src/platform/auth/mobileOidcAdapter.ts", () => ({
  mobileOidcAdapter: { readSummary: fixture.readSummary, signIn: fixture.signIn, signOut: fixture.signOut },
  describeMobileSessionError: () => "Synthetic temporary failure",
}));
vi.mock("../src/shared/api/mobileApi.ts", () => ({ registerMobileApiSessionProvider: vi.fn() }));
vi.mock("../src/shared/account/mobileAccountSessionRepository.ts", () => ({
  createMobileAccountWriteScope: () => ({ repository: { verify: fixture.verify }, dispose: fixture.dispose, isActive: () => true }),
}));
import { MobileSessionProvider, useMobileSession } from "../src/platform/auth/MobileSessionProvider";
const summary = { present: true, sessionBinding: "synthetic-session-binding-a", expiresAt: "2020-01-01T00:00:00Z" };
function Probe() {
  const session = useMobileSession();
  return <><output>{session.status}</output><button onClick={() => void session.signOut()}>logout</button></>;
}
async function foreground() {
  await act(async () => {
    AppState.currentState = "background";
    for (const callback of nativeEvents.activity) callback("background");
    AppState.currentState = "active";
    for (const callback of nativeEvents.activity) callback("active");
  });
}
beforeEach(() => {
  vi.resetAllMocks(); AppState.currentState = "active";
  fixture.readSummary.mockResolvedValue(summary);
  fixture.verify.mockResolvedValue({ account: {
    profile: { displayName: "Synthetic", bio: null, avatarUrl: null, version: 1, accountStatus: "active", updatedAt: null },
    preferences: { autoSaveCreations: false, publishPublicByDefault: false, personalizedRecommendations: false,
      analyticsConsent: false, discoverableProfile: false, version: 1, updatedAt: null },
    exportCount: 0, hasDeletionRequest: false, exports: [], deletion: null,
  }, requestId: null, traceId: null });
});
afterEach(() => { cleanup(); expect(nativeEvents.activity.size).toBe(0); });
it("recovers an offline startup on foreground using retained credentials, without browser login", async () => {
  fixture.verify.mockRejectedValueOnce(new MobileApiError({ kind: "network", code: "NETWORK_ERROR", message: "offline", retryable: true }));
  const screen = render(<MobileSessionProvider><Probe /></MobileSessionProvider>);
  await waitFor(() => expect(screen.getByRole("status").textContent).toBe("unverified"));
  await foreground();
  await waitFor(() => expect(screen.getByRole("status").textContent).toBe("authenticated"));
  expect(fixture.verify).toHaveBeenCalledTimes(2); expect(fixture.signIn).not.toHaveBeenCalled();
});
it("retries a temporarily locked credential store after returning to the app", async () => {
  fixture.readSummary.mockRejectedValueOnce(new Error("synthetic locked store"));
  const screen = render(<MobileSessionProvider><Probe /></MobileSessionProvider>);
  await waitFor(() => expect(screen.getByRole("status").textContent).toBe("error"));
  await foreground();
  await waitFor(() => expect(screen.getByRole("status").textContent).toBe("authenticated"));
  expect(fixture.signIn).not.toHaveBeenCalled();
});
it("does not reopen login or verify absent credentials on foreground", async () => {
  fixture.readSummary.mockResolvedValue({ present: false, sessionBinding: null, expiresAt: null });
  const screen = render(<MobileSessionProvider><Probe /></MobileSessionProvider>);
  await waitFor(() => expect(screen.getByRole("status").textContent).toBe("signed-out"));
  await foreground();
  expect(fixture.readSummary).toHaveBeenCalledTimes(1); expect(fixture.verify).not.toHaveBeenCalled();
  expect(fixture.signIn).not.toHaveBeenCalled();
});
it("does not start a second identity operation while logout is pending or after it completes", async () => {
  let complete!: () => void;
  fixture.signOut.mockImplementation(() => new Promise(resolve => { complete = () => resolve({ refreshTokenRevoked: true }); }));
  const screen = render(<MobileSessionProvider><Probe /></MobileSessionProvider>);
  await waitFor(() => expect(screen.getByRole("status").textContent).toBe("authenticated"));
  await act(async () => screen.getByRole("button").click());
  await foreground(); expect(fixture.verify).toHaveBeenCalledTimes(1);
  await act(async () => complete());
  await foreground();
  expect(screen.getByRole("status").textContent).toBe("signed-out");
  expect(fixture.verify).toHaveBeenCalledTimes(1); expect(fixture.signIn).not.toHaveBeenCalled();
});
