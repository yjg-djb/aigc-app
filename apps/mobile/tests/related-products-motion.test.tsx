import { useEffect, type ReactNode } from "react";
import { act, cleanup, fireEvent, render } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { nativeEvents } from "./native-test-boundary";

type AnimationRecord = { toValue: number; duration: number; useNativeDriver: boolean; stopped: boolean; finish: (finished: boolean) => void };
const native = vi.hoisted(() => {
  vi.stubGlobal("require", () => 1);
  return { reduced: false, animations: [] as AnimationRecord[],
    height: 700, headerHeight: 64, contentHeight: 140, scrollHeight: 0,
    bounds: {} as Record<string, unknown>, panel: {} as Record<string, unknown>, dismiss: {} as Record<string, unknown> };
});
vi.mock("../src/shared/accessibility/useReducedMotion", () => ({ useReducedMotion: () => native.reduced }));
vi.mock("../src/features/content/ContentRelatedProducts", () => ({ ContentRelatedProducts: ({ onOpenProduct }: { onOpenProduct: (id: string) => void }) => <button onClick={() => onOpenProduct("product-A")}>关联商品 A</button> }));
vi.mock("react-native", async importOriginal => ({
  ...await importOriginal<object>(),
  StyleSheet: { create: <T,>(value: T) => value, absoluteFill: { position: "absolute", top: 0, bottom: 0, left: 0, right: 0 }, hairlineWidth: 1 },
  View: ({ children, testID, style, onLayout }: { children?: ReactNode; testID?: string; style?: object; onLayout?: (event: { nativeEvent: { layout: { height: number } } }) => void }) => {
    if (testID === "related-products-bounds") native.bounds = { ...style };
    const height = testID === "related-products-header" ? native.headerHeight : native.height;
    useEffect(() => { onLayout?.({ nativeEvent: { layout: { height } } }); }, [height, onLayout]);
    return <div data-testid={testID}>{children}</div>;
  },
  ScrollView: ({ children, onContentSizeChange }: { children?: ReactNode; onContentSizeChange?: (width: number, height: number) => void }) => {
    const height = native.contentHeight;
    useEffect(() => { onContentSizeChange?.(390, height); }, [height, onContentSizeChange]);
    native.scrollHeight = Number(native.panel.height) - native.headerHeight;
    return <div>{children}</div>;
  },
  Pressable: ({ children, onPress, accessibilityLabel, testID, style }: { children?: ReactNode; onPress?: () => void; accessibilityLabel?: string; testID?: string; style?: object }) => {
    if (testID === "related-products-dismiss") native.dismiss = { ...style };
    return <button aria-label={accessibilityLabel} onClick={onPress} data-testid={testID}>{children}</button>;
  },
  Animated: {
    Value: class { interpolate() { return 0; } },
    View: ({ children, testID, style }: { children?: ReactNode; testID?: string; style: object[] }) => { native.panel = Object.assign({}, ...style); return <div data-testid={testID}>{children}</div>; },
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
afterEach(() => { cleanup(); native.animations = []; native.reduced = false; native.height = 700; native.headerHeight = 64; native.contentHeight = 140; vi.clearAllMocks(); });

it("slides only the panel inside the feed bounds and leaves the background unshaded", () => {
  const view = render(sheet("half"));
  expect(view.queryByRole("dialog")).toBeNull();
  expect(native.bounds).toMatchObject({ position: "absolute", top: 0, bottom: 0, overflow: "hidden" });
  expect(native.panel.height).toBe(204);
  expect(native.dismiss.backgroundColor).toBeUndefined(); expect(native.dismiss.elevation).toBeUndefined();
  expect(native.animations.at(-1)).toMatchObject({ toValue: 1, duration: 250, useNativeDriver: true });
  fireEvent.click(view.getByRole("button", { name: "展开关联商品为全屏" })); expect(change).toHaveBeenCalledWith("full");
  view.rerender(sheet("full")); act(() => nativeEvents.back?.()); expect(change).toHaveBeenLastCalledWith("half");
  expect(native.panel.height).toBe(204);
  view.rerender(sheet("half")); act(() => nativeEvents.back?.()); expect(close).toHaveBeenCalled();
  fireEvent.click(view.getByText("关联商品 A")); expect(product).toHaveBeenCalledWith("product-A");
});

it("finishes the exit before unmounting and cancels a stale exit when reopened quickly", () => {
  const view = render(sheet("half"));
  view.rerender(sheet(null)); const exiting = native.animations.at(-1)!;
  expect(view.getByTestId("related-products-bounds")).toBeDefined(); expect(exiting.toValue).toBe(0);
  view.rerender(sheet("half")); expect(exiting.stopped).toBe(true);
  act(() => exiting.finish(false)); expect(view.getByTestId("related-products-bounds")).toBeDefined();
  view.rerender(sheet(null)); act(() => native.animations.at(-1)!.finish(true));
  expect(view.queryByTestId("related-products-bounds")).toBeNull(); expect(nativeEvents.back).toBeNull();
});

it("honors reduced motion and keeps the outside close target usable", () => {
  native.reduced = true; const view = render(sheet("half"));
  expect(native.animations.at(-1)?.duration).toBe(0);
  fireEvent.click(view.getByTestId("related-products-dismiss")); expect(close).toHaveBeenCalledOnce();
  view.rerender(sheet(null)); expect(view.queryByTestId("related-products-bounds")).toBeNull();
});

it("remeasures the containing page after resizing or reopening instead of using the full window height", () => {
  native.reduced = true; native.contentHeight = 900; const view = render(sheet("half"));
  native.height = 420; view.rerender(sheet("half")); expect(native.panel.height).toBe(231);
  view.rerender(sheet("full")); expect(Number(native.panel.height)).toBeLessThanOrEqual(420);
  view.rerender(sheet(null)); native.height = 600; view.rerender(sheet("half"));
  expect(native.panel.height).toBe(330);
});

it("grows with measured product rows, caps long lists for scrolling and shrinks again for a single product", () => {
  const view = render(sheet("half"));
  const opening = native.animations.at(-1);
  expect(native.panel.height).toBe(204);
  // Two rows, including their spacing and the existing footer padding.
  native.contentHeight = 254; view.rerender(sheet("half"));
  expect(native.panel.height).toBe(318);
  native.contentHeight = 710; view.rerender(sheet("half"));
  expect(native.panel.height).toBe(385);
  expect(native.scrollHeight).toBeLessThan(native.contentHeight);
  view.rerender(sheet("full")); expect(native.panel.height).toBe(644);
  native.contentHeight = 140; view.rerender(sheet("full"));
  expect(native.panel.height).toBe(204);
  // Async product reads and content reflow resize the panel without replaying the entrance.
  expect(native.animations.at(-1)).toBe(opening);
});

it("includes the actual wrapped heading and product copy when larger text reflows", () => {
  const view = render(sheet("half"));
  native.headerHeight = 108; native.contentHeight = 212; view.rerender(sheet("half"));
  expect(native.panel.height).toBe(320);
  native.height = 360; view.rerender(sheet("full"));
  expect(native.panel.height).toBe(320);
  native.contentHeight = 700; view.rerender(sheet("full"));
  expect(Number(native.panel.height)).toBeLessThan(360);
  expect(native.scrollHeight).toBeGreaterThan(0);
});
