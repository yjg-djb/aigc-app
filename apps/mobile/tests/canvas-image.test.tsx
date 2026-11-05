import { act, cleanup, fireEvent, render } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import type { ImageProps, ViewProps } from "react-native";

type Size = { width: number; height: number };
const native = vi.hoisted(() => ({ images: [] as ImageProps[], frame: { width: 390, height: 420 } }));
function flatStyle(value: unknown): Record<string, unknown> {
  return Array.isArray(value) ? Object.assign({}, ...value.map(flatStyle)) : value && typeof value === "object" ? value as Record<string, unknown> : {};
}
vi.mock("react-native", async original => ({ ...await original<Record<string, unknown>>(),
  View: ({ children, testID, onLayout, style, pointerEvents, accessible, accessibilityElementsHidden, importantForAccessibility }: ViewProps) =>
    <div data-testid={testID ?? (onLayout ? "canvas-frame" : undefined)} data-bounds={JSON.stringify(flatStyle(style))}
      data-pointer-events={pointerEvents} data-accessible={String(accessible)} aria-hidden={accessibilityElementsHidden}
      data-accessibility={importantForAccessibility} onClick={() => onLayout?.({ nativeEvent: { layout: { ...native.frame, x: 0, y: 0 } } } as Parameters<NonNullable<ViewProps["onLayout"]>>[0])}>{children}</div>,
  Image: (props: ImageProps) => {
    native.images.push(props);
    const { source, accessibilityLabel, resizeMode, accessible, style, blurRadius, fadeDuration, resizeMethod } = props;
    const resolved = typeof source === "number" ? { uri: `bundled:${source}` } : Array.isArray(source) ? source[0] : source;
    return <img src={resolved?.uri} alt={accessibilityLabel} aria-hidden={accessible === false} data-cache={resolved?.cache}
      data-resize-mode={resizeMode} data-bounds={JSON.stringify(flatStyle(style))} data-blur={blurRadius} data-fade-duration={fadeDuration} data-resize-method={resizeMethod} />;
  },
}));
import { CanvasImage } from "../src/shared/ui/CanvasImage";
import { containedImageBounds } from "../src/shared/layout/containedImageBounds";
import { canvasMedia } from "../src/shared/theme/tokens";

function loaded(image: Size | undefined, callbacks = native.images.at(-1)!) {
  const event = { nativeEvent: image ? { source: { ...image, uri: "synthetic-image" } } : {} } as Parameters<NonNullable<ImageProps["onLoad"]>>[0];
  act(() => callbacks.onLoad?.(event));
  return event;
}
function failed(callbacks = native.images.at(-1)!) {
  const event = { nativeEvent: { error: "synthetic decode failure" } } as Parameters<NonNullable<ImageProps["onError"]>>[0];
  act(() => callbacks.onError?.(event));
  return event;
}
function readStyle(element: HTMLElement): Record<string, number> { return JSON.parse(element.dataset.bounds!); }
function expectContained(frame: Size, source: Size, bounds: NonNullable<ReturnType<typeof containedImageBounds>>) {
  expect(bounds.left).toBeGreaterThanOrEqual(-1e-8);
  expect(bounds.top).toBeGreaterThanOrEqual(-1e-8);
  expect(bounds.left + bounds.width).toBeLessThanOrEqual(frame.width + 1e-8);
  expect(bounds.top + bounds.height).toBeLessThanOrEqual(frame.height + 1e-8);
  expect(bounds.width / source.width).toBeCloseTo(bounds.height / source.height, 8);
  expect(Math.min(Math.abs(bounds.width - frame.width), Math.abs(bounds.height - frame.height))).toBeLessThan(1e-8);
  expect(bounds.left * 2 + bounds.width).toBeCloseTo(frame.width, 8);
  expect(bounds.top * 2 + bounds.height).toBeCloseTo(frame.height, 8);
}
afterEach(() => { cleanup(); vi.useRealTimers(); vi.restoreAllMocks(); native.images = []; native.frame = { width: 390, height: 420 }; });

it.each([
  ["square product", { width: 1024, height: 1024 }],
  ["portrait model", { width: 1024, height: 1536 }],
  ["landscape scene", { width: 1536, height: 1024 }],
  ["very narrow image", { width: 1, height: 100000 }],
  ["very wide image", { width: 100000, height: 1 }],
] as const)("keeps the complete %s centered inside portrait and landscape frames", (_name, source) => {
  for (const frame of [{ width: 390, height: 420 }, { width: 844, height: 220 }]) {
    const bounds = containedImageBounds(frame, source);
    expect(bounds).not.toBeNull();
    expectContained(frame, source, bounds!);
  }
});

