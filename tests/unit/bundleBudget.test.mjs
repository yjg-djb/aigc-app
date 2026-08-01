import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

import {
  collectDynamicManifestEntries,
  collectInitialAssets,
  evaluateBundleBudget,
} from "../../scripts/verify-bundle-budget.mjs";

describe("bundle budget", () => {
  it("collects only the entry and its static dependency graph", () => {
    const manifest = {
      "src/main.tsx": {
        file: "assets/index.js",
        isEntry: true,
        isDynamicEntry: true,
        imports: ["_vendor"],
        dynamicImports: ["src/LazyPage.tsx"],
        css: ["assets/index.css"],
      },
      _vendor: { file: "assets/vendor.js" },
      "src/LazyPage.tsx": {
        file: "assets/LazyPage.js",
        isDynamicEntry: true,
      },
    };
    expect(collectInitialAssets(manifest)).toEqual({
      js: ["assets/index.js", "assets/vendor.js"],
      css: ["assets/index.css"],
    });
    expect(collectDynamicManifestEntries(manifest).map(chunk => chunk.file)).toEqual([
      "assets/LazyPage.js",
    ]);
  });

  it("reports entry, initial, css, and dynamic-page regressions", () => {
    const budget = {
      entryJsRaw: 100,
      entryJsGzip: 50,
      initialJsRaw: 200,
      initialJsGzip: 100,
      initialCssRaw: 80,
      initialCssGzip: 40,
      dynamicEntryRaw: 90,
      dynamicEntryGzip: 45,
    };
    const violations = evaluateBundleBudget({
      entryJs: { raw: 101, gzip: 51 },
      initialJs: { raw: 201, gzip: 101 },
      initialCss: { raw: 81, gzip: 41 },
      dynamicEntries: [{ file: "assets/CreatePage.js", raw: 91, gzip: 46 }],
    }, budget);
    expect(violations).toHaveLength(8);
    expect(violations.join("\n")).toContain("CreatePage.js");
  });

  it("runs the budget verifier after every production build", () => {
    const packageJson = JSON.parse(readFileSync(resolve(process.cwd(), "package.json"), "utf8"));
    expect(packageJson.scripts.build).toContain("verify-bundle-budget.mjs");
    expect(packageJson.scripts["verify:bundle-budget"]).toBe("node scripts/verify-bundle-budget.mjs");
  });
});
