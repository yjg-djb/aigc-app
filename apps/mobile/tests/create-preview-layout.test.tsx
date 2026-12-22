import { cleanup, render } from "@testing-library/react";
import { Animated } from "react-native";
import { afterEach, describe, expect, it, vi } from "vitest";
import { CreateCanvasPreview, resolveCreatePreviewSize } from "../src/features/create/CreateCanvasPreview";

const motion = vi.hoisted(() => ({ reduced: false }));
vi.mock("../src/shared/accessibility/useReducedMotion.ts", () => ({ useReducedMotion: () => motion.reduced }));

afterEach(() => { cleanup(); motion.reduced = false; vi.restoreAllMocks(); });

describe("creation preview stays static while composing", () => {
  it.each([
    { width: 374, height: 414, available: 500, composer: 112 },
    { width: 359, height: 335, available: 300, composer: 112 },
    { width: 414, height: 464, available: 570, composer: 208 },
    { width: 828, height: 166, available: 190, composer: 122 },
  ])("preserves full resting canvas width and height when keyboard opens: $available", ({ width, height, available, composer }) => {
    expect(resolveCreatePreviewSize(width, height, available, composer, true)).toEqual({ width, height });
    expect(resolveCreatePreviewSize(width, height, available, composer, false)).toEqual({ width, height });
  });

  it("never shrinks width or height when attachments expand the composer or when available height is tighter than the hero", () => {
    const ordinary = resolveCreatePreviewSize(374, 414, 500, 112, true);
    const attached = resolveCreatePreviewSize(374, 414, 500, 208, true);
    const compactSe = resolveCreatePreviewSize(375, 340, 260, 112, true);
    const minimal = resolveCreatePreviewSize(374, 414, 100, 112, true);

    expect(ordinary).toEqual({ width: 374, height: 414 });
    expect(attached).toEqual({ width: 374, height: 414 });
    expect(compactSe).toEqual({ width: 375, height: 340 });
    expect(minimal).toEqual({ width: 374, height: 414 });
  });

  it("renders CreateCanvasPreview statically at full dimensions while editing", () => {
    const view = render(
      <CreateCanvasPreview width={374} height={414} availableHeight={280} composerHeight={80} editing style={{}} label="创作画布">
        <span>画布内容</span>
      </CreateCanvasPreview>,
    );
    expect(view.getByText("画布内容")).toBeDefined();
  });

  it("never animates on Frame 0 initial mount, animates smoothly on post-mount template height change, and snaps immediately for reduced motion or viewport width resize", () => {
    const timingSpy = vi.spyOn(Animated, "timing");
    const view = render(
      <CreateCanvasPreview width={390} height={348} availableHeight={600} composerHeight={64} editing={false} style={{}} label="创作画布">
        <span>手机壳</span>
      </CreateCanvasPreview>,
    );
    expect(timingSpy).not.toHaveBeenCalled();

    // Active template height change after mount animates smoothly (~220ms, useNativeDriver: false).
    view.rerender(
      <CreateCanvasPreview width={390} height={414} availableHeight={600} composerHeight={64} editing={false} style={{}} label="创作画布">
        <span>滑雪服</span>
      </CreateCanvasPreview>,
    );
    expect(timingSpy).toHaveBeenCalledTimes(1);
    expect(timingSpy.mock.calls[0]?.[1]).toMatchObject({ toValue: 414, duration: 220, useNativeDriver: false });

    // Viewport width rotation/resize syncs instantaneously without animating.
    timingSpy.mockClear();
    view.rerender(
      <CreateCanvasPreview width={844} height={260} availableHeight={390} composerHeight={64} editing={false} style={{}} label="创作画布">
        <span>横屏</span>
      </CreateCanvasPreview>,
    );
    expect(timingSpy).not.toHaveBeenCalled();

    // Reduced motion disables height transition animation.
    motion.reduced = true;
    view.rerender(
      <CreateCanvasPreview width={844} height={348} availableHeight={390} composerHeight={64} editing={false} style={{}} label="创作画布">
        <span>减弱动态效果</span>
      </CreateCanvasPreview>,
    );
    expect(timingSpy).not.toHaveBeenCalled();
  });

  it("animates smoothly across template switch when initialHeight differs from target height", () => {
    const timingSpy = vi.spyOn(Animated, "timing");
    render(
      <CreateCanvasPreview width={390} height={414} initialHeight={348} availableHeight={600} composerHeight={64} editing={false} style={{}} label="创作画布">
        <span>切换模板</span>
      </CreateCanvasPreview>,
    );
    expect(timingSpy).toHaveBeenCalledTimes(1);
    expect(timingSpy.mock.calls[0]?.[1]).toMatchObject({ toValue: 414, duration: 220, useNativeDriver: false });
  });
});
