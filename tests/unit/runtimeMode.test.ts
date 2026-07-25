import { describe, expect, it } from "vitest";
import { isPresentationDemoMode } from "../../src/app/utils/runtimeMode";

describe("presentation demo runtime boundary", () => {
  it("allows the demo query only on local preview hosts", () => {
    expect(isPresentationDemoMode({ hostname: "localhost", search: "?demo=1" })).toBe(true);
    expect(isPresentationDemoMode({ hostname: "127.0.0.1", search: "?demo=1" })).toBe(true);
    expect(isPresentationDemoMode({ hostname: "app.example.com", search: "?demo=1" })).toBe(false);
    expect(isPresentationDemoMode({ hostname: "localhost", search: "" })).toBe(false);
  });
});
