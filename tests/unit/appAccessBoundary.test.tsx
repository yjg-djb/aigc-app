import { render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

import {
  AppAccessBoundary,
  resolveAppAccessState,
} from "../../src/app/components/AppAccessBoundary";
import type { AuthSession } from "../../src/app/services/supabase";

vi.mock("../../src/app/components/AuthGate", () => ({
  AuthGate: () => <div>登录入口</div>,
}));
vi.mock("../../src/app/components/PasswordRecoveryGate", () => ({
  PasswordRecoveryGate: () => <div>密码恢复入口</div>,
}));
vi.mock("../../src/app/components/MfaGate", () => ({
  MfaGate: () => <div>MFA 入口</div>,
}));

const session = {
  access_token: "token",
  refresh_token: "refresh",
  expires_in: 3600,
  token_type: "bearer",
  user: {
    id: "user-a",
    app_metadata: {},
    user_metadata: {},
    aud: "authenticated",
    created_at: "2026-07-27T00:00:00.000Z",
  },
} as AuthSession;

const securedState = {
  authReady: true,
  authSecurityReadyForUserId: session.user.id,
  authSession: session,
  cloudModeEnabled: true,
  passwordRecovery: false,
  presentationDemo: false,
};

describe("AppAccessBoundary", () => {
  it("keeps the security entry order explicit", () => {
    expect(resolveAppAccessState({
      ...securedState,
      authReady: false,
      authSession: null,
      passwordRecovery: true,
    }).type).toBe("restoring");
    expect(resolveAppAccessState({
      ...securedState,
      authSession: null,
      authSecurityReadyForUserId: null,
      passwordRecovery: true,
    }).type).toBe("signed_out");
    expect(resolveAppAccessState({
      ...securedState,
      passwordRecovery: true,
      authSecurityReadyForUserId: null,
    }).type).toBe("password_recovery");
    expect(resolveAppAccessState({
      ...securedState,
      authSecurityReadyForUserId: null,
    }).type).toBe("mfa");
    expect(resolveAppAccessState(securedState).type).toBe("ready");
  });

  it("bypasses cloud gates only for demo or local mode", () => {
    const blockedState = {
      ...securedState,
      authReady: false,
      authSession: null,
    };
    expect(resolveAppAccessState({ ...blockedState, presentationDemo: true }).type).toBe("ready");
    expect(resolveAppAccessState({ ...blockedState, cloudModeEnabled: false }).type).toBe("ready");
    expect(resolveAppAccessState(blockedState).type).toBe("restoring");
  });

  it("renders the application only after the account security check is ready", () => {
    const callbacks = {
      authInterruptionMessage: null,
      onPasswordRecoveryCompleted: vi.fn(),
      onSecurityReady: vi.fn(),
      onSession: vi.fn(),
    };
    const { rerender } = render(
      <AppAccessBoundary {...securedState} {...callbacks} authSecurityReadyForUserId={null}>
        <div>完整应用</div>
      </AppAccessBoundary>,
    );
    expect(screen.getByText("MFA 入口")).toBeInTheDocument();
    expect(screen.queryByText("完整应用")).not.toBeInTheDocument();

    rerender(
      <AppAccessBoundary {...securedState} {...callbacks}>
        <div>完整应用</div>
      </AppAccessBoundary>,
    );
    expect(screen.getByText("完整应用")).toBeInTheDocument();
    expect(screen.queryByText("MFA 入口")).not.toBeInTheDocument();
  });
});
