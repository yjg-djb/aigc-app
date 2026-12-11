import { act, cleanup, render, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { AppState, nativeEvents } from "./native-test-boundary";
import {
  AFTER_SALE_DRAFT_INDEX_KEY, ALIPAY_CONSENT_KEY, notifySessionDraftScopeChanged,
  setLocalPreferenceStoreForTests,
} from "../src/platform/auth/localPreferenceStore.ts";
import {
  buildPendingAfterSaleSubmit,
  clearAllAfterSaleDrafts,
  flushAfterSaleDraftWrites,
  loadAfterSaleDraft,
  persistPendingAfterSaleSubmit,
  resetInMemoryAfterSaleDraftCacheForTests,
  writeAfterSaleDraft,
} from "../src/features/afterSales/afterSaleDraftStore.ts";

const persistedDisk = new Map<string, string>();
let blockWriteDeferred: (() => void) | null = null;

const fixture = vi.hoisted(() => ({
  readSummary: vi.fn(),
  verify: vi.fn(),
  signIn: vi.fn(),
  signOut: vi.fn(),
  dispose: vi.fn(),
}));

vi.mock("../src/platform/auth/mobileOidcAdapter.ts", () => ({
  mobileOidcAdapter: {
    readSummary: fixture.readSummary,
    signIn: fixture.signIn,
    signOut: fixture.signOut,
  },
  describeMobileSessionError: () => "Synthetic session error",
}));
vi.mock("../src/shared/api/mobileApi.ts", () => ({ registerMobileApiSessionProvider: vi.fn() }));
vi.mock("../src/shared/account/mobileAccountSessionRepository.ts", () => ({
  createMobileAccountWriteScope: () => ({
    repository: { verify: fixture.verify },
    dispose: fixture.dispose,
    isActive: () => true,
  }),
}));

import { MobileSessionProvider, useMobileSession } from "../src/platform/auth/MobileSessionProvider.tsx";

const accountA = {
  accountId: "89000000-0000-4000-8000-0000000000a1",
  profile: { displayName: "User A", bio: null, avatarUrl: null, version: 1, accountStatus: "active" as const, updatedAt: null },
  preferences: { autoSaveCreations: false, publishPublicByDefault: false, personalizedRecommendations: false, analyticsConsent: false, discoverableProfile: false, version: 1, updatedAt: null },
  exportCount: 0,
  hasDeletionRequest: false,
  exports: [],
  deletion: null,
};
const accountB = {
  ...accountA,
  accountId: "89000000-0000-4000-8000-0000000000b2",
  profile: { ...accountA.profile, displayName: "User B" },
};
const summaryA = { present: true, sessionBinding: "synthetic-session-binding-account-a", expiresAt: "2026-12-31T00:00:00Z" };
const summaryB = { present: true, sessionBinding: "synthetic-session-binding-account-b", expiresAt: "2026-12-31T00:00:00Z" };
const fulfillmentId = "81000000-0000-4000-8000-000000000001";

function NonAfterSalesProbe() {
  const session = useMobileSession();
  return (
    <>
      <output data-testid="session-status">{session.status}:{session.account?.accountId ?? "none"}</output>
      <button onClick={() => void session.signOut()}>sign-out</button>
      <button onClick={() => void session.signIn()}>sign-in</button>
    </>
  );
}

beforeEach(async () => {
  vi.resetAllMocks();
  AppState.currentState = "active";
  persistedDisk.clear();
  blockWriteDeferred = null;
  setLocalPreferenceStoreForTests({
    getItemAsync: async (key) => persistedDisk.get(key) ?? null,
    setItemAsync: async (key, value) => {
      if (blockWriteDeferred) {
        await new Promise<void>(resolve => {
          const release = blockWriteDeferred;
          blockWriteDeferred = () => { release?.(); resolve(); };
        });
      }
      persistedDisk.set(key, value);
    },
    deleteItemAsync: async (key) => { persistedDisk.delete(key); },
  });
  await clearAllAfterSaleDrafts(true);
});

afterEach(() => {
  cleanup();
  setLocalPreferenceStoreForTests(null);
  expect(nativeEvents.activity.size).toBe(0);
});

describe("After-sale draft cleanup on MobileSessionProvider lifecycle (A-3)", () => {
  it("clears Account A's persisted draft immediately on sign-out and Account B sign-in even when AfterSalesScreen is never opened, while fencing late Account A writes", async () => {
    fixture.readSummary.mockResolvedValue(summaryA);
    fixture.verify.mockResolvedValue({ account: accountA, requestId: null, traceId: null });
    fixture.signOut.mockResolvedValue({ refreshTokenRevoked: true });
    fixture.signIn.mockResolvedValue(summaryB);

    const view = render(<MobileSessionProvider><NonAfterSalesProbe /></MobileSessionProvider>);
    await waitFor(() => expect(view.getByTestId("session-status").textContent).toBe(`authenticated:${accountA.accountId}`));

    // Account A persists an after-sale draft & pending submit
    const pending = buildPendingAfterSaleSubmit("87000000-0000-4000-8000-000000000001", {
      fulfillmentId,
      requestType: "return_refund",
      reason: "质量问题：拉链损坏",
      reasonCode: "quality_issue",
      stagedEvidenceIds: ["86000000-0000-4000-8000-000000000001"],
    });
    await persistPendingAfterSaleSubmit(`account:${accountA.accountId}`, fulfillmentId, {
      type: "return_refund",
      reasonCode: "quality_issue",
      description: "拉链损坏",
      evidenceItems: [],
      dismissedStagedIds: [],
      pendingSubmit: pending,
    });
    expect(persistedDisk.has(AFTER_SALE_DRAFT_INDEX_KEY)).toBe(true);
    expect(persistedDisk.size).toBe(2);

    // Queue a late Account A draft write that sits mid-flight inside setItemAsync right as Account A signs out
    let releaseSlowWrite!: () => void;
    let markSlowWriteEntered!: () => void;
    const slowWriteEntered = new Promise<void>(resolve => { markSlowWriteEntered = resolve; });
    let firstWriteIntercepted = false;
    setLocalPreferenceStoreForTests({
      getItemAsync: async (key) => persistedDisk.get(key) ?? null,
      setItemAsync: async (key, value) => {
        if (!firstWriteIntercepted) {
          firstWriteIntercepted = true;
          markSlowWriteEntered();
          await new Promise<void>(resolve => { releaseSlowWrite = resolve; });
        }
        persistedDisk.set(key, value);
      },
      deleteItemAsync: async (key) => { persistedDisk.delete(key); },
    });
    const lateWritePromise = writeAfterSaleDraft(`account:${accountA.accountId}`, fulfillmentId, {
      type: "return_refund",
      reasonCode: "quality_issue",
      description: "迟到写入不应残留",
      evidenceItems: [],
      dismissedStagedIds: [],
      pendingSubmit: pending,
    });
    await slowWriteEntered;

    // Sign out Account A while late write is mid-flight inside setItemAsync, then release the slow write
    await act(async () => {
      view.getByText("sign-out").click();
      await Promise.resolve();
      releaseSlowWrite();
    });
    await lateWritePromise;
    await flushAfterSaleDraftWrites();
    await waitFor(() => expect(view.getByTestId("session-status").textContent).toBe("signed-out:none"));

    // Account B authenticates on non-after-sales screen (never visits AfterSalesScreen)
    fixture.verify.mockResolvedValue({ account: accountB, requestId: null, traceId: null });
    await act(async () => { view.getByText("sign-in").click(); });
    await waitFor(() => expect(view.getByTestId("session-status").textContent).toBe(`authenticated:${accountB.accountId}`));
    await flushAfterSaleDraftWrites();

    // Wipe in-memory cache and inspect raw device storage directly: Account A's draft MUST already be gone!
    resetInMemoryAfterSaleDraftCacheForTests();
    expect(persistedDisk.size).toBe(0);
    expect(await loadAfterSaleDraft(`account:${accountA.accountId}`, fulfillmentId)).toBeNull();
  });

  it("clears Account A's persisted draft on direct account switch to Account B without prior sign-out", async () => {
    fixture.readSummary.mockResolvedValue(summaryA);
    fixture.verify.mockResolvedValue({ account: accountA, requestId: null, traceId: null });
    fixture.signIn.mockResolvedValue(summaryB);

    const view = render(<MobileSessionProvider><NonAfterSalesProbe /></MobileSessionProvider>);
    await waitFor(() => expect(view.getByTestId("session-status").textContent).toBe(`authenticated:${accountA.accountId}`));

    await writeAfterSaleDraft(`account:${accountA.accountId}`, fulfillmentId, {
      type: "exchange",
      reasonCode: "size_mismatch",
      description: "直接切账号待清理",
      evidenceItems: [],
      dismissedStagedIds: [],
      pendingSubmit: null,
    });
    await flushAfterSaleDraftWrites();
    expect(persistedDisk.size).toBe(2);

    // Switch straight to Account B without touching AfterSalesScreen
    fixture.verify.mockResolvedValue({ account: accountB, requestId: null, traceId: null });
    await act(async () => { view.getByText("sign-in").click(); });
    await waitFor(() => expect(view.getByTestId("session-status").textContent).toBe(`authenticated:${accountB.accountId}`));
    await flushAfterSaleDraftWrites();

    resetInMemoryAfterSaleDraftCacheForTests();
    expect(persistedDisk.size).toBe(0);
    expect(await loadAfterSaleDraft(`account:${accountA.accountId}`, fulfillmentId)).toBeNull();
  });

  it("preserves Account A's persisted draft across same-account cold restart (both online and offline unverified startup)", async () => {
    fixture.readSummary.mockResolvedValue(summaryA);
    fixture.verify.mockResolvedValue({ account: accountA, requestId: null, traceId: null });

    const proc1 = render(<MobileSessionProvider><NonAfterSalesProbe /></MobileSessionProvider>);
    await waitFor(() => expect(proc1.getByTestId("session-status").textContent).toBe(`authenticated:${accountA.accountId}`));

    const pending = buildPendingAfterSaleSubmit("87000000-0000-4000-8000-000000000002", {
      fulfillmentId,
      requestType: "return_refund",
      reason: "质量问题：同账号冷重启保留",
      reasonCode: "quality_issue",
      stagedEvidenceIds: ["86000000-0000-4000-8000-000000000002"],
    });
    await persistPendingAfterSaleSubmit(`account:${accountA.accountId}`, fulfillmentId, {
      type: "return_refund",
      reasonCode: "quality_issue",
      description: "同账号冷重启保留",
      evidenceItems: [],
      dismissedStagedIds: [],
      pendingSubmit: pending,
    });
    proc1.unmount();
    resetInMemoryAfterSaleDraftCacheForTests();

    // Cold restart 1: same account boots offline (unverified) -> draft must NOT be wiped
    fixture.verify.mockRejectedValueOnce(new Error("offline"));
    const procOffline = render(<MobileSessionProvider><NonAfterSalesProbe /></MobileSessionProvider>);
    await waitFor(() => expect(procOffline.getByTestId("session-status").textContent).toBe("unverified:none"));
    expect(persistedDisk.size).toBe(2);
    procOffline.unmount();
    resetInMemoryAfterSaleDraftCacheForTests();

    // Cold restart 2: same account boots online -> draft is preserved and readable!
    fixture.verify.mockResolvedValue({ account: accountA, requestId: null, traceId: null });
    const procOnline = render(<MobileSessionProvider><NonAfterSalesProbe /></MobileSessionProvider>);
    await waitFor(() => expect(procOnline.getByTestId("session-status").textContent).toBe(`authenticated:${accountA.accountId}`));
    await flushAfterSaleDraftWrites();
    const restored = await loadAfterSaleDraft(`account:${accountA.accountId}`, fulfillmentId);
    expect(restored?.description).toBe("同账号冷重启保留");
    expect(restored?.pendingSubmit?.idempotencyKey).toBe(pending.idempotencyKey);
  });
});

it("preserves B's pending request when A's native consent deletion finishes late", async () => {
  const scope = `account:${accountB.accountId}`;
  await notifySessionDraftScopeChanged(`account:${accountA.accountId}`);
  let release!: () => void;
  setLocalPreferenceStoreForTests({
    getItemAsync: async key => persistedDisk.get(key) ?? null,
    setItemAsync: async (key, value) => { persistedDisk.set(key, value); },
    deleteItemAsync: async key => {
      if (key === ALIPAY_CONSENT_KEY) await new Promise<void>(resolve => { release = resolve; });
      persistedDisk.delete(key);
    },
  });
  const logout = notifySessionDraftScopeChanged(null);
  await waitFor(() => expect(release).toBeTypeOf("function"));
  const login = notifySessionDraftScopeChanged(scope);
  const pending = buildPendingAfterSaleSubmit("87000000-0000-4000-8000-000000000088", {
    fulfillmentId, requestType: "cancel_refund", reason: "不想要了", reasonCode: "no_longer_needed",
  });
  await persistPendingAfterSaleSubmit(scope, fulfillmentId, {
    type: "cancel_refund", reasonCode: "no_longer_needed", description: "", evidenceItems: [], dismissedStagedIds: [], pendingSubmit: pending,
  });
  release();
  await Promise.all([logout, login]);
  resetInMemoryAfterSaleDraftCacheForTests();
  expect((await loadAfterSaleDraft(scope, fulfillmentId))?.pendingSubmit?.idempotencyKey).toBe(pending.idempotencyKey);
});
