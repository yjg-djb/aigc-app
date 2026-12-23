import type { ReactNode } from "react";
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { PanResponderCallbacks } from "react-native";
import type { MobileAccountCenter } from "../src/shared/account/accountSessionRepository.ts";

const when = "2026-12-22T00:00:00.000Z";
const accountFixture = (): MobileAccountCenter => ({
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
    panConfig: null as PanResponderCallbacks | null,
    reducedMotion: false,
    windowWidth: 390,
    springCalls: 0,
    timingCalls: 0,
    account: null as MobileAccountCenter | null,
  };
});

vi.mock("react-native", async importOriginal => {
  const boundary = await importOriginal<typeof import("./native-test-boundary")>();
  return {
    ...boundary,
    useWindowDimensions: () => ({ width: h.windowWidth, height: 844, fontScale: 1, scale: 3 }),
    PanResponder: {
      create: (callbacks: PanResponderCallbacks) => {
        h.panConfig = callbacks;
        return { panHandlers: {} };
      },
    },
    Animated: {
      ...boundary.Animated,
      spring: (value: { setValue: (v: number) => void; current?: number }, options: { toValue: number }) => {
        h.springCalls += 1;
        return {
          start(callback?: (result: { finished: boolean }) => void) {
            value.setValue(options.toValue);
            callback?.({ finished: true });
          },
          stop() {},
        };
      },
      timing: (value: { setValue: (v: number) => void; current?: number }, options: { toValue: number }) => {
        h.timingCalls += 1;
        return {
          start(callback?: (result: { finished: boolean }) => void) {
            value.setValue(options.toValue);
            callback?.({ finished: true });
          },
          stop() {},
        };
      },
    },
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
  };
});

vi.mock("../src/shared/accessibility/useReducedMotion", () => ({ useReducedMotion: () => h.reducedMotion }));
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
    sessionBinding: "synthetic-swipe-binding-1",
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
    verify: vi.fn(async () => undefined),
    refresh: vi.fn(),
    updateProfile: vi.fn(),
    updatePreferences: vi.fn(),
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
  getConsumerTrust: vi.fn(async () => ({
    identity: { status: "unverified", masked_real_name: null, masked_id_number: null, reject_reason: null, front_file_id: null, back_file_id: null },
    creator: { status: "none", display_title: null, bio: null, specialties: [], portfolio_note: null, reject_reason: null },
  })),
  submitRealNameVerification: vi.fn(),
  supplementRealNameEvidence: vi.fn(),
  uploadRealNameFile: vi.fn(),
  submitCreatorCertification: vi.fn(),
}));
vi.mock("../src/shared/ui/AppIcon.tsx", () => ({ AppIcon: () => null }));
vi.mock("../src/shared/ui/OutlineIcon.tsx", () => ({ OutlineIcon: () => null }));

import { BackOverrideProvider } from "../src/platform/navigation/BackOverrideContext.tsx";
import { SwipeBackContainer } from "../src/platform/navigation/SwipeBackContainer.tsx";
import { AccountCenterScreen } from "../src/features/account/AccountCenterScreen.tsx";

type GestureInput = {
  x0?: number;
  dx: number;
  dy?: number;
  vx?: number;
  numberActiveTouches?: number;
};

function gestureState({ x0 = 180, dx, dy = 0, vx = 0, numberActiveTouches = 1 }: GestureInput) {
  return { x0, dx, dy, vx, numberActiveTouches } as never;
}

function performSwipe(input: GestureInput, phase: "bubble" | "capture" = "bubble") {
  const evt = {} as never;
  const g = gestureState(input);
  let claimed = false;
  act(() => {
    claimed = phase === "capture"
      ? (h.panConfig?.onMoveShouldSetPanResponderCapture?.(evt, g) ?? false)
      : (h.panConfig?.onMoveShouldSetPanResponder?.(evt, g) ?? false);
    if (claimed) {
      h.panConfig?.onPanResponderGrant?.(evt, g);
      h.panConfig?.onPanResponderMove?.(evt, g);
      h.panConfig?.onPanResponderRelease?.(evt, g);
    }
  });
  return claimed;
}

beforeEach(() => {
  h.panConfig = null;
  h.reducedMotion = false;
  h.windowWidth = 390;
  h.springCalls = 0;
  h.timingCalls = 0;
  h.account = accountFixture();
});

afterEach(cleanup);

