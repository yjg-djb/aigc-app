import { cleanup, fireEvent, render } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
vi.hoisted(() => { Object.assign(globalThis, { require: () => 1 }); });
vi.mock("../src/features/agents/useCanvasImage.ts", () => ({ useCanvasImage: () => ({ retry: () => undefined, onImageError: () => undefined }) }));

import { classifyStudioCardSelection, resolveStudioStage, slotDisplayLabel } from "../src/features/studio/studioSelectionUndo.ts";
import { CanvasModelSettings } from "../src/features/studio/CanvasModelSettings.tsx";
import { StudioProductMiniCard } from "../src/features/studio/StudioProductMiniCard.tsx";
import { studioModelPresets, studioScenePresets } from "../src/shared/studio/studioPresets.ts";

afterEach(cleanup);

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
