import { cleanup, fireEvent, render, within } from "@testing-library/react";
import type { ReactNode } from "react";
import { afterEach, expect, it, vi } from "vitest";

vi.hoisted(() => { Object.assign(globalThis, { require: () => 1 }); });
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
afterEach(cleanup);

it("opens a separate photo consent sheet, refuses acquisition until consent, and never invents a selected photo", () => {
  const view = render(<StudioScreen cartIds={[]} onAddToCart={vi.fn()} onCheckout={vi.fn()} onMarket={vi.fn()} />);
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
  const view = render(<StudioScreen cartIds={[]} onAddToCart={add} onCheckout={checkout} onMarket={vi.fn()} />);
  fireEvent.click(view.getByRole("button", { name: "加入本地试穿预览：极昼冰川滑雪服" }));
  fireEvent.click(view.getByRole("button", { name: "查看当前搭配商品，1件" }));
  const card = within(view.getByRole("dialog"));
  expect(card.getByText("极昼冰川滑雪服")).toBeDefined();
  expect(card.queryByText("当前展示商品")).toBeNull();
  expect(card.queryByText("结算预览")).toBeNull();
  fireEvent.click(card.getAllByRole("button", { name: copy.products.close })[1]!);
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
