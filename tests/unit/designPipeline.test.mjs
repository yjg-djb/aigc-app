import { describe, expect, it } from "vitest";
import { designVersionHistory } from "../../server/services/design-pipeline.mjs";

describe("design pipeline persistence", () => {
  it("upgrades a legacy final design into a resumable version history", () => {
    const versions = designVersionHistory({
      generationId: "generation-1",
      imageUrl: "https://example.com/design.jpg",
      mode: "live",
      strategyId: "direction-1",
      strategyTitle: "方向一",
      appliedGenerationId: "generation-1",
    });

    expect(versions).toEqual([
      expect.objectContaining({
        generationId: "generation-1",
        applicationStatus: "applied",
      }),
    ]);
  });

  it("keeps an existing version history without duplicating the legacy top level", () => {
    const version = {
      generationId: "generation-2",
      imageUrl: "https://example.com/design-2.jpg",
      applicationStatus: "candidate",
    };

    expect(designVersionHistory({
      ...version,
      versions: [version],
    })).toEqual([version]);
  });
});
