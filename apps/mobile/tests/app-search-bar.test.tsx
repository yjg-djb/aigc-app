import { createElement, type ReactNode } from "react";
import { cleanup, fireEvent, render } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

vi.hoisted(() => {
  vi.stubGlobal("require", () => 1);
});

function flattenStyle(style: unknown): Record<string, unknown> {
  if (!style) return {};
  if (typeof style === "function") return flattenStyle(style({ pressed: false }));
  if (Array.isArray(style)) {
    return style.reduce<Record<string, unknown>>((acc, item) => ({ ...acc, ...flattenStyle(item) }), {});
  }
  if (typeof style === "object") return { ...(style as Record<string, unknown>) };
  return {};
}

vi.mock("react-native", async (importOriginal) => {
  const original = await importOriginal<typeof import("react-native")>();
  return {
    ...original,
    View: ({ children, style, testID }: { children?: ReactNode; style?: unknown; testID?: string }) =>
      createElement("div", { "data-testid": testID, "data-style": JSON.stringify(flattenStyle(style)) }, children),
    Text: ({ children, style, testID }: { children?: ReactNode; style?: unknown; testID?: string }) =>
      createElement("span", { "data-testid": testID, "data-style": JSON.stringify(flattenStyle(style)) }, children),
    Image: ({ style, accessibilityLabel }: { style?: unknown; accessibilityLabel?: string }) =>
      createElement("img", { alt: accessibilityLabel ?? "", "data-style": JSON.stringify(flattenStyle(style)) }),
    Pressable: ({
      children,
      onPress,
      disabled,
      accessibilityLabel,
      accessibilityHint,
      hitSlop,
      style,
      testID,
    }: {
      children?: ReactNode;
      onPress?: () => void;
      disabled?: boolean;
      accessibilityLabel?: string;
      accessibilityHint?: string;
      hitSlop?: unknown;
      style?: unknown;
      testID?: string;
    }) =>
      createElement(
        "button",
        {
          onClick: onPress,
          disabled,
          "aria-label": accessibilityLabel,
          "data-hint": accessibilityHint,
          "data-hitslop": hitSlop ? JSON.stringify(hitSlop) : undefined,
          "data-style": JSON.stringify(flattenStyle(style)),
          "data-testid": testID,
        },
        children,
      ),
    TextInput: ({
      accessibilityLabel,
      accessibilityHint,
      placeholder,
      placeholderTextColor,
      value,
      onChangeText,
      onSubmitEditing,
      style,
    }: {
      accessibilityLabel?: string;
      accessibilityHint?: string;
      placeholder?: string;
      placeholderTextColor?: string;
      value?: string;
      onChangeText?: (value: string) => void;
      onSubmitEditing?: (event: unknown) => void;
      style?: unknown;
    }) =>
      createElement("input", {
        "aria-label": accessibilityLabel,
        "data-hint": accessibilityHint,
        placeholder,
        "data-placeholder-color": placeholderTextColor,
        "data-style": JSON.stringify(flattenStyle(style)),
        value,
        onChange: (event: { target: { value: string } }) => onChangeText?.(event.target.value),
        onKeyDown: (event: { key: string }) => {
          if (event.key === "Enter") onSubmitEditing?.({ nativeEvent: { text: value ?? "" } });
        },
      }),
  };
});

import { AppSearchBar } from "../src/shared/ui/AppSearchBar";

afterEach(cleanup);

function readStyle(element: HTMLElement): Record<string, unknown> {
  return JSON.parse(element.getAttribute("data-style") ?? "{}") as Record<string, unknown>;
}

