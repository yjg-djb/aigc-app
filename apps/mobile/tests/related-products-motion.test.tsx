import { useEffect, type ReactNode } from "react";
import { act, cleanup, fireEvent, render } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";

type AnimationRecord = { toValue: number; duration: number; useNativeDriver: boolean; stopped: boolean; finish: (finished: boolean) => void };
const native = vi.hoisted(() => {
  vi.stubGlobal("require", () => 1);
  return { reduced: false, animations: [] as AnimationRecord[],
    modal: {} as { animationType?: string; transparent?: boolean; onRequestClose?: () => void }, dismiss: {} as Record<string, unknown> };
});
vi.mock("../src/shared/accessibility/useReducedMotion", () => ({ useReducedMotion: () => native.reduced }));
vi.mock("../src/features/content/ContentRelatedProducts", () => ({ ContentRelatedProducts: ({ onOpenProduct }: { onOpenProduct: (id: string) => void }) => <button onClick={() => onOpenProduct("product-A")}>关联商品 A</button> }));
vi.mock("react-native", async importOriginal => ({
  ...await importOriginal<object>(),
  Modal: ({ children, visible, onShow, ...props }: { children?: ReactNode; visible?: boolean; onShow?: () => void }) => {
    native.modal = props;
    useEffect(() => { if (visible) onShow?.(); }, [visible]);
    return visible ? <section role="dialog">{children}</section> : null;
  },
  Pressable: ({ children, onPress, accessibilityLabel, testID, style }: { children?: ReactNode; onPress?: () => void; accessibilityLabel?: string; testID?: string; style?: object }) => {
    if (testID === "related-products-dismiss") native.dismiss = { ...style };
    return <button aria-label={accessibilityLabel} onClick={onPress} data-testid={testID}>{children}</button>;
  },
  Animated: {
    Value: class { interpolate() { return 0; } },
    View: ({ children, testID }: { children?: ReactNode; testID?: string }) => <div data-testid={testID}>{children}</div>,
    timing: (_value: unknown, options: Omit<AnimationRecord, "stopped" | "finish">) => {
      const animation: AnimationRecord = { ...options, stopped: false, finish: () => {} };
      native.animations.push(animation);
      return { start(callback: (result: { finished: boolean }) => void) { animation.finish = finished => callback({ finished }); if (!options.duration) callback({ finished: true }); }, stop() { animation.stopped = true; } };
    },
  },
}));
import { RelatedProductsSheet } from "../src/features/discover/RelatedProductsSheet";
const close = vi.fn(), change = vi.fn(), product = vi.fn();
const sheet = (mode: "half" | "full" | null) => <RelatedProductsSheet mode={mode} productIds={["product-A"]} onClose={close} onChangeMode={change} onOpenProduct={product} />;
afterEach(() => { cleanup(); native.animations = []; native.reduced = false; vi.clearAllMocks(); });

it("keeps the native window and background still while animating the product panel", () => {
  const view = render(sheet("half"));
  expect(native.modal).toMatchObject({ animationType: "none", transparent: true });
  expect(native.dismiss.backgroundColor).toBeUndefined(); expect(native.dismiss.elevation).toBeUndefined();
  expect(native.animations.at(-1)).toMatchObject({ toValue: 1, duration: 250, useNativeDriver: true });
  fireEvent.click(view.getByRole("button", { name: "展开关联商品为全屏" })); expect(change).toHaveBeenCalledWith("full");
  view.rerender(sheet("full")); act(() => native.modal.onRequestClose?.()); expect(change).toHaveBeenLastCalledWith("half");
  view.rerender(sheet("half")); act(() => native.modal.onRequestClose?.()); expect(close).toHaveBeenCalled();
  fireEvent.click(view.getByText("关联商品 A")); expect(product).toHaveBeenCalledWith("product-A");
});

it("finishes the exit before unmounting and cancels a stale exit when reopened quickly", () => {
  const view = render(sheet("half"));
  view.rerender(sheet(null)); const exiting = native.animations.at(-1)!;
  expect(view.getByRole("dialog")).toBeDefined(); expect(exiting.toValue).toBe(0);
  view.rerender(sheet("half")); expect(exiting.stopped).toBe(true);
  act(() => exiting.finish(false)); expect(view.getByRole("dialog")).toBeDefined();
  view.rerender(sheet(null)); act(() => native.animations.at(-1)!.finish(true));
  expect(view.queryByRole("dialog")).toBeNull();
});

it("honors reduced motion and keeps the outside close target usable", () => {
  native.reduced = true; const view = render(sheet("half"));
  expect(native.animations.at(-1)?.duration).toBe(0);
  fireEvent.click(view.getByTestId("related-products-dismiss")); expect(close).toHaveBeenCalledOnce();
  view.rerender(sheet(null)); expect(view.queryByRole("dialog")).toBeNull();
});
