import type { ReactNode } from "react";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { setLocalPreferenceStoreForTests } from "../src/platform/auth/localPreferenceStore.ts";
import {
  APP_DISPLAY_NAME,
  APP_VERSION,
  DEFAULT_APP_ICP_NUMBER,
  LEGAL_POLICY_VERSION,
  OPERATOR_NAME,
  STARTUP_PRIVACY_CONSENT_KEY,
  SUPPORT_EMAIL,
} from "../src/shared/legal/appLegalMetadata.ts";
import { agentWorkspaceCopy } from "../src/shared/messages/agentWorkspace.ts";
import { aiCanvasCopy } from "../src/shared/messages/aiCanvas.ts";
import { isMainAlipayCandidateAvailable } from "../src/platform/payments/mainAlipayRuntime.ts";
import { videoRuntimeAllowed } from "../src/platform/media/video/videoRuntimePolicy.ts";
import { voiceRuntimeAllowed } from "../src/platform/media/voice/voiceRuntimePolicy.ts";
import { StartupPrivacyGate } from "../src/features/legal/StartupPrivacyGate.tsx";
import { AboutComplianceModal } from "../src/features/legal/AboutComplianceModal.tsx";

const mocks = vi.hoisted(() => ({
  openUrl: vi.fn<() => Promise<void>>(),
}));

vi.mock("../src/shared/ui/AppModal.tsx", () => ({
  AppModal: ({ visible, children }: { visible: boolean; children: ReactNode }) => (visible ? <div role="dialog">{children}</div> : null),
  SheetSurface: ({ children }: { children: ReactNode }) => <div>{children}</div>,
}));
vi.mock("../src/shared/ui/AppIcon.tsx", () => ({ AppIcon: () => null }));
vi.mock("../src/platform/auth/phoneRegistration.ts", () => ({
  openRegistrationPolicy: mocks.openUrl,
}));

const disk = new Map<string, string>();

beforeEach(() => {
  disk.clear();
  mocks.openUrl.mockReset().mockResolvedValue();
  setLocalPreferenceStoreForTests({
    getItemAsync: async (key) => disk.get(key) ?? null,
    setItemAsync: async (key, value) => { disk.set(key, value); },
    deleteItemAsync: async (key) => { disk.delete(key); },
  });
});

afterEach(() => {
  cleanup();
  setLocalPreferenceStoreForTests(null);
});

