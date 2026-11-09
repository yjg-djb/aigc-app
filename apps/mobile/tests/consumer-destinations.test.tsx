import { createElement, useState, type ComponentProps, type ReactNode } from "react";
import { cleanup, fireEvent, render, within } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import type { CommerceAddress } from "../src/shared/commerce/commerceTypes.ts";

vi.hoisted(() => { vi.stubGlobal("require", () => 1); });

// The native boundary maps real component events to DOM events. It does not emulate server responses.
// These destinations render signed out: no after-sales controller exists, so nothing can be submitted.
vi.mock("../src/platform/auth/MobileSessionProvider", () => ({ useMobileSession: () => ({ status: "signed-out", sessionBinding: null, account: null }) }));
// Evidence photos are never picked in these signed-out tests; replace only the album adapter.
vi.mock("../src/platform/media/materials/albumPicker", () => ({ pickAlbumFile: async () => null, readAlbumImageBytes: async () => new Uint8Array() }));
vi.mock("react-native", async original => {
  const { Animated, AppState } = await original<typeof import("react-native")>();
  const View = ({ children, accessibilityRole }: { children?: ReactNode; accessibilityRole?: string }) => createElement("div", { role: accessibilityRole }, children);
  return {
    Animated, AppState, View, ScrollView: View, SafeAreaView: View, KeyboardAvoidingView: View,
    Text: ({ children }: { children?: ReactNode }) => createElement("span", null, children),
    Pressable: ({ children, onPress, disabled, accessibilityLabel, accessibilityRole, accessibilityState }: {
      children?: ReactNode; onPress?: () => void; disabled?: boolean; accessibilityLabel?: string; accessibilityRole?: string;
      accessibilityState?: { selected?: boolean; checked?: boolean; disabled?: boolean };
    }) => createElement("button", {
      onClick: onPress, disabled, "aria-label": accessibilityLabel, role: accessibilityRole,
      "aria-disabled": accessibilityState?.disabled,
      "aria-checked": accessibilityRole === "radio" ? accessibilityState?.selected : accessibilityState?.checked,
    }, children),
    Modal: ({ visible, children, onRequestClose }: { visible?: boolean; children?: ReactNode; onRequestClose?: () => void }) => visible ? createElement("section", { role: "dialog" },
      createElement("button", { "aria-label": "Android 返回", onClick: onRequestClose }), children) : null,
    TextInput: ({ value, onChangeText, accessibilityLabel, maxLength, multiline }: {
      value?: string; onChangeText?: (value: string) => void; accessibilityLabel?: string; maxLength?: number; multiline?: boolean;
    }) => createElement(multiline ? "textarea" : "input", { value, maxLength, "aria-label": accessibilityLabel,
      onChange: (event: { target: { value: string } }) => onChangeText?.(event.target.value) }),
    Image: () => createElement("span", { "aria-hidden": true }),
    ActivityIndicator: ({ accessibilityLabel }: { accessibilityLabel?: string }) => createElement("span", { role: "status", "aria-label": accessibilityLabel }),
    StatusBar: { currentHeight: 32 },
    Platform: { OS: "android", select: (values: { android?: unknown; default?: unknown }) => values.android ?? values.default },
    StyleSheet: { create: <T,>(value: T) => value, absoluteFill: {}, hairlineWidth: 1 },
    useWindowDimensions: () => ({ width: 390, height: 844, fontScale: 1 }),
  };
});
vi.mock("../src/shared/accessibility/useReducedMotion.ts", () => ({ useReducedMotion: () => true }));
vi.mock("../src/features/profile/useNotificationCenter", () => ({ useNotificationCenter: () => { throw new Error("This presentation test must use its explicit notification controller"); } }));

import { CheckoutAddressSection } from "../src/features/commerce/CheckoutSections.tsx";
import { ProfileDestinations, type ProfileDestination } from "../src/features/profile/ProfileDestinations.tsx";
import { AfterSalesScreen } from "../src/features/afterSales/AfterSalesScreen.tsx";

