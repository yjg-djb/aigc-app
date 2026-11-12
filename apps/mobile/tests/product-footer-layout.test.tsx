import { cleanup, fireEvent, render } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import type { PressableProps, TextProps, ViewProps } from "react-native";
const native = vi.hoisted(() => {
  vi.stubGlobal("require", () => 1);
  return { viewport: { width: 390, height: 844, fontScale: 1 } };
});
function flatStyle(value: unknown): Record<string, unknown> {
  return Array.isArray(value) ? Object.assign({}, ...value.map(flatStyle)) : value && typeof value === "object" ? value as Record<string, unknown> : {};
}
vi.mock("react-native", async original => ({ ...await original<Record<string, unknown>>(),
  useWindowDimensions: () => native.viewport,
  View: ({ children, testID, style }: ViewProps) => <div data-testid={testID} data-style={JSON.stringify(flatStyle(style))}>{children}</div>,
  Pressable: ({ children, accessibilityLabel, onPress, disabled, style }: PressableProps) => <button aria-label={accessibilityLabel} disabled={disabled}
    data-style={JSON.stringify(flatStyle(typeof style === "function" ? style({ pressed: false }) : style))}
    onClick={event => onPress?.(event as unknown as Parameters<NonNullable<PressableProps["onPress"]>>[0])}>{typeof children === "function" ? children({ pressed: false }) : children}</button>,
  Text: ({ children, style, numberOfLines }: TextProps) => <span data-style={JSON.stringify(flatStyle(style))} data-lines={numberOfLines}>{children}</span>,
}));
import { ProductDetailActions } from "../src/features/commerce/ProductDetailActions.tsx";
const callbacks = () => ({ onStore: vi.fn(), onSupport: vi.fn(), onCart: vi.fn(), onCustomize: vi.fn(), onBuy: vi.fn() });
function style(element: HTMLElement): Record<string, number | string> { return JSON.parse(element.dataset.style!); }
afterEach(() => { cleanup(); native.viewport = { width: 390, height: 844, fontScale: 1 }; });

it.each([
  [360, 1], [375, 1], [390, 1], [430, 1.35], [375, 1.5], [390, 2], [320, 3],
])("keeps equal main actions and complete labels at width %s / font scale %s", (width, fontScale) => {
  native.viewport = { width, height: 844, fontScale };
  const cb = callbacks(), view = render(<ProductDetailActions {...cb} />);
  const customize = view.getByRole("button", { name: "定制同款" });
  const buy = view.getByRole("button", { name: "立即购买" });
  const a = style(customize), b = style(buy), footer = style(view.getByTestId("product-footer"));
  const row = style(view.getByTestId("product-primary-actions"));
  for (const key of ["flexGrow", "flexBasis", "minWidth", "minHeight", "borderRadius", "borderWidth", "paddingHorizontal", "paddingVertical"]) expect(a[key]).toEqual(b[key]);
  const label = view.getByText("定制同款");
  expect(label.getAttribute("data-lines")).toBeNull();
  expect(style(label).alignSelf).toBe("stretch");
  let available = width - Number(footer.paddingHorizontal) * 2;
  if (footer.flexDirection === "row") {
    available -= Number(footer.gap);
    for (const name of ["店铺", "客服", "加入购物车"]) available -= Number(style(view.getByRole("button", { name })).minWidth);
  }
  const buttonWidth = row.flexDirection === "column" ? available : (available - Number(row.gap)) / 2;
  const fullTextWidth = 4 * Number(style(label).fontSize) * fontScale;
  expect(buttonWidth - Number(a.paddingHorizontal) * 2 - Number(a.borderWidth) * 2).toBeGreaterThanOrEqual(fullTextWidth);
  fireEvent.click(customize); fireEvent.click(buy);
  expect(cb.onCustomize).toHaveBeenCalledOnce(); expect(cb.onBuy).toHaveBeenCalledOnce();
});

it("retains disabled main actions while changing the footer layout", () => {
  native.viewport = { width: 320, height: 667, fontScale: 2 };
  const cb = callbacks(), view = render(<ProductDetailActions {...cb} customizeDisabled buyDisabled />);
  for (const name of ["定制同款", "立即购买"]) {
    const button = view.getByRole("button", { name });
    expect(button.hasAttribute("disabled")).toBe(true); fireEvent.click(button);
  }
  expect(cb.onCustomize).not.toHaveBeenCalled(); expect(cb.onBuy).not.toHaveBeenCalled();
});
