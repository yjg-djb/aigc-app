import type { ReactNode } from "react";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { MobileAccountCenter, MobileAccountPreferencesUpdate, VerifiedMobileAccountMutation } from "../src/shared/account/accountSessionRepository.ts";

const when = "2026-12-22T00:00:00.000Z";
const baseAccount = (): MobileAccountCenter => ({
  profile: { displayName: "极光创作者", bio: "专注机能服饰", avatarUrl: null, version: 1, accountStatus: "active", updatedAt: when },
  preferences: {
    autoSaveCreations: true,
    publishPublicByDefault: false,
    personalizedRecommendations: true,
    analyticsConsent: false,
    discoverableProfile: false,
    version: 1,
    updatedAt: when,
  },
  exports: [],
  deletion: null,
  exportCount: 0,
  hasDeletionRequest: false,
});

const h = vi.hoisted(() => {
  (globalThis as Record<string, unknown>).__DEV__ = false;
  return {
    account: null as MobileAccountCenter | null,
    verify: vi.fn(async () => undefined),
    updateProfile: vi.fn(),
    updatePreferences: vi.fn(),
    getTrust: vi.fn(),
  };
});

vi.mock("react-native", async original => ({
  ...await original<Record<string, unknown>>(),
  Pressable: ({
    children,
    onPress,
    disabled,
    accessibilityRole,
    accessibilityLabel,
    accessibilityState,
  }: {
    children?: ReactNode;
    onPress?: () => void;
    disabled?: boolean;
    accessibilityRole?: string;
    accessibilityLabel?: string;
    accessibilityState?: { checked?: boolean; selected?: boolean; disabled?: boolean; expanded?: boolean };
  }) => (
    <button
      role={accessibilityRole}
      aria-label={accessibilityLabel}
      aria-checked={accessibilityState?.checked}
      aria-selected={accessibilityState?.selected}
      aria-expanded={accessibilityState?.expanded}
      onClick={onPress}
      disabled={disabled}
    >
      {children}
    </button>
  ),
}));
vi.mock("../src/features/account/SignInPanel.tsx", () => ({ SignInPanel: () => <div>SIGN_IN</div> }));
vi.mock("../src/platform/auth/mobileOidcAdapter.ts", () => ({ describeMobileSessionError: () => "error" }));
vi.mock("../src/platform/media/materials/albumPicker.ts", () => ({
  pickAlbumFile: async () => null,
  readAlbumImageBytes: async () => new Uint8Array(),
}));
vi.mock("../src/features/account/AvatarField.tsx", () => ({ AvatarField: () => null }));

vi.mock("../src/platform/auth/MobileSessionProvider.tsx", () => ({
  useMobileSession: () => ({
    status: "authenticated",
    sessionBinding: "synthetic-account-ux-binding-1",
    operation: null,
    busy: false,
    expiresAt: null,
    requestId: null,
    traceId: null,
    message: "",
    accountRead: { status: "ready" },
    account: h.account,
    signIn: vi.fn(),
    signOut: vi.fn(),
    verify: h.verify,
    refresh: vi.fn(),
    updateProfile: h.updateProfile,
    updatePreferences: h.updatePreferences,
    requestAccountExport: vi.fn(),
    requestAccountDeletion: vi.fn(),
    cancelAccountDeletion: vi.fn(),
    previewAccountExport: vi.fn(),
    changePassword: vi.fn(),
  }),
}));
vi.mock("../src/shared/config/mobileRuntime.ts", () => ({
  mobileApiConfiguration: { status: "configured", baseUrl: "https://api.fcztcx.com/app-api" },
  isInternalTestBuild: () => false,
}));
vi.mock("../src/shared/account/trustRepository.ts", () => ({
  getConsumerTrust: h.getTrust,
  submitRealNameVerification: vi.fn(),
  supplementRealNameEvidence: vi.fn(),
  uploadRealNameFile: vi.fn(),
  submitCreatorCertification: vi.fn(),
}));
vi.mock("../src/shared/ui/AppIcon.tsx", () => ({ AppIcon: () => null }));
vi.mock("../src/shared/ui/OutlineIcon.tsx", () => ({ OutlineIcon: () => null }));

import { AccountCenterScreen } from "../src/features/account/AccountCenterScreen.tsx";

beforeEach(() => {
  h.account = baseAccount();
  h.verify.mockReset().mockResolvedValue(undefined);
  h.updateProfile.mockReset();
  h.updatePreferences.mockReset().mockImplementation(async (input: MobileAccountPreferencesUpdate): Promise<VerifiedMobileAccountMutation> => {
    const { expectedVersion, idempotencyKey, ...values } = input;
    void expectedVersion;
    const next = { ...h.account!, preferences: { ...h.account!.preferences, ...values, version: h.account!.preferences.version + 1 } };
    h.account = next;
    return {
      account: next,
      requestId: "req-auth",
      traceId: null,
      mutationRequestId: "req-mut",
      mutationTraceId: null,
      idempotencyKey,
      replayed: false,
    };
  });
  h.getTrust.mockReset().mockResolvedValue({
    identity: { status: "unverified", masked_real_name: null, masked_id_number: null, reject_reason: null, front_file_id: null, back_file_id: null },
    creator: { status: "none", display_title: null, bio: null, specialties: [], portfolio_note: null, reject_reason: null },
  });
});

