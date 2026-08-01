import { cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const authMocks = vi.hoisted(() => ({
  beginTotpEnrollment: vi.fn(),
  getMfaSecuritySnapshot: vi.fn(),
  isTransientAuthRecoveryError: vi.fn(),
  sendPasswordResetEmail: vi.fn(),
  signInWithPassword: vi.fn(),
  signOut: vi.fn(),
  signUpWithPassword: vi.fn(),
  updatePassword: vi.fn(),
  verifyTotpFactor: vi.fn(),
}));

vi.mock("../../src/app/services/supabase", () => authMocks);

import { MfaGate } from "../../src/app/components/MfaGate";
import { PasswordRecoveryGate } from "../../src/app/components/PasswordRecoveryGate";
import { AuthGate } from "../../src/app/components/AuthGate";
import type { AuthSession } from "../../src/app/services/supabase";

afterEach(cleanup);

function sessionWithRole(role?: string) {
  return {
    user: {
      id: role === "admin" ? "admin-1" : "user-1",
      app_metadata: role ? { role } : {},
    },
  } as AuthSession;
}

describe("AuthGate", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    authMocks.signInWithPassword.mockResolvedValue({ session:sessionWithRole() });
  });

  it("explains why an interrupted session requires another login", () => {
    render(
      <AuthGate
        onSession={vi.fn()}
        interruptionMessage="登录状态已失效。为保护账号，请重新登录后继续。"
      />,
    );

    expect(screen.getByRole("status")).toHaveTextContent("登录状态已失效");
  });

  it("uses mobile-friendly autocomplete contracts and submits the form with Enter", async () => {
    const user = userEvent.setup();
    const onSession = vi.fn();
    render(<AuthGate onSession={onSession} />);

    const email = screen.getByRole("textbox", { name:"邮箱" });
    const password = screen.getByLabelText("密码");
    expect(email).toHaveAttribute("autocomplete", "email");
    expect(password).toHaveAttribute("autocomplete", "current-password");

    await user.type(email, "creator@example.com");
    await user.type(password, "StrongPass!2026{Enter}");

    await waitFor(() => {
      expect(authMocks.signInWithPassword).toHaveBeenCalledWith(
        "creator@example.com",
        "StrongPass!2026",
      );
    });
    expect(onSession).toHaveBeenCalledOnce();
  });

  it("announces local validation errors without calling the auth service", async () => {
    const user = userEvent.setup();
    render(<AuthGate onSession={vi.fn()} />);

    await user.click(screen.getByRole("button", { name:"进入应用" }));

    expect(screen.getByRole("alert")).toHaveTextContent("请填写邮箱和密码");
    expect(authMocks.signInWithPassword).not.toHaveBeenCalled();
  });

  it("switches cleanly between login and registration and exposes password visibility", async () => {
    const user = userEvent.setup();
    render(<AuthGate onSession={vi.fn()} />);

    const password = screen.getByLabelText("密码");
    expect(password).toHaveAttribute("type", "password");
    await user.click(screen.getByRole("button", { name:"显示密码" }));
    expect(password).toHaveAttribute("type", "text");
    expect(screen.getByRole("button", { name:"隐藏密码" })).toHaveAttribute("aria-pressed", "true");

    await user.click(screen.getByRole("button", { name:"注册" }));
    expect(screen.getByRole("textbox", { name:"昵称" })).toHaveAttribute("autocomplete", "name");
    expect(screen.getByLabelText("密码")).toHaveAttribute("autocomplete", "new-password");
    expect(screen.getByLabelText("密码")).toHaveAttribute("type", "password");
    expect(screen.getByRole("button", { name:"创建账号" })).toBeEnabled();
  });
});

describe("PasswordRecoveryGate", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    authMocks.updatePassword.mockResolvedValue({});
  });

  it("rejects short or mismatched passwords before calling Supabase", async () => {
    const user = userEvent.setup();
    render(<PasswordRecoveryGate onCompleted={vi.fn()} />);

    await user.type(screen.getByPlaceholderText("新密码，至少 8 位"), "short");
    await user.type(screen.getByPlaceholderText("再次输入新密码"), "short");
    await user.click(screen.getByRole("button", { name: "保存新密码" }));

    expect(screen.getByRole("alert")).toHaveTextContent("新密码至少需要 8 位");
    expect(authMocks.updatePassword).not.toHaveBeenCalled();
  });

  it("updates the password and completes the recovery gate", async () => {
    const user = userEvent.setup();
    const onCompleted = vi.fn();
    render(<PasswordRecoveryGate onCompleted={onCompleted} />);

    await user.type(screen.getByPlaceholderText("新密码，至少 8 位"), "StrongPass!2026");
    await user.type(screen.getByPlaceholderText("再次输入新密码"), "StrongPass!2026");
    await user.click(screen.getByRole("button", { name: "保存新密码" }));

    await waitFor(() => expect(authMocks.updatePassword).toHaveBeenCalledWith("StrongPass!2026"));
    expect(onCompleted).toHaveBeenCalledOnce();
  });
});

