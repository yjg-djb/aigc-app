import { readFileSync } from "node:fs";
import { resolve } from "node:path";

import { describe, expect, it } from "vitest";

function readProjectFile(relativePath) {
  return readFileSync(resolve(process.cwd(), relativePath), "utf8");
}

describe("frontend API service boundaries", () => {
  it("keeps api.ts as a small backwards-compatible public barrel", () => {
    const source = readProjectFile("src/app/services/api.ts");

    expect(source.trim().split(/\r?\n/).length).toBeLessThanOrEqual(20);
    expect(source).toContain('export * from "./api/types"');
    expect(source).toContain('from "./api/client"');
    expect(source).toContain('export * from "./api/ai"');
    expect(source).toContain('export * from "./api/catalog"');
    expect(source).toContain('export * from "./api/commerce"');
    expect(source).toContain('export * from "./api/creations"');
    expect(source).toContain('export * from "./api/platformAdmin"');
    expect(source).toContain('export * from "./api/policyGovernance"');
    expect(source).not.toMatch(/fetch\s*\(|["'`]\/api\//);
  });

  it("keeps transport and session recovery inside the shared client", () => {
    const source = readProjectFile("src/app/services/api/client.ts");

    expect(source).toMatch(/fetch\s*\(/);
    expect(source).toContain("setApiAccessTokenProvider");
    expect(source).toContain("setApiSessionRecoveryProvider");
    expect(source).toContain("notifyApiAuthRequired");
  });

  it.each([
    ["ai.ts", "/api/ai/"],
    ["catalog.ts", "/api/products"],
    ["commerce.ts", "/api/orders"],
    ["creations.ts", "/api/creations"],
  ])("keeps %s endpoints in its domain module", (fileName, endpoint) => {
    expect(readProjectFile(`src/app/services/api/${fileName}`)).toContain(endpoint);
  });
});
