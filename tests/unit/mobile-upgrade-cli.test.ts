import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { closeRehearsalDatabases, parseUpgradeArguments, rehearsalFailure, requireFrozenUpgradePlan } from "../../scripts/verify-mobile-upgrade-rehearsal.ts";

describe("local synthetic upgrade CLI (no processes or DB)", () => {
  it("drains every owned pool close before returning success", async () => {
    const closed: number[] = [];
    await closeRehearsalDatabases([0, 1, 2].map(index => ({ close: async () => { await Promise.resolve(); closed.push(index); } })));
    expect(closed).toEqual([0, 1, 2]);
  });
  it("still drains other closes and emits an explicit redacted failure when one rejects", async () => {
    let otherClosed = false;
    await expect(closeRehearsalDatabases([{ close: async () => { throw new Error("private-pool-credentials"); } },
      { close: async () => { await Promise.resolve(); otherClosed = true; } }])).rejects.toThrow("REHEARSAL_DATABASE_CLOSE_FAILED");
    expect(otherClosed).toBe(true);
    expect(rehearsalFailure(new Error("REHEARSAL_DATABASE_CLOSE_FAILED")).code).toBe("REHEARSAL_DATABASE_CLOSE_FAILED");
  });
  it("allows only a read-only plan or the complete local run", () => {
    expect(parseUpgradeArguments(["--plan"])).toBe("plan"); expect(parseUpgradeArguments(["--run"])).toBe("run");
    for (const args of [[], ["--run", "--url", "postgresql://remote"], ["--run", "--skip-tests"],
      ["--plan", "--run"], ["--restore", "foreign"]]) expect(() => parseUpgradeArguments(args)).toThrow("REHEARSAL_ARGUMENTS_INVALID");
  });
  it("binds the frozen historical plan without treating its closed permissions as remote authority", () => {
    const plan = JSON.parse(readFileSync("config/mobile-integration-rehearsal-plan.json", "utf8"));
    expect(() => requireFrozenUpgradePlan(plan)).not.toThrow();
    for (const changed of [{ ...plan, target: { ...plan.target, migrationCount: 92 } },
      { ...plan, constraints: { ...plan.constraints, remoteAccessAllowed: true } },
      { ...plan, target: { ...plan.target, manifestSha256: "a".repeat(64) } }]) {
      expect(() => requireFrozenUpgradePlan(changed)).toThrow("REHEARSAL_PLAN_DRIFT");
    }
  });
  it("retains only closed scenario codes or SQLSTATE, never raw errors", () => {
    expect(rehearsalFailure(new Error("REHEARSAL_FRESH_SCHEMA_MISMATCH"))).toEqual({ code: "REHEARSAL_FRESH_SCHEMA_MISMATCH", sqlState: null });
    expect(rehearsalFailure({ message: "private query data", code: "23502", detail: "password" }))
      .toEqual({ code: "REHEARSAL_SCENARIO_FAILED", sqlState: "23502" });
    expect(rehearsalFailure({ code: "postgresql://private", message: "private" })).toEqual({ code: "REHEARSAL_SCENARIO_FAILED", sqlState: null });
    expect(rehearsalFailure(null).code).toBe("REHEARSAL_SCENARIO_FAILED");
  });
});
