// @vitest-environment node
import { describe, expect, it } from "vitest";
import { agentAppUpgradePlan } from "../../server/candidates/agent-app-upgrade.ts";
import { parseAgentUpgradeArguments, agentUpgradeDatabaseConfiguration } from "../../scripts/agent-app-upgrade.mjs";

describe("Agent upgrade input and public plan", () => {
  it("defaults to an offline plan and binds exact baseline and target", () => {
    expect(parseAgentUpgradeArguments([])).toEqual({ mode: "plan" });
    const plan = agentAppUpgradePlan();
    expect(plan.source).toHaveLength(102); expect(plan.target).toHaveLength(116); expect(plan.additions).toHaveLength(14);
    expect(plan.planSha256).toBe(agentAppUpgradePlan().planSha256);
    expect(plan.source.at(-1)?.id).toBe("0102_ai_private_storage_identity_candidate");
    expect(plan.target.at(-1)?.id).toBe("0116_oss_private_storage_candidate");
  });
  it.each([["--apply"], ["--rehearse"], ["--plan", "--apply"], ["--apply", "--expected-plan", "private-input"]].map(args => ({ args })))("rejects incomplete or ambiguous operation $args", ({ args }) => {
    expect(() => parseAgentUpgradeArguments(args)).toThrow("AGENT_UPGRADE_ARGUMENT_INVALID");
  });
  const environment = { APP_RUNTIME_MODE: "staging", SKIP_LOCAL_ENV_FILE: "true", AI_ENGINE_REAL_USER_TRAFFIC_ALLOWED: "false", AI_ENGINE_ENABLED: "false",
    DATABASE_URL: "postgresql://fixture:synthetic_only@127.0.0.1:5432/ido_mobile_candidate_34bcd68236c945dcaa6c181b1d505867" };
  it.each([{ APP_RUNTIME_MODE: "production" }, { SKIP_LOCAL_ENV_FILE: "false" }, { AI_ENGINE_REAL_USER_TRAFFIC_ALLOWED: "true" }, { AI_ENGINE_ENABLED: "true" }])("rejects unsafe environment %j", changes => {
    expect(() => agentUpgradeDatabaseConfiguration({ ...environment, ...changes })).toThrow("AGENT_UPGRADE_ENVIRONMENT_INVALID");
  });
  it("requires the explicit pinned candidate database with credentials", () => {
    expect(agentUpgradeDatabaseConfiguration(environment).maxConnections).toBe(1);
    for (const value of ["postgresql://fixture:secret@localhost/production", "postgresql://fixture@localhost/ido_mobile_candidate_34bcd68236c945dcaa6c181b1d505867",
      `${environment.DATABASE_URL}?database=other`, `${environment.DATABASE_URL}#fragment`]) {
      expect(() => agentUpgradeDatabaseConfiguration({ ...environment, DATABASE_URL: value })).toThrow("AGENT_UPGRADE_DATABASE_INVALID");
    }
  });
});