const address = (id: string, recipient: string): CommerceAddress => ({
  id, recipient, phone: "13800000000", province: "广东省", city: "深圳市", district: "南山区", detail: `${id}号`,
  isDefault: id === "A", createdAt: "2026-09-09T00:00:00Z", updatedAt: "2026-09-09T00:00:00Z",
});
const addresses = [address("A", "收件人甲"), address("B", "收件人乙")];
// ProfileNotifications' loading branch only reads state; authority/controller behavior has its own tests.
const notifications = { state: { status: "loading" } } as ComponentProps<typeof ProfileDestinations>["notifications"];
afterEach(cleanup);

it("selects the exact address and dismisses the sheet without leaving checkout", () => {
  const selected = vi.fn();
  function Checkout() {
    const [selectedId, setSelectedId] = useState<string | null>("A");
    return <CheckoutAddressSection addresses={addresses} selectedId={selectedId} disabled={false} onSelect={id => { selected(id); setSelectedId(id); }} />;
  }
  const view = render(<Checkout />);
  fireEvent.click(view.getByRole("button", { name: "选择收货地址" }));
  const sheet = within(view.getByRole("dialog"));
  expect(sheet.getByRole("radio", { name: /^收件人甲/ }).getAttribute("aria-checked")).toBe("true");
  fireEvent.click(sheet.getByRole("radio", { name: /^收件人乙/ }));
  expect(selected).toHaveBeenCalledExactlyOnceWith("B");
  expect(view.queryByRole("dialog")).toBeNull();
  expect(view.getByRole("button", { name: "选择收货地址" }).textContent).toContain("收件人乙");
  fireEvent.click(view.getByRole("button", { name: "选择收货地址" }));
  expect(view.getByRole("radio", { name: /^收件人乙/ }).getAttribute("aria-checked")).toBe("true");
});

it("closes address selection before managing addresses and cancels without selecting an address", () => {
  const onSelect = vi.fn(), onManage = vi.fn();
  const view = render(<CheckoutAddressSection addresses={addresses} selectedId="A" disabled={false} onSelect={onSelect} onManage={onManage} />);
  fireEvent.click(view.getByRole("button", { name: "选择收货地址" }));
  fireEvent.click(view.getByRole("button", { name: "管理收货地址" }));
  expect(onManage).toHaveBeenCalledTimes(1); expect(onSelect).not.toHaveBeenCalled(); expect(view.queryByRole("dialog")).toBeNull();
  fireEvent.click(view.getByRole("button", { name: "选择收货地址" }));
  fireEvent.click(view.getAllByRole("button", { name: "关闭选择收货地址" })[0]!);
  expect(view.queryByRole("dialog")).toBeNull(); expect(onSelect).not.toHaveBeenCalled();
  fireEvent.click(view.getByRole("button", { name: "选择收货地址" }));
  fireEvent.click(view.getByRole("button", { name: "Android 返回" }));
  expect(view.queryByRole("dialog")).toBeNull(); expect(onSelect).not.toHaveBeenCalled();
  view.rerender(<CheckoutAddressSection addresses={addresses} selectedId="A" disabled onSelect={onSelect} onManage={onManage} />);
  const trigger = view.getByRole("button", { name: "选择收货地址" }) as HTMLButtonElement;
  expect(trigger.disabled).toBe(true); fireEvent.click(trigger); expect(view.queryByRole("dialog")).toBeNull();
});

it("dispatches all six profile feature destinations as a normal page with a back control", () => {
  const onFeature = vi.fn(), onBack = vi.fn();
  const view = render(<ProfileDestinations destination="features" notifications={notifications} onFeature={onFeature} onBack={onBack} />);
  const entries = [["我的订单", "orders"], ["浏览记录", "history"], ["我的钱包", "wallet"], ["消息中心", "messages"], ["我的收藏", "saved"], ["账号设置", "account"]] as const;
  for (const [label, destination] of entries) {
    fireEvent.click(view.getByRole("button", { name: label })); expect(onFeature).toHaveBeenLastCalledWith(destination);
  }
  expect(onFeature).toHaveBeenCalledTimes(6);
  expect(view.queryByRole("dialog")).toBeNull();
  fireEvent.click(view.getByRole("button", { name: "返回" }));
  expect(onBack).toHaveBeenCalledOnce();
  view.rerender(<ProfileDestinations destination={null} notifications={notifications} onFeature={onFeature} onBack={onBack} />);
  expect(view.queryByRole("dialog")).toBeNull();
});

