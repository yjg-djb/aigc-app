// @vitest-environment node
// Regression for the 2026-11-07 start-new failure: the API booted the display-products-0148 profile against the
// 0138 ledger, refused with AGENT_APP_API_MIGRATION_REQUIRED and api-start.mjs exited 64. This boots the actual
// bootstrap.startServer on a database migrated exactly as the release switch does (0138 → 9 display migrations).
import { randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import type { AddressInfo } from "node:net";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { createPostgresDatabase } from "../../server/storage/postgres/database.ts";
import { applyPostgresMigrations } from "../../server/storage/postgres/migrations.ts";
import { designerOrderIntentsMigrations } from "../../server/candidates/designer-order-intents-migrations.ts";
import { displayAccountErasureMigrations } from "../../server/candidates/display-account-erasure-migrations.ts";
import { aiExperienceReleaseMigrations } from "../../server/candidates/ai-experience-release-migrations.ts";
import { AI_EXPERIENCE_RELEASE_SCHEMA, DISPLAY_RELEASE_SCHEMA } from "../../server/candidates/designer-order-ledger.ts";
import { installDesignerGenerationSchema } from "../../server/storage/postgres/designer-generation-schema.ts";
import { installCreativeMaterialSchema } from "../../server/storage/postgres/creative-material-migration.ts";
import { installMessageCenterSchema } from "../../server/storage/postgres/message-center-schema.ts";
import { installExperiencePolicySchema } from "../../server/storage/postgres/ai-experience-policy-schema.ts";
import { installExperienceRuntime } from "../../server/storage/postgres/ai-experience-runtime-schema.ts";
import { validateAgentAppApiEnvironment } from "../../server/candidates/agent-app-api-configuration.mjs";
import { isolatedProcessEnvironment } from "../../scripts/postgres-verification-policy.ts";
import { agentAppResourceFixture } from "../fixtures/agent-app-resources.ts";
import { designerOrderApiCompanionEnvironment } from "../fixtures/designer-order-api-companion.ts";
import { createMobileApiClient } from "../../apps/mobile/src/platform/network/apiClient.ts";
import { createRuntimeReadinessRepository, assessRuntimeReadiness } from "../../apps/mobile/src/shared/api/runtimeReadinessRepository.ts";

const url = process.env.TRY_ON_TEST_DATABASE_URL;
if (url !== undefined && url !== "postgresql://agent_app_test:synthetic_only@127.0.0.1:56437/agent_app") throw Error("ISOLATED_TRY_ON_DATABASE_REQUIRED");

describe.skipIf(!url).sequential.each([DISPLAY_RELEASE_SCHEMA,AI_EXPERIENCE_RELEASE_SCHEMA])("display API start on exact database %s", (schema) => {
  const name = `display_api_${randomUUID().replaceAll("-", "")}`;
  let admin: ReturnType<typeof createPostgresDatabase>, db: ReturnType<typeof createPostgresDatabase>, target: URL;
  beforeAll(async () => {
    admin = createPostgresDatabase({ connectionString: url! }); await admin.query(`create database ${name}`);
    target = new URL(url!); target.pathname = `/${name}`; db = createPostgresDatabase({ connectionString: target.href });
    for (const f of ["0002_creative_profiles.sql", "0003_durable_creative_tasks.sql", "0005_model_invocation_allowances.sql"])
      await db.query((await readFile(`ido-ai-engine/backend/migrations/${f}`, "utf8")).replaceAll("\r\n", "\n"));
    await applyPostgresMigrations(db, designerOrderIntentsMigrations); await installDesignerGenerationSchema(db); await installCreativeMaterialSchema(db);
    expect((await applyPostgresMigrations(db, schema===AI_EXPERIENCE_RELEASE_SCHEMA?aiExperienceReleaseMigrations:displayAccountErasureMigrations)).applied.at(-1)).toBe(schema);
    await installMessageCenterSchema(db); await installExperiencePolicySchema(db); await installExperienceRuntime(db);
  }, 60000);
  afterAll(async () => {
    await db?.close();
    if (admin) { await admin.query(`drop database if exists ${name} with (force)`); await admin.query("drop role if exists ido_display_source_eraser_v1"); await admin.close(); }
  });

  it("starts, reports its exact ledger ready and stops", async () => {
    const fixture = agentAppResourceFixture(target.href, "https://synthetic.invalid"), nativeFetch = globalThis.fetch;
    const environment: NodeJS.ProcessEnv = { ...designerOrderApiCompanionEnvironment(fixture.environment),
      CANDIDATE_DESIGNER_ORDER_HOST_PROFILE: schema===AI_EXPERIENCE_RELEASE_SCHEMA?"display-products-0149":"display-products-0148", APP_SCHEMA_VERSION: schema,
      DISPLAY_PRODUCTS_ENABLED: "true", VEHICLE_DISPLAY_ENABLED: "true", CREATIVE_MATERIALS_ENABLED: "true" };
    const os = isolatedProcessEnvironment(process.env);
    for (const key of Object.keys(process.env)) if (!(key in os)) vi.stubEnv(key, undefined);
    for (const [key, value] of Object.entries(environment)) vi.stubEnv(key, value);
    vi.stubGlobal("fetch", ((address, init) => String(address).startsWith("http://127.0.0.1:") ? nativeFetch(address, init)
      : fixture.transports.identity!(address, init)) as typeof fetch);
    vi.resetModules();
    // Stub agent host: this test proves the API's own ledger selection, not the agent worker.
    const host = { handleRequest: async (_req: unknown, res: import("node:http").ServerResponse) => { res.writeHead(418); res.end(); },
      snapshot: () => ({ status: "ready" }), shutdown: vi.fn(async () => {}),
      readiness: async () => ({ ok: true }), assertCompanionEnvironment: async () => {} };
    let api: import("../../server/api/server.ts").ApiServerRuntime | undefined;
    try {
      const bootstrap = await import("../../server/bootstrap.mjs");
      api = await bootstrap.startServer({ agentAppCompanion: validateAgentAppApiEnvironment(environment), agentApp: host,
        returnRuntime: true, manageSignals: false, designerOrderTransports: { identity: fixture.transports.identity, storage: fixture.object.handler } });
      const ready = await fetch(`http://127.0.0.1:${(api!.server.address() as AddressInfo).port}/api/health/ready`);
      const body = await ready.json();
      expect(ready.status).toBe(200);
      expect(JSON.stringify(body)).toContain(schema);
      // 2026-11-08: the Agent host mounts wearable / vehicle-product / display-vehicles; the ingress must route them to it
      // (anonymous -> 401 before the host; token grant reads -> host without a JWT), not to the legacy AI traffic gate (503).
      const base = `http://127.0.0.1:${(api!.server.address() as AddressInfo).port}`;
      for (const path of ["/api/ai/wearable/capability", "/api/ai/vehicle-product/capability", "/api/ai/display-vehicles"])
        expect((await fetch(base + path)).status, path).toBe(401);
      const token = "A".repeat(42) + "w";
      for (const path of ["/api/ai/wearable/source-media/content", "/api/ai/vehicle-product/source-media/content"])
        expect((await fetch(`${base}${path}?access_token=${token}`)).status, path).toBe(418);
      // 2026-11-08: the installed APP (supported schemas ending at 0138) blocked feed, market and checkout against the
      // live 0148 API. The mobile client's own readiness repository must assess this exact API as ready.
      const session = { accessToken: "synthetic-unused", sessionBinding: "synthetic-mobile-consumer" };
      const client = createMobileApiClient({ configuration: { status: "configured", baseUrl: base, timeoutMs: 10000 },
        metadata: { platform: "unknown", version: "synthetic" }, fetchImplementation: fetch,
        sessionProvider: { readAccessSession: async () => session, recoverAccessSession: async () => session } });
      const snapshots = await createRuntimeReadinessRepository(client).getSnapshots();
      expect(snapshots.readiness.databaseSchemaVersion).toBe(schema);
      expect(assessRuntimeReadiness(snapshots, "protected-core").status).toBe("ready");
    } finally {
      await api?.shutdown(); fixture.close(); vi.unstubAllGlobals(); vi.unstubAllEnvs(); vi.resetModules();
    }
  }, 60000);
});
