import { act, cleanup, fireEvent, render, within } from "@testing-library/react";
import type { ReactNode } from "react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

vi.hoisted(() => { Object.assign(globalThis, { require: () => 1 }); });
const agent = vi.hoisted(() => ({ binding: "synthetic-session-account-A", request: vi.fn(), configured: false }));
vi.mock("../src/platform/auth/MobileSessionProvider", () => ({ useMobileSession: () => ({
  status: "authenticated", operation: null, sessionBinding: agent.binding, accountRead: { status: "ready" }, account: { profile: { accountStatus: "active" } },
}) }));
vi.mock("../src/shared/api/mobileApi", () => ({ mobileApi: { requestWithMetadata: agent.request } }));
vi.mock("../src/shared/config/mobileRuntime", () => ({ mobileApiConfiguration: { get status() { return agent.configured ? "configured" : "unavailable"; }, reason: "configuration-missing" } }));
vi.mock("../src/shared/accessibility/useReducedMotion", () => ({ useReducedMotion: () => false }));
vi.mock("../src/shared/ui/ShareSheet", () => ({ ShareSheet: () => null }));
vi.mock("react-native", async importOriginal => {
  const native = await importOriginal<Record<string, unknown>>();
  return { ...native,
    Modal: ({ visible, children }: { visible: boolean; children?: ReactNode }) => visible ? <div role="dialog">{children}</div> : null,
    FlatList: ({ data, renderItem, ListEmptyComponent }: { data: readonly { id: string }[]; renderItem: (item: { item: { id: string } }) => ReactNode; ListEmptyComponent: ReactNode }) => <div>{data.length ? data.map(item => <div key={item.id}>{renderItem({ item })}</div>) : ListEmptyComponent}</div>,
    Pressable: ({ accessibilityRole, accessibilityState, accessibilityLabel, children, disabled, onPress }: { accessibilityRole?: "button" | "tab" | "checkbox"; accessibilityState?: { selected?: boolean; checked?: boolean }; accessibilityLabel?: string; children?: ReactNode; disabled?: boolean; onPress?: () => void }) => <button role={accessibilityRole} aria-selected={accessibilityState?.selected} aria-checked={accessibilityState?.checked} aria-label={accessibilityLabel} disabled={disabled} onClick={onPress}>{children}</button>,
  };
});

import { StudioScreen } from "../src/features/studio/StudioScreen";
import { createStudioOverlays as copy } from "../src/shared/messages/createStudioOverlays.zh-CN";
import { agentWorkspaceCopy } from "../src/shared/messages/agentWorkspace";
import { nativeEvents } from "./native-test-boundary";
beforeEach(() => { agent.configured = false; agent.binding = "synthetic-session-account-A"; agent.request.mockReset(); });
afterEach(cleanup);

it("lists every selected product in the side card and preserves selection when closing it", () => {
  const view = render(<StudioScreen cartIds={[]} onAddToCart={vi.fn()} onCheckout={vi.fn()} onMarket={vi.fn()} onOpenAccount={vi.fn()} onCreate={vi.fn()} />);
  for (const title of ["熔岩雪脊滑雪服", "极昼冰川滑雪服"]) fireEvent.click(view.getByRole("button", { name: `加入本地试穿预览：${title}` }));
  fireEvent.click(view.getByRole("button", { name: "查看当前搭配商品，2件" }));
  const card = within(view.getByRole("dialog"));
  for (const title of ["熔岩雪脊滑雪服", "极昼冰川滑雪服"]) expect(card.getByRole("button", { name: copy.products.view(title) })).toBeDefined();
  fireEvent.click(card.getByRole("button", { name: copy.products.close }));
  expect(view.getByRole("button", { name: "查看当前搭配商品，2件" })).toBeDefined();
});

