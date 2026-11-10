import { act, cleanup, fireEvent, render } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import type { ReactNode } from "react";
const captured = vi.hoisted(() => ({ images: [] as { onLoad: () => void; onError: () => void }[], layout: { width: 390, height: 720 } }));
vi.mock("../src/shared/config/mobileRuntime.ts", () => ({ mobileApiConfiguration: { status: "configured", baseUrl: "https://synthetic.invalid/api" } }));
vi.mock("react-native", async original => ({ ...await original<Record<string, unknown>>(),
  View: ({ children, onLayout, accessibilityLabel }: { children?: ReactNode; accessibilityLabel?: string; onLayout?: (event: { nativeEvent: { layout: { width: number; height: number } } }) => void }) => <div aria-label={accessibilityLabel} onClick={() => onLayout?.({ nativeEvent: { layout: captured.layout } })} data-testid={onLayout ? "image-frame" : undefined}>{children}</div>,
  PixelRatio: { get: () => 1 },
  Image: ({ source, style, accessibilityLabel, onLoad, onError }: { source: { uri: string; cache?: string }; style: readonly { width?: number; height?: number }[]; accessibilityLabel: string; onLoad: () => void; onError: () => void }) => {
    captured.images.push({ onLoad, onError });
    return <img src={source.uri} alt={accessibilityLabel} data-cache={source.cache} data-size={JSON.stringify(style.at(-1))} onLoad={onLoad} onError={onError} />;
  },
}));
import { RemoteImage } from "../src/shared/ui/RemoteImage";
afterEach(() => { cleanup(); vi.useRealTimers(); captured.images = []; captured.layout = { width: 390, height: 720 }; });
it("uses measured native pixel bounds, exposes failed loads and resets for another product", () => {
  const view = render(<RemoteImage uri="https://synthetic.invalid/one.png" label="商品一" />);
  fireEvent.click(view.getByTestId("image-frame"));
  expect(view.getByAltText("商品一").getAttribute("data-size")).toBe(JSON.stringify({ width: 390, height: 720 }));
  fireEvent.error(view.getByAltText("商品一"));
  expect(view.getByText("图片未能加载")).toBeDefined();
  fireEvent.click(view.getByRole("button", { name: "重新加载图片：商品一" }));
  fireEvent.load(view.getByAltText("商品一"));
  expect(view.queryByLabelText("图片加载中…")).toBeNull();
  view.rerender(<RemoteImage uri="https://synthetic.invalid/two.png" label="商品二" />);
  expect(view.queryByAltText("商品一")).toBeNull(); expect(view.getByLabelText("图片加载中…")).toBeDefined();
});
it("ignores callbacks from the failed request after retry and reloads the native cache", () => {
  const view = render(<RemoteImage uri="https://synthetic.invalid/one.png" label="商品" />);
  fireEvent.click(view.getByTestId("image-frame"));
  const old = captured.images.at(-1)!;
  fireEvent.error(view.getByAltText("商品"));
  fireEvent.click(view.getByRole("button", { name: "重新加载图片：商品" }));
  expect(view.getByAltText("商品").getAttribute("data-cache")).toBe("reload");
  act(() => old.onLoad());
  expect(view.getByLabelText("图片加载中…")).toBeDefined();
  fireEvent.load(view.getByAltText("商品"));
  act(() => old.onError());
  expect(view.queryByText("图片未能加载")).toBeNull();
});
it("falls back once to the original if the thumbnail is missing, without changing the product URI", () => {
  const uri = "https://synthetic.invalid/mobile-candidate/static/experience-catalog-v1/tshirt-02.png";
  const view = render(<RemoteImage uri={uri} label="商品" usage="thumbnail" />);
  fireEvent.click(view.getByTestId("image-frame"));
  expect(view.getByAltText("商品").getAttribute("src")).toBe(uri.replace(".png", ".mobile-v1.jpg"));
  fireEvent.error(view.getByAltText("商品"));
  expect(view.getByAltText("商品").getAttribute("src")).toBe(uri);
  fireEvent.error(view.getByAltText("商品"));
  expect(view.getByText("图片未能加载")).toBeDefined();
});
it("moves to the full-resolution display derivative on a larger display and ignores stale thumbnail callbacks", () => {
  const uri = "https://synthetic.invalid/mobile-candidate/static/experience-catalog-v1/tshirt-02.png";
  const view = render(<RemoteImage uri={uri} label="商品" usage="thumbnail" />);
  fireEvent.click(view.getByTestId("image-frame"));
  fireEvent.load(view.getByAltText("商品"));
  const old = captured.images.at(-1)!;
  captured.layout = { width: 1170, height: 1170 };
  fireEvent.click(view.getByTestId("image-frame"));
  expect(view.getByAltText("商品").getAttribute("src")).toBe(uri.replace(".png", ".display-v1.jpg"));
  expect(view.getByAltText("商品").getAttribute("data-cache")).toBe("default");
  act(() => old.onLoad());
  expect(view.getByLabelText("图片加载中…")).toBeDefined();
  fireEvent.load(view.getByAltText("商品"));
  expect(view.queryByLabelText("图片加载中…")).toBeNull();
});
it("loads the display derivative for full-screen media and falls back once to the original", () => {
  const uri = "https://synthetic.invalid/mobile-candidate/static/experience-catalog-v1/ski-03.png";
  captured.layout = { width: 1179, height: 2556 }; // A full-screen 3x phone frame in native pixels.
  const view = render(<RemoteImage uri={uri} label="封面" usage="display" />);
  fireEvent.click(view.getByTestId("image-frame"));
  expect(view.getByAltText("封面").getAttribute("src")).toBe(uri.replace(".png", ".display-v1.jpg"));
  fireEvent.error(view.getByAltText("封面"));
  expect(view.getByAltText("封面").getAttribute("src")).toBe(uri);
});
it("uses the 960 px derivative for a display box that it already covers", () => {
  const uri = "https://synthetic.invalid/mobile-candidate/static/experience-catalog-v1/ski-03.png";
  const view = render(<RemoteImage uri={uri} label="封面" usage="display" />);
  fireEvent.click(view.getByTestId("image-frame"));
  expect(view.getByAltText("封面").getAttribute("src")).toBe(uri.replace(".png", ".mobile-v1.jpg"));
});
it("never rewrites the original usage, other hosts, signed URLs or unpublished assets", () => {
  for (const [uri, usage] of [
    ["https://synthetic.invalid/mobile-candidate/static/experience-catalog-v1/ski-03.png", "original"],
    ["https://other.invalid/mobile-candidate/static/experience-catalog-v1/ski-03.png", "display"],
    ["https://synthetic.invalid/mobile-candidate/static/experience-catalog-v1/ski-03.png?token=x", "display"],
    ["https://synthetic.invalid/mobile-candidate/static/merchant-uploads/a.png", "display"],
    ["https://synthetic.invalid/mobile-candidate/static/product-videos-v1/ski-black-intro-v1.jpg", "display"],
  ] as const) {
    const view = render(<RemoteImage uri={uri} label="图" usage={usage} />);
    fireEvent.click(view.getByTestId("image-frame"));
    expect(view.getByAltText("图").getAttribute("src")).toBe(uri);
    cleanup();
  }
});
it("offers retry for a stalled image without starting an automatic retry loop", () => {
  vi.useFakeTimers(); const view = render(<RemoteImage uri="https://synthetic.invalid/one.png" label="商品" />);
  fireEvent.click(view.getByTestId("image-frame"));
  act(() => vi.advanceTimersByTime(20_000));
  expect(view.getByText("图片未能加载")).toBeDefined();
  act(() => vi.advanceTimersByTime(60_000));
  expect(view.getByText("图片未能加载")).toBeDefined();
});

