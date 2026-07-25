import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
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
  it("keeps account identity, preferences, and sign-out behavior together", async () => {
    const user = userEvent.setup();
    const onClose = vi.fn();
    const onSignOut = vi.fn();

    render(
      <ProfileSettingsSheet
        open
        identity={merchantIdentity}
        onClose={onClose}
        onSignOut={onSignOut}
      />,
    );

    expect(screen.getByTestId("account-role-summary")).toHaveTextContent("认证店主");
    expect(screen.getByText("可管理自己的店铺，不具备平台审核权限")).toBeInTheDocument();

    const notifications = screen.getByRole("button", {
      name: "消息提醒：订单、互动和创作进度",
    });
    expect(notifications).toHaveAttribute("aria-pressed", "true");
    await user.click(notifications);
    expect(notifications).toHaveAttribute("aria-pressed", "false");

    await user.click(screen.getByRole("button", { name: "退出" }));
    expect(onClose).toHaveBeenCalledOnce();
    expect(onSignOut).toHaveBeenCalledOnce();
  });
});
