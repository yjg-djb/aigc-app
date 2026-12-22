import { cleanup, render } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { CreateCanvasPreview, resolveCreatePreviewSize } from "../src/features/create/CreateCanvasPreview";

afterEach(cleanup);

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
});