it("opens the wallet and message pages, keeps missing balances unknown, and closes back to profile", () => {
  function Profile() {
    const [destination, setDestination] = useState<ProfileDestination | null>("features");
    return <><button onClick={() => setDestination("features")}>打开功能</button><ProfileDestinations destination={destination} notifications={notifications}
      onBack={() => setDestination(null)} onFeature={feature => { if (feature === "wallet" || feature === "messages") setDestination(feature); }} /></>;
  }
  const view = render(<Profile />);
  fireEvent.click(view.getByRole("button", { name: "我的钱包" }));
  expect(view.getByText("可用余额")).toBeDefined(); expect(view.getByText("—")).toBeDefined(); expect(view.getByText("AI 额度 —")).toBeDefined();
  expect(view.getByText("暂无可查看的交易记录")).toBeDefined(); expect(view.queryByText(/¥\s*0|0\.00|充值成功/)).toBeNull();
  fireEvent.click(view.getByRole("button", { name: "返回" })); expect(view.queryByRole("dialog")).toBeNull();
  fireEvent.click(view.getByRole("button", { name: "打开功能" })); fireEvent.click(view.getByRole("button", { name: "消息中心" }));
  // The first read shows the notification rows' shape (loading plan, 2026-11-09), announced as busy progress.
  expect(view.getByRole("progressbar", { name: "正在读取通知中心" })).toBeDefined();
  fireEvent.click(view.getByRole("button", { name: "返回" })); expect(view.queryByRole("progressbar", { name: "正在读取通知中心" })).toBeNull();
});

it("edits an after-sales draft but cannot submit or invent a refund while the service is unavailable", () => {
  const onBack = vi.fn(), view = render(<AfterSalesScreen orderId="order-test-A" onBack={onBack} />);
  expect(view.getByRole("radio", { name: "仅退款" }).getAttribute("aria-checked")).toBe("true");
  fireEvent.click(view.getByRole("radio", { name: "换货" })); expect(view.getByRole("radio", { name: "换货" }).getAttribute("aria-checked")).toBe("true");
  expect(view.getByRole("radio", { name: "仅退款" }).getAttribute("aria-checked")).toBe("false");
  // The reason is one of the listed options (each long enough for the server's minimum); the description is optional.
  const reason = view.getByRole("radio", { name: "尺码不合适" });
  const description = view.getByRole("textbox", { name: "问题描述" }) as HTMLTextAreaElement;
  fireEvent.click(reason); fireEvent.change(description, { target: { value: "希望更换大一码" } });
  expect(reason.getAttribute("aria-checked")).toBe("true"); expect(description.value).toBe("希望更换大一码"); expect(view.getByText("7/300")).toBeDefined();
  expect(view.getByRole("radio", { name: "商家发错货" }).getAttribute("aria-checked")).toBe("false"); expect(description.maxLength).toBe(300);
  const submit = view.getByRole("button", { name: "暂不可提交" }) as HTMLButtonElement;
  expect(submit.disabled).toBe(true); expect(submit.getAttribute("aria-disabled")).toBe("true"); fireEvent.click(submit);
  expect(onBack).not.toHaveBeenCalled(); expect(reason.getAttribute("aria-checked")).toBe("true"); expect(view.getByText("—")).toBeDefined(); expect(view.queryByText(/申请成功|退款成功/)).toBeNull();
});

it("returns from either after-sales back control and leaves an absent order unsubmitted", () => {
  const onBack = vi.fn(), view = render(<AfterSalesScreen orderId="" onBack={onBack} />);
  expect(view.getByText("请先选择订单")).toBeDefined();
  // The header back control is the only one; the footer keeps just the submit action.
  const back = view.getAllByRole("button", { name: "返回订单" }); expect(back).toHaveLength(1); fireEvent.click(back[0]!);
  expect(onBack).toHaveBeenCalledTimes(1); expect((view.getByRole("button", { name: "暂不可提交" }) as HTMLButtonElement).disabled).toBe(true);
});