it("opens a separate photo consent sheet, refuses acquisition until consent, and never invents a selected photo", () => {
  const view = render(<StudioScreen cartIds={[]} onAddToCart={vi.fn()} onCheckout={vi.fn()} onMarket={vi.fn()} onOpenAccount={vi.fn()} onCreate={vi.fn()} />);
  fireEvent.click(view.getByRole("button", { name: "切换数字人" }));
  fireEvent.click(view.getByRole("tab", { name: "本人照片" }));
  expect(view.queryByText("选择数字人")).toBeNull();
  const privacy = within(view.getByRole("dialog"));
  expect(privacy.getByText(copy.privacy.title)).toBeDefined();
  expect((privacy.getByRole("button", { name: copy.privacy.choose }) as HTMLButtonElement).disabled).toBe(true);
  expect((privacy.getByRole("button", { name: copy.privacy.remove }) as HTMLButtonElement).disabled).toBe(true);
  fireEvent.click(privacy.getByRole("checkbox", { name: copy.privacy.consent }));
  expect(privacy.getByRole("checkbox", { name: copy.privacy.consent }).getAttribute("aria-checked")).toBe("true");
  fireEvent.click(privacy.getByRole("button", { name: copy.privacy.choose }));
  expect(privacy.getByText(copy.privacy.unavailable)).toBeDefined();
  expect((privacy.getByRole("button", { name: copy.privacy.remove }) as HTMLButtonElement).disabled).toBe(true);
  fireEvent.click(privacy.getAllByRole("button", { name: copy.privacy.close })[1]!);
  expect(view.getByText("选择数字人")).toBeDefined();
  expect(view.getByRole("tab", { name: "系统模特" }).getAttribute("aria-selected")).toBe("true");
  fireEvent.click(view.getByRole("tab", { name: "本人照片" }));
  fireEvent.click(view.getByRole("button", { name: copy.privacy.useSystem }));
  expect(view.queryByRole("dialog")).toBeNull();
});

it("shows the selected product mini card before explicit product actions and keeps dismissals side-effect free", () => {
  const add = vi.fn(), checkout = vi.fn();
  const view = render(<StudioScreen cartIds={[]} onAddToCart={add} onCheckout={checkout} onMarket={vi.fn()} onOpenAccount={vi.fn()} onCreate={vi.fn()} />);
  fireEvent.click(view.getByRole("button", { name: "加入本地试穿预览：极昼冰川滑雪服" }));
  fireEvent.click(view.getByRole("button", { name: "查看当前搭配商品，1件" }));
  const card = within(view.getByRole("dialog"));
  expect(card.getByText("极昼冰川滑雪服")).toBeDefined();
  expect(card.queryByText("当前展示商品")).toBeNull();
  expect(card.queryByText("结算预览")).toBeNull();
  fireEvent.click(card.getByRole("button", { name: copy.products.close }));
  expect(view.queryByRole("dialog")).toBeNull();
  expect(add).not.toHaveBeenCalled();
  expect(checkout).not.toHaveBeenCalled();
  fireEvent.click(view.getByRole("button", { name: "查看当前搭配商品，1件" }));
  fireEvent.click(view.getByRole("button", { name: copy.products.view("极昼冰川滑雪服") }));
  expect(view.getByText("当前展示商品")).toBeDefined();
  expect(view.queryByRole("button", { name: copy.products.close })).toBeNull();
  fireEvent.click(view.getByRole("button", { name: "进入极昼冰川滑雪服本地结算预览" }));
  expect(checkout).toHaveBeenCalledWith("polar");
  expect(add).not.toHaveBeenCalled();
});

it("retains the canvas until explicit Agent entry, reports the live gate and clears the workspace on account change", async () => {
  agent.configured = true;
  agent.request.mockRejectedValue({ kind: "server", code: "AI_REAL_USER_TRAFFIC_DISABLED", status: 503 });
  const props = { cartIds: [], onAddToCart: vi.fn(), onCheckout: vi.fn(), onMarket: vi.fn(), onOpenAccount: vi.fn(), onCreate: vi.fn() };
  const view = render(<StudioScreen {...props} />);
  expect(view.getByRole("button", { name: "切换数字人" })).toBeDefined();
  expect(view.getByRole("button", { name: "查看当前搭配商品，1件" })).toBeDefined();
  expect(agent.request).not.toHaveBeenCalled();
  fireEvent.click(view.getByRole("button", { name: agentWorkspaceCopy.openDisplay }));
  await act(async () => { for (let i = 0; i < 20; i++) await Promise.resolve(); });
  expect(view.getByText(agentWorkspaceCopy.error.serviceDisabled)).toBeDefined();
  expect(agent.request.mock.calls.map(call => call[1].method)).toEqual(["GET"]);
  act(() => { expect(nativeEvents.back?.()).toBe(true); });
  expect(view.getByRole("button", { name: agentWorkspaceCopy.openDisplay })).toBeDefined();
  fireEvent.click(view.getByRole("button", { name: agentWorkspaceCopy.openDisplay }));
  agent.binding = "synthetic-session-account-B"; view.rerender(<StudioScreen {...props} />);
  expect(view.getByRole("button", { name: agentWorkspaceCopy.openDisplay })).toBeDefined();
  expect(agent.request.mock.calls.every(call => call[1].method === "GET")).toBe(true);
});
