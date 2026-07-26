import { cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const authMocks = vi.hoisted(() => ({
  beginTotpEnrollment: vi.fn(),
  getMfaSecuritySnapshot: vi.fn(),
  unenrollTotpFactor: vi.fn(),
  verifyTotpFactor: vi.fn(),
}));

vi.mock("../../src/app/services/supabase", () => authMocks);

import { AdminMfaRecoverySettings } from "../../src/app/components/AdminMfaRecoverySettings";

const primaryFactor = {
  id: "factor-primary",
  factor_type: "totp",
  friendly_name: "主要验证器",
  status: "verified",
};
const backupFactor = {
  id: "factor-backup",
  factor_type: "totp",
  friendly_name: "备用验证器",
  status: "verified",
};

function snapshot(factors = [primaryFactor]) {
  return {
    allFactors: factors,
    verifiedTotpFactors: factors,
    currentLevel: "aal2",
    nextLevel: "aal2",
  };
}

afterEach(cleanup);

describe("AdminMfaRecoverySettings", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    authMocks.unenrollTotpFactor.mockResolvedValue(undefined);
    authMocks.verifyTotpFactor.mockResolvedValue({});
  });

  it("binds a second TOTP without exposing a recovery-code promise", async () => {
    authMocks.getMfaSecuritySnapshot
      .mockResolvedValueOnce(snapshot())
      .mockResolvedValueOnce(snapshot([primaryFactor, backupFactor]));
    authMocks.beginTotpEnrollment.mockResolvedValue({
      factorId: "factor-backup",
      qrCode: "data:image/svg+xml;charset=utf-8,%3Csvg%3E%3C%2Fsvg%3E",
      secret: "BACKUPSECRET",
    });
    const user = userEvent.setup();

    render(<AdminMfaRecoverySettings />);

    expect(await screen.findByText("1 个验证器")).toBeInTheDocument();
    expect(screen.getByText(/Supabase 不提供恢复码/u)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "仅剩一个验证器，不能移除" })).toBeDisabled();

    await user.click(screen.getByRole("button", { name: /绑定备用验证器/u }));
    expect(authMocks.beginTotpEnrollment).toHaveBeenCalledWith("IDO 备用验证器");
    expect(await screen.findByAltText("备用身份验证器绑定二维码")).toHaveAttribute(
      "src",
      "data:image/svg+xml;charset=utf-8,%3Csvg%3E%3C%2Fsvg%3E",
    );

    await user.type(screen.getByLabelText("备用验证器 6 位验证码"), "123456");
    await user.click(screen.getByRole("button", { name: "确认绑定" }));

    await waitFor(() => {
      expect(authMocks.verifyTotpFactor).toHaveBeenCalledWith("factor-backup", "123456");
      expect(screen.getByText("2 个验证器")).toBeInTheDocument();
    });
  });

  it("requires confirmation and preserves at least one verified factor", async () => {
    authMocks.getMfaSecuritySnapshot
      .mockResolvedValueOnce(snapshot([primaryFactor, backupFactor]))
      .mockResolvedValueOnce(snapshot([backupFactor]));
    const user = userEvent.setup();

    render(<AdminMfaRecoverySettings />);
    await user.click(await screen.findByRole("button", { name: "移除 主要验证器" }));
    expect(authMocks.unenrollTotpFactor).not.toHaveBeenCalled();
    await user.click(screen.getByRole("button", { name: "确认移除" }));

    await waitFor(() => {
      expect(authMocks.unenrollTotpFactor).toHaveBeenCalledWith("factor-primary");
      expect(screen.getByText("1 个验证器")).toBeInTheDocument();
    });
    expect(screen.getByRole("button", { name: "仅剩一个验证器，不能移除" })).toBeDisabled();
  });
});