it("keeps the full foreground above the transition during keyboard and orientation layout changes", () => {
  const view = render(<CanvasImage source={{ uri: "https://synthetic.invalid/model.png" }} accessibilityLabel="完整模特" />);
  fireEvent.click(view.getByTestId("canvas-frame"));
  expect(view.queryByTestId("canvas-image-background")).toBeNull();
  const source = { width: 1024, height: 1536 };
  loaded(source);
  for (const frame of [{ width: 390, height: 420 }, { width: 160, height: 172 }, { width: 844, height: 220 }, { width: 90, height: 64 }]) {
    native.frame = frame;
    fireEvent.click(view.getByTestId("canvas-frame"));
    const transition = readStyle(view.getByTestId("canvas-image-transition"));
    const foreground = view.getByRole("img", { name: "完整模特" });
    const reservedBottom = readStyle(foreground).bottom;
    expect(transition.height).toBeGreaterThan(0);
    expect(transition.height).toBeLessThanOrEqual(Math.min(16, frame.height / 8));
    expect(reservedBottom).toBeGreaterThanOrEqual(transition.height);
    const contentFrame = { width: frame.width, height: frame.height - reservedBottom };
    const bounds = containedImageBounds(contentFrame, source)!;
    expectContained(contentFrame, source, bounds);
    const bottomEdge = readStyle(view.getByTestId("canvas-image-edge-bottom"));
    const photographBottom = bounds.top + bounds.height;
    const overlap = photographBottom - bottomEdge.top;
    expect(overlap).toBeGreaterThanOrEqual(-1e-8);
    expect(overlap).toBeLessThanOrEqual(canvasMedia.edgeOverlap + 1e-8);
    expect(frame.height - transition.height - transition.bottom).toBeGreaterThanOrEqual(photographBottom - 1e-8);
    const background = view.getByTestId("canvas-image-background");
    expect(background.compareDocumentPosition(foreground) & Node.DOCUMENT_POSITION_FOLLOWING).toBeGreaterThan(0);
    expect(bottomEdge.top + bottomEdge.height).toBeCloseTo(frame.height, 8);
    for (const edge of view.getAllByTestId(/^canvas-image-edge-/)) {
      const area = readStyle(edge);
      expect(area.left).toBeGreaterThanOrEqual(-1e-8);
      expect(area.top).toBeGreaterThanOrEqual(-1e-8);
      expect(area.left + area.width).toBeLessThanOrEqual(frame.width + 1e-8);
      expect(area.top + area.height).toBeLessThanOrEqual(frame.height + 1e-8);
    }
    expect(view.getAllByRole("img")).toHaveLength(1);
    expect(foreground.getAttribute("data-resize-mode")).toBe("contain");
    expect(foreground.getAttribute("data-fade-duration")).toBe("0");
  }
});

it("drops old geometry and refuses old decode callbacks after switching the image", () => {
  const onLoad = vi.fn(), onError = vi.fn();
  const view = render(<CanvasImage source={{ uri: "https://synthetic.invalid/first.png" }} accessibilityLabel="作品" onLoad={onLoad} onError={onError} />);
  fireEvent.click(view.getByTestId("canvas-frame"));
  loaded({ width: 1200, height: 600 });
  const previous = native.images.at(-1)!;
  view.rerender(<CanvasImage source={{ uri: "https://synthetic.invalid/next.png" }} accessibilityLabel="作品" onLoad={onLoad} onError={onError} />);
  fireEvent.click(view.getByTestId("canvas-frame"));
  expect(view.queryByTestId("canvas-image-background")).toBeNull();
  loaded({ width: 3000, height: 100 }, previous);
  failed(previous);
  expect(view.queryByTestId("canvas-image-background")).toBeNull();
  expect(onLoad).toHaveBeenCalledTimes(1);
  expect(onError).not.toHaveBeenCalled();
  loaded({ width: 600, height: 1200 });
  const expected = readStyle(view.getByTestId("canvas-image-edge-bottom"));
  loaded({ width: 3000, height: 100 }, previous);
  failed(previous);
  expect(readStyle(view.getByTestId("canvas-image-edge-bottom"))).toEqual(expected);
  expect(onLoad).toHaveBeenCalledTimes(2);
  expect(onError).not.toHaveBeenCalled();
});

