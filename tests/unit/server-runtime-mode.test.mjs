import { describe, expect, it } from "vitest";

import {
  isLocalAdapterAllowed,
  isPresentationDemoAllowed,
  requiresCloudDatabase,
  resolveServerRuntimeMode,
} from "../../server/runtime-mode.mjs";

describe("server runtime mode policy", () => {
  it("infers production from NODE_ENV and otherwise defaults to development", () => {
    expect(resolveServerRuntimeMode(undefined, "production")).toBe("production");
    expect(resolveServerRuntimeMode(undefined, "test")).toBe("development");
  });

  it("allows presentation identity only in explicit demo mode", () => {
    expect(isPresentationDemoAllowed("demo")).toBe(true);
    expect(isPresentationDemoAllowed("development")).toBe(false);
    expect(isPresentationDemoAllowed("production")).toBe(false);
  });

  it("keeps local adapters out of staging and production", () => {
    expect(isLocalAdapterAllowed("development")).toBe(true);
    expect(isLocalAdapterAllowed("demo")).toBe(true);
    expect(isLocalAdapterAllowed("staging")).toBe(false);
    expect(isLocalAdapterAllowed("production")).toBe(false);
    expect(requiresCloudDatabase("staging")).toBe(true);
    expect(requiresCloudDatabase("production")).toBe(true);
  });

  it("fails fast for unsupported server modes", () => {
    expect(() => resolveServerRuntimeMode("preview", "development")).toThrow(/APP_RUNTIME_MODE/);
    expect(() => resolveServerRuntimeMode("demo", "production")).toThrow(/NODE_ENV=production/);
    expect(() => resolveServerRuntimeMode("development", "production")).toThrow(/NODE_ENV=production/);
  });
});
