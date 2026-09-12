import { act, cleanup, render } from "@testing-library/react";
import { forwardRef, useImperativeHandle, type ReactNode } from "react";
import { afterEach, expect, it, vi } from "vitest";
import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";

type LayoutEvent = { nativeEvent: { layout: { y: number; height: number } } };
const device = vi.hoisted(() => ({ os: "android", statusHeight: 32, windowTop: 59, modal: {} as Record<string, unknown>, layouts: {} as Record<string, (event: LayoutEvent) => void> }));
vi.mock("react-native", async importOriginal => ({
  ...await importOriginal<object>(),
  Platform: { get OS() { return device.os; }, select: (values: { android?: unknown; default?: unknown }) => values.android ?? values.default },
  StatusBar: { get currentHeight() { return device.statusHeight; } },
  SafeAreaView: ({ style, children, onLayout }: { style: unknown; children?: ReactNode; onLayout?: (event: LayoutEvent) => void }) => {
    if (onLayout) device.layouts.window = onLayout;
    return <div data-testid="safe-window" style={Object.assign({}, ...[style].flat(Infinity).filter(Boolean))}>{children}</div>;
  },
  View: forwardRef<{ measureInWindow: (callback: (x: number, y: number) => void) => void }, { style: unknown; children?: ReactNode; testID?: string; onLayout?: (event: LayoutEvent) => void }>(({ style, children, testID, onLayout }, ref) => {
    useImperativeHandle(ref, () => ({ measureInWindow: callback => callback(0, device.windowTop) }));
    if (onLayout && testID) device.layouts[testID] = onLayout;
    return <div data-testid={testID} style={Object.assign({}, ...[style].flat(Infinity).filter(Boolean))}>{children}</div>;
  }),
  Modal: ({ visible = true, children, ...props }: { visible?: boolean; children?: ReactNode; [key: string]: unknown }) => {
    device.modal = props;
    return visible ? <section role="dialog">{children}</section> : null;
  },
}));
import { AppModal } from "../src/shared/ui/AppModal";
import { AppSafeArea } from "../src/shared/ui/AppSafeArea";
afterEach(() => { cleanup(); device.os = "android"; device.statusHeight = 32; device.layouts = {}; });

it.each([24, 32, 44])("reserves the actual Android status height %i in a separate modal window", height => {
  device.statusHeight = height;
  const back = vi.fn();
  const view = render(<AppModal visible onRequestClose={back}><span>我的钱包</span></AppModal>);
  expect(view.getByTestId("safe-window").style.paddingTop).toBe(`${height}px`);
  expect(device.modal.statusBarTranslucent).toBe(true);
  expect(device.modal.onRequestClose).toBe(back);
  view.rerender(<AppModal visible={false} onRequestClose={back}><span>我的钱包</span></AppModal>);
  expect(view.queryByText("我的钱包")).toBeNull();
});

it("keeps one inset per root and modal, leaves iOS insets to its native safe-area view", () => {
  device.os = "ios";
  const view = render(<AppSafeArea><AppModal visible transparent><span>样式参考</span></AppModal></AppSafeArea>);
  for (const area of view.getAllByTestId("safe-window")) expect(area.style.paddingTop).toBe("0px");
  expect(device.modal.transparent).toBe(true);
});

it("colors only the measured bottom inset, retaining top color and content across resize and keyboard changes", () => {
  device.os = "ios";
  const view = render(<AppSafeArea style={{ backgroundColor: "#111111" }} bottomBackgroundColor="#FFFFFF"><input aria-label="draft" defaultValue="保留输入" /></AppSafeArea>);
  const input = view.getByLabelText("draft");
  const layout = (height: number, top: number, bottom: number) => act(() => {
    device.layouts.window!({ nativeEvent: { layout: { y: 0, height } } });
    device.layouts["safe-area-content"]!({ nativeEvent: { layout: { y: top, height: height - top - bottom } } });
  });
  layout(844, 59, 34);
  expect(view.getByTestId("safe-area-bottom").style.height).toBe("34px");
  expect(view.getByTestId("safe-area-bottom").style.backgroundColor).toBe("rgb(255, 255, 255)");
  expect(view.getByTestId("safe-window").style.backgroundColor).toBe("rgb(17, 17, 17)");
  layout(390, 0, 21);
  expect(view.getByTestId("safe-area-bottom").style.height).toBe("21px");
  layout(667, 20, 0);
  expect(view.getByTestId("safe-area-bottom").style.height).toBe("0px");
  view.rerender(<AppSafeArea style={{ backgroundColor: "#111111" }} bottomBackgroundColor="#111111"><input aria-label="draft" defaultValue="保留输入" /></AppSafeArea>);
  expect(view.getByLabelText("draft")).toBe(input);
  expect(view.getByTestId("safe-area-bottom").style.backgroundColor).toBe("rgb(17, 17, 17)");
});

it("routes every feature/shared modal through the inset boundary", () => {
  const inspect = (directory: string) => {
    for (const entry of readdirSync(directory, { withFileTypes: true })) {
      const path = join(directory, entry.name);
      if (entry.isDirectory()) inspect(path);
      else if (path.endsWith(".tsx") && !["AppModal.tsx", "AppSafeArea.tsx"].includes(entry.name)) {
        const source = readFileSync(path, "utf8");
        const nativeImport = /import\s*\{([^}]+)\}\s*from\s*["']react-native["']/g;
        for (const match of source.matchAll(nativeImport)) expect(match[1], path).not.toMatch(/\b(?:Modal|SafeAreaView)\b/);
        if (/<Modal\b/.test(source)) expect(source, path).toMatch(/import \{ AppModal as Modal \}/);
      }
    }
  };
  inspect("apps/mobile/src/features"); inspect("apps/mobile/src/shared");
});

it("reports the content's window position independently of local layout and never pads or remounts its children", () => {
  device.os = "ios";
  const measured = vi.fn();
  const view = render(<AppSafeArea bottomBackgroundColor="#FFFFFF" onContentWindowTopChange={measured}><input defaultValue="保留草稿" /></AppSafeArea>);
  const input = view.getByRole("textbox");
  const content = view.getByTestId("safe-area-content");
  const before = content.getAttribute("style");
  for (const top of [59, 62, 20, 0]) {
    device.windowTop = top;
    act(() => device.layouts["safe-area-content"]!({ nativeEvent: { layout: { y: 0, height: 751 } } }));
    expect(measured).toHaveBeenLastCalledWith(top);
    expect(view.getByRole("textbox")).toBe(input);
    expect(content.getAttribute("style")).toBe(before);
  }
});
