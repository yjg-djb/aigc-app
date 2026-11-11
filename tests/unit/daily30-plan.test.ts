// @vitest-environment node
import { randomUUID } from "node:crypto";
import { describe, expect, it } from "vitest";
import { captureDaily30Plan, commandKey, digest, isDaily30Refusal, TARGET_DATABASE } from "../../ops/launch-readiness-20261111/daily30.ts";
import { designerOrderLedger, AI_EXPERIENCE_RELEASE_SCHEMA } from "../../server/candidates/designer-order-ledger.ts";

function fixture() {
  const body = { format: "ido-daily30-plan-v1", database: TARGET_DATABASE, schema: AI_EXPERIENCE_RELEASE_SCHEMA,
    ledgerSha256: digest(designerOrderLedger(AI_EXPERIENCE_RELEASE_SCHEMA).map(({ id, checksum }) => ({ id, checksum }))),
    actor: { id: randomUUID(), roles: ["super_admin"], permissions: ["*"] }, operationId: randomUUID(), reason: "Synthetic plan only",
    checkedAt: "2026-11-11T00:00:00.000Z", expectedRevision: 0, current: null, draft: null, scheduled: null,
    nextPolicy: { daily: { total: 30 }, reset: { hour: 0, timezone: "Asia/Shanghai" },
      protection: { concurrent: 1, requestsPerMinute: 6, cooldownSeconds: 0 },
      purchase: { enabled: false, minimumPaidFen: 10000, creation: 0, display: 0, monthlyOrderCap: 1, expiresDays: 30 } } };
  return { ...body, planSha256: digest(body) };
}
const seal = (value: Record<string, unknown>) => { const body = Object.fromEntries(Object.entries(value).filter(([key]) => key !== "planSha256")); return { ...value, planSha256: digest(body) }; };
describe("daily30 strict reviewed plan structure", () => {
  it("brands explicit refusals by type, never by matching code or message text", () => {
    let caught: unknown;
    try { captureDaily30Plan({ ...fixture(), unknown: true }); } catch (error) { caught = error; }
    expect(isDaily30Refusal(caught)).toBe(true);
    expect(isDaily30Refusal(Object.assign(Error("DAILY30_PLAN_INVALID"), { code: "DAILY30_PLAN_INVALID" }))).toBe(false);
    expect(isDaily30Refusal({ code: "DAILY30_PLAN_INVALID" })).toBe(false);
  });
  it("accepts only the fixed database, exact ledger and conservative default policy", () => {
    const p = fixture(); expect(captureDaily30Plan(p)).toEqual(p);
    for (const change of [{ database: "other" }, { schema: "0148_display_payload_erasure_candidate" }, { ledgerSha256: "a".repeat(64) }, { expectedRevision: 2147483646 }, { injected: true }])
      expect(() => captureDaily30Plan(seal({ ...p, ...change }))).toThrow();
  });
  it("rejects a rewritten next policy even when the reviewer hash is recomputed", () => {
    for (const group of ["daily", "reset", "protection", "purchase"] as const) {
      const p = fixture(); const mutations = { daily: { total: 31 }, reset: { hour: 0, timezone: "UTC" },
        protection: { concurrent: 10, requestsPerMinute: 60, cooldownSeconds: 0 }, purchase: { ...p.nextPolicy.purchase, creation: 8 } };
      p.nextPolicy = { ...p.nextPolicy, [group]: mutations[group] };
      expect(() => captureDaily30Plan(seal(p))).toThrow();
    }
  });
  it("rejects stale digest, noncanonical UUID, duplicate permissions and malformed time", () => {
    const p = fixture();
    for (const change of [{ reason: "Different operation reason" }, { operationId: p.operationId.toUpperCase() },
      { actor: { ...p.actor, permissions: ["*", "*"] } }, { checkedAt: "tomorrow" }]) expect(() => captureDaily30Plan({ ...p, ...change })).toThrow();
  });
  it("creates stable separate subordinate UUIDs bound to each operation", () => {
    const id = randomUUID(); expect(commandKey(id, "save_draft")).toBe(commandKey(id, "save_draft"));
    expect(commandKey(id, "save_draft")).not.toBe(commandKey(id, "publish"));
    expect(commandKey(id, "publish")).not.toBe(commandKey(randomUUID(), "publish"));
    expect(commandKey(id, "publish")).toMatch(/^[a-f0-9]{8}-[a-f0-9]{4}-8[a-f0-9]{3}-8[a-f0-9]{3}-[a-f0-9]{12}$/);
  });
});
