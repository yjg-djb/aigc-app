import { afterEach, expect, it, vi } from "vitest";
import { act, cleanup, renderHook } from "@testing-library/react";
import { MobileApiError } from "../src/platform/network/apiError.ts";
import { useAccountWriteController } from "../src/features/account/useAccountWriteController.ts";
import type { MobileAccountCenter, MobileAccountPreferencesUpdate, VerifiedMobileAccountMutation } from "../src/shared/account/accountSessionRepository.ts";

afterEach(cleanup);

const binding = "synthetic-account-autosave-owner-A", when = "2026-11-03T00:00:00.000Z";
const account: MobileAccountCenter = {
  profile: { displayName: "Synthetic owner", bio: null, avatarUrl: null, version: 1, accountStatus: "active", updatedAt: when },
  preferences: { autoSaveCreations: true, publishPublicByDefault: false, personalizedRecommendations: true, analyticsConsent: false, discoverableProfile: false, version: 1, updatedAt: when },
  exports: [], deletion: null, exportCount: 0, hasDeletionRequest: false,
};
function verified(input: MobileAccountPreferencesUpdate): VerifiedMobileAccountMutation {
  const { expectedVersion: _version, idempotencyKey, ...values } = input;
  return { account: { ...account, preferences: { ...account.preferences, ...values, version: 2 } }, requestId: "synthetic-authority", traceId: null,
    mutationRequestId: "synthetic-write", mutationTraceId: null, idempotencyKey, replayed: false };
}
function controller(updatePreferences: (input: MobileAccountPreferencesUpdate) => Promise<VerifiedMobileAccountMutation>) {
  return renderHook(({ current }: { current: MobileAccountCenter }) => useAccountWriteController({ account: current, sessionBinding: binding, disabled: false, updateProfile: vi.fn(), updatePreferences }),
    { initialProps: { current: account } });
}

it("saves a switch as soon as it is flipped, with the value just set", async () => {
  const update = vi.fn(async (input: MobileAccountPreferencesUpdate) => verified(input));
  const view = controller(update);
  await act(async () => view.result.current.togglePreferenceAndSave("analyticsConsent"));
  expect(update).toHaveBeenCalledTimes(1);
  expect(update.mock.calls[0]![0]).toMatchObject({ analyticsConsent: true, autoSaveCreations: true, expectedVersion: 1 });
  view.rerender({ current: verified(update.mock.calls[0]![0]).account });  // The provider re-reads the account after a save.
  expect(view.result.current.preferences.analyticsConsent).toBe(true);
  expect(view.result.current.preferencesDirty).toBe(false);
  expect(view.result.current.preferencesFeedback.status).toBe("success");
});

it("puts the switch back when the server refuses the change", async () => {
  const update = vi.fn(async () => { throw new MobileApiError({ kind: "conflict", code: "ACCOUNT_VERSION_CONFLICT", message: "资料已有更新。", status: 409 }); });
  const view = controller(update);
  await act(async () => view.result.current.togglePreferenceAndSave("discoverableProfile"));
  expect(update).toHaveBeenCalledTimes(1);
  expect(view.result.current.preferences.discoverableProfile).toBe(false);
  expect(view.result.current.preferencesDirty).toBe(false);
  expect(view.result.current.pendingKind).toBeNull();
  expect(view.result.current.preferencesFeedback.status).toBe("failure");
});

it("keeps an unconfirmed change on screen and retries it with the original request", async () => {
  const update = vi.fn(async (_input: MobileAccountPreferencesUpdate): Promise<VerifiedMobileAccountMutation> => { throw new MobileApiError({ kind: "network", code: "NETWORK_ERROR", message: "Synthetic offline" }); });
  const view = controller(update);
  await act(async () => view.result.current.togglePreferenceAndSave("personalizedRecommendations"));
  expect(view.result.current.preferences.personalizedRecommendations).toBe(false);
  expect(view.result.current.pendingKind).toBe("preferences");
  update.mockImplementationOnce(async input => verified(input));
  await act(async () => view.result.current.submitPreferences());
  expect(update.mock.calls[1]![0]).toEqual(update.mock.calls[0]![0]);
  expect(view.result.current.pendingKind).toBeNull();
});
