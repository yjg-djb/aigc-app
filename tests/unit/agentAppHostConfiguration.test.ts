// @vitest-environment node
import { describe, expect, it, vi } from "vitest";
import { loadAgentAppHostConfiguration } from "../../server/candidates/agent-app-configuration.ts";
import { startAgentAppHost } from "../../server/candidates/agent-app-host.ts";
import { agentAppRuntimeMigrations, DESIGNER_APP_SCHEMA, HELD_APP_SCHEMA } from "../../server/candidates/agent-app-migrations.ts";
import { agentAppHostEnvironment } from "../fixtures/agent-app-host.ts";
import { designerOrderHostProfileEnvironment } from "../fixtures/designer-order-host-profile.ts";

const policy = { scopeHash: "a".repeat(64), provider: "synthetic", model: "synthetic", credits: 1, priceVersion: "synthetic-v1", dispatchTtlSeconds: 300, undeliveredPolicy: "hold_for_review_v1" as const };
const environment = () => agentAppHostEnvironment({ creative: policy, display: { ...policy, scopeHash: "b".repeat(64) } });
describe("Agent App host explicit configuration", () => {
  it("keeps fully selected 0138 blocked without the separate worker opt-in",async()=>{
    const openResources=vi.fn();
    await expect(startAgentAppHost({environment:{...environment(),...designerOrderHostProfileEnvironment(),AGENT_APP_WORKER_STALE_MS:"120000"},openResources})).rejects.toMatchObject({code:"AI_AGENT_APP_HOST_CONFIGURATION_INVALID"});
    expect(openResources).not.toHaveBeenCalled();
  });
  it("accepts only an explicit worker opt-in with the complete 0138 profile",()=>{
    const input={...environment(),...designerOrderHostProfileEnvironment(),AGENT_APP_WORKER_STALE_MS:"120000",CANDIDATE_DESIGNER_ORDER_WORKER_ENABLED:"local-acceptance-only"};
    expect(loadAgentAppHostConfiguration(input).managementEnabled).toBe(true);
    for(const value of ["true","false","","local-acceptance-only "]) expect(()=>loadAgentAppHostConfiguration({...input,CANDIDATE_DESIGNER_ORDER_WORKER_ENABLED:value})).toThrow();
    expect(()=>loadAgentAppHostConfiguration({...environment(),CANDIDATE_DESIGNER_ORDER_WORKER_ENABLED:"local-acceptance-only"})).toThrow();
    for(const key of Object.keys(designerOrderHostProfileEnvironment())) {
      const incomplete:Record<string,string>={...input};delete incomplete[key];
      expect(()=>loadAgentAppHostConfiguration(incomplete)).toThrow();
    }
  });
  it("rejects malformed host profile selection before opening resources",async()=>{
    const openResources=vi.fn();
    await expect(startAgentAppHost({environment:{...environment(),CANDIDATE_DESIGNER_ORDER_HOST_PROFILE:"true"},openResources})).rejects.toMatchObject({code:"DESIGNER_ORDER_HOST_PROFILE_INVALID"});
    expect(openResources).not.toHaveBeenCalled();
  });
  it("requires explicit held schema and its try-on baseline",()=>{
    const input={...environment(),AGENT_APP_DESIGNER_ENABLED:"true",AGENT_APP_TRY_ON_ENABLED:"true",AGENT_APP_HELD_ADJUDICATION_ENABLED:"true",APP_SCHEMA_VERSION:HELD_APP_SCHEMA,AGENT_APP_WORKER_STALE_MS:"120000"};
    expect(loadAgentAppHostConfiguration(input).heldAdjudicationEnabled).toBe(true);
    expect(()=>loadAgentAppHostConfiguration({...input,AGENT_APP_HELD_ADJUDICATION_ENABLED:"false"})).toThrow();
    expect(()=>loadAgentAppHostConfiguration({...input,AGENT_APP_TRY_ON_ENABLED:"false"})).toThrow();
  });
  it("requires an explicit matching designer schema and a model-length health window",()=>{
    expect(loadAgentAppHostConfiguration(environment()).designerEnabled).toBe(false);
    expect(()=>loadAgentAppHostConfiguration({...environment(),AGENT_APP_DESIGNER_ENABLED:"true"})).toThrow();
    expect(()=>loadAgentAppHostConfiguration({...environment(),AGENT_APP_DESIGNER_ENABLED:"true",APP_SCHEMA_VERSION:DESIGNER_APP_SCHEMA})).toThrow();
    expect(loadAgentAppHostConfiguration({...environment(),AGENT_APP_DESIGNER_ENABLED:"true",APP_SCHEMA_VERSION:DESIGNER_APP_SCHEMA,AGENT_APP_WORKER_STALE_MS:"120000"}).designerEnabled).toBe(true);
  });
  it("captures both immutable policies without returning unrelated secrets or reading process env", () => {
    const input: Record<string, string> = { ...environment(), DATABASE_URL: "postgresql://synthetic:do-not-copy@private.invalid/db" };
    const result = loadAgentAppHostConfiguration(input);
    input.AGENT_APP_POLICIES = "{}";
    expect(result.policies.creative).toEqual(policy); expect(Object.isFrozen(result)).toBe(true);
    expect(Object.isFrozen(result.policies)).toBe(true); expect(Object.isFrozen(result.policies.creative)).toBe(true);
    expect(JSON.stringify(result)).not.toMatch(/do-not-copy|DATABASE_URL/u);
    expect(agentAppRuntimeMigrations).toHaveLength(116);
    expect(new Set(agentAppRuntimeMigrations.map(row => row.id)).size).toBe(116);
  });
  it.each([
    ["CANDIDATE_AGENT_APP_ENABLED", "true"], ["APP_RUNTIME_MODE", "production"], ["AI_ENGINE_REAL_USER_TRAFFIC_ALLOWED", "true"],
    ["SKIP_LOCAL_ENV_FILE", "false"], ["AI_INLINE_WORKER", "true"], ["AI_ENGINE_ENABLED", "true"], ["PAYMENT_QUERY_INLINE_WORKER", "true"],
    ["APP_SCHEMA_VERSION", "0109_agent_app_termination_candidate"], ["API_HOST", "0.0.0.0"], ["API_HOST", "192.168.1.2"],
    ["API_PORT", "1e3"], ["API_PORT", "65536"], ["API_PORT", " 3000"], ["AGENT_APP_POLL_INTERVAL_MS", "0"],
    ["AGENT_APP_WORKER_STALE_MS", "999"], ["AGENT_APP_POLL_INTERVAL_MS", "60000"], ["API_SHUTDOWN_TIMEOUT_MS", "-1"],
    ["APP_ORIGIN", "*"], ["APP_ORIGIN", "https://synthetic:secret@private.invalid"], ["APP_ORIGIN", "http://127.0.0.1/path"],
    ["AGENT_APP_STORAGE_IDENTITY", "not-a-storage-identity"], ["AGENT_APP_WORKER_ID", "worker\nsecret"],
    ["AGENT_APP_POLICIES", "{"], ["AGENT_APP_POLICIES", "null"], ["AGENT_APP_POLICIES", "{}"],
  ])("rejects %s=%s before allocating any resources", async (name, value) => {
    const openResources = vi.fn();
    await expect(startAgentAppHost({ environment: { ...environment(), [name]: value }, openResources })).rejects.toMatchObject({ code: "AI_AGENT_APP_HOST_CONFIGURATION_INVALID" });
    expect(openResources).not.toHaveBeenCalled();
  });
  it("requires every explicit value and rejects incomplete/invalid lane pricing", () => {
    for (const name of Object.keys(environment())) {
      const input = environment(); delete input[name]; expect(() => loadAgentAppHostConfiguration(input)).toThrow();
    }
    expect(() => loadAgentAppHostConfiguration({ ...environment(), AGENT_APP_POLICIES: JSON.stringify({ creative: policy }) })).toThrow();
    expect(() => loadAgentAppHostConfiguration({ ...environment(), AGENT_APP_POLICIES: JSON.stringify({ creative: policy, display: { ...policy, undeliveredPolicy: "release_everything" } }) })).toThrow();
  });
  it("does not echo connection credentials when resource allocation fails before the listener exists", async () => {
    const logger = { info: vi.fn(), warn: vi.fn(), error: vi.fn() };
    const pending = startAgentAppHost({ environment: environment(), logger, async openResources() { throw Error("postgresql://synthetic:DO_NOT_LEAK@private.invalid/db"); } });
    await expect(pending).rejects.toMatchObject({ code: "AI_AGENT_APP_HOST_RESOURCES_REQUIRED" });
    await expect(pending).rejects.not.toThrow("DO_NOT_LEAK"); expect(JSON.stringify(logger.error.mock.calls)).not.toContain("DO_NOT_LEAK");
  });
});