afterEach(cleanup);

describe("AccountCenterScreen minimalist UX polish", () => {
  it("renders streamlined 1-screen main view without duplicate real-name card and opens privacy sub-view with zero redundant subtitles", async () => {
    const onBack = vi.fn();
    render(<AccountCenterScreen onBack={onBack} />);

    // Title simplified to 账号与安全, duplicate certification card removed.
    expect(screen.getByText("账号与安全")).toBeDefined();
    expect(screen.queryByText("账号、隐私与安全")).toBeNull();
    expect(screen.queryByText("实名与创作者认证")).toBeNull();

    // Main 1-screen structure: 个人资料 + 隐私与安全 (3 rows) + 注销账号 + footer email.
    expect(screen.getByText("个人资料")).toBeDefined();
    expect(screen.getByText("极光创作者")).toBeDefined();
    expect(screen.getByText("隐私与安全")).toBeDefined();
    expect(screen.getByRole("button", { name: "隐私设置" })).toBeDefined();
    expect(screen.getByRole("button", { name: "修改密码" })).toBeDefined();
    expect(screen.getByRole("button", { name: "个人信息副本" })).toBeDefined();
    expect(screen.getByRole("button", { name: "注销账号" })).toBeDefined();
    expect(screen.getByText("客服邮箱：17570010408@163.com")).toBeDefined();

    // Expand 个人资料 inline and verify nickname & bio inputs appear
    fireEvent.click(screen.getByRole("button", { name: "个人资料，展开编辑" }));
    expect(screen.getByLabelText("昵称（必填）")).toBeDefined();
    expect(screen.getByLabelText("个人简介")).toBeDefined();

    // Navigate to 隐私设置 sub-view
    fireEvent.click(screen.getByRole("button", { name: "隐私设置" }));
    expect(screen.getByText("隐私设置")).toBeDefined();
    expect(screen.getByText("创作与公开")).toBeDefined();
    expect(screen.getByText("推荐与数据")).toBeDefined();
    expect(screen.getByRole("switch", { name: "自动保存创作" })).toBeDefined();
    expect(screen.getByRole("switch", { name: "作品默认公开" })).toBeDefined();
    expect(screen.getByRole("switch", { name: "允许搜索我的主页" })).toBeDefined();
    expect(screen.getByRole("switch", { name: "个性化推荐" })).toBeDefined();
    expect(screen.getByRole("switch", { name: "匿名使用统计" })).toBeDefined();

    // Zero redundant explanatory subtitles
    for (const removed of [
      "开关改动后自动保存",
      "设计草稿目前仍需手动保存",
      "发布时默认允许社区浏览",
      "其他用户可以通过搜索找到你",
      "根据浏览和收藏调整推荐内容",
      "只发送不含个人信息的使用数据，默认关闭",
    ]) {
      expect(screen.queryByText(removed)).toBeNull();
    }

    // Toggling a switch still persists through updatePreferences
    await act(async () => {
      fireEvent.click(screen.getByRole("switch", { name: "匿名使用统计" }));
    });
    expect(h.updatePreferences).toHaveBeenCalledOnce();
    expect(h.updatePreferences.mock.calls[0]![0]).toMatchObject({ analyticsConsent: true });

    // Back returns to main view
    fireEvent.click(screen.getByRole("button", { name: "账号与安全" }));
    expect(screen.getByRole("button", { name: "注销账号" })).toBeDefined();
    expect(onBack).not.toHaveBeenCalled();
  });

  it("renders unified 实名与认证 page with 2-tab segmented switcher and leaves cleanly on back from either tab", async () => {
    const onBack = vi.fn();
    render(<AccountCenterScreen initialView="real-name" backLabel="我的" onBack={onBack} />);

    expect(screen.getByText("实名与认证")).toBeDefined();
    const realNameTab = screen.getByRole("tab", { name: "实名认证" });
    const creatorTab = screen.getByRole("tab", { name: "个人创作者" });
    expect(realNameTab.getAttribute("aria-selected")).toBe("true");
    expect(creatorTab.getAttribute("aria-selected")).toBe("false");
    await waitFor(() => expect(screen.getByText("提交认证")).toBeDefined());

    // Switch to 个人创作者 tab -> stays under 实名与认证 header, no L2 jargon
    fireEvent.click(creatorTab);
    expect(screen.getByText("实名与认证")).toBeDefined();
    expect(creatorTab.getAttribute("aria-selected")).toBe("true");
    await waitFor(() => expect(screen.getByText("需先完成实名认证")).toBeDefined());
    expect(screen.queryByText(/L2/)).toBeNull();

    // Back from 个人创作者 tab exits directly to caller (not main AccountCenterScreen)
    fireEvent.click(screen.getByRole("button", { name: "我的" }));
    expect(onBack).toHaveBeenCalledOnce();
  });
});
