import { useEffect, type ReactNode } from "react";
import { act, cleanup, fireEvent, render } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { nativeEvents } from "./native-test-boundary";

type AnimationRecord = { toValue: number; duration: number; useNativeDriver: boolean; stopped: boolean; finish: (finished: boolean) => void };
const native = vi.hoisted(() => {
  vi.stubGlobal("require", () => 1);
  return { gesture: {} as Record<string, (event: null, state: { dx?: number; dy: number }) => unknown>, reduced: false, animations: [] as AnimationRecord[],
    height: 700, headerHeight: 64, contentHeight: 140, scrollHeight: 0, listHidden: false,
    bounds: {} as Record<string, unknown>, panel: {} as Record<string, unknown>, dismiss: {} as Record<string, unknown> };
});
vi.mock("../src/shared/accessibility/useReducedMotion", () => ({ useReducedMotion: () => native.reduced }));
vi.mock("../src/features/content/ContentRelatedProducts", () => ({ ContentRelatedProducts: ({ onOpenProduct }: { onOpenProduct: (id: string) => void }) => <button onClick={() => onOpenProduct("product-A")}>关联商品 A</button> }));
vi.mock("react-native", async importOriginal => ({
  ...await importOriginal<object>(),
  PanResponder: { create: (callbacks: typeof native.gesture) => { native.gesture = callbacks; return { panHandlers: {} }; } },
  StyleSheet: { create: <T,>(value: T) => value, absoluteFill: { position: "absolute", top: 0, bottom: 0, left: 0, right: 0 }, hairlineWidth: 1 },
  View: ({ children, testID, style, onLayout }: { children?: ReactNode; testID?: string; style?: object; onLayout?: (event: { nativeEvent: { layout: { height: number } } }) => void }) => {
    if (testID === "related-products-bounds") native.bounds = { ...style };
    const height = testID === "related-products-header" ? native.headerHeight : native.height;
    useEffect(() => { onLayout?.({ nativeEvent: { layout: { height } } }); }, [height, onLayout]);
    return <div data-testid={testID}>{children}</div>;
  },
  ScrollView: ({ children, onContentSizeChange, style, accessibilityElementsHidden }: { children?: ReactNode; onContentSizeChange?: (width: number, height: number) => void; style: object[]; accessibilityElementsHidden?: boolean }) => {
    const height = native.contentHeight;
    useEffect(() => { onContentSizeChange?.(390, height); }, [height, onContentSizeChange]);
    native.scrollHeight = Object.assign({}, ...style).height; native.listHidden = !!accessibilityElementsHidden;
    return <div>{children}</div>;
  },
  Pressable: ({ children, onPress, accessibilityLabel, testID, style }: { children?: ReactNode; onPress?: () => void; accessibilityLabel?: string; testID?: string; style?: object }) => {
    if (testID === "related-products-dismiss") native.dismiss = { ...style };
    return <button aria-label={accessibilityLabel} onClick={onPress} data-testid={testID}>{children}</button>;
  },
  Animated: {
    Value: class { interpolate(options: unknown) { return options; } },
    View: ({ children, testID, style }: { children?: ReactNode; testID?: string; style: object[] }) => { native.panel = Object.assign({}, ...style); return <div data-testid={testID}>{children}</div>; },
    timing: (_value: unknown, options: Omit<AnimationRecord, "stopped" | "finish">) => {
      const animation: AnimationRecord = { ...options, stopped: false, finish: () => {} };
      native.animations.push(animation);
      return { start(callback?: (result: { finished: boolean }) => void) { animation.finish = finished => callback?.({ finished }); if (!options.duration) callback?.({ finished: true }); }, stop() { animation.stopped = true; } };
    },
  },
}));
vi.mock("../src/shared/ui/AppIcon", () => ({ AppIcon: ({ name }: { name: string }) => <span data-testid={`related-icon-${name}`} /> }));
import { RelatedProductsSheet } from "../src/features/discover/RelatedProductsSheet";
const close = vi.fn(), change = vi.fn(), product = vi.fn();
const sheet = (mode: "half" | "full" | null) => <RelatedProductsSheet mode={mode} productIds={["product-A"]} onClose={close} onChangeMode={change} onOpenProduct={product} />;
afterEach(() => { cleanup(); native.animations = []; native.reduced = false; native.height = 700; native.headerHeight = 64; native.contentHeight = 140; vi.clearAllMocks(); });