describe("v1.0 Store Release Compliance & Production Runtime", () => {
  it("blocks app boot until privacy consent is accepted, supports in-app legal preview & safe decline, and skips prompt on repeat launch", async () => {
    const childMounted = vi.fn();
    function ProtectedApp() {
      childMounted();
      return <div>MAIN_APP_MOUNTED</div>;
    }

    const view = render(<StartupPrivacyGate><ProtectedApp /></StartupPrivacyGate>);
    expect(await screen.findByText(`欢迎使用${APP_DISPLAY_NAME}`)).toBeDefined();
    expect(childMounted).not.toHaveBeenCalled();
    expect(screen.queryByText("MAIN_APP_MOUNTED")).toBeNull();

    // Open Privacy Policy inside modal before consenting
    fireEvent.click(screen.getByText(`《${APP_DISPLAY_NAME} APP 隐私政策》`));
    expect(await screen.findByText("一、先同意、后初始化与最小必要原则")).toBeDefined();
    fireEvent.click(screen.getByRole("button", { name: "关闭" }));

    // Decline stays gracefully offline without mounting providers or crashing
    fireEvent.click(screen.getByRole("button", { name: "暂不同意" }));
    expect(await screen.findByText("仅浏览协议说明")).toBeDefined();
    expect(childMounted).not.toHaveBeenCalled();

    // Reopen and accept -> persists version & mounts main app
    fireEvent.click(screen.getByRole("button", { name: "重新查看并同意" }));
    fireEvent.click(await screen.findByRole("button", { name: "同意并继续" }));
    expect(await screen.findByText("MAIN_APP_MOUNTED")).toBeDefined();
    expect(childMounted).toHaveBeenCalledOnce();
    await waitFor(() => expect(disk.get(STARTUP_PRIVACY_CONSENT_KEY)).toBe(LEGAL_POLICY_VERSION));
    view.unmount();

    // Repeat cold launch with stored version mounts immediately without re-prompting
    childMounted.mockClear();
    render(<StartupPrivacyGate><ProtectedApp /></StartupPrivacyGate>);
    expect(await screen.findByText("MAIN_APP_MOUNTED")).toBeDefined();
    expect(screen.queryByText(`欢迎使用${APP_DISPLAY_NAME}`)).toBeNull();
    expect(childMounted).toHaveBeenCalledOnce();
  });

  it("displays official app name, version, ICP filing number, operator, support email, and all 4 legal documents", async () => {
    render(<AboutComplianceModal visible onClose={() => undefined} reducedMotion />);
    expect(screen.getByText(`关于${APP_DISPLAY_NAME}`)).toBeDefined();
    expect(screen.queryByText(`关于${APP_DISPLAY_NAME}与合规信息`)).toBeNull();
    expect(screen.getByText(`版本 v${APP_VERSION}`)).toBeDefined();
    expect(screen.getByText(`APP 备案号：${DEFAULT_APP_ICP_NUMBER}`)).toBeDefined();
    expect(screen.getByText(`运营主体：${OPERATOR_NAME}`)).toBeDefined();
    expect(screen.getByText(`客服邮箱：${SUPPORT_EMAIL}`)).toBeDefined();
    expect(screen.getByRole("button", { name: "用户协议" })).toBeDefined();
    expect(screen.getByRole("button", { name: "隐私政策" })).toBeDefined();
    expect(screen.getByRole("button", { name: "第三方 SDK 清单" })).toBeDefined();
    expect(screen.getByRole("button", { name: "客服与支持" })).toBeDefined();
    expect(screen.queryByText("服务范围、免费创作额度与售后保障")).toBeNull();
    expect(screen.queryByText("权限说明、境内存储与账号注销规则")).toBeNull();
    expect(screen.queryByText("支付宝 SDK、系统组件与合作服务披露")).toBeNull();
    expect(screen.queryByText("订单售后、举报屏蔽与人工客服邮箱")).toBeNull();

    fireEvent.click(screen.getByRole("button", { name: "第三方 SDK 清单" }));
    expect(await screen.findByText(/支付宝 App 支付 SDK/)).toBeDefined();
    fireEvent.click(screen.getByRole("button", { name: "在浏览器打开完整网页版" }));
    await waitFor(() => expect(mocks.openUrl).toHaveBeenCalledWith("https://api.fcztcx.com/legal/third-parties.html"));
  });

  it("admits ADR-0017 production Alipay, video, and voice runtimes on api.fcztcx.com with no 7-day kill-switch while rejecting untrusted origins", () => {
    const prodApi = "https://api.fcztcx.com/app-api";
    const farFuture = () => Date.parse("2028-06-01T00:00:00.000Z");

    const iosProdNative = {
      pay: vi.fn(),
      configuration: () => ({
        candidateId: "alipay-ios-prod-20261211-v1",
        bundleId: "com.fcztcx.mobile",
        paymentScheme: "fcztcx-alipay-pay",
        environment: "production",
      }),
    };
    const androidProdNative = {
      pay: vi.fn(),
      configuration: () => ({
        candidateId: "alipay-android-prod-20261211-v1",
        applicationId: "com.fcztcx.mobile",
        environment: "production",
      }),
    };

    expect(isMainAlipayCandidateAvailable({ module: iosProdNative, platform: "ios", apiBaseUrl: prodApi, now: farFuture })).toBe(true);
    expect(isMainAlipayCandidateAvailable({ module: iosProdNative, platform: "android", apiBaseUrl: prodApi, now: farFuture })).toBe(false);
    expect(isMainAlipayCandidateAvailable({ module: iosProdNative, platform: "ios", apiBaseUrl: "https://evil.invalid/app-api", now: farFuture })).toBe(false);

    expect(isMainAlipayCandidateAvailable({ module: androidProdNative, platform: "android", apiBaseUrl: prodApi, now: farFuture })).toBe(true);
    expect(isMainAlipayCandidateAvailable({ module: androidProdNative, platform: "ios", apiBaseUrl: prodApi, now: farFuture })).toBe(false);

    expect(videoRuntimeAllowed("ios", prodApi)).toBe(true);
    expect(videoRuntimeAllowed("android", prodApi)).toBe(true);
    expect(videoRuntimeAllowed("web", prodApi)).toBe(false);
    expect(videoRuntimeAllowed("ios", "https://evil.invalid/app-api")).toBe(false);

    expect(voiceRuntimeAllowed("ios", prodApi)).toBe(true);
    expect(voiceRuntimeAllowed("android", prodApi)).toBe(true);
    expect(voiceRuntimeAllowed("web", prodApi)).toBe(false);
  });

  it("keeps Apple 3.1.1 AI quota copy free of paid-fee / virtual-currency triggers and avoids over-claiming every task is free", () => {
    const combined = JSON.stringify({ agentWorkspaceCopy, aiCanvasCopy, samplePrice: aiCanvasCopy.price(1) });
    expect(combined).not.toMatch(/生成费用|确认费用|积分已结算|可用积分不足|扣积分|充值|买积分|免费创作额度|本月免费 AI 额度不足/u);
  });
});
