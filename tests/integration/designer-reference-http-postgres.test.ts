// @vitest-environment node
import { createHash, randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import type { ApiServerRuntime } from "../../server/api/server.ts";
import { createPostgresDatabase } from "../../server/storage/postgres/database.ts";
import { applyPostgresMigrations } from "../../server/storage/postgres/migrations.ts";
import { managementAppRuntimeMigrations } from "../../server/candidates/agent-app-migrations.ts";
import { installDesignerGenerationSchema } from "../../server/storage/postgres/designer-generation-schema.ts";
import { createPostgresDesignerReferenceRepository } from "../../server/storage/postgres/designer-reference-repository.ts";
import { createPostgresTryOnSourceRepository } from "../../server/storage/postgres/display-try-on-repository.ts";
import { createDesignerReferenceService } from "../../server/orchestration/designer-reference-service.ts";
import { createDesignerSessionService } from "../../server/candidates/designer-session-service.ts";
import { startAgentAppHost } from "../../server/candidates/agent-app-host.ts";
import { agentAppFixture } from "../fixtures/agent-app-runtime.ts";
import { agentAppHostEnvironment } from "../fixtures/agent-app-host.ts";
import { designerGuide } from "../fixtures/designer-guide.ts";

const connection = process.env.DESIGNER_TEST_DATABASE_URL;
// Fixed loopback fallback for Windows hosts that reserve the original test port.
if (connection !== undefined && !["postgresql://agent_app_test:synthetic_only@127.0.0.1:56437/agent_app",
  "postgresql://agent_app_test:synthetic_only@127.0.0.1:25437/agent_app"].includes(connection)) throw Error("ISOLATED_DESIGNER_DATABASE_REQUIRED");

describe.skipIf(!connection).sequential("designer reference capability through actual App and management HTTP hosts", () => {
  const name = `reference_http_${randomUUID().replaceAll("-", "")}`;
  let database: ReturnType<typeof createPostgresDatabase>, admin: ReturnType<typeof createPostgresDatabase>;
  let fixture: Awaited<ReturnType<typeof agentAppFixture>>, host: Awaited<ReturnType<typeof startAgentAppHost>>;
  let api: ApiServerRuntime, base: string, referencePath: string;
  const bytes = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jXioAAAAASUVORK5CYII=", "base64");
  beforeAll(async () => {
    admin = createPostgresDatabase({ connectionString: connection! }); await admin.query(`create database ${name}`);
    const address = new URL(connection!); address.pathname = `/${name}`;
    database = createPostgresDatabase({ connectionString: address.href });
    await database.query(await readFile("ido-ai-engine/backend/migrations/0003_durable_creative_tasks.sql", "utf8"));
    await applyPostgresMigrations(database, managementAppRuntimeMigrations); await installDesignerGenerationSchema(database);
    fixture = await agentAppFixture(database); fixture.controls.status = "running";
    const store = randomUUID(), product = randomUUID(), category = randomUUID();
    await database.query("insert into product_categories(id,name,slug) values($1::uuid,'服装',$1::uuid::text)", [category]);
    await database.query("insert into stores(id,owner_id,name,slug,store_type,status,qualification_expires_at) values($1::uuid,$2::uuid,'HTTP参考图店',$1::uuid::text,'merchant','active',clock_timestamp()+interval '1 day')", [store, fixture.userId]);
    await database.query("insert into products(id,store_id,category_id,name,category,base_price,status,cover_url) values($1::uuid,$2::uuid,$3::uuid,'测试夹克','服装',10,'active','https://catalog.example/template.png')", [product, store, category]);
    const designer = { engine: { guideConfigured: true, guideProvider: "synthetic", guideModel: "reference-http", guide: async () => designerGuide() },
      allowance: { id: randomUUID(), maximumCalls: 10, dailyUserLimit: 10, expiresAt: new Date(Date.now() + 3600000).toISOString() }, generationEnabled: true };
    const service = createDesignerSessionService(database, fixture.policies.creative, designer);
    const session = (await service.create(fixture.userId, { idempotencyKey: randomUUID(), template: { id: product, productId: product, title: "测试", productType: "服装" }, attributes: {} })).item;
    await service.turn(fixture.userId, session.id, { idempotencyKey: randomUUID(), expectedVersion: 1, message: "保留剪裁，改为灰色山脊", attributes: {} });
    await service.runOnce();
    const generation = randomUUID();
    await service.generate(fixture.userId, session.id, { idempotencyKey: generation, expectedVersion: 2, expectedPriceVersion: fixture.policies.creative.priceVersion });
    const references = createDesignerReferenceService({ repository: createPostgresDesignerReferenceRepository(database), storage: fixture.object.storage,
      catalog: async () => ({ bytes, sha256: createHash("sha256").update(bytes).digest("hex"), contentType: "image/png" }), origin: "https://app.example", ttlMs: 3600000 });
    const job = (await database.query<{ input: { creative_agent: Record<string, unknown> } }>("select input from ai_generation_jobs where id=$1::uuid", [generation])).rows[0]!;
    const prepared = await references.prepare(fixture.userId, generation, job.input.creative_agent, new AbortController().signal);
    const reference = new URL((prepared.image as { reference_images: string[] }).reference_images[0]!); referencePath = reference.pathname + reference.search;
    const environment = { ...agentAppHostEnvironment(fixture.policies), NODE_ENV: "test", APP_ENV: "staging", DATABASE_URL: address.href,
      CANDIDATE_AGENT_APP_API_ENABLED: "local-acceptance-only", CANDIDATE_PRIVATE_OPERATIONS_SCOPE: fixture.policies.creative.scopeHash,
      APP_RELEASE_SHA: "a".repeat(40), APP_SCHEMA_VERSION: "0123_management_account_domains", MANAGEMENT_SUPERVISION_ENABLED: "true", MANAGEMENT_ACCOUNTS_ENABLED: "true",
      AGENT_APP_DESIGNER_ENABLED: "true", AGENT_APP_TRY_ON_ENABLED: "true", AGENT_APP_HELD_ADJUDICATION_ENABLED: "true", AGENT_APP_TRY_ON_V2_ENABLED: "true",
      AGENT_APP_WORKER_STALE_MS: "120000", API_SHUTDOWN_TIMEOUT_MS: "1000", REQUIRE_ALERT_DELIVERY: "false",
      OIDC_ISSUER_URL: "https://identity.synthetic.invalid/consumer", OIDC_AUDIENCE: "consumer", OIDC_JWKS_URL: "https://identity.synthetic.invalid/consumer/keys",
      STORE_OIDC_ISSUER_URL: "https://identity.synthetic.invalid/store", STORE_OIDC_AUDIENCE: "store", STORE_OIDC_CLIENT_ID: "store", STORE_OIDC_JWKS_URL: "https://identity.synthetic.invalid/store/keys",
      PLATFORM_OIDC_ISSUER_URL: "https://identity.synthetic.invalid/platform", PLATFORM_OIDC_AUDIENCE: "platform", PLATFORM_OIDC_CLIENT_ID: "platform", PLATFORM_OIDC_JWKS_URL: "https://identity.synthetic.invalid/platform/keys" };
    const unavailable = async (): Promise<never> => { throw Object.assign(Error("synthetic unavailable"), { statusCode: 404, code: "AI_TRY_ON_MEDIA_UNAVAILABLE" }); };
    host = await startAgentAppHost({ environment, logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn() }, openResources: async () => ({ ...fixture.runtimeOptions(), designer, designerReferences: references,
      preflight: async () => {}, close: async () => {},
      tryOn: { sources: createPostgresTryOnSourceRepository(database), media: { readSource: unavailable, materialize: unavailable, resolveModel: unavailable },
        personal: { begin: unavailable, upload: unavailable, complete: unavailable, status: unavailable, authorize: unavailable, readAuthorized: unavailable, issueReadGrant: unavailable, readGrant: unavailable, revoke: unavailable, cleanupNext: async () => false }, sourceGrants: { readGrant: unavailable } },
    }) });
    await vi.waitFor(() => expect(host.snapshot().status).toBe("ready"));
    for (const [key, value] of Object.entries(environment)) vi.stubEnv(key, value);
    const { startServer } = await import("../../server/bootstrap.mjs");
    const started = await startServer({ agentAppCompanion: { submissionScope: fixture.policies.creative.scopeHash }, agentApp: host, returnRuntime: true, manageSignals: false });
    if (!("server" in started)) throw Error("API_RUNTIME_REQUIRED"); api = started;
    const socket = api.server.address(); if (!socket || typeof socket === "string") throw Error("API_REQUIRED"); base = `http://127.0.0.1:${socket.port}`;
  }, 60000);
  afterAll(async () => { await api?.shutdown("test"); await host?.shutdown(); await fixture?.close(); await database?.close();
    if (admin) { await admin.query(`drop database if exists ${name}`); await admin.close(); } vi.unstubAllEnvs(); });
  it("routes anonymous valid capabilities to the real reference service with private cache headers", async () => {
    for (const origin of [base, `http://127.0.0.1:${host.address.port}`]) {
      const response = await fetch(origin + referencePath);
      expect(response.status).toBe(200); expect(Buffer.from(await response.arrayBuffer())).toEqual(bytes);
      expect(response.headers.get("cache-control")).toBe("private, no-store");
      expect(response.headers.get("referrer-policy")).toBe("no-referrer");
      expect(response.headers.get("content-type")).toBe("image/png");
    }
  });
  it("rejects absent, forged and duplicate tokens at both HTTP hosts", async () => {
    const path = "/api/ai/designer-reference/content";
    for (const origin of [base, `http://127.0.0.1:${host.address.port}`]) for (const suffix of ["", "?access_token=x", `?access_token=${"a".repeat(43)}`, `?access_token=${Buffer.alloc(32, 7).toString("base64url")}`,
      new URL(referencePath, base).search + "&access_token=" + "b".repeat(43), new URL(referencePath, base).search + "&owner=" + fixture.userId]) {
      const response = await fetch(origin + path + suffix);
      expect(response.status).toBeGreaterThanOrEqual(400); expect(response.status).toBeLessThan(500);
      expect(response.headers.get("content-type")).not.toBe("image/png");
    }
    expect((await fetch(base + referencePath, { headers: { "x-ido-identity-scope": "platform" } })).status).toBe(403);
    expect((await fetch(base + referencePath, { method: "POST" })).status).toBe(401);
  });
  it("revalidates the grant owner's active status inside the reference service", async () => {
    await database.query("update profiles set account_status='suspended' where id=$1::uuid", [fixture.userId]);
    try { for (const origin of [base, `http://127.0.0.1:${host.address.port}`]) expect((await fetch(origin + referencePath)).status).toBe(409); }
    finally { await database.query("update profiles set account_status='active' where id=$1::uuid", [fixture.userId]); }
  });
});
