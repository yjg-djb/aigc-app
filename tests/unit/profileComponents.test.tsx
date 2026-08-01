import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("../../src/app/components/AccountCenterPanel",()=>({ AccountCenterPanel:()=> <div>账号护照</div> }));
import { ProfileIdentityHeader } from "../../src/app/components/ProfileIdentityHeader";
import { ProfileSettingsSheet } from "../../src/app/components/ProfileSettingsSheet";
import type { ProfileIdentity } from "../../src/app/domain/profile";

afterEach(cleanup);

const merchantIdentity: ProfileIdentity = {
  displayName: "测试店主",
  email: "merchant@example.com",
  avatarUrl: "https://example.com/avatar.png",
  isDemo: false,
  role: "merchant",
};

describe("ProfileIdentityHeader", () => {
  it("shows the trusted account role and routes header actions", async () => {
    const user = userEvent.setup();
    const onOpenSettings = vi.fn();
    const onSelectStat = vi.fn();

    render(
      <ProfileIdentityHeader
        identity={merchantIdentity}
        unreadCount={2}
        workCount={1}
        orderCount={3}
        savedCount={4}
        onOpenMessages={vi.fn()}
        onOpenSettings={onOpenSettings}
        onSelectStat={onSelectStat}
      />,
    );

    expect(screen.getByTestId("profile-role-badge")).toHaveTextContent("认证店主");
    expect(screen.getByRole("button", { name: "1 作品" })).toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "设置" }));
    await user.click(screen.getByRole("button", { name: "3 订单" }));

    expect(onOpenSettings).toHaveBeenCalledOnce();
    expect(onSelectStat).toHaveBeenCalledWith(1);
  });
});

describe("ProfileSettingsSheet", () => {
  it("isolates the background and closes with Escape", async () => {
    const user = userEvent.setup();
    const onClose = vi.fn();

    render(
      <div className="app-soft-ui-shell">
        <button type="button">背景操作</button>
        <ProfileSettingsSheet
          open
          identity={merchantIdentity}
          onClose={onClose}
          onIdentityChange={vi.fn()}
          onSignOut={vi.fn()}
        />
      </div>,
    );

    const dialog = screen.getByRole("dialog", { name: "账号与隐私" });
    const backgroundButton = screen.getByText("背景操作").closest("button") as HTMLButtonElement;
    expect(dialog).toHaveAttribute("aria-modal", "true");
    expect(backgroundButton).toHaveAttribute("aria-hidden", "true");
    expect(backgroundButton).toHaveProperty("inert", true);
    expect(dialog).toContainElement(document.activeElement as HTMLElement | null);

    await user.keyboard("{Escape}");
    expect(onClose).toHaveBeenCalledOnce();
  });

  it("keeps account identity, preferences, and sign-out behavior together", async () => {
    const user = userEvent.setup();
    const onClose = vi.fn();
    const onSignOut = vi.fn().mockResolvedValue(undefined);

    render(
      <ProfileSettingsSheet
        open
        identity={merchantIdentity}
        onClose={onClose}
        onIdentityChange={vi.fn()}
        onSignOut={onSignOut}
      />,
    );

    expect(screen.getByTestId("account-role-summary")).toHaveTextContent("认证店主");
    expect(screen.getByText("可管理自己的店铺，不具备平台审核权限")).toBeInTheDocument();

    expect(screen.getByText("前往“我的 → 通知”按账号管理关注、互动和锁屏预览偏好。")).toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "退出" }));
    await waitFor(() => expect(onClose).toHaveBeenCalledOnce());
    expect(onSignOut).toHaveBeenCalledOnce();
  });

  it("keeps settings open and hides internal details when sign-out fails", async () => {
    const user = userEvent.setup();
    const onClose = vi.fn();
    const onSignOut = vi.fn().mockRejectedValueOnce(
      new Error("database password leaked"),
    );

    render(
      <ProfileSettingsSheet
        open
        identity={merchantIdentity}
        onClose={onClose}
        onIdentityChange={vi.fn()}
        onSignOut={onSignOut}
      />,
    );

    await user.click(screen.getByRole("button", { name: "退出" }));

    expect(await screen.findByRole("alert")).toHaveTextContent(
      "当前账号仍保持登录",
    );
    expect(screen.queryByText(/database password leaked/i)).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "退出" })).toBeEnabled();
    expect(onClose).not.toHaveBeenCalled();
  });

  it("locks the settings sheet while one sign-out request is in progress", async () => {
    let finishSignOut!: () => void;
    const onSignOut = vi.fn(() => new Promise<void>(resolve => {
      finishSignOut = resolve;
    }));
    const onClose = vi.fn();

    render(
      <ProfileSettingsSheet
        open
        identity={merchantIdentity}
        onClose={onClose}
        onIdentityChange={vi.fn()}
        onSignOut={onSignOut}
      />,
    );

    const signOutButton = screen.getByRole("button", { name: "退出" });
    fireEvent.click(signOutButton);
    fireEvent.click(signOutButton);

    expect(onSignOut).toHaveBeenCalledOnce();
    expect(screen.getByRole("button", { name: "正在退出" })).toBeDisabled();
    expect(screen.getByRole("button", { name: "完成设置" })).toBeDisabled();

    finishSignOut();
    await waitFor(() => expect(onClose).toHaveBeenCalledOnce());
  });
});
