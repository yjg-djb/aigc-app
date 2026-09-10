import { describe, expect, it } from "vitest";
import { resolveCreatePreviewSize } from "../src/features/create/CreateCanvasPreview";
import { spacing } from "../src/shared/theme/tokens";

describe("creation preview while composing", () => {
  it.each([
    { width: 374, height: 414, available: 500, composer: 112 },
    { width: 359, height: 335, available: 335, composer: 112 },
    { width: 414, height: 464, available: 570, composer: 208 },
    { width: 828, height: 166, available: 190, composer: 122 },
  ])("keeps media proportional and reserves the complete composer: $available", ({ width, height, available, composer }) => {
    const size = resolveCreatePreviewSize(width, height, available, composer, true);
    expect(size.height).toBeGreaterThan(0);
    expect(size.height).toBeLessThan(height);
    expect(size.width / size.height).toBeCloseTo(width / height);
    expect(size.height + composer + spacing.md).toBeLessThanOrEqual(available);
  });

  it("gives new attachments space without enlarging media and restores the full canvas on dismissal", () => {
    const ordinary = resolveCreatePreviewSize(374, 414, 500, 112, true);
    const attached = resolveCreatePreviewSize(374, 414, 500, 208, true);
    expect(attached.height).toBeLessThan(ordinary.height);
    expect(resolveCreatePreviewSize(374, 414, 900, 112, true).height).toBeLessThan(414);
    expect(resolveCreatePreviewSize(374, 414, 200, 208, false)).toEqual({ width: 374, height: 414 });
  });

  it("reserves space for typing when a keyboard leaves no room for media", () => {
    expect(resolveCreatePreviewSize(374, 414, 100, 112, true)).toEqual({ width: 0, height: 0 });
  });
});
