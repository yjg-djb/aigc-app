// @vitest-environment node
import type { TestFetch } from "../fixtures/fetch.ts";
import { afterAll, describe, expect, it, vi } from "vitest";
import { loadAgentAppHostConfiguration } from "../../server/candidates/agent-app-configuration.ts";
import { diagnoseAgentAppResources, loadAgentAppResourceConfiguration } from "../../server/candidates/agent-app-resource-configuration.ts";
import { createAgentAppResourceFactory, diagnoseAgentAppResourceFactory, type AgentAppExternalServices } from "../../server/candidates/agent-app-resources.ts";
import { agentAppResourceFixture } from "../fixtures/agent-app-resources.ts";
import { agentAppHostEnvironment } from "../fixtures/agent-app-host.ts";
import { safetyEnvironment } from "../fixtures/agent-safety-review.ts";
import { ossStorageEnvironment, ossStorageFixture } from "../fixtures/oss-private-storage.ts";
import { ossPrivateStorageIdentity } from "../../server/context/ai-private-storage-identity.ts";
import type { QueryExecutor } from "../../server/core/database.ts";
import { managedCompanyAssetsChecksum } from "../../server/storage/postgres/managed-company-assets-candidate.ts";

const managedAssetStatements = [
  "select to_regnamespace('company_asset_lifecycle') is not null present",
  "select version,checksum from company_asset_lifecycle.schema_version",
] as const;
function managedAssetsDatabaseFixture(database: QueryExecutor, preflights = 1) {
  const query = vi.spyOn(database, "query").mockRejectedValue(Error("unexpected preflight database query"));
  for (let index = 0; index < preflights; index += 1) {
    query.mockResolvedValueOnce({ rows: [{ present: true }], rowCount: 1 });
    query.mockResolvedValueOnce({ rows: [{ version: 1, checksum: managedCompanyAssetsChecksum }], rowCount: 1 });
  }
  return query;
}