describe("MfaGate", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    authMocks.signOut.mockResolvedValue(undefined);
    authMocks.isTransientAuthRecoveryError.mockImplementation(
      (error: unknown) => error instanceof TypeError,
    );
    authMocks.verifyTotpFactor.mockResolvedValue({});
  });

  it("lets a normal user without MFA continue", async () => {
    authMocks.getMfaSecuritySnapshot.mockResolvedValue({
      allFactors: [],
      verifiedTotpFactors: [],
      currentLevel: "aal1",
      nextLevel: "aal1",
    });
    const onReady = vi.fn();

    render(<MfaGate session={sessionWithRole()} onReady={onReady} />);

    await waitFor(() => expect(onReady).toHaveBeenCalledOnce());
    expect(authMocks.beginTotpEnrollment).not.toHaveBeenCalled();
  });

  it("requires an admin to enroll and verify a TOTP factor", async () => {
    authMocks.getMfaSecuritySnapshot.mockResolvedValue({
      allFactors: [],
      verifiedTotpFactors: [],
      currentLevel: "aal1",
      nextLevel: "aal1",
    });
    authMocks.beginTotpEnrollment.mockResolvedValue({
      factorId: "factor-admin",
      qrCode: "<svg></svg>",
      secret: "TESTSECRET",
    });
    const user = userEvent.setup();
    const onReady = vi.fn();

    render(<MfaGate session={sessionWithRole("admin")} onReady={onReady} />);

    await user.click(await screen.findByRole("button", { name: /生成绑定二维码/u }));
    const qrCode = await screen.findByAltText("管理员身份验证器绑定二维码");
    expect(qrCode).toHaveAttribute(
      "src",
      expect.stringMatching(/^data:image\/svg\+xml;charset=utf-8,/u),
    );
    expect(screen.getByText("TESTSECRET")).toBeInTheDocument();
    expect(screen.getByText(/邮箱不会收到此验证码/u)).toBeInTheDocument();

    await user.type(screen.getByLabelText("6 位身份验证码"), "123456");
    await user.click(screen.getByRole("button", { name: "验证并进入" }));

    await waitFor(() => {
      expect(authMocks.verifyTotpFactor).toHaveBeenCalledWith("factor-admin", "123456");
    });
    expect(onReady).toHaveBeenCalledOnce();
  });

  it("uses the Supabase QR data URL without wrapping it a second time", async () => {
    authMocks.getMfaSecuritySnapshot.mockResolvedValue({
      allFactors: [],
      verifiedTotpFactors: [],
      currentLevel: "aal1",
      nextLevel: "aal1",
    });
    const qrDataUrl = "data:image/svg+xml;charset=utf-8,%3Csvg%3E%3C%2Fsvg%3E";
    authMocks.beginTotpEnrollment.mockResolvedValue({
      factorId: "factor-admin",
      qrCode: qrDataUrl,
      secret: "TESTSECRET",
    });
    const user = userEvent.setup();

    render(<MfaGate session={sessionWithRole("admin")} onReady={vi.fn()} />);
    await user.click(await screen.findByRole("button", { name: /生成绑定二维码/u }));

    expect(await screen.findByAltText("管理员身份验证器绑定二维码"))
      .toHaveAttribute("src", qrDataUrl);
  });

  it("lets a user choose a backup TOTP factor during login", async () => {
    authMocks.getMfaSecuritySnapshot.mockResolvedValue({
      allFactors: [],
      verifiedTotpFactors: [
        { id: "factor-primary", friendly_name: "主要验证器" },
        { id: "factor-backup", friendly_name: "备用验证器" },
      ],
      currentLevel: "aal1",
      nextLevel: "aal2",
    });
    const user = userEvent.setup();

    render(<MfaGate session={sessionWithRole("admin")} onReady={vi.fn()} />);

    await user.click(await screen.findByRole("radio", { name: "备用验证器" }));
    await user.type(screen.getByLabelText("6 位身份验证码"), "654321");
    await user.click(screen.getByRole("button", { name: "验证并进入" }));

    await waitFor(() => {
      expect(authMocks.verifyTotpFactor).toHaveBeenCalledWith("factor-backup", "654321");
    });
  });

  it("supports arrow-key selection across available TOTP factors", async () => {
    authMocks.getMfaSecuritySnapshot.mockResolvedValue({
      allFactors: [],
      verifiedTotpFactors: [
        { id: "factor-primary", friendly_name: "主要验证器" },
        { id: "factor-backup", friendly_name: "备用验证器" },
      ],
      currentLevel: "aal1",
      nextLevel: "aal2",
    });
    const user = userEvent.setup();

    render(<MfaGate session={sessionWithRole("admin")} onReady={vi.fn()} />);

    const primary = await screen.findByRole("radio", { name:"主要验证器" });
    const backup = screen.getByRole("radio", { name:"备用验证器" });
    primary.focus();
    await user.keyboard("{ArrowRight}");

    expect(backup).toHaveFocus();
    expect(backup).toHaveAttribute("aria-checked", "true");
    expect(primary).toHaveAttribute("aria-checked", "false");

    await user.type(screen.getByLabelText("6 位身份验证码"), "654321");
    await user.keyboard("{Enter}");
    await waitFor(() => {
      expect(authMocks.verifyTotpFactor).toHaveBeenCalledWith("factor-backup", "654321");
    });
  });

  it("keeps the MFA gate open with a safe message when sign-out fails", async () => {
    authMocks.getMfaSecuritySnapshot.mockResolvedValue({
      allFactors: [],
      verifiedTotpFactors: [],
      currentLevel: "aal1",
      nextLevel: "aal1",
    });
    authMocks.signOut.mockRejectedValueOnce(new Error("internal auth secret"));
    const user = userEvent.setup();

    render(<MfaGate session={sessionWithRole("admin")} onReady={vi.fn()} />);
    await user.click(await screen.findByRole("button", { name: "退出当前账号" }));

    expect(await screen.findByText("暂时无法退出，当前账号仍保持登录，请稍后重试"))
      .toBeInTheDocument();
    expect(screen.queryByText(/internal auth secret/i)).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "退出当前账号" })).toBeEnabled();
  });
});