describe("AppSearchBar", () => {
  it("renders unified 44pt rounded-rectangle (r=12) geometry with muted and white surface variants", () => {
    const view = render(
      <AppSearchBar
        onChangeText={vi.fn()}
        placeholder="搜索订单号或商品名称"
        surface="muted"
        testID="search-bar"
        value=""
      />,
    );

    const container = view.getByTestId("search-bar");
    expect(readStyle(container)).toMatchObject({
      height: 44,
      borderRadius: 12,
      flexDirection: "row",
      alignItems: "center",
      paddingLeft: 12,
      paddingRight: 12,
      gap: 7,
      backgroundColor: "#F3F4F6",
      borderColor: "rgba(0,0,0,0.06)",
    });

    const icon = container.querySelector("img") as HTMLElement;
    expect(readStyle(icon)).toMatchObject({ width: 16, height: 16, tintColor: "#8C8C93" });

    const input = view.getByRole("textbox", { name: "搜索订单号或商品名称" });
    expect(input.getAttribute("data-placeholder-color")).toBe("#8C8C93");
    expect(readStyle(input)).toMatchObject({
      fontSize: 14.5,
      lineHeight: 20,
      paddingVertical: 0,
      includeFontPadding: false,
      textAlignVertical: "center",
    });

    view.rerender(
      <AppSearchBar
        onChangeText={vi.fn()}
        placeholder="搜索商品或店铺"
        surface="white"
        testID="search-bar"
        value=""
      />,
    );

    expect(readStyle(view.getByTestId("search-bar"))).toMatchObject({
      height: 44,
      borderRadius: 12,
      backgroundColor: "#FFFFFF",
      borderColor: "rgba(0,0,0,0.08)",
    });
  });

  it("renders Style 1 inline 搜索 button with hairline divider inside the 44pt bar and invokes onSubmit cleanly", () => {
    const onSubmit = vi.fn();
    const onChangeText = vi.fn();
    const view = render(
      <AppSearchBar
        accessibilityHint="输入完成后提交"
        onChangeText={onChangeText}
        onSubmit={onSubmit}
        placeholder="搜索作品、商品、店铺或创作者"
        submitAccessibilityHint="按当前关键词筛选并关闭键盘"
        submitLabel="搜索"
        surface="muted"
        testID="inline-search"
        value="雪服"
      />,
    );

    const container = view.getByTestId("inline-search");
    expect(readStyle(container)).toMatchObject({
      height: 44,
      borderRadius: 12,
      paddingLeft: 12,
      paddingRight: 0,
    });

    const submitButton = view.getByRole("button", { name: "搜索" });
    expect(submitButton.getAttribute("data-hint")).toBe("按当前关键词筛选并关闭键盘");
    expect(JSON.parse(submitButton.getAttribute("data-hitslop") ?? "{}")).toEqual({ top: 4, bottom: 4, right: 4 });
    expect(readStyle(submitButton)).toMatchObject({
      height: 44,
      paddingLeft: 10,
      paddingRight: 12,
      alignItems: "center",
      justifyContent: "center",
    });

    const submitText = view.getByText("搜索");
    expect(readStyle(submitText)).toMatchObject({
      fontSize: 14,
      lineHeight: 20,
      fontWeight: "700",
    });

    const divider = submitButton.previousElementSibling as HTMLElement;
    expect(readStyle(divider)).toMatchObject({
      height: 16,
      backgroundColor: "rgba(0,0,0,0.12)",
      marginLeft: 2,
    });

    fireEvent.click(submitButton);
    expect(onSubmit).toHaveBeenCalledTimes(1);
    expect(onSubmit).toHaveBeenLastCalledWith();

    fireEvent.keyDown(view.getByRole("textbox", { name: "搜索作品、商品、店铺或创作者" }), { key: "Enter" });
    expect(onSubmit).toHaveBeenCalledTimes(2);
    expect(onSubmit).toHaveBeenLastCalledWith();
  });

  it("shows the compact 20pt clear button only when value is non-empty and fires onClear", () => {
    const onClear = vi.fn();
    const view = render(
      <AppSearchBar
        clearAccessibilityLabel="清空店内搜索"
        onChangeText={vi.fn()}
        onClear={onClear}
        placeholder="搜索店内商品"
        value=""
      />,
    );

    expect(view.queryByRole("button", { name: "清空店内搜索" })).toBeNull();

    view.rerender(
      <AppSearchBar
        clearAccessibilityLabel="清空店内搜索"
        onChangeText={vi.fn()}
        onClear={onClear}
        placeholder="搜索店内商品"
        value="吊坠"
      />,
    );

    const clearButton = view.getByRole("button", { name: "清空店内搜索" });
    expect(readStyle(clearButton)).toMatchObject({
      width: 20,
      height: 20,
      borderRadius: 10,
      backgroundColor: "#D4D4D8",
    });
    const closeIcon = clearButton.querySelector("img") as HTMLElement;
    expect(readStyle(closeIcon)).toMatchObject({ width: 12, height: 12, tintColor: "#FFFFFF" });

    fireEvent.click(clearButton);
    expect(onClear).toHaveBeenCalledOnce();
  });

  it("supports read-only trigger mode with 44pt r=12 white surface and press hitSlop", () => {
    const onPress = vi.fn();
    const view = render(
      <AppSearchBar
        accessibilityLabel="搜索商品或店铺"
        onPress={onPress}
        placeholder="搜索商品或店铺"
        readOnlyTrigger
        surface="white"
        testID="market-trigger"
      />,
    );

    const trigger = view.getByRole("button", { name: "搜索商品或店铺" });
    expect(view.queryByRole("textbox")).toBeNull();
    expect(readStyle(trigger)).toMatchObject({
      height: 44,
      borderRadius: 12,
      backgroundColor: "#FFFFFF",
      borderColor: "rgba(0,0,0,0.08)",
    });
    expect(JSON.parse(trigger.getAttribute("data-hitslop") ?? "{}")).toEqual({ top: 4, bottom: 4 });
    expect(readStyle(view.getByText("搜索商品或店铺"))).toMatchObject({
      fontSize: 14.5,
      lineHeight: 20,
      color: "#8C8C93",
    });

    fireEvent.click(trigger);
    expect(onPress).toHaveBeenCalledOnce();
  });
});
