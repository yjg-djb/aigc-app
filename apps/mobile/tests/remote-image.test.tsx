import { act, cleanup, fireEvent, render } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import type { ReactNode } from "react";
vi.mock("react-native", async original => ({ ...await original<Record<string, unknown>>(),
  View: ({ children, onLayout }: { children?: ReactNode; onLayout?: (event: { nativeEvent: { layout: { width: number; height: number } } }) => void }) => <div onClick={() => onLayout?.({ nativeEvent: { layout: { width: 390, height: 720 } } })} data-testid={onLayout ? "image-frame" : undefined}>{children}</div>,
  Image: ({ source, style, accessibilityLabel, onLoad, onError }: { source: { uri: string }; style: readonly { width?: number; height?: number }[]; accessibilityLabel: string; onLoad: () => void; onError: () => void }) => <img src={source.uri} alt={accessibilityLabel} data-size={JSON.stringify(style.at(-1))} onLoad={onLoad} onError={onError} />,
}));
import { RemoteImage } from "../src/shared/ui/RemoteImage";
afterEach(() => { cleanup(); vi.useRealTimers(); });
it("uses measured native pixel bounds, exposes failed loads and resets for another product", () => {
  const view = render(<RemoteImage uri="https://synthetic.invalid/one.png" label="商品一" />);
  fireEvent.click(view.getByTestId("image-frame"));
  expect(view.getByAltText("商品一").getAttribute("data-size")).toBe(JSON.stringify({ width: 390, height: 720 }));
  fireEvent.error(view.getByAltText("商品一"));
  expect(view.getByText("图片未能加载")).toBeDefined();
  fireEvent.click(view.getByRole("button", { name: "重新加载图片：商品一" }));
  fireEvent.load(view.getByAltText("商品一"));
  expect(view.queryByText("图片加载中…")).toBeNull();
  view.rerender(<RemoteImage uri="https://synthetic.invalid/two.png" label="商品二" />);
  expect(view.queryByAltText("商品一")).toBeNull(); expect(view.getByText("图片加载中…")).toBeDefined();
});
it("offers retry for a stalled image without starting an automatic retry loop", () => {
  vi.useFakeTimers(); const view = render(<RemoteImage uri="https://synthetic.invalid/one.png" label="商品" />);
  fireEvent.click(view.getByTestId("image-frame"));
  act(() => vi.advanceTimersByTime(20_000));
  expect(view.getByText("图片未能加载")).toBeDefined();
  act(() => vi.advanceTimersByTime(60_000));
  expect(view.getByText("图片未能加载")).toBeDefined();
});
