import { describe, expect, it } from "vitest";

import {
  buildAccountStorageKey,
  buildEnvironmentStorageKey,
  isPresentationDemoRequest,
  requiresCloudConfiguration,
  resolveRuntimeMode,
} from "../../src/app/runtime/runtimeMode";

describe("runtime mode policy", () => {
  it("infers secure defaults for production and development", () => {
    expect(resolveRuntimeMode(undefined, "production", true)).toBe("production");
    expect(resolveRuntimeMode(undefined, "development", false)).toBe("development");
    expect(resolveRuntimeMode(undefined, "staging", true)).toBe("staging");
  });

  it("rejects invalid modes and local-only modes in a production build", () => {
    expect(() => resolveRuntimeMode("preview", "development", false)).toThrow(/VITE_APP_RUNTIME_MODE/);
    expect(() => resolveRuntimeMode("demo", "production", true)).toThrow(/必须使用 production/);
    expect(() => resolveRuntimeMode("development", "production", true)).toThrow(/必须使用 production/);
  });

  it("requires both explicit demo mode and the demo query parameter", () => {
    expect(isPresentationDemoRequest("production", "?demo=1")).toBe(false);
    expect(isPresentationDemoRequest("development", "?demo=1")).toBe(false);
    expect(isPresentationDemoRequest("demo", "")).toBe(false);
    expect(isPresentationDemoRequest("demo", "?demo=1")).toBe(true);
  });

  it("requires cloud configuration outside local-only modes", () => {
    expect(requiresCloudConfiguration("production")).toBe(true);
    expect(requiresCloudConfiguration("staging")).toBe(true);
    expect(requiresCloudConfiguration("development")).toBe(false);
    expect(requiresCloudConfiguration("demo")).toBe(false);
  });

  it("partitions local business data by environment, user and domain", () => {
    expect(buildAccountStorageKey("staging", "user-a", "creation-draft"))
      .toBe("atelier:staging:user:user-a:creation-draft");
    expect(buildAccountStorageKey("production", "user/b", "creation-draft"))
      .toBe("atelier:production:user:user%2Fb:creation-draft");
    expect(() => buildAccountStorageKey("production", "", "creation-draft")).toThrow(/用户 ID/);
    expect(buildEnvironmentStorageKey("staging", "catalog-cache"))
      .toBe("atelier:staging:catalog-cache");
  });
});