it("propagates main decode errors while removing all decoration and resets a different bundled asset", () => {
  const onError = vi.fn();
  const view = render(<CanvasImage source={11} accessibilityLabel="模板" onError={onError} />);
  fireEvent.click(view.getByTestId("canvas-frame"));
  loaded({ width: 1024, height: 1024 });
  const event = failed();
  expect(view.queryByTestId("canvas-image-background")).toBeNull();
  expect(view.getByTestId("canvas-image-transition")).toBeDefined();
  expect(onError).toHaveBeenCalledExactlyOnceWith(event);
  view.rerender(<CanvasImage source={12} accessibilityLabel="模板" onError={onError} />);
  fireEvent.click(view.getByTestId("canvas-frame"));
  expect(view.queryByTestId("canvas-image-background")).toBeNull();
  expect(view.getByRole("img").getAttribute("src")).toBe("bundled:12");
});

it("does not invent geometry for missing or invalid native dimensions or swallow load callbacks", () => {
  const onLoad = vi.fn();
  const view = render(<CanvasImage source={{ uri: "https://synthetic.invalid/product.png" }} accessibilityLabel="产品" onLoad={onLoad} />);
  fireEvent.click(view.getByTestId("canvas-frame"));
  const invalid = [undefined, { width: 0, height: 10 }, { width: 10, height: -1 }, { width: NaN, height: 10 }, { width: 10, height: Infinity }];
  for (const size of invalid) {
    const event = loaded(size);
    expect(view.queryByTestId("canvas-image-background")).toBeNull();
    expect(onLoad).toHaveBeenLastCalledWith(event);
  }
  loaded({ width: 100, height: 100 });
  native.frame = { width: 0, height: 400 };
  fireEvent.click(view.getByTestId("canvas-frame"));
  expect(view.queryByTestId("canvas-image-background")).toBeNull();
});

it.each([false, true])("reserves reload for the main image and never passes it to decorative copies (array source: %s)", array => {
  const item = { uri: "https://synthetic.invalid/product.png", cache: "reload" as const };
  const onLoad = vi.fn();
  const view = render(<CanvasImage source={array ? [item] : item} accessibilityLabel="产品原图" onLoad={onLoad} />);
  fireEvent.click(view.getByTestId("canvas-frame"));
  expect(view.container.querySelectorAll("img")).toHaveLength(1);
  loaded({ width: 1000, height: 1500 });
  expect(view.getByRole("img").getAttribute("data-cache")).toBe("reload");
  const background = view.getByTestId("canvas-image-background");
  const decorations = background.querySelectorAll("img");
  expect(decorations).toHaveLength(3);
  for (const image of decorations) {
    expect(image.getAttribute("data-cache")).toBe("default");
    expect(image.getAttribute("data-fade-duration")).toBe("0");
    expect(image.getAttribute("data-resize-method")).toBe("resize");
    const size = readStyle(image);
    expect(size.width).toBeGreaterThan(0);
    expect(size.width).toBeLessThanOrEqual(native.frame.width);
    expect(size.height).toBeGreaterThan(0);
    expect(size.height).toBeLessThanOrEqual(native.frame.height);
  }
  expect(item.cache).toBe("reload");
  expect(onLoad).toHaveBeenCalledTimes(1);
});

it("isolates decoration failures without invalidating or retrying the visible main image", () => {
  vi.spyOn(console, "warn").mockImplementation(() => undefined);
  const onError = vi.fn(), onLoad = vi.fn();
  const view = render(<CanvasImage source={{ uri: "https://synthetic.invalid/product.png" }} accessibilityLabel="产品原图" onLoad={onLoad} onError={onError} />);
  fireEvent.click(view.getByTestId("canvas-frame"));
  loaded({ width: 1000, height: 1500 });
  const mainBefore = view.getByRole("img");
  const decoration = native.images.find(image => image.accessible === false)!;
  failed(decoration);
  expect(view.getByRole("img")).toBe(mainBefore);
  expect(view.queryByTestId("canvas-image-edge-left")).toBeNull();
  expect(view.queryByTestId("canvas-image-edge-right")).toBeNull();
  expect(view.getByRole("img").getAttribute("data-resize-mode")).toBe("cover");
  expect(readStyle(view.getByTestId("canvas-image-composition")).opacity).toBe(1);
  expect(onError).not.toHaveBeenCalled();
  expect(onLoad).toHaveBeenCalledTimes(1);
});

it("keeps all decoration out of touch handling and exposes only one accessible original image", () => {
  const view = render(<CanvasImage source={{ uri: "https://synthetic.invalid/product.png" }} accessibilityLabel="产品原图" />);
  fireEvent.click(view.getByTestId("canvas-frame"));
  loaded({ width: 1000, height: 1000 });
  for (const id of ["canvas-image-background", "canvas-image-transition"]) {
    const decoration = view.getByTestId(id);
    expect(decoration.getAttribute("data-pointer-events")).toBe("none");
    expect(decoration.getAttribute("data-accessible")).toBe("false");
    expect(decoration.getAttribute("aria-hidden")).toBe("true");
    expect(decoration.getAttribute("data-accessibility")).toBe("no-hide-descendants");
  }
  expect(view.getAllByRole("img")).toHaveLength(1);
  expect(view.getByRole("img", { name: "产品原图" })).toBeDefined();
});

