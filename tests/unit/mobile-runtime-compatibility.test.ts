// @vitest-environment node

import { describe, expect, it, vi } from "vitest";

import { API_CONTRACT_VERSION } from "../../server/api/contracts.ts";
import { initializeRequestContext, send, sendError } from "../../server/api/http.mjs";
import { createSystemRoutes } from "../../server/api/routes/system-routes.mjs";
import { createApiServer } from "../../server/api/server.ts";
import { postgresSchemaMigrations } from "../../server/storage/postgres/schema-migrations.ts";
import { createMobileApiClient } from "../../apps/mobile/src/platform/network/apiClient.ts";
import { MobileApiError } from "../../apps/mobile/src/platform/network/apiError.ts";
import { formatStagingVerificationError } from "../../apps/mobile/scripts/staging-verification-error.ts";
import { MOBILE_RUNTIME_COMPATIBILITY, MOBILE_SUPPORTED_DATABASE_SCHEMA_VERSIONS } from "../../apps/mobile/src/shared/api/runtimeCompatibility.ts";
import { assessRuntimeReadiness, createRuntimeReadinessRepository,
  MOBILE_EXPECTED_API_CONTRACT_VERSION } from "../../apps/mobile/src/shared/api/runtimeReadinessRepository.ts";

const schema = postgresSchemaMigrations.at(-1)!.id;
const reviewedCandidateSchema = "0102_ai_private_storage_identity_candidate";
const reviewedAgentSchemas = ["0115_agent_app_draft_candidate", "0116_oss_private_storage_candidate", "0117_designer_session_candidate",
  "0119_display_try_on_candidate", "0120_agent_held_adjudication_candidate", "0121_display_try_on_v2_candidate",
  "0123_management_account_domains", "0138_designer_order_intents", "0148_display_payload_erasure_candidate", "0149_ai_experience_admission"] as const;
const releaseSha = "a".repeat(40);
const healthPath = "/api/health";
const readinessPath = "/api/health/ready";
const requestIds = { [healthPath]: "compat-probe-0001", [readinessPath]: "compat-probe-0002" };

type HarnessInput = {
  readonly health?: Readonly<Record<string, unknown>>;
  readonly dependency?: Readonly<Record<string, unknown>>;
  readonly dependencyReady?: boolean;
  readonly mutateTransport?: (path: string, response: Response) => Promise<Response>;
};
type SeenRequest = { readonly path: string; readonly authorization: string | null; readonly status: number };
type Harness = {
  readonly repository: ReturnType<typeof createRuntimeReadinessRepository>;
  readonly seen: SeenRequest[];
  readonly session: { readonly readAccessSession: ReturnType<typeof vi.fn>; readonly recoverAccessSession: ReturnType<typeof vi.fn> };
};

/** Real HTTP routing/serialization and mobile transport; dependency facts are synthetic, never database evidence. */
async function withHarness(input: HarnessInput, verify: (harness: Harness) => Promise<void>) {
  const healthRoute = createSystemRoutes(async () => ({
    ok: true,
    runtimeMode: "staging",
    configured: { postgres: true, identity: true, image: false },
    apiContractVersion: API_CONTRACT_VERSION,
    releaseSha,
    expectedSchemaVersion: schema,
    ...input.health,
  }));
  const runtime = createApiServer({
    port: 0,
    host: "127.0.0.1",
    nodeEnv: "test",
    shutdownTimeoutMs: 1_000,
    logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn() },
    hooks: { initializeRequestContext, send, sendError },
    async dispatch(req, res) {
      const url = new URL(req.url ?? "/", "http://127.0.0.1");
      if (!await healthRoute({ req, res, url })) send(res, 404, { code: "NOT_FOUND", message: "No fixture route" });
    },
    async readiness() {
      return {
        ok: input.dependencyReady !== false,
        status: input.dependencyReady === false ? "database_unavailable" : "ready",
        details: { releaseSha, expectedSchemaVersion: schema, databaseSchemaVersion: schema,
          schemaCompatible: true, workerReleaseCompatible: null, ...input.dependency },
      };
    },
  });
  try {
    await runtime.start();
    const address = runtime.server.address();
    if (!address || typeof address === "string") throw new Error("Exclusive loopback fixture did not bind");
    const baseUrl = `http://127.0.0.1:${address.port}`;
    const seen: SeenRequest[] = [];
    const session = { readAccessSession: vi.fn(async () => ({ accessToken: "synthetic-must-not-be-sent", sessionBinding: "synthetic-compatibility-session" })), recoverAccessSession: vi.fn(async () => null) };
    let sequence = 0;
    const client = createMobileApiClient({
      configuration: { status: "configured", baseUrl, timeoutMs: 2_000 },
      metadata: { platform: "android", version: "synthetic-contract-test" },
      sessionProvider: session,
      createRequestId: () => `compat-probe-${String(++sequence).padStart(4, "0")}`,
      async fetchImplementation(target, options) {
        const url = new URL(String(target));
        if (url.origin !== baseUrl || ![healthPath, readinessPath].includes(url.pathname)) {
          throw new Error("The compatibility harness permits only its own two loopback probes");
        }
        const response = await fetch(target, options);
        seen.push({ path: url.pathname, authorization: new Headers(options?.headers).get("authorization"), status: response.status });
        return input.mutateTransport ? input.mutateTransport(url.pathname, response) : response;
      },
    });
    await verify({ repository: createRuntimeReadinessRepository(client), seen, session });
  } finally {
    await runtime.shutdown("mobile-runtime-compatibility-test");
  }
}

