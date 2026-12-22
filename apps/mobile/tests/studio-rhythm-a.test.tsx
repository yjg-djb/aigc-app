import { act, cleanup, fireEvent, render, renderHook } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { Animated } from "react-native";
const motionState = vi.hoisted(() => ({ reduced: false }));
vi.hoisted(() => { Object.assign(globalThis, { require: () => 1 }); });
vi.mock("../src/features/agents/useCanvasImage.ts", () => ({ useCanvasImage: () => ({ retry: () => undefined, onImageError: () => undefined }) }));
vi.mock("../src/shared/accessibility/useReducedMotion.ts", () => ({ useReducedMotion: () => motionState.reduced }));

import { classifyStudioCardSelection, resolveStudioStage, slotDisplayLabel } from "../src/features/studio/studioSelectionUndo.ts";
import { CanvasModelSettings } from "../src/features/studio/CanvasModelSettings.tsx";
import { StudioProductMiniCard } from "../src/features/studio/StudioProductMiniCard.tsx";
import { useStudioFlyIn } from "../src/features/studio/useStudioFlyIn.ts";
import { StudioFlyInFeedback } from "../src/features/studio/StudioFlyInFeedback.tsx";
import { studioModelPresets, studioScenePresets } from "../src/shared/studio/studioPresets.ts";

afterEach(() => {
  cleanup();
  motionState.reduced = false;
  vi.restoreAllMocks();
});

describe("Studio Rhythm A visual classification & adaptive controls", () => {
  it("classifies cards into selected / compatible / muted_switch / hidden across all stages", () => {
    expect(resolveStudioStage({ hasVehicle: false, hasSingleWork: false, hasWearable: false })).toBe("idle");
    expect(resolveStudioStage({ hasVehicle: false, hasSingleWork: false, hasWearable: true })).toBe("wearable");
    expect(resolveStudioStage({ hasVehicle: false, hasSingleWork: true, hasWearable: false })).toBe("object");
    expect(resolveStudioStage({ hasVehicle: true, hasSingleWork: false, hasWearable: false })).toBe("vehicle");

    // Idle stage: all selectable items are compatible; unsupported items hide '+'
    expect(classifyStudioCardSelection({ activeStage: "idle", selected: false, unavailable: false, isVehicle: false, isSingleWork: false })).toBe("compatible");
    expect(classifyStudioCardSelection({ activeStage: "idle", selected: false, unavailable: false, isVehicle: false, isSingleWork: true })).toBe("compatible");
    expect(classifyStudioCardSelection({ activeStage: "idle", selected: false, unavailable: true, isVehicle: false, isSingleWork: false })).toBe("hidden");

    // Wearable stage: wearables stay compatible, object/vehicle turn muted_switch
    expect(classifyStudioCardSelection({ activeStage: "wearable", selected: true, unavailable: false, isVehicle: false, isSingleWork: false })).toBe("selected");
    expect(classifyStudioCardSelection({ activeStage: "wearable", selected: false, unavailable: false, isVehicle: false, isSingleWork: false })).toBe("compatible");
    expect(classifyStudioCardSelection({ activeStage: "wearable", selected: false, unavailable: false, isVehicle: false, isSingleWork: true })).toBe("muted_switch");
    expect(classifyStudioCardSelection({ activeStage: "wearable", selected: false, unavailable: false, isVehicle: true, isSingleWork: false })).toBe("muted_switch");

    // Object / Vehicle stage: any other selectable card is muted_switch
    expect(classifyStudioCardSelection({ activeStage: "object", selected: false, unavailable: false, isVehicle: false, isSingleWork: false })).toBe("muted_switch");
    expect(classifyStudioCardSelection({ activeStage: "vehicle", selected: false, unavailable: false, isVehicle: true, isSingleWork: false })).toBe("muted_switch");

    expect(slotDisplayLabel("bottom")).toBe("下装");
    expect(slotDisplayLabel("top")).toBe("上衣");
    expect(slotDisplayLabel("hand")).toBe("手饰");
  });

  it("hides digital human model controls completely when CanvasModelSettings is in sceneOnlyMode", () => {
    const models = studioModelPresets.map(model => ({ id: model.id, title: model.title, contentPath: `/api/ai/system-models/${model.id}/content` }));
    const onScene = vi.fn();
    const view = render(
      <CanvasModelSettings
        models={models}
        modelId={null}
        onSelectModel={vi.fn()}
        scene={studioScenePresets[0].prompt}
        onScene={onScene}
        disabled={false}
        sceneOnlyMode
      />,
    );
    expect(view.queryByText("男模特")).toBeNull();
    expect(view.queryByText("仅展示产品场景")).toBeNull();
    expect(view.queryByRole("button", { name: models[0]!.title })).toBeNull();
    fireEvent.click(view.getByText("自然花园"));
    expect(onScene).toHaveBeenCalledWith(studioScenePresets[2].prompt);
  });

  it("offers a 1-tap Clear button in StudioProductMiniCard when items are selected", () => {
    const onClearAll = vi.fn();
    const view = render(
      <StudioProductMiniCard
        visible
        products={[{ id: "p-1", title: "冲锋衣", price: "¥1,280" }]}
        onClose={vi.fn()}
        onOpenProduct={vi.fn()}
        onClearAll={onClearAll}
      />,
    );
    fireEvent.click(view.getByRole("button", { name: "清空" }));
    expect(onClearAll).toHaveBeenCalledOnce();
  });
});

