// @vitest-environment node
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

// 2026-10-19: the embroidery pixel work froze the AI engine, the AI worker pass failed, App API
// readiness turned 503 and the host supervisor stopped the whole stack (login, consoles, orders).
// The AI worker stays reported in readiness details but never decides the API's readiness.
describe("App API readiness and the AI worker", () => {
  const source = readFileSync(resolve(process.cwd(), "server/bootstrap.mjs"), "utf8");
  const readiness = source.slice(source.indexOf("readiness: async () => {"), source.indexOf("details: {", source.indexOf("readiness: async () => {")));

  it("does not gate ok or status on the AI worker", () => {
    expect(readiness).toContain("const agentReadiness =");
    const ok = readiness.slice(readiness.indexOf("const ok ="), readiness.indexOf(";", readiness.indexOf("const ok =")));
    expect(ok).toContain("orderReadiness");
    expect(ok).not.toContain("agentReadiness");
    expect(readiness).not.toContain("agent_app_unavailable");
  });

  it("still reports the AI worker in the readiness details", () => {
    expect(source).toContain("...(agentReadiness ? { agentApp: { ...agentApp.snapshot(), ...agentReadiness } } : {})");
  });
});