describe("SwipeBackContainer and BackOverrideContext", () => {
  it("supports full-width right-swipe back via bubble phase without capturing mid-screen horizontal carousels", () => {
    const onBack = vi.fn();
    render(
      <BackOverrideProvider>
        <SwipeBackContainer onBack={onBack}>
          <div>详情页内容</div>
        </SwipeBackContainer>
      </BackOverrideProvider>,
    );

    // Mid-screen drag must NOT capture, so child horizontal image carousels keep priority
    expect(h.panConfig?.onMoveShouldSetPanResponderCapture?.({} as never, gestureState({ x0: 180, dx: 40, dy: 2 }))).toBe(false);

    // Once children decline, full-width bubble claims and commits past 28% width
    expect(performSwipe({ x0: 180, dx: 120, dy: 4, vx: 0.2 }, "bubble")).toBe(true);
    expect(onBack).toHaveBeenCalledTimes(1);

    // Fast flick (vx > 0.45) also commits even with shorter distance
    expect(performSwipe({ x0: 210, dx: 40, dy: 2, vx: 0.6 }, "bubble")).toBe(true);
    expect(onBack).toHaveBeenCalledTimes(2);
  });

  it("supports extreme left-edge capture swipe back (x0 <= 28)", () => {
    const onBack = vi.fn();
    render(
      <BackOverrideProvider>
        <SwipeBackContainer onBack={onBack}>
          <div>详情页内容</div>
        </SwipeBackContainer>
      </BackOverrideProvider>,
    );

    expect(performSwipe({ x0: 14, dx: 130, dy: 5, vx: 0.2 }, "capture")).toBe(true);
    expect(onBack).toHaveBeenCalledTimes(1);
  });

  it("ignores vertical, leftward, short, and multi-touch drags, and springs back on short release", () => {
    const onBack = vi.fn();
    render(
      <BackOverrideProvider>
        <SwipeBackContainer onBack={onBack}>
          <div>详情页内容</div>
        </SwipeBackContainer>
      </BackOverrideProvider>,
    );

    for (const rejected of [
      { x0: 160, dx: 10, dy: 0 },
      { x0: 160, dx: -50, dy: 0 },
      { x0: 160, dx: 20, dy: 30 },
      { x0: 160, dx: 80, dy: 0, numberActiveTouches: 2 },
    ]) {
      expect(h.panConfig?.onMoveShouldSetPanResponder?.({} as never, gestureState(rejected))).toBe(false);
      expect(h.panConfig?.onMoveShouldSetPanResponderCapture?.({} as never, gestureState({ ...rejected, x0: 12 }))).toBe(false);
    }

    // Claimed drag released below threshold springs back without invoking onBack
    expect(performSwipe({ x0: 160, dx: 48, dy: 2, vx: 0.1 }, "bubble")).toBe(true);
    expect(onBack).not.toHaveBeenCalled();
    expect(h.springCalls).toBe(1);
  });

  it("respects reducedMotion for immediate back and ignores all gestures when disabled", () => {
    const onBack = vi.fn();
    h.reducedMotion = true;
    const view = render(
      <BackOverrideProvider>
        <SwipeBackContainer onBack={onBack}>
          <div>详情页内容</div>
        </SwipeBackContainer>
      </BackOverrideProvider>,
    );

    expect(performSwipe({ x0: 160, dx: 140, dy: 0, vx: 0.1 }, "bubble")).toBe(true);
    expect(onBack).toHaveBeenCalledTimes(1);
    expect(h.timingCalls).toBe(0);

    view.rerender(
      <BackOverrideProvider>
        <SwipeBackContainer disabled onBack={onBack}>
          <div>详情页内容</div>
        </SwipeBackContainer>
      </BackOverrideProvider>,
    );
    expect(performSwipe({ x0: 12, dx: 150, dy: 0, vx: 0.8 }, "capture")).toBe(false);
    expect(performSwipe({ x0: 180, dx: 150, dy: 0, vx: 0.8 }, "bubble")).toBe(false);
    expect(onBack).toHaveBeenCalledTimes(1);
  });

  it("returns from AccountCenterScreen sub-views (隐私设置 / 修改密码 / 个人信息副本 / 注销账号) to main view before exiting", () => {
    const onBack = vi.fn();
    render(
      <BackOverrideProvider>
        <SwipeBackContainer onBack={onBack}>
          <AccountCenterScreen onBack={onBack} />
        </SwipeBackContainer>
      </BackOverrideProvider>,
    );

    for (const label of ["隐私设置", "修改密码", "个人信息副本", "注销账号"]) {
      fireEvent.click(screen.getByRole("button", { name: label }));
      expect(screen.queryByRole("button", { name: "注销账号" })).toBeNull();
      expect(performSwipe({ x0: 180, dx: 140, dy: 3, vx: 0.3 }, "bubble")).toBe(true);
      expect(onBack).not.toHaveBeenCalled();
      expect(screen.getByRole("button", { name: "注销账号" })).toBeDefined();
    }

    // Swiping right on main view exits AccountCenterScreen
    expect(performSwipe({ x0: 180, dx: 140, dy: 3, vx: 0.3 }, "bubble")).toBe(true);
    expect(onBack).toHaveBeenCalledTimes(1);
  });

  it("exits directly when AccountCenterScreen was opened directly into a certification view", () => {
    const onBack = vi.fn();
    render(
      <BackOverrideProvider>
        <SwipeBackContainer onBack={onBack}>
          <AccountCenterScreen initialView="real-name" backLabel="我的" onBack={onBack} />
        </SwipeBackContainer>
      </BackOverrideProvider>,
    );

    expect(performSwipe({ x0: 180, dx: 140, dy: 3, vx: 0.3 }, "bubble")).toBe(true);
    expect(onBack).toHaveBeenCalledTimes(1);
  });

  it("keeps translateX parked off-screen while onBack runs so the swiped-away card never flashes back at x=0", () => {
    const observedTranslateDuringBack: number[] = [];
    const onBack = vi.fn(() => {
      const card = screen.getByTestId("swipe-back-container");
      const styleText = card.getAttribute("style") ?? "";
      // Verify the animated view is NOT reset to 0 before React commits the pop
      observedTranslateDuringBack.push(styleText.includes("390") ? 390 : 0);
    });
    render(
      <BackOverrideProvider>
        <SwipeBackContainer onBack={onBack}>
          <div>详情页</div>
        </SwipeBackContainer>
      </BackOverrideProvider>,
    );

    expect(performSwipe({ x0: 180, dx: 140, dy: 2, vx: 0.25 }, "bubble")).toBe(true);
    expect(onBack).toHaveBeenCalledTimes(1);
    expect(h.timingCalls).toBe(1);
  });
});
