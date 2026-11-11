// @vitest-environment node
import { createHash } from "node:crypto";
import { chmodSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { aiPublicRequirements, assertAgentServiceAdmission, assertAiServiceAdmissionCurrent, assertManagedPublicAiHost, assertAiServiceRuntimePair, loadAiServiceAdmission, verifyAiPublicReadiness } from "../../server/candidates/ai-service-admission.ts";
import { createAiEngineStagingAdapter } from "../../server/integrations/ai-engine-staging-adapter.ts";
import { createDisplayAgentStagingAdapter } from "../../server/integrations/display-agent-staging-adapter.ts";
import { startAppApi } from "../../server/api/app-api.mjs";
import { displayTransport, displayWire } from "../fixtures/display-agent-submission.ts";
import type { TestFetch } from "../fixtures/fetch.ts";
import { loadAgentAppHostConfiguration } from "../../server/candidates/agent-app-configuration.ts";

const hash = (data: Uint8Array) => createHash("sha256").update(data).digest("hex");
const evidence = Buffer.from("SYNTHETIC TEST ONLY: not a registration or public approval");
const now = Math.floor(Date.now() / 1000) * 1000;
function fixture() {
  const environment = { APP_RELEASE_SHA: "a".repeat(40), APP_SCHEMA_VERSION: "0148_display_payload_erasure_candidate", APP_ORIGIN: "https://app.example.test",
    AGENT_APP_DESIGNER_MODEL: "synthetic-text-v1", AGENT_APP_POLICIES: JSON.stringify({ creative: { provider: "direct-ark", model: "synthetic-image-v1" }, display: { provider: "direct-ark", model: "synthetic-image-v1" } }),
    AI_ENGINE_ENABLED: "false", AI_ENGINE_REAL_USER_TRAFFIC_ALLOWED: "false", CANDIDATE_AGENT_APP_ENABLED: "local-acceptance-only", CANDIDATE_AGENT_APP_API_ENABLED: "local-acceptance-only",
    AGENT_APP_REVIEW_MODE: "aliyun-green", AI_OPERATIONS_ENABLED: "true", AGENT_APP_OUTPUT_REVIEW_RESOLUTION_ENABLED: "true" };
  const document = { format: "ido-public-ai-readiness-v1", releaseSha: environment.APP_RELEASE_SHA, schemaVersion: environment.APP_SCHEMA_VERSION, appOrigin: environment.APP_ORIGIN,
    approvedAt: new Date(now - 1000).toISOString(), expiresAt: new Date(now + 86400000).toISOString(),
    models: { provider: "direct-ark", image: "synthetic-image-v1", vision: "synthetic-vision-v1", text: "synthetic-text-v1" },
    requirements: Object.fromEntries(aiPublicRequirements.map(key => [key, { status: "verified", reference: "synthetic-only", file: `${key.toLowerCase()}.txt`, sha256: hash(evidence) }])) };
  const bytes = Buffer.from(JSON.stringify(document));
  return { environment, document, bytes, admission: verifyAiPublicReadiness(bytes, hash(bytes), environment, () => evidence, now) };
}
const paths: string[] = [];
afterEach(() => { vi.restoreAllMocks(); for (const path of paths.splice(0)) rmSync(path, { force: true, recursive: true }); });
function installed() {
  const f = fixture(), path = mkdtempSync(join(tmpdir(), "ido-public-admission-test-")); paths.push(path); mkdirSync(join(path, "evidence"));
  for (const item of Object.values(f.document.requirements)) { const file = join(path, "evidence", item.file); writeFileSync(file, evidence); chmodSync(file, 0o444); }
  const file = join(path, "readiness.json"); writeFileSync(file, f.bytes); chmodSync(file, 0o444);
  return { ...f, path, environment: { ...f.environment, AI_SERVICE_MODE: "public", AI_SERVICE_READINESS_PATH: file, AI_SERVICE_READINESS_SHA256: hash(f.bytes) } };
}
function manifest(admission = fixture().admission) {
  return { contract_version: "1.0.0", release_scope: "pre_integration_only", real_user_traffic_allowed: true,
    managed_service_admission: { mode: "public", readiness_sha256: admission.readinessSha256, release_sha: admission.releaseSha, expires_at: admission.expiresAt, models: admission.models },
    creative_submission_lookup: { version: "1.0.0", durable: true, request_digest: "sha256_raw_http_body" }, presentation_submission_lookup: { version: "1.0.0", durable: true, request_digest: "sha256_raw_http_body" } };
}
const engineEnv = { AI_ENGINE_ENABLED: "true", AI_ENGINE_REAL_USER_TRAFFIC_ALLOWED: "false", AI_ENGINE_BASE_URL: "https://agent.example.test/api/v1", AI_ENGINE_API_TOKEN: "synthetic-only-service-token".repeat(2) };

describe("managed public AI admission", () => {
  it("keeps unchanged internal tests and rejects contradictory or incomplete public settings before opening resources", () => {
    expect(loadAiServiceAdmission({})).toEqual({ mode: "internal-test" });
    expect(loadAiServiceAdmission({ AI_SERVICE_MODE: "internal-test" })).toEqual({ mode: "internal-test" });
    for (const input of [{ AI_SERVICE_MODE: "true" }, { AI_SERVICE_READINESS_SHA256: "a".repeat(64) }, { AI_SERVICE_MODE: "public" }]) expect(() => loadAiServiceAdmission(input)).toThrow();
    const f = fixture(); expect(() => loadAgentAppHostConfiguration({ ...f.environment, AI_SERVICE_MODE: "public" })).toThrowError(expect.objectContaining({ code: "AI_PUBLIC_READINESS_REQUIRED" }));
  });
  it.each(aiPublicRequirements)("requires actual verified %s evidence, with matching bytes", name => {
    const f = fixture();
    for (const status of ["pending", "not-submitted", "approved"]) {
      f.document.requirements[name]!.status = status; const bytes = Buffer.from(JSON.stringify(f.document));
      expect(() => verifyAiPublicReadiness(bytes, hash(bytes), f.environment, () => evidence, now)).toThrowError(expect.objectContaining({ code: "AI_PUBLIC_EVIDENCE_REQUIRED" }));
    }
    expect(() => verifyAiPublicReadiness(f.bytes, hash(f.bytes), f.environment, () => Buffer.from("changed"), now)).toThrowError(expect.objectContaining({ code: "AI_PUBLIC_EVIDENCE_DIGEST_MISMATCH" }));
  });
  it("binds release, schema, origin, models and validity without leaking configuration values", () => {
    const f = fixture();
    for (const key of ["APP_RELEASE_SHA", "APP_SCHEMA_VERSION", "APP_ORIGIN", "AGENT_APP_DESIGNER_MODEL", "AGENT_APP_POLICIES"]) {
      try { verifyAiPublicReadiness(f.bytes, hash(f.bytes), { ...f.environment, [key]: "DO_NOT_LEAK" }, () => evidence, now); throw Error("expected rejection"); }
      catch (error) { expect(String(error)).not.toContain("DO_NOT_LEAK"); expect(error).toMatchObject({ code: expect.stringMatching(/^AI_PUBLIC_/) }); }
    }
    expect(() => verifyAiPublicReadiness(f.bytes, "b".repeat(64), f.environment, () => evidence, now)).toThrowError(expect.objectContaining({ code: "AI_PUBLIC_READINESS_DIGEST_MISMATCH" }));
    expect(() => assertAiServiceAdmissionCurrent(f.admission, now + 86400000)).toThrowError(expect.objectContaining({ code: "AI_PUBLIC_READINESS_EXPIRED" }));
    f.document.requirements.serviceRegistration!.file = "../outside";
    const bytes = Buffer.from(JSON.stringify(f.document)); const reader = vi.fn();
    expect(() => verifyAiPublicReadiness(bytes, hash(bytes), f.environment, reader, now)).toThrow(); expect(reader).not.toHaveBeenCalled();
  });
  it("loads immutable installed files and refuses missing evidence or byte changes", () => {
    const f = installed(); expect(loadAiServiceAdmission(f.environment)).toEqual(f.admission);
    const file = join(f.path, "evidence", f.document.requirements.complaints!.file); chmodSync(file, 0o644); writeFileSync(file, "changed"); chmodSync(file, 0o444);
    expect(() => loadAiServiceAdmission(f.environment)).toThrowError(expect.objectContaining({ code: "AI_PUBLIC_EVIDENCE_DIGEST_MISMATCH" }));
  });
  it("starts a verified managed public API with the legacy engine still disabled; boolean flipping never grants access", async () => {
    const f = installed(), startServer = vi.fn(async () => ({ started: true })), createAdapter = vi.fn();
    await expect(startAppApi({ environment: f.environment, createAdapter, loadRuntime: async () => ({ startServer }) })).resolves.toEqual({ started: true });
    expect(createAdapter).not.toHaveBeenCalled(); expect(startServer).toHaveBeenCalledOnce();
    for (const key of ["AI_ENGINE_ENABLED", "AI_ENGINE_REAL_USER_TRAFFIC_ALLOWED"]) await expect(startAppApi({ environment: { ...f.environment, [key]: "true" }, loadRuntime: vi.fn() })).rejects.toMatchObject({ code: "AI_PUBLIC_MANAGED_CONFIGURATION_REQUIRED" });
  });
  it("requires the exact matching public engine manifest in both lanes without changing historical submission scopes", async () => {
    const { admission } = fixture(), fetcher = vi.fn<TestFetch>(async () => Response.json(manifest(admission)));
    const creative = createAiEngineStagingAdapter(engineEnv, fetcher, admission), display = createDisplayAgentStagingAdapter(engineEnv, fetcher, admission);
    expect(creative.submissionScope).toBe(createAiEngineStagingAdapter(engineEnv, fetcher).submissionScope);
    expect(display.submissionScope).toBe(createDisplayAgentStagingAdapter(engineEnv, fetcher).submissionScope);
    await expect(creative.contract()).resolves.toMatchObject({ realUserTrafficAllowed: true }); await display.preflightSubmission();
    for (const field of ["readiness_sha256", "release_sha", "expires_at"]) {
      const wrong = manifest(admission); (wrong.managed_service_admission as Record<string, unknown>)[field] = "changed";
      expect(() => assertAgentServiceAdmission(wrong, admission)).toThrow();
    }
    const wrong = manifest(admission); wrong.managed_service_admission.models = { ...admission.models, image: "another-version" };
    expect(() => assertAgentServiceAdmission(wrong, admission)).toThrow();
    const legacy = { contract_version: "1.0.0", release_scope: "pre_integration_only", real_user_traffic_allowed: false, presentation_submission_lookup: manifest().presentation_submission_lookup };
    for (const adapter of [createAiEngineStagingAdapter(engineEnv, async () => Response.json(legacy), admission), createDisplayAgentStagingAdapter(engineEnv, async () => Response.json(legacy), admission)]) await expect(adapter.preflightSubmission()).rejects.toThrow();
  });
  it("binds each public POST and rechecks after an engine restart; internal callers send no public header", async () => {
    const { admission } = fixture(); let current = manifest(admission); let received = "";
    const fetcher = vi.fn<TestFetch>(async (url, init) => {
      if (String(url).endsWith("manifest")) return Response.json(current);
      received = new Headers(init?.headers).get("X-IDO-AI-Readiness-SHA256") ?? "";
      return Response.json({ task_id: "d1000000-0000-4000-8000-000000000001", status: "queued" });
    });
    const adapter = createAiEngineStagingAdapter(engineEnv, fetcher, admission);
    const input = { project_id: "b1000000-0000-4000-8000-000000000001", idempotency_key: "c1000000-0000-4000-8000-000000000001", creative: { text: "synthetic" } };
    await adapter.contract(); await adapter.createTask("a1000000-0000-4000-8000-000000000001", input); expect(received).toBe(admission.readinessSha256);
    current = { ...current, managed_service_admission: { ...current.managed_service_admission, readiness_sha256: "b".repeat(64) } };
    const posts = fetcher.mock.calls.filter(([, init]) => init?.method === "POST").length;
    await expect(adapter.createTask("a1000000-0000-4000-8000-000000000001", input)).rejects.toThrow();
    expect(fetcher.mock.calls.filter(([, init]) => init?.method === "POST")).toHaveLength(posts);
    const internalFetch = vi.fn<TestFetch>(async (url, init) => String(url).endsWith("manifest")
      ? Response.json({ contract_version: "1.0.0", release_scope: "pre_integration_only", real_user_traffic_allowed: false })
      : (expect(new Headers(init?.headers).has("X-IDO-AI-Readiness-SHA256")).toBe(false), Response.json({ task_id: "d1000000-0000-4000-8000-000000000001", status: "queued" })));
    await createAiEngineStagingAdapter(engineEnv, internalFetch).createTask("a1000000-0000-4000-8000-000000000001", input);
  });
  it("keeps historical task lookup, reconciliation and completed display results readable after public admission expires", async () => {
    const { admission } = fixture(); const expired = { ...admission, expiresAt: new Date(now - 1000).toISOString() };
    const expiredManifest = { ...manifest(expired), real_user_traffic_allowed: false };
    const creativeFetch = vi.fn<TestFetch>(async url => String(url).endsWith("manifest") ? Response.json(expiredManifest)
      : String(url).includes("/submissions/") ? new Response(null, { status: 404 })
      : Response.json({ task_id: "d1000000-0000-4000-8000-000000000001", status: "completed" }));
    const creative = createAiEngineStagingAdapter(engineEnv, creativeFetch, expired);
    await expect(creative.task("d1000000-0000-4000-8000-000000000001")).resolves.toMatchObject({ status: "completed" });
    await expect(creative.findSubmission("a1000000-0000-4000-8000-000000000001", "b1000000-0000-4000-8000-000000000001", "c1000000-0000-4000-8000-000000000001")).resolves.toBeNull();
    await expect(creative.preflightSubmission()).rejects.toMatchObject({ code: "AI_PUBLIC_READINESS_EXPIRED" });
    const h = displayTransport(); const original = { ...displayWire().submission, scopeHash: h.agent.submissionScope! }; await h.agent.createTask(original);
    const display = createDisplayAgentStagingAdapter(h.environment, async (url, init) => {
      if (String(url).endsWith("manifest")) return Response.json(expiredManifest);
      const response = await h.fetcher(url, init); const body = await response.json() as { task: Record<string, unknown> };
      body.task.updated_at = new Date().toISOString(); return Response.json(body);
    }, expired);
    await expect(display.findSubmission(original)).resolves.toMatchObject({ taskId: h.taskId });
    await expect(display.completedResult({ ...original, state: "bound", taskId: h.taskId }, new AbortController().signal)).resolves.toMatchObject({ taskId: h.taskId });
    await expect(display.createTask(original)).rejects.toMatchObject({ code: "AI_PUBLIC_READINESS_EXPIRED" });
  });
  it("checks both sides of an offline runtime pair without treating matching mode strings as evidence", () => {
    const f = fixture(); const api = { ...f.environment, AI_SERVICE_MODE: "public", AI_SERVICE_READINESS_SHA256: f.admission.readinessSha256 };
    const agent = { AI_SERVICE_MODE: "public", AI_SERVICE_READINESS_SHA256: f.admission.readinessSha256, AI_SERVICE_RELEASE_SHA: api.APP_RELEASE_SHA,
      AI_SERVICE_SCHEMA_VERSION: api.APP_SCHEMA_VERSION, AI_SERVICE_APP_ORIGIN: api.APP_ORIGIN, AI_SERVICE_TEXT_MODEL: f.admission.models.text,
      DIRECT_ARK_IMAGE_MODEL: f.admission.models.image, DIRECT_ARK_VISION_MODEL: f.admission.models.vision, TASK_STORE_BACKEND: "postgres",
      TASK_QUEUE_ENABLED: "true", DIRECT_ARK_ENABLED: "true", AI_OPERATIONS_ENABLED: "true", VISUAL_REVIEW_REQUIRED: "true", PRESENTATION_REVIEW_REQUIRED: "true" };
    expect(() => assertAiServiceRuntimePair(api, agent, f.admission)).not.toThrow();
    for (const key of Object.keys(agent)) expect(() => assertAiServiceRuntimePair(api, { ...agent, [key]: "changed" }, f.admission)).toThrow();
    expect(() => assertAiServiceRuntimePair({}, {}, { mode: "internal-test" })).not.toThrow();
    expect(() => assertAiServiceRuntimePair({}, agent, { mode: "internal-test" })).toThrow();
  });
  it("requires the real managed host contract rather than a generic runtime or missing companion", () => {
    const { admission } = fixture();
    for (const host of [undefined, {}, { handleRequest: vi.fn() }]) expect(() => assertManagedPublicAiHost(admission, host, {})).toThrow();
    const host = { handleRequest: vi.fn(), readiness: vi.fn(), assertCompanionEnvironment: vi.fn() };
    expect(() => assertManagedPublicAiHost(admission, host, undefined)).toThrow();
    expect(() => assertManagedPublicAiHost(admission, host, {})).not.toThrow();
    expect(() => assertManagedPublicAiHost({ mode: "internal-test" }, undefined, undefined)).not.toThrow();
  });
});
