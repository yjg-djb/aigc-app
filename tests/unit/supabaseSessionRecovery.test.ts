import { AuthRetryableFetchError } from "@supabase/supabase-js";
import { afterEach, describe, expect, it } from "vitest";

import {
  clearLocalAuthSessionInvalidation,
  isLocalAuthSessionInvalidated,
  isTransientAuthRecoveryError,
  quarantineLocalAuthSession,
} from "../../src/app/services/supabase";

afterEach(() => {
  clearLocalAuthSessionInvalidation();
});

describe("Supabase session recovery policy", () => {
  it("keeps the session for retryable transport failures", () => {
    expect(isTransientAuthRecoveryError(
      new AuthRetryableFetchError("temporarily unavailable", 503),
    )).toBe(true);
    expect(isTransientAuthRecoveryError(new TypeError("network unavailable")))
      .toBe(true);
  });

  it("treats non-retryable auth failures as terminal", () => {
    expect(isTransientAuthRecoveryError(new Error("invalid refresh token")))
      .toBe(false);
  });

  it("quarantines a terminally rejected session only in the current tab", () => {
    expect(isLocalAuthSessionInvalidated()).toBe(false);

    quarantineLocalAuthSession();

    expect(isLocalAuthSessionInvalidated()).toBe(true);
    expect(window.localStorage.getItem("ido.auth.local-session-invalidated"))
      .toBeNull();

    clearLocalAuthSessionInvalidation();
    expect(isLocalAuthSessionInvalidated()).toBe(false);
  });
});