async function expectBlocked(repository: Harness["repository"]) {
  let snapshots;
  try {
    snapshots = await repository.getSnapshots();
  } catch (error) {
    expect(error).toBeInstanceOf(MobileApiError);
    expect(error).toMatchObject({ kind: "protocol" });
    return;
  }
  expect(assessRuntimeReadiness(snapshots, "protected-core").status).toBe("blocked");
}

describe("mobile runtime compatibility through real loopback routes with synthetic dependencies", () => {
  it("keeps the default 0093 target and permits only explicitly reviewed schema versions", () => {
    expect(schema).toBe("0093_ai_generation_job_state_authority");
    expect(MOBILE_RUNTIME_COMPATIBILITY).toEqual({ apiContractVersion: API_CONTRACT_VERSION, databaseSchemaVersion: schema });
    expect(MOBILE_RUNTIME_COMPATIBILITY.apiContractVersion).toBe("2026-09-05-b80");
    expect(MOBILE_SUPPORTED_DATABASE_SCHEMA_VERSIONS).toEqual([schema, reviewedCandidateSchema, ...reviewedAgentSchemas]);
    expect(Object.isFrozen(MOBILE_SUPPORTED_DATABASE_SCHEMA_VERSIONS)).toBe(true);
    expect(MOBILE_EXPECTED_API_CONTRACT_VERSION).toBe(API_CONTRACT_VERSION);
    expect(Object.isFrozen(MOBILE_RUNTIME_COMPATIBILITY)).toBe(true);
  });

  it("accepts current public/protected snapshots and preserves both request receipts without authenticating", async () => {
    await withHarness({}, async ({ repository, seen, session }) => {
      const snapshots = await repository.getSnapshots();
      expect(snapshots.health).toMatchObject({ apiContractVersion: API_CONTRACT_VERSION, expectedSchemaVersion: schema, releaseSha });
      expect(snapshots.readiness).toMatchObject({ expectedSchemaVersion: schema, databaseSchemaVersion: schema,
        schemaCompatible: true, releaseSha, inFlightRequests: 0 });
      expect(snapshots.evidence).toEqual({
        health: { requestId: requestIds[healthPath], traceId: requestIds[healthPath] },
        readiness: { requestId: requestIds[readinessPath], traceId: requestIds[readinessPath] },
      });
      expect(assessRuntimeReadiness(snapshots, "public-read")).toEqual({ status: "ready", scope: "public-read" });
      expect(assessRuntimeReadiness(snapshots, "protected-core")).toEqual({ status: "ready", scope: "protected-core" });
      expect(assessRuntimeReadiness(snapshots, "ai")).toMatchObject({ status: "blocked", blockers: expect.arrayContaining([
        expect.objectContaining({ code: "IMAGE_PROVIDER_NOT_CONFIGURED" }),
        expect.objectContaining({ code: "AI_WORKER_NOT_VERIFIED" }),
      ]) });
      expect(seen).toHaveLength(2);
      expect(seen.every(item => item.status === 200 && item.authorization === null)).toBe(true);
      expect(session.readAccessSession).not.toHaveBeenCalled();
      expect(session.recoverAccessSession).not.toHaveBeenCalled();
    });
  });

  it.each(["2026-08-13-b13", "2099-01-01-unreviewed"])("rejects API %s despite otherwise current server evidence", async apiContractVersion => {
    await withHarness({ health: { apiContractVersion } }, async ({ repository }) => {
      expect(assessRuntimeReadiness(await repository.getSnapshots(), "public-read")).toMatchObject({ status: "blocked",
        blockers: expect.arrayContaining([expect.objectContaining({ code: "API_CONTRACT_MISMATCH" })]) });
    });
  });

  it.each([
    { name: "coherent but old 0011", health: { expectedSchemaVersion: "0011_legacy_data_continuity" },
      dependency: { expectedSchemaVersion: "0011_legacy_data_continuity", databaseSchemaVersion: "0011_legacy_data_continuity" } },
    { name: "old health expectation", health: { expectedSchemaVersion: "0011_legacy_data_continuity" } },
    { name: "old readiness expectation", dependency: { expectedSchemaVersion: "0011_legacy_data_continuity" } },
    { name: "old actual database", dependency: { databaseSchemaVersion: "0011_legacy_data_continuity" } },
    { name: "missing health expectation", health: { expectedSchemaVersion: undefined } },
    { name: "null readiness expectation", dependency: { expectedSchemaVersion: null } },
    { name: "missing actual database", dependency: { databaseSchemaVersion: undefined } },
    { name: "schema compatibility false", dependency: { schemaCompatible: false } },
    { name: "schema compatibility unverified", dependency: { schemaCompatible: null } },
  ])("rejects $name even when the runtime emits HTTP 200", async input => {
    await withHarness(input, async ({ repository }) => expectBlocked(repository));
  });

  it.each([
    { name: "missing health release", health: { releaseSha: undefined } },
    { name: "missing readiness release", dependency: { releaseSha: null } },
    { name: "different releases", dependency: { releaseSha: "b".repeat(40) } },
    { name: "matching labels instead of SHA", health: { releaseSha: "release-20260823" }, dependency: { releaseSha: "release-20260823" } },
    { name: "matching uppercase SHA", health: { releaseSha: "A".repeat(40) }, dependency: { releaseSha: "A".repeat(40) } },
  ])("rejects $name", async input => {
    await withHarness(input, async ({ repository }) => expectBlocked(repository));
  });

  it("retains real runtime 503 failure evidence without retrying authentication or reporting ready", async () => {
    await withHarness({ dependencyReady: false }, async ({ repository, seen, session }) => {
      await expect(repository.getSnapshots()).rejects.toMatchObject({ status: 503, traceId: requestIds[readinessPath], retryable: true, details: { probe: "readiness", requestId: requestIds[readinessPath] } });
      expect(seen.some(item => item.path === readinessPath && item.status === 503)).toBe(true);
      expect(session.recoverAccessSession).not.toHaveBeenCalled();
    });
  });

  it.each([healthPath, readinessPath] as const)("rejects injected HTTP 201 from %s and retains the transport receipt", async path => {
    await withHarness({ async mutateTransport(probePath, response) {
      return probePath === path ? new Response(await response.text(), { status: 201, headers: response.headers }) : response;
    } }, async ({ repository }) => {
      await expect(repository.getSnapshots()).rejects.toMatchObject({ kind: "protocol", status: 201,
        traceId: requestIds[path], details: { requestId: requestIds[path], probe: path === healthPath ? "health" : "readiness" } });
    });
  });

  it.each([null, "short", "x".repeat(65), "contains spaces"])("rejects an injected invalid Request ID (%s), never substituting its client ID", async requestId => {
    await withHarness({ async mutateTransport(path, response) {
      if (path !== healthPath) return response;
      const headers = new Headers(response.headers);
      if (requestId === null) headers.delete("X-Request-Id");
      else headers.set("X-Request-Id", requestId);
      return new Response(await response.text(), { status: 200, headers });
    } }, async ({ repository }) => {
      await expect(repository.getSnapshots()).rejects.toMatchObject({ kind: "protocol", status: 200,
        traceId: requestIds[healthPath], details: { requestId: null, probe: "health" } });
    });
  });

  it.each([healthPath, readinessPath] as const)("retains the receipt when injected %s JSON has an invalid shape", async path => {
    await withHarness({ async mutateTransport(probePath, response) {
      if (probePath !== path) return response;
      await response.text();
      return new Response(JSON.stringify({ ok: "not-a-boolean" }), { status: 200, headers: response.headers });
    } }, async ({ repository }) => {
      await expect(repository.getSnapshots()).rejects.toMatchObject({ kind: "protocol", status: 200,
        traceId: requestIds[path], details: { requestId: requestIds[path], probe: path === healthPath ? "health" : "readiness" } });
    });
  });

  it("retains the health probe and original receipt when injected response bytes are not JSON", async () => {
    await withHarness({ async mutateTransport(path, response) {
      if (path !== healthPath) return response;
      await response.text();
      return new Response("{ invalid JSON bytes", { status: 200, headers: response.headers });
    } }, async ({ repository }) => {
      await expect(repository.getSnapshots()).rejects.toMatchObject({ kind: "protocol", code: "INVALID_JSON_RESPONSE",
        status: 200, traceId: requestIds[healthPath], details: { probe: "health", requestId: requestIds[healthPath] } });
    });
  });

  it.each([null, "short", "server-failure-0001"])("retains only the bounded HTTP failure Request ID (%s), never a forged body receipt", async requestId => {
    await withHarness({ async mutateTransport(path, response) {
      if (path !== readinessPath) return response;
      await response.text(); const headers = new Headers(response.headers);
      if (requestId === null) headers.delete("X-Request-Id"); else headers.set("X-Request-Id", requestId);
      return new Response(JSON.stringify({ details: { requestId: "forged-body-0001" } }), { status: 503, headers });
    } }, async ({ repository }) => {
      await expect(repository.getSnapshots()).rejects.toMatchObject({ status: 503, traceId: requestIds[readinessPath],
        details: { probe: "readiness", requestId: requestId === "server-failure-0001" ? requestId : null } });
    });
  });

  it.each([reviewedCandidateSchema, ...reviewedAgentSchemas])("accepts coherent reviewed %s snapshots without treating AI dependencies as verified", async acceptedSchema => {
    await withHarness({ health: { expectedSchemaVersion: acceptedSchema },
      dependency: { expectedSchemaVersion: acceptedSchema, databaseSchemaVersion: acceptedSchema } }, async ({ repository }) => {
      const snapshots = await repository.getSnapshots();
      expect(assessRuntimeReadiness(snapshots, "public-read")).toEqual({ status: "ready", scope: "public-read" });
      expect(assessRuntimeReadiness(snapshots, "protected-core")).toEqual({ status: "ready", scope: "protected-core" });
      expect(assessRuntimeReadiness(snapshots, "ai")).toMatchObject({ status: "blocked", blockers: [
        expect.objectContaining({ code: "IMAGE_PROVIDER_NOT_CONFIGURED" }),
        expect.objectContaining({ code: "AI_WORKER_NOT_VERIFIED" }),
      ] });
    });
  });

  it.each([
    [schema, schema, reviewedCandidateSchema],
    [schema, reviewedCandidateSchema, schema],
    [schema, reviewedCandidateSchema, reviewedCandidateSchema],
    [reviewedCandidateSchema, schema, schema],
    [reviewedCandidateSchema, schema, reviewedCandidateSchema],
    [reviewedCandidateSchema, reviewedCandidateSchema, schema],
    [reviewedAgentSchemas[2], reviewedAgentSchemas[1], reviewedAgentSchemas[2]],
    [reviewedAgentSchemas[1], reviewedAgentSchemas[2], reviewedAgentSchemas[2]],
    [reviewedAgentSchemas[2], reviewedAgentSchemas[2], reviewedAgentSchemas[1]],
  ])("rejects mixed reviewed schemas: health=%s ready=%s database=%s", async (healthSchema, readySchema, databaseSchema) => {
    await withHarness({ health: { expectedSchemaVersion: healthSchema },
      dependency: { expectedSchemaVersion: readySchema, databaseSchemaVersion: databaseSchema } }, async ({ repository }) => {
      const snapshots = await repository.getSnapshots();
      for (const scope of ["public-read", "protected-core", "ai"] as const) {
        expect(assessRuntimeReadiness(snapshots, scope)).toMatchObject({ status: "blocked",
          blockers: expect.arrayContaining([expect.objectContaining({ code: "SCHEMA_NOT_VERIFIED" })]) });
      }
    });
  });

  it.each(["0101_ai_private_result_cleanup_authority", "0103_unreviewed_future", "0118_unreviewed_future", "9999_unreviewed_future"])(
    "rejects coherent but unreviewed schema %s", async unreviewedSchema => {
      await withHarness({ health: { expectedSchemaVersion: unreviewedSchema },
        dependency: { expectedSchemaVersion: unreviewedSchema, databaseSchemaVersion: unreviewedSchema } }, async ({ repository }) => {
        expect(assessRuntimeReadiness(await repository.getSnapshots(), "protected-core")).toMatchObject({ status: "blocked",
          blockers: expect.arrayContaining([expect.objectContaining({ code: "SCHEMA_NOT_VERIFIED" })]) });
      });
    });

  it.each([false, null])("requires schemaCompatible=true for 0102 instead of %s", async schemaCompatible => {
    await withHarness({ health: { expectedSchemaVersion: reviewedCandidateSchema },
      dependency: { expectedSchemaVersion: reviewedCandidateSchema, databaseSchemaVersion: reviewedCandidateSchema, schemaCompatible } }, async ({ repository }) => {
      expect(assessRuntimeReadiness(await repository.getSnapshots(), "protected-core")).toMatchObject({ status: "blocked",
        blockers: expect.arrayContaining([expect.objectContaining({ code: "SCHEMA_NOT_VERIFIED" })]) });
    });
  });

  it("formats only the verified CLI failure receipt fields", () => {
    const error = new MobileApiError({ kind: "protocol", code: "INVALID_JSON_RESPONSE", message: "not part of CLI output",
      status: 200, traceId: requestIds[healthPath], details: { probe: "health", requestId: requestIds[healthPath] } });
    expect(formatStagingVerificationError(error)).toEqual({ status: "failed", code: "INVALID_JSON_RESPONSE",
      httpStatus: 200, traceId: requestIds[healthPath], probe: "health", requestId: requestIds[healthPath] });
  });

  it("excludes private messages and arbitrary details and rejects invalid evidence fields in CLI output", () => {
    const privateMarker = "synthetic-private-marker";
    const error = new MobileApiError({ kind: "protocol", code: "INVALID_JSON_RESPONSE", message: privateMarker,
      status: 200, traceId: requestIds[healthPath], cause: new Error(privateMarker), details: {
        probe: "health", requestId: requestIds[healthPath], body: privateMarker, token: privateMarker,
        url: `https://example.test/?token=${privateMarker}`, nested: { password: privateMarker },
      } });
    expect(formatStagingVerificationError(error)).toEqual({ status: "failed", code: "INVALID_JSON_RESPONSE",
      httpStatus: 200, traceId: requestIds[healthPath], probe: "health", requestId: requestIds[healthPath] });
    expect(JSON.stringify(formatStagingVerificationError(error))).not.toContain(privateMarker);
    expect(formatStagingVerificationError(new MobileApiError({ kind: "protocol", code: "bad code with spaces",
      message: privateMarker, status: 999, traceId: "not a valid trace", details: { probe: privateMarker, requestId: "x".repeat(65) } })))
      .toEqual({ status: "failed", code: "STAGING_VERIFICATION_FAILED", httpStatus: null, traceId: null, probe: null, requestId: null });
    expect(formatStagingVerificationError(new Error(privateMarker))).toEqual({ status: "failed", code: "STAGING_VERIFICATION_FAILED" });
    expect(formatStagingVerificationError({ message: privateMarker, details: { token: privateMarker } }))
      .toEqual({ status: "failed", code: "STAGING_VERIFICATION_FAILED" });
  });
});