describe("Studio lightweight 300ms parabolic fly-in feedback", () => {
  function measurableNode(x: number, y: number, w: number, h: number) {
    return {
      measureInWindow: (cb: (x: number, y: number, w: number, h: number) => void) => { cb(x, y, w, h); },
    };
  }

  it("launches a 300ms flight from the tapped card '+' button to the bottom-left badge and triggers jelly bounce on landing", () => {
    const callbacks: Array<((result: { finished: boolean }) => void) | undefined> = [];
    const stopSpy = vi.fn();
    vi.spyOn(Animated, "timing").mockImplementation(() => ({
      start: (cb?: (result: { finished: boolean }) => void) => { callbacks.push(cb); },
      stop: stopSpy,
      reset: () => undefined,
    }));

    const hook = renderHook(() => useStudioFlyIn());
    hook.result.current.setScreenNode(measurableNode(0, 0, 390, 844) as never);
    hook.result.current.setTargetNode(measurableNode(16, 310, 44, 44) as never);

    act(() => {
      hook.result.current.triggerFly({
        node: measurableNode(320, 560, 28, 28) as never,
        imageSource: { uri: "https://example.test/coat.webp" },
      });
    });

    expect(hook.result.current.overlayState.flight).not.toBeNull();
    expect(hook.result.current.overlayState.flight?.startX).toBe(334);
    expect(hook.result.current.overlayState.flight?.endX).toBe(38);
    expect(hook.result.current.targetBounceStyle).toBeUndefined();

    const overlay = render(<StudioFlyInFeedback state={hook.result.current.overlayState} />);
    expect(overlay.getByTestId("studio-fly-badge")).toBeDefined();

    // Flight lands -> flight disappears & target badge starts jelly bounce.
    act(() => { callbacks[0]?.({ finished: true }); });
    expect(hook.result.current.overlayState.flight).toBeNull();
    expect(hook.result.current.targetBounceStyle).toBeDefined();

    // Bounce finishes -> returns to rest cleanly.
    act(() => { callbacks[1]?.({ finished: true }); });
    expect(hook.result.current.targetBounceStyle).toBeUndefined();

    // Unmount stops any active animations cleanly.
    act(() => {
      hook.result.current.triggerFly({ node: measurableNode(320, 560, 28, 28) as never, imageSource: null });
    });
    hook.unmount();
    expect(stopSpy).toHaveBeenCalled();
  });

  it("ignores late layout callbacks on stage changes and cancels queued feedback on reduced motion", () => {
    const stop = vi.fn();
    vi.spyOn(Animated, "timing").mockImplementation(() => ({ start: vi.fn(), stop, reset: vi.fn() }));
    const hook = renderHook(() => useStudioFlyIn());
    hook.result.current.setScreenNode(measurableNode(20, 40, 390, 844) as never);
    hook.result.current.setTargetNode(measurableNode(30, 340, 44, 44) as never);
    let late!: () => void;
    const origin = { measureInWindow: (cb: (x: number, y: number, w: number, h: number) => void) => { late = () => cb(320, 560, 28, 28); } };
    act(() => hook.result.current.triggerFly({ node: origin as never, imageSource: null }));
    act(() => hook.result.current.triggerBounce());
    act(() => late());
    expect(hook.result.current.overlayState.flight).toBeNull();
    act(() => hook.result.current.triggerFly({ node: measurableNode(320, 560, 28, 28) as never, imageSource: null }));
    expect(hook.result.current.overlayState.flight).toMatchObject({ startX: 314, startY: 534, endX: 32, endY: 322 });
    motionState.reduced = true;
    hook.rerender();
    expect(hook.result.current.overlayState.flight).toBeNull();
    expect(stop).toHaveBeenCalled();
  });

  it("degrades to a gentle badge bounce when measurements are unavailable and stays silent under reduced motion", () => {
    const startSpy = vi.fn();
    vi.spyOn(Animated, "timing").mockImplementation(() => ({
      start: startSpy,
      stop: () => undefined,
      reset: () => undefined,
    }));

    const hook = renderHook(() => useStudioFlyIn());
    act(() => { hook.result.current.triggerFly(null); });
    expect(hook.result.current.overlayState.flight).toBeNull();
    expect(hook.result.current.targetBounceStyle).toBeDefined();
    expect(startSpy).toHaveBeenCalledOnce();

    motionState.reduced = true;
    startSpy.mockClear();
    const reducedHook = renderHook(() => useStudioFlyIn());
    act(() => {
      reducedHook.result.current.triggerFly({ node: measurableNode(320, 560, 28, 28) as never, imageSource: null });
      reducedHook.result.current.triggerBounce();
    });
    expect(reducedHook.result.current.overlayState.flight).toBeNull();
    expect(reducedHook.result.current.targetBounceStyle).toBeUndefined();
    expect(startSpy).not.toHaveBeenCalled();
  });
});
