import { useEffect, type ReactNode } from "react";
import { act, cleanup, fireEvent, render } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
type Animation = { toValue: number; useNativeDriver: boolean; finish: (finished: boolean) => void; stopped: boolean };
const native = vi.hoisted(() => ({ animations: [] as Animation[], window: {} as Record<string, unknown>,
  surface: {} as Record<string, unknown>, scrim: {} as Record<string, unknown>, keyboard: {} as Record<string, unknown>, height: 320 }));
vi.mock("react-native", async importOriginal => {
  const original = await importOriginal<object>();
  const Surface = ({ children, style, onLayout, ...props }: { children?: ReactNode; style?: object[]; onLayout?: (event: { nativeEvent: { layout: { height: number } } }) => void }) => {
    useEffect(() => { native.surface = Object.assign({}, ...[style].flat(Infinity).filter(Boolean)); native.keyboard = props; });
    const height = native.height;
    useEffect(() => { onLayout?.({ nativeEvent: { layout: { height } } }); }, [height, onLayout]);
    return <div data-testid="moving-panel">{children}</div>;
  };
  return { ...original,
    Modal: ({ visible, children, ...props }: { visible?: boolean; children?: ReactNode }) => {
      native.window = props; return visible ? <section>{children}</section> : null;
    },
    Pressable: ({ children, style, onPress }: { children?: ReactNode; style?: object; onPress?: () => void }) => {
      native.scrim = style ?? {}; return <button onClick={onPress}>{children}</button>;
    },
    Animated: { Value: class { interpolate({ outputRange }: { outputRange: number[] }) { return outputRange; } }, View: Surface,
      createAnimatedComponent: () => Surface,
      timing: (_value: unknown, options: { toValue: number; useNativeDriver: boolean }) => {
        const record: Animation = { ...options, finish: () => {}, stopped: false }; native.animations.push(record);
        return { start: (callback: (result: { finished: boolean }) => void) => { record.finish = finished => callback({ finished }); }, stop: () => { record.stopped = true; } };
      },
    },
  };
});
import { Pressable, View } from "react-native";
import { AppModal, SheetSurface, SheetKeyboardSurface } from "../src/shared/ui/AppModal";
const close = vi.fn();
function Example({ visible, keyboard = false, reduced = false }: { visible: boolean; keyboard?: boolean; reduced?: boolean }) {
  const contents = <input aria-label="draft" defaultValue="保留草稿" />;
  return <AppModal visible={visible} transparent animationType={reduced ? "none" : "slide"} onRequestClose={close}>
    <View><Pressable style={{ backgroundColor: "rgba(0,0,0,0.4)" }} onPress={close}>关闭</Pressable>
      {keyboard ? <SheetKeyboardSurface behavior="padding" style={{ height: 320 }}>{contents}</SheetKeyboardSurface>
        : <SheetSurface style={{ height: 320 }}>{contents}</SheetSurface>}
    </View>
  </AppModal>;
}
afterEach(() => { cleanup(); native.animations = []; native.height = 320; vi.clearAllMocks(); });
it("moves only the measured sheet inside a stationary transparent native window", () => {
  const view = render(<Example visible />);
  expect(native.window).toMatchObject({ animationType: "none", transparent: true, statusBarTranslucent: true });
  expect(native.scrim).toEqual({ backgroundColor: "rgba(0,0,0,0.4)" });
  expect(native.surface.transform).toEqual([{ translateY: [320, 0] }]);
  expect(native.animations.at(-1)).toMatchObject({ toValue: 1, useNativeDriver: true });
  fireEvent.click(view.getByText("关闭")); expect(close).toHaveBeenCalledOnce();
  expect(native.window.onRequestClose).toBe(close);
});
it("keeps the draft during exit, ignores stale completions after reopening, and finally dismisses", () => {
  const view = render(<Example visible />); const draft = view.getByLabelText("draft");
  fireEvent.change(draft, { target: { value: "新草稿" } });
  view.rerender(<Example visible={false} />); const exit = native.animations.at(-1)!;
  expect(exit.toValue).toBe(0); expect(view.getByLabelText("draft")).toBe(draft);
  view.rerender(<Example visible />); expect(exit.stopped).toBe(true);
  act(() => exit.finish(true)); expect((view.getByLabelText("draft") as HTMLInputElement).value).toBe("新草稿");
  view.rerender(<Example visible={false} />); act(() => native.animations.at(-1)!.finish(true));
  expect(view.queryByLabelText("draft")).toBeNull();
});
it("retains keyboard avoidance and remeasures the sheet without replaying entry", () => {
  const view = render(<Example visible keyboard />); const opening = native.animations.at(-1);
  expect(native.keyboard.behavior).toBe("padding");
  native.height = 210; view.rerender(<Example visible keyboard />);
  expect(native.surface.transform).toEqual([{ translateY: [210, 0] }]);
  expect(native.animations.at(-1)).toBe(opening);
});
it("does not animate or retain the sheet when reduced motion is requested", () => {
  const view = render(<Example visible reduced />); expect(native.animations).toHaveLength(0);
  view.rerender(<Example visible={false} reduced />); expect(view.queryByLabelText("draft")).toBeNull();
});
