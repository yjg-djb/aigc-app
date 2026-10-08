import { cleanup, fireEvent, render } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
vi.hoisted(() => { Object.assign(globalThis, { require: () => 1 }); });
vi.mock("../src/features/agents/useCanvasImage.ts", () => ({ useCanvasImage: () => ({ retry: vi.fn(), onImageError: vi.fn() }) }));
import { CanvasModelSettings } from "../src/features/studio/CanvasModelSettings.tsx";
import { studioModelPresets, studioScenePresets } from "../src/shared/studio/studioPresets.ts";
const models = studioModelPresets.map(model => ({ id: model.id, title: model.title, contentPath: `/api/ai/system-models/${model.id}/content` }));
afterEach(cleanup);
it("offers only server-listed models and filters by gender without a generation call", () => {
  const choose = vi.fn(), scene = vi.fn();
  const view = render(<CanvasModelSettings models={models} modelId={models[0]!.id} onSelectModel={choose} scene={studioScenePresets[0].prompt} onScene={scene} disabled={false} />);
  fireEvent.click(view.getByText("男模特")); expect(view.queryByRole("button", { name: models[0]!.title })).toBeNull();
  fireEvent.click(view.getByRole("button", { name: models[2]!.title })); expect(choose).toHaveBeenCalledWith(models[2]!.id);
  fireEvent.click(view.getByText("自然花园")); expect(scene).toHaveBeenCalledWith(studioScenePresets[2].prompt);
  expect(view.queryByText(/本次生成/)).toBeNull();
  view.rerender(<CanvasModelSettings models={[]} modelId={null} onSelectModel={choose} scene="" onScene={scene} disabled={false} />);
  expect(view.queryByRole("button", { name: models[2]!.title })).toBeNull(); expect(view.getByText("暂无可用模特")).toBeDefined();
});
it("blocks person and scene selection while a generation is locked", () => {
  const choose = vi.fn(), scene = vi.fn();
  const view = render(<CanvasModelSettings models={models} modelId={models[0]!.id} onSelectModel={choose} scene={studioScenePresets[0].prompt} onScene={scene} disabled />);
  fireEvent.click(view.getByRole("button", { name: models[2]!.title })); fireEvent.click(view.getByText("城市街道"));
  expect(choose).not.toHaveBeenCalled(); expect(scene).not.toHaveBeenCalled();
});
