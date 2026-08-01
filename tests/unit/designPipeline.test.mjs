import { describe, expect, it } from "vitest";
import {
  designVersionHistory,
  requireDesignGenerationIdempotencyKey,
  resetAppliedDesignState,
} from "../../server/services/design-pipeline.mjs";

describe("design pipeline persistence", () => {
  it("requires a canonical UUID before a billable design generation can start", () => {
    expect(requireDesignGenerationIdempotencyKey(
      "11111111-1111-4111-8111-111111111111",
    )).toBe("11111111-1111-4111-8111-111111111111");
    expect(() => requireDesignGenerationIdempotencyKey("same-click"))
      .toThrow("生成请求标识无效");
  });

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

  it("unapplies the current version without deleting candidate history", () => {
    const reset = resetAppliedDesignState({
      id: "session-1",
      status: "completed",
      current_stage: "completed",
      completed_at: "2026-07-25T00:00:00.000Z",
      manufacturing_validation: { producible: true },
      final_design: {
        generationId: "generation-1",
        imageUrl: "https://example.com/design.jpg",
        appliedGenerationId: "generation-1",
        appliedAt: "2026-07-25T00:00:00.000Z",
        versions: [
          {
            generationId: "generation-1",
            imageUrl: "https://example.com/design.jpg",
            applicationStatus: "applied",
          },
          {
            generationId: "generation-2",
            imageUrl: "https://example.com/design-2.jpg",
            applicationStatus: "candidate",
          },
        ],
      },
    }, "2026-07-25T01:00:00.000Z");

    expect(reset).toMatchObject({
      id: "session-1",
      status: "active",
      current_stage: "strategy_generation",
      completed_at: null,
      manufacturing_validation: null,
      final_design: {
        appliedGenerationId: null,
        appliedAt: null,
        resetAt: "2026-07-25T01:00:00.000Z",
      },
    });
    expect(reset.final_design.versions).toEqual([
      expect.objectContaining({
        generationId: "generation-1",
        applicationStatus: "candidate",
      }),
      expect.objectContaining({
        generationId: "generation-2",
        applicationStatus: "candidate",
      }),
    ]);
  });
});
