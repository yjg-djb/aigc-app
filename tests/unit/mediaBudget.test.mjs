import { describe, expect, it } from "vitest";

import {
  DEFAULT_MEDIA_BUDGET,
  evaluateMediaBudget,
} from "../../scripts/verify-media-budget.mjs";

const KIB = 1024;
const MIB = 1024 * KIB;

describe("media budget", () => {
  it("accepts optimized posters and bounded public media", () => {
    const report = evaluateMediaBudget([
      { relativePath: "share-videos/posters/one.webp", bytes: 100 * KIB },
      { relativePath: "share-videos/posters/two.webp", bytes: 120 * KIB },
      { relativePath: "share-videos/one.mp4", bytes: 4 * MIB },
      { relativePath: "products/one.webp", bytes: 800 * KIB },
    ]);

    expect(report.violations).toEqual([]);
  });

  it("rejects legacy posters and every media budget regression", () => {
    const report = evaluateMediaBudget([
      { relativePath: "share-videos/posters/legacy.png", bytes: 100 * KIB },
      { relativePath: "try-on/products/legacy.png", bytes: 100 * KIB },
      { relativePath: "share-videos/posters/one.webp", bytes: DEFAULT_MEDIA_BUDGET.homePosterTotalBytes + 1 },
      { relativePath: "share-videos/large.mp4", bytes: DEFAULT_MEDIA_BUDGET.shareVideoBytes + 1 },
      { relativePath: "products/large.png", bytes: DEFAULT_MEDIA_BUDGET.publicRasterBytes + 1 },
      { relativePath: "archive.bin", bytes: DEFAULT_MEDIA_BUDGET.publicTotalBytes },
    ]);

    expect(report.violations).toHaveLength(7);
  });
});