const fixture = agentAppResourceFixture("postgresql://synthetic:DO_NOT_LEAK@127.0.0.1:1/unused");
const policy = { provider: "synthetic", model: "synthetic", credits: 1, priceVersion: "synthetic-v1", dispatchTtlSeconds: 300, undeliveredPolicy: "hold_for_review_v1" as const };
const services: AgentAppExternalServices = {
  review: { preflight: vi.fn(async () => {}), review: vi.fn() }, issuer: { preflight: vi.fn(async () => {}), issue: vi.fn() }, models: { preflight: vi.fn(async () => {}), resolve: vi.fn() },
};
const gatewayEnvironment = () => ({ ...fixture.environment, AGENT_APP_MEDIA_MODE: "private-gateway", AGENT_APP_MEDIA_ORIGIN: "https://media.synthetic.invalid", AGENT_APP_MEDIA_TTL_MS: "300000" });
function configuration() {
  const input = loadAgentAppResourceConfiguration(fixture.environment);
  return loadAgentAppHostConfiguration(agentAppHostEnvironment({ creative: { ...policy, scopeHash: input.creative.scopeHash }, display: { ...policy, scopeHash: input.display.scopeHash } }));
}
afterAll(() => fixture.close());
describe("Agent App explicit deployment resources", () => {
  it("rejects ambiguous vehicle flags and refuses vehicle enablement without private materials",()=>{
    expect(()=>createAgentAppResourceFactory({environment:{...fixture.environment,VEHICLE_DISPLAY_ENABLED:"1"},services})).toThrow();
    expect(()=>createAgentAppResourceFactory({environment:{...fixture.environment,VEHICLE_DISPLAY_ENABLED:"true",CREATIVE_MATERIALS_ENABLED:"false"},services})).toThrow();
  });
  it("reports incomplete designer configuration without exposing credentials or making calls",()=>{
    const report=diagnoseAgentAppResourceFactory({environment:{...fixture.environment,AGENT_APP_DESIGNER_ENABLED:"true",AGENT_APP_DESIGNER_API_KEY:"DO_NOT_LEAK"},services});
    expect(report).toEqual({ready:false,issues:[{component:"designer",code:"DESIGNER_CONFIGURATION_REQUIRED"}]});
    expect(JSON.stringify(report)).not.toContain("DO_NOT_LEAK");
  });
  it("selects native OSS explicitly and preserves its destination binding across resource assembly", async () => {
    const oss = ossStorageFixture();
    const environment = { ...Object.fromEntries(Object.entries(fixture.environment).filter(([key]) => !key.startsWith("AGENT_APP_S3_"))), ...ossStorageEnvironment(oss.config) };
    expect(loadAgentAppResourceConfiguration(environment).storage.provider).toBe("aliyun-oss");
    const factory = createAgentAppResourceFactory({ environment, services, transports: { ...fixture.transports, oss: oss.fetcher } });
    await expect(factory(configuration())).rejects.toThrow(); expect(oss.calls).toHaveLength(0);
    const resource = await factory({ ...configuration(), storageIdentity: ossPrivateStorageIdentity(oss.config) });
    const query = managedAssetsDatabaseFixture(resource.database);
    try {
      await resource.preflight(new AbortController().signal);
      expect(query.mock.calls).toEqual(managedAssetStatements.map(statement => [statement]));
      expect(oss.calls.length).toBeGreaterThan(0);
    }
    finally { await resource.close(); }
    for (const change of [{ AGENT_APP_S3_BUCKET: "stale-s3" }, { AGENT_APP_STORAGE_PROVIDER: "oss-compatible" }, { AGENT_APP_OSS_REGION: "cn-beijing" }, { AGENT_APP_OSS_INTERNAL: "yes" }, { AGENT_APP_OSS_SECRET_ACCESS_KEY: "DO_NOT_LEAK" }]) {
      const report = diagnoseAgentAppResources({ ...environment, ...change }); expect(report.ready).toBe(false); expect(JSON.stringify(report)).not.toContain("DO_NOT_LEAK");
    }
  });
  it("requires complete review configuration and refuses an injected adapter overriding the selected provider", () => {
    const environment = { ...fixture.environment, ...safetyEnvironment() }, external = { issuer: services.issuer, models: services.models };
    expect(diagnoseAgentAppResourceFactory({ environment, services: external })).toEqual({ ready: true, issues: [] });
    expect(diagnoseAgentAppResourceFactory({ environment, services }).issues).toEqual([{ component: "review", code: "REVIEW_CONFIGURATION_REQUIRED" }]);
    const report = diagnoseAgentAppResourceFactory({ environment: { ...environment, AGENT_APP_REVIEW_SECRET_KEY: "DO_NOT_LEAK" }, services: external });
    expect(report.issues).toEqual([{ component: "review", code: "REVIEW_CONFIGURATION_REQUIRED" }]); expect(JSON.stringify(report)).not.toContain("DO_NOT_LEAK");
  });
  it("assembles the private media gateway only with explicit configuration and still requires actual review", async () => {
    expect(diagnoseAgentAppResourceFactory({ environment: gatewayEnvironment(), services: { review: services.review } })).toEqual({ ready: true, issues: [] });
    expect(diagnoseAgentAppResourceFactory({ environment: gatewayEnvironment(), services: {} }).issues).toEqual([{ component: "review", code: "SERVICE_ADAPTER_REQUIRED" }]);
    expect(diagnoseAgentAppResourceFactory({ environment: gatewayEnvironment(), services }).ready).toBe(false);
    const resources = await createAgentAppResourceFactory({ environment: gatewayEnvironment(), services: { review: services.review }, transports: fixture.transports })(configuration());
    try { expect(resources.media).toBeDefined(); expect(resources.pruneMediaGrants).toBeTypeOf("function"); }
    finally { await resources.close(); }
  });
  it.each([
    ["AGENT_APP_MEDIA_MODE", "true"], ["AGENT_APP_MEDIA_ORIGIN", "http://media.invalid"], ["AGENT_APP_MEDIA_ORIGIN", "https://user:DO_NOT_LEAK@media.invalid"],
    ["AGENT_APP_MEDIA_ORIGIN", "https://media.invalid/path"], ["AGENT_APP_MEDIA_ORIGIN", "https://media.invalid?secret=DO_NOT_LEAK"],
    ["AGENT_APP_MEDIA_ORIGIN", "https://media.invalid#fragment"], ["AGENT_APP_MEDIA_TTL_MS", "59999"], ["AGENT_APP_MEDIA_TTL_MS", "3600001"],
    ["AGENT_APP_MEDIA_TTL_MS", "6e4"], ["AGENT_APP_MEDIA_TTL_MS", ""],
  ])("refuses invalid gateway %s without falling back to injected placeholder services", (key, value) => {
    const options = { environment: { ...gatewayEnvironment(), [key]: value }, services: { review: services.review } };
    expect(diagnoseAgentAppResourceFactory(options)).toEqual({ ready: false, issues: [{ component: "issuer", code: "MEDIA_CONFIGURATION_REQUIRED" }] });
    expect(JSON.stringify(diagnoseAgentAppResourceFactory(options))).not.toContain("DO_NOT_LEAK");
    expect(() => createAgentAppResourceFactory(options)).toThrow();
  });
  it("reports every missing component without echoing input values or allocating network resources", () => {
    expect(diagnoseAgentAppResourceFactory({ environment: {}, services: {} })).toEqual({ ready: false, issues: [
      ...["database", "identity", "creative", "display", "artifacts", "storage"].map(component => ({ component, code: "CONFIGURATION_REQUIRED" })),
      ...["review", "issuer", "models"].map(component => ({ component, code: "SERVICE_ADAPTER_REQUIRED" })),
    ] });
    expect(diagnoseAgentAppResources(fixture.environment)).toEqual({ ready: true, issues: [] });
    const report = diagnoseAgentAppResources({ ...fixture.environment, DATABASE_URL: "https://synthetic:DO_NOT_LEAK@private.invalid" });
    expect(JSON.stringify(report)).not.toMatch(/DO_NOT_LEAK|private.invalid|postgres/u);
    expect(() => createAgentAppResourceFactory({ environment: fixture.environment, services: {} })).toThrow();
  });
  it.each([
    ["DATABASE_URL", "postgresql://host/db"], ["DATABASE_URL", "mysql://synthetic:secret@host/db"],
    ["AI_ENGINE_REAL_USER_TRAFFIC_ALLOWED", "true"],
    ["OIDC_ISSUER_URL", "http://identity.invalid"], ["OIDC_JWKS_URL", "https://identity.invalid/jwks?secret=value"], ["OIDC_AUDIENCE", "with space"],
    ["AGENT_APP_CREATIVE_BASE_URL", "http://agent.invalid/api/v1"], ["AGENT_APP_DISPLAY_BASE_URL", "https://user:secret@agent.invalid"],
    ["AGENT_APP_CREATIVE_SERVICE_TOKEN", "short"], ["AGENT_APP_DISPLAY_SERVICE_TOKEN", "short"],
    ["AGENT_APP_ARTIFACT_ORIGINS", "[]"], ["AGENT_APP_ARTIFACT_ORIGINS", '["https://assets.example/private"]'],
    ["AGENT_APP_ARTIFACT_RETENTION_MS", "100"], ["AGENT_APP_UPSTREAM_TIMEOUT_MS", "Infinity"],
    ["AGENT_APP_S3_ENDPOINT", "https://bucket.invalid/path"], ["AGENT_APP_S3_EXPECTED_OWNER", "unknown"], ["AGENT_APP_S3_ACCESS_KEY_ID", ""],
    ["AGENT_APP_S3_SECRET_ACCESS_KEY", " "], ["AGENT_APP_S3_TIMEOUT_MS", "-1"],
  ])("rejects invalid %s before constructing the runtime", (name, value) => {
    const environment = { ...fixture.environment, [name]: value };
    expect(diagnoseAgentAppResources(environment).ready).toBe(false);
    expect(() => createAgentAppResourceFactory({ environment, services })).toThrow();
  });
  it("captures independent scopes and credentials once, and rejects host scope/destination changes", async () => {
    const environment = { ...fixture.environment }, fetcher = vi.fn<TestFetch>(async address => String(address).endsWith("/manifest")
      ? Response.json({ contract_version: "1.0.0", release_scope: "pre_integration_only", real_user_traffic_allowed: false,
        creative_submission_lookup: { version: "1.0.0", durable: true, request_digest: "sha256_raw_http_body" } }) : Response.json({}, { status: 404 }));
    const factory = createAgentAppResourceFactory({ environment, services, transports: { agent: fetcher } });
    const config = configuration(); environment.AGENT_APP_CREATIVE_SERVICE_TOKEN = "";
    expect(config.policies.creative.scopeHash).not.toBe(config.policies.display.scopeHash);
    await expect(factory({ ...config, storageIdentity: `s3-v1:${"f".repeat(64)}` })).rejects.toThrow();
    await expect(factory({ ...config, policies: { ...config.policies, creative: { ...config.policies.creative, scopeHash: "a".repeat(64) } } })).rejects.toThrow();
    expect(fetcher).not.toHaveBeenCalled();
    const resource = await factory(config);
    try {
      await resource.creative.preflightSubmission();
      expect(new Headers(fetcher.mock.calls[0]![1]!.headers).get("Authorization")).toBe(`Bearer ${fixture.environment.AGENT_APP_CREATIVE_SERVICE_TOKEN}`);
    } finally { await resource.close(); }
    const normalized = loadAgentAppResourceConfiguration({ ...fixture.environment, AGENT_APP_CREATIVE_BASE_URL: "https://agents.synthetic.invalid/api/v1//" });
    expect(normalized.creative.scopeHash).toBe(config.policies.creative.scopeHash);
  });
  it("performs read-only S3/identity/service preflight, rejecting public storage and invalid signing keys", async () => {
    const open = createAgentAppResourceFactory({ environment: fixture.environment, services, transports: fixture.transports });
    const resource = await open(configuration());
    const query = managedAssetsDatabaseFixture(resource.database, 2);
    try {
      await resource.preflight(new AbortController().signal);
      expect(query.mock.calls).toEqual(managedAssetStatements.map(statement => [statement]));
      expect(fixture.object.calls.length).toBeGreaterThan(0);
      expect(fixture.object.calls.every(call => !["put", "get", "head", "delete"].includes(call.operation))).toBe(true);
      fixture.object.controls.public = true;
      await expect(resource.preflight(new AbortController().signal)).rejects.toMatchObject({ code: "AI_AGENT_APP_HOST_PREFLIGHT_REQUIRED" });
      expect(query.mock.calls).toEqual([...managedAssetStatements, ...managedAssetStatements].map(statement => [statement]));
    } finally { fixture.object.controls.public = false; await resource.close(); }
    const invalidKeys = createAgentAppResourceFactory({ environment: fixture.environment, services, transports: { ...fixture.transports, identity: async () => Response.json({ keys: [{ kid: "unusable", kty: "RSA", n: "invalid", e: "AQAB" }] }) } });
    const bad = await invalidKeys(configuration());
    const badQuery = managedAssetsDatabaseFixture(bad.database);
    try {
      await expect(bad.preflight(new AbortController().signal)).rejects.toThrow();
      expect(badQuery.mock.calls).toEqual(managedAssetStatements.map(statement => [statement]));
    } finally { await bad.close(); }
  });
  it.each([
    { reason: "unavailable database", results: [], statements: managedAssetStatements.slice(0, 1) },
    { reason: "missing namespace probe", results: [{ rows: [], rowCount: 0 }], statements: managedAssetStatements.slice(0, 1) },
    { reason: "missing installed schema version", results: [{ rows: [{ present: true }], rowCount: 1 }, { rows: [], rowCount: 0 }], statements: managedAssetStatements },
    { reason: "incorrect installed schema checksum", results: [{ rows: [{ present: true }], rowCount: 1 }, { rows: [{ version: 1, checksum: "0".repeat(64) }], rowCount: 1 }], statements: managedAssetStatements },
  ])("rejects $reason despite otherwise valid resource preflights", async ({ results, statements }) => {
    const resource = await createAgentAppResourceFactory({ environment: fixture.environment, services, transports: fixture.transports })(configuration());
    const query = managedAssetsDatabaseFixture(resource.database, 0);
    for (const result of results) query.mockResolvedValueOnce(result);
    try {
      await expect(resource.preflight(new AbortController().signal)).rejects.toMatchObject({ code: "AI_AGENT_APP_HOST_PREFLIGHT_REQUIRED" });
      expect(query.mock.calls).toEqual(statements.map(statement => [statement]));
    } finally { await resource.close(); }
  });
  it("does not confuse a public manifest with valid Agent credentials or durable creative lookup", async () => {
    let durable = true, allowed = false;
    const requests: string[] = [];
    const fetcher: typeof fetch = async (address, init) => {
      expect(init?.method ?? "GET").toBe("GET"); requests.push(String(address));
      if (String(address).endsWith("/mobile-contract/manifest")) return Response.json({ contract_version: "1.0.0", release_scope: "pre_integration_only", real_user_traffic_allowed: false,
        creative_submission_lookup: { version: "1.0.0", durable, request_digest: "sha256_raw_http_body" }, presentation_submission_lookup: { version: "1.0.0", durable: true, request_digest: "sha256_raw_http_body" } });
      return Response.json({}, { status: allowed ? 404 : 401 });
    };
    const open = () => createAgentAppResourceFactory({ environment: fixture.environment, services, transports: { ...fixture.transports, agent: fetcher } })(configuration());
    const resource = await open();
    try {
      await expect(resource.creative.preflightSubmission()).rejects.toThrow(); await expect(resource.display.preflightSubmission()).rejects.toThrow();
      allowed = true; await resource.creative.preflightSubmission(); await resource.display.preflightSubmission();
      expect(requests.some(url => url.includes("/production/submissions/"))).toBe(true); expect(requests.some(url => url.includes("/presentations/submissions/"))).toBe(true);
    } finally { await resource.close(); }
    durable = false; const legacy = await open();
    try { await expect(legacy.creative.preflightSubmission()).rejects.toMatchObject({ code: "AI_ENGINE_CAPABILITY_UNAVAILABLE" }); } finally { await legacy.close(); }
  });
});
