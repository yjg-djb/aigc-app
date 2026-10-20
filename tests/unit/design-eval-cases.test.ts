// @vitest-environment node
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { DESIGN_STYLES } from "../../server/context/design-styles.ts";

const file = JSON.parse(readFileSync(new URL("../../scripts/design-eval/cases.json", import.meta.url), "utf8")) as {
  format: string; cases: { id: string; stage: number; category: string; productType: string; process: string; position: string; request: string }[];
};

describe("design evaluation cases", () => {
  it("are well formed: unique ids, a known stage, the user's own words only", () => {
    expect(file.format).toBe("ido-design-eval-cases-v1");
    expect(new Set(file.cases.map(item => item.id)).size).toBe(file.cases.length);
    for (const item of file.cases) {
      expect(Object.keys(item).sort()).toEqual(["category", "id", "position", "process", "productType", "request", "stage"]);
      expect([1, 2, 5]).toContain(item.stage);
      expect(item.request.length).toBeGreaterThan(1);
      expect(item.request.length).toBeLessThanOrEqual(60);
    }
  });

  it("can be made today for every stage-1 case: some library style uses its process", () => {
    const stageOne = file.cases.filter(item => item.stage === 1);
    expect(stageOne.length).toBeGreaterThanOrEqual(20);
    for (const item of stageOne) expect(DESIGN_STYLES.some(style => style.processes.includes(item.process)), item.id).toBe(true);
  });
});