it("keeps public canvas load, decode failure and cache reload on the same recovery path", () => {
  const view = render(<RemoteImage canvas uri="https://synthetic.invalid/canvas.png" label="创作模板" />);
  fireEvent.click(view.getByTestId("image-frame"));
  const image = view.getByAltText("创作模板");
  fireEvent.error(image);
  expect(view.getByText("图片未能加载")).toBeDefined();
  fireEvent.click(view.getByRole("button", { name: "重新加载图片：创作模板" }));
  expect(view.getByAltText("创作模板").getAttribute("data-cache")).toBe("reload");
  fireEvent.load(view.getByAltText("创作模板"));
  expect(view.queryByText("图片未能加载")).toBeNull();
  expect(view.queryByLabelText("图片加载中…")).toBeNull();
  view.rerender(<RemoteImage canvas uri="https://synthetic.invalid/next.png" label="新模板" />);
  expect(view.queryByAltText("创作模板")).toBeNull();
  expect(view.getByLabelText("图片加载中…")).toBeDefined();
});
it("shows no spinner for a quick load and a small one only after 1.5 s (loading plan, 2026-11-09)", () => {
  vi.useFakeTimers();
  const view = render(<RemoteImage uri="https://synthetic.invalid/slow.png" label="慢图" />);
  fireEvent.click(view.getByTestId("image-frame"));
  expect(view.getByLabelText("图片加载中…").querySelector('[role="progressbar"]')).toBeNull();  // Screen readers still hear it.
  act(() => vi.advanceTimersByTime(1499));
  expect(view.getByLabelText("图片加载中…").querySelector('[role="progressbar"]')).toBeNull();
  act(() => vi.advanceTimersByTime(1));
  expect(view.getByLabelText("图片加载中…").querySelector('[role="progressbar"]')).not.toBeNull();
  act(() => captured.images.at(-1)!.onLoad());
  expect(view.queryByLabelText("图片加载中…")).toBeNull();
});

it("retains the loaded image through hidden zero-size layouts without creating another attempt", () => {
  const uri = "https://synthetic.invalid/mobile-candidate/static/experience-catalog-v1/ski-03.png";
  const view = render(<RemoteImage uri={uri} label="保留的商品图" usage="thumbnail" />);
  fireEvent.click(view.getByTestId("image-frame"));
  const original = view.getByAltText("保留的商品图");
  fireEvent.load(original);
  for (const layout of [{ width: 0, height: 0 }, { width: 390, height: 0 }, { width: NaN, height: 720 }, { width: 390, height: 720 }]) {
    captured.layout = layout;
    fireEvent.click(view.getByTestId("image-frame"));
    expect(view.getByAltText("保留的商品图")).toBe(original);
    expect(view.queryByLabelText("图片加载中…")).toBeNull();
    expect(original.getAttribute("data-size")).toBe(JSON.stringify({ width: 390, height: 720 }));
  }
});
