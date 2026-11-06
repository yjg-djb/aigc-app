import { describe, expect, it } from "vitest";
import { captureAgentAppCommand } from "../../server/context/agent-app-task.ts";
import { captureWearableAppCommand } from "../../server/context/wearable-command.ts";

const id = (n: number) => `80000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const body = () => ({ idempotencyKey: id(1), expectedPriceVersion: "display-2026-11", input: {
  mode: "wearable_v1", projectId: id(2), modelId: id(3), scene: "自然光", view: "overall", overallGenerationId: null,
  items: [{ source: "favorite", id: id(4), slot: "top" }, { source: "cart", id: id(5), slot: "hand" }],
} });
describe("wearable app command", () => {
  it("uses a separate versioned parser and immutable idempotency fingerprint", () => {
    const input = body(), command = captureWearableAppCommand(input);
    expect(command.agent).toBe("display"); expect(command.projectId).toBe(id(2));
    expect(command.fingerprint).toMatch(/^[a-f0-9]{64}$/u);
    expect(captureWearableAppCommand(body()).fingerprint).toBe(command.fingerprint);
    expect(captureWearableAppCommand({ ...body(), input: { ...body().input, scene: "棚拍" } }).fingerprint).not.toBe(command.fingerprint);
    expect(() => captureAgentAppCommand("display", input)).toThrow();
  });
  it("never accepts source URLs, prices or unknown fields from the client", () => {
    expect(() => captureWearableAppCommand({ ...body(), price: 0 })).toThrow();
    expect(() => captureWearableAppCommand({ ...body(), input: { ...body().input, url: "https://foreign.invalid" } })).toThrow();
    expect(() => captureWearableAppCommand({ ...body(), expectedPriceVersion: "" })).toThrow();
  });
});