it("renders a seamless blurred studio backdrop behind the complete foreground and waits for it to load", () => {
  const ready = vi.fn();
  const view = render(<CanvasImage backgroundMode="blurred" source={{ uri: "https://synthetic.invalid/model.png" }} accessibilityLabel="完整模特" onReady={ready} />);
  fireEvent.click(view.getByTestId("canvas-frame"));
  loaded({ width: 1000, height: 1500 });
  expect(view.queryByTestId("canvas-image-edge-left")).toBeNull();
  const backdrop = native.images.find(image => image.accessible === false)!;
  expect(backdrop.resizeMode).toBe("cover");
  expect(backdrop.blurRadius).toBe(canvasMedia.backgroundBlur);
  expect(view.getByRole("img", { name: "完整模特" }).getAttribute("data-resize-mode")).toBe("contain");
  expect(readStyle(view.getByTestId("canvas-image-composition")).opacity).toBe(0);
  loaded({ width: 1000, height: 1500 }, backdrop);
  expect(readStyle(view.getByTestId("canvas-image-composition")).opacity).toBe(1);
  expect(ready).toHaveBeenCalledOnce();
});

it("keeps the full studio photograph visible if the blurred backdrop fails", () => {
  vi.spyOn(console, "warn").mockImplementation(() => undefined);
  const onError = vi.fn(), ready = vi.fn();
  const view = render(<CanvasImage backgroundMode="blurred" source={{ uri: "https://synthetic.invalid/model.png" }} accessibilityLabel="完整模特" onError={onError} onReady={ready} />);
  fireEvent.click(view.getByTestId("canvas-frame"));
  loaded({ width: 1000, height: 1500 });
  failed(native.images.find(image => image.accessible === false)!);
  expect(view.queryByTestId("canvas-image-background")).toBeNull();
  expect(view.getByRole("img", { name: "完整模特" }).getAttribute("data-resize-mode")).toBe("contain");
  expect(readStyle(view.getByTestId("canvas-image-composition")).opacity).toBe(1);
  expect(onError).not.toHaveBeenCalled();
  expect(ready).toHaveBeenCalledOnce();
});


it("reveals the photograph and all edge fills in the same frame, exactly once", () => {
  const ready = vi.fn();
  const view = render(<CanvasImage source={{ uri: "https://synthetic.invalid/a.png" }} onReady={ready} />);
  fireEvent.click(view.getByTestId("canvas-frame"));
  loaded({ width: 1000, height: 1500 });
  const decorations = native.images.slice(-4, -1);
  expect(decorations).toHaveLength(3);
  expect(readStyle(view.getByTestId("canvas-image-composition")).opacity).toBe(0);
  loaded({ width: 1000, height: 1500 }, decorations[0]);
  loaded({ width: 1000, height: 1500 }, decorations[1]);
  expect(readStyle(view.getByTestId("canvas-image-composition")).opacity).toBe(0);
  expect(ready).not.toHaveBeenCalled();
  loaded({ width: 1000, height: 1500 }, decorations[2]);
  expect(readStyle(view.getByTestId("canvas-image-composition")).opacity).toBe(1);
  loaded({ width: 1000, height: 1500 }, decorations[2]);
  expect(ready).toHaveBeenCalledOnce();
});

it("bounds a stalled edge decode and discards its pending reveal when the source changes", () => {
  vi.useFakeTimers(); vi.spyOn(console, "warn").mockImplementation(() => undefined);
  const ready = vi.fn();
  const view = render(<CanvasImage source={1} onReady={ready} />);
  fireEvent.click(view.getByTestId("canvas-frame")); loaded({ width: 1000, height: 1500 });
  const oldEdge = native.images.slice(-4, -1)[0];
  act(() => vi.advanceTimersByTime(1000));
  view.rerender(<CanvasImage source={2} onReady={ready} />);
  fireEvent.click(view.getByTestId("canvas-frame")); loaded({ width: 1000, height: 1500 });
  loaded({ width: 1000, height: 1500 }, oldEdge);
  act(() => vi.advanceTimersByTime(1001));
  expect(ready).not.toHaveBeenCalled();
  act(() => vi.advanceTimersByTime(1000));
  expect(ready).toHaveBeenCalledOnce();
  expect(view.getByRole("img").getAttribute("data-resize-mode")).toBe("cover");
  expect(readStyle(view.getByTestId("canvas-image-composition")).opacity).toBe(1);
  view.unmount(); vi.useRealTimers();
});
