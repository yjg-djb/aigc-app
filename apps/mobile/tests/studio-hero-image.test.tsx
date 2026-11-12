import { act, cleanup, fireEvent, render } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import type { ImageProps, ViewProps } from "react-native";

const native = vi.hoisted(() => ({ images: [] as ImageProps[], frame: { width: 374, height: 414 } }));
function flatStyle(value: unknown): Record<string, unknown> {
  return Array.isArray(value) ? Object.assign({}, ...value.map(flatStyle)) : value && typeof value === "object" ? value as Record<string, unknown> : {};
}
vi.mock("react-native", async original => ({ ...await original<Record<string, unknown>>(),
  View: ({ children, testID, onLayout, style, pointerEvents }: ViewProps) => <div data-testid={testID}
    data-style={JSON.stringify(flatStyle(style))} data-pointer-events={pointerEvents}
    onClick={() => onLayout?.({ nativeEvent: { layout: { ...native.frame, x: 0, y: 0 } } } as Parameters<NonNullable<ViewProps["onLayout"]>>[0])}>{children}</div>,
  Image: (props: ImageProps) => {
    native.images.push(props);
    const { source, accessibilityLabel, resizeMode, style } = props;
    const item = typeof source === "number" ? { uri: `bundled:${source}` } : Array.isArray(source) ? source[0] : source;
    return <img src={item?.uri} alt={accessibilityLabel} data-style={JSON.stringify(flatStyle(style))} data-resize={resizeMode} />;
  },
}));
vi.mock("../src/shared/accessibility/useReducedMotion", () => ({ useReducedMotion: () => true }));
vi.mock("../src/platform/navigation/ScreenFocus", () => ({ useScreenActivity: () => true }));
import { StudioHeroImage } from "../src/features/studio/StudioHeroImage.tsx";

function loaded(size: { width: number; height: number } | undefined, callbacks = native.images.at(-1)!) {
  act(() => callbacks.onLoad?.({ nativeEvent: { source: size } } as Parameters<NonNullable<ImageProps["onLoad"]>>[0]));
}
function style(element: HTMLElement): Record<string, number> { return JSON.parse(element.dataset.style!); }
afterEach(() => { cleanup(); native.images = []; native.frame = { width: 374, height: 414 }; });

it.each([
  ["system gray model", { width: 320, height: 480 }],
  ["bundled full-body model", { width: 864, height: 1821 }],
  ["personal portrait", { width: 1024, height: 1536 }],
  ["square generated result", { width: 1024, height: 1024 }],
  ["landscape scene", { width: 1536, height: 1024 }],
] as const)("uses one source-aspect photograph for %s without repeated edges or background images", (_name, source) => {
  const ready = vi.fn();
  const view = render(<StudioHeroImage source={{ uri: "https://synthetic.invalid/model.png" }} accessibilityLabel="完整展示" onReady={ready} />);
  fireEvent.click(view.getByTestId("studio-image-stage"));
  loaded(source);
  for (const frame of [{ width: 374, height: 414 }, { width: 359, height: 273 }, { width: 828, height: 180 }]) {
    native.frame = frame;
    fireEvent.click(view.getByTestId("studio-image-stage"));
    const bounds = style(view.getByTestId("studio-image-frame"));
    expect(bounds.width / bounds.height).toBeCloseTo(source.width / source.height, 8);
    expect(bounds.width / source.width).toBeCloseTo(bounds.height / source.height, 8);
    expect(bounds.left * 2 + bounds.width).toBeCloseTo(frame.width, 8);
    expect(bounds.top * 2 + bounds.height).toBeCloseTo(frame.height, 8);
    expect(bounds.left).toBeGreaterThanOrEqual(0);
    expect(bounds.top).toBeGreaterThanOrEqual(0);
    expect(bounds.width).toBeLessThanOrEqual(frame.width);
    expect(bounds.height).toBeLessThanOrEqual(frame.height);
    expect(bounds.opacity).toBe(1);
    // Count all native images, not only accessible images: decorative copies caused this regression.
    expect(view.container.querySelectorAll("img")).toHaveLength(1);
    const image = view.getByRole("img", { name: "完整展示" });
    expect(image.getAttribute("data-resize")).toBe("contain");
    expect(style(image)).toEqual({ width: "100%", height: "100%" });
    expect(view.getByTestId("studio-image-stage").getAttribute("data-pointer-events")).toBe("none");
  }
  expect(ready).toHaveBeenCalledOnce();
});

it("ignores retired source events and waits for the replacement image's own dimensions", () => {
  const ready = vi.fn(), error = vi.fn();
  const view = render(<StudioHeroImage source={11} onReady={ready} onError={error} />);
  fireEvent.click(view.getByTestId("studio-image-stage"));
  loaded({ width: 320, height: 480 });
  const old = native.images.at(-1)!;
  view.rerender(<StudioHeroImage source={{ uri: "https://synthetic.invalid/custom.jpg" }} onReady={ready} onError={error} />);
  fireEvent.click(view.getByTestId("studio-image-stage"));
  loaded({ width: 800, height: 100 }, old);
  act(() => old.onError?.({ nativeEvent: { error: "retired source" } } as Parameters<NonNullable<ImageProps["onError"]>>[0]));
  expect(style(view.getByTestId("studio-image-frame")).opacity).toBe(0);
  expect(ready).toHaveBeenCalledOnce();
  expect(error).not.toHaveBeenCalled();
  loaded({ width: 1000, height: 1000 });
  expect(style(view.getByTestId("studio-image-frame")).width).toBe(native.frame.width);
  expect(style(view.getByTestId("studio-image-frame")).height).toBe(native.frame.width);
  expect(ready).toHaveBeenCalledTimes(2);
});

it("reports bad image dimensions and decode failures instead of falsely reporting ready", () => {
  const ready = vi.fn(), error = vi.fn();
  const view = render(<StudioHeroImage source={{ uri: "https://synthetic.invalid/bad.jpg" }} onReady={ready} onError={error} />);
  fireEvent.click(view.getByTestId("studio-image-stage"));
  loaded({ width: 0, height: 480 });
  loaded(undefined);
  expect(error).toHaveBeenCalledTimes(2);
  expect(ready).not.toHaveBeenCalled();
  expect(style(view.getByTestId("studio-image-frame")).opacity).toBe(0);
  const failure = { nativeEvent: { error: "decode failed" } } as Parameters<NonNullable<ImageProps["onError"]>>[0];
  act(() => native.images.at(-1)!.onError?.(failure));
  expect(error).toHaveBeenLastCalledWith(failure);
  expect(ready).not.toHaveBeenCalled();
});
