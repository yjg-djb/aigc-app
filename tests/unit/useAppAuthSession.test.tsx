import { act, renderHook, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { useAppAuthSession } from "../../src/app/hooks/useAppAuthSession";
import type { AuthSession } from "../../src/app/services/supabase";

const serviceMocks = vi.hoisted(() => ({
  getCurrentSession: vi.fn(),
  invalidateCurrentAuthSession: vi.fn(),
  onApiAuthRequired: vi.fn(),
  onAuthStateChange: vi.fn(),
}));

vi.mock("../../src/app/services/api", () => ({
  onApiAuthRequired: serviceMocks.onApiAuthRequired,
}));

vi.mock("../../src/app/services/supabase", () => ({
  getCurrentSession: serviceMocks.getCurrentSession,
  invalidateCurrentAuthSession: serviceMocks.invalidateCurrentAuthSession,
  onAuthStateChange: serviceMocks.onAuthStateChange,
}));

type AuthStateListener = (event: string, session: AuthSession | null) => void;

function createSession(userId: string) {
  return {
    access_token: `access-${userId}`,
    expires_in: 3600,
    refresh_token: `refresh-${userId}`,
    token_type: "bearer",
    user: { id: userId },
  } as AuthSession;
}

describe("useAppAuthSession", () => {
  let authStateListener: AuthStateListener | null;
  let authRequiredListener: (() => void) | null;

  beforeEach(() => {
    vi.clearAllMocks();
    authStateListener = null;
    authRequiredListener = null;
    serviceMocks.getCurrentSession.mockResolvedValue(null);
    serviceMocks.invalidateCurrentAuthSession.mockResolvedValue(undefined);
    serviceMocks.onAuthStateChange.mockImplementation((listener: AuthStateListener) => {
      authStateListener = listener;
      return vi.fn();
    });
    serviceMocks.onApiAuthRequired.mockImplementation((listener: () => void) => {
      authRequiredListener = listener;
      return vi.fn();
    });
  });

  it("is ready immediately outside cloud mode without subscribing to auth", () => {
    const onIdentityChange = vi.fn();
    const { result } = renderHook(() => useAppAuthSession({
      cloudModeEnabled: false,
      presentationDemo: false,
      onIdentityChange,
    }));

    expect(result.current.authReady).toBe(true);
    expect(result.current.authSession).toBeNull();
    expect(serviceMocks.getCurrentSession).not.toHaveBeenCalled();
    expect(serviceMocks.onAuthStateChange).not.toHaveBeenCalled();
    expect(serviceMocks.onApiAuthRequired).not.toHaveBeenCalled();
    expect(onIdentityChange).not.toHaveBeenCalled();
  });

  it("restores the cloud session and does not reset data for duplicate identity events", async () => {
    const session = createSession("user-a");
    const onIdentityChange = vi.fn();
    serviceMocks.getCurrentSession.mockResolvedValue(session);

    const { result } = renderHook(() => useAppAuthSession({
      cloudModeEnabled: true,
      presentationDemo: false,
      onIdentityChange,
    }));

    await waitFor(() => expect(result.current.authSession?.user.id).toBe("user-a"));
    expect(result.current.authReady).toBe(true);
    expect(onIdentityChange).toHaveBeenCalledOnce();
    expect(onIdentityChange).toHaveBeenLastCalledWith("user-a");

    act(() => authStateListener?.("SIGNED_IN", session));
    expect(onIdentityChange).toHaveBeenCalledOnce();
  });

  it("closes the MFA-ready gate during password recovery", async () => {
    const session = createSession("user-a");
    serviceMocks.getCurrentSession.mockResolvedValue(session);

    const { result } = renderHook(() => useAppAuthSession({
      cloudModeEnabled: true,
      presentationDemo: false,
      onIdentityChange: vi.fn(),
    }));
    await waitFor(() => expect(result.current.authSession).toBe(session));

    act(() => result.current.completeAuthSecurity());
    expect(result.current.authSecurityReadyForUserId).toBe("user-a");

    act(() => authStateListener?.("PASSWORD_RECOVERY", session));
    expect(result.current.passwordRecovery).toBe(true);
    expect(result.current.authSecurityReadyForUserId).toBeNull();

    act(() => result.current.completePasswordRecovery());
    expect(result.current.passwordRecovery).toBe(false);
  });

  it("signs out locally and clears identity after the API rejects the recovered session", async () => {
    const session = createSession("user-a");
    const onIdentityChange = vi.fn();
    serviceMocks.getCurrentSession.mockResolvedValue(session);
    serviceMocks.invalidateCurrentAuthSession.mockRejectedValueOnce(
      new Error("logout endpoint unavailable"),
    );

    const { result } = renderHook(() => useAppAuthSession({
      cloudModeEnabled: true,
      presentationDemo: false,
      onIdentityChange,
    }));
    await waitFor(() => expect(result.current.authSession).toBe(session));

    act(() => authRequiredListener?.());

    await waitFor(() => expect(result.current.authSession).toBeNull());
    expect(serviceMocks.invalidateCurrentAuthSession).toHaveBeenCalledOnce();
    expect(result.current.authInterruptionMessage).toBe(
      "登录状态已失效。为保护账号，请重新登录后继续。",
    );
    expect(onIdentityChange).toHaveBeenNthCalledWith(1, "user-a");
    expect(onIdentityChange).toHaveBeenNthCalledWith(2, null);
  });
});