it("moves the same bar and list upward on the native driver, without moving a backdrop", () => {
  const view = render(sheet(null));
  const bar = view.getByTestId("related-products-header");
  expect(view.queryByText("关联商品 A")).toBeNull();
  expect(native.animations.at(-1)?.toValue).toBe(0);
  expect(view.getByTestId("related-icon-chevron-up")).toBeDefined();
  fireEvent.click(view.getByRole("button", { name: "查看关联商品" })); expect(change).toHaveBeenCalledWith("half");
  view.rerender(sheet("half"));
  expect(view.getByTestId("related-products-header")).toBe(bar);
  expect(view.getByTestId("related-icon-chevron-down")).toBeDefined();
  expect(native.panel.height).toBe(700);
  expect(native.panel.transform).toEqual([{ translateY: { inputRange: [0, 1], outputRange: [636, 0] } }]);
  expect(native.animations.at(-1)).toMatchObject({ toValue: 140 / 636, duration: 250, useNativeDriver: true });
  expect(native.scrollHeight).toBe(140);
  expect(native.dismiss.backgroundColor).toBeUndefined(); expect(native.dismiss.transform).toBeUndefined();
  fireEvent.click(view.getByRole("button", { name: "收起关联商品" })); expect(close).toHaveBeenCalledOnce();
  act(() => native.gesture.onPanResponderRelease?.(null, { dy: -40 })); expect(change).toHaveBeenCalledWith("full");
  view.rerender(sheet("full")); act(() => nativeEvents.back?.()); expect(change).toHaveBeenLastCalledWith("half");
  view.rerender(sheet("half")); act(() => nativeEvents.back?.()); expect(close).toHaveBeenCalled();
  fireEvent.click(view.getByText("关联商品 A")); expect(product).toHaveBeenCalledWith("product-A");
});

it("retains the bar after closing and cancels a stale collapse when reopened quickly", () => {
  const view = render(sheet("half"));
  const originalRow = view.getByText("关联商品 A");
  view.rerender(sheet(null)); const exiting = native.animations.at(-1)!;
  expect(exiting.toValue).toBe(0);
  expect(native.scrollHeight).toBe(140); expect(native.listHidden).toBe(true);
  view.rerender(sheet("half")); expect(exiting.stopped).toBe(true);
  act(() => exiting.finish(true)); expect(view.getByText("关联商品 A")).toBeDefined();
  view.rerender(sheet(null)); act(() => native.animations.at(-1)!.finish(true));
  expect(view.getByRole("button", { name: "查看关联商品" })).toBeDefined();
  expect(view.getByText("关联商品 A")).toBeDefined(); expect(native.listHidden).toBe(true); expect(nativeEvents.back).toBeNull();
  expect(native.scrollHeight).toBe(140);
  expect(view.getByText("关联商品 A")).toBe(originalRow);
});

it("honors reduced motion and keeps the outside close target usable", () => {
  native.reduced = true; const view = render(sheet("half"));
  expect(native.animations.at(-1)?.duration).toBe(0);
  fireEvent.click(view.getByTestId("related-products-dismiss")); expect(close).toHaveBeenCalledOnce();
  view.rerender(sheet(null)); expect(view.queryByTestId("related-products-dismiss")).toBeNull();
  expect(view.getByTestId("related-products-collapsed")).toBeDefined();
});

it("caps measured rows against the containing page and resizes for larger text", () => {
  native.reduced = true; const view = render(sheet("half"));
  expect(native.animations.at(-1)?.toValue).toBeCloseTo(140 / 636);
  native.contentHeight = 254; view.rerender(sheet("half")); expect(native.animations.at(-1)?.toValue).toBeCloseTo(254 / 636);
  native.contentHeight = 710; view.rerender(sheet("half")); expect(native.animations.at(-1)?.toValue).toBeCloseTo(321 / 636);
  view.rerender(sheet("full")); expect(native.animations.at(-1)?.toValue).toBeCloseTo(580 / 636);
  native.height = 420; view.rerender(sheet("half")); expect(native.animations.at(-1)?.toValue).toBeCloseTo(167 / 356);
  native.headerHeight = 108; native.contentHeight = 140; view.rerender(sheet("full")); expect(native.animations.at(-1)?.toValue).toBeCloseTo(140 / 312);
});

it("responds to vertical drags on the bar without taking horizontal taps or the product list scroll", () => {
  const view = render(sheet(null));
  expect(native.gesture.onMoveShouldSetPanResponder?.(null, { dx: 40, dy: 12 })).toBe(false);
  expect(native.gesture.onMoveShouldSetPanResponder?.(null, { dx: 2, dy: -28 })).toBe(true);
  act(() => native.gesture.onPanResponderRelease?.(null, { dy: -40 })); expect(change).toHaveBeenLastCalledWith("half");
  view.rerender(sheet("half"));
  act(() => native.gesture.onPanResponderRelease?.(null, { dy: -40 })); expect(change).toHaveBeenLastCalledWith("full");
  view.rerender(sheet("full"));
  act(() => native.gesture.onPanResponderRelease?.(null, { dy: 40 })); expect(change).toHaveBeenLastCalledWith("half");
  view.rerender(sheet("half"));
  act(() => native.gesture.onPanResponderRelease?.(null, { dy: 40 })); expect(close).toHaveBeenCalledOnce();
});
