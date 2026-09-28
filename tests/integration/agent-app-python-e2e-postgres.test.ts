import { createHash, randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import type { Database } from "../../server/core/database.ts";
import { createPostgresDatabase } from "../../server/storage/postgres/database.ts";
import { applyPostgresMigrations } from "../../server/storage/postgres/migrations.ts";
import { agentAppRuntimeMigrations } from "../../server/candidates/agent-app-migrations.ts";
import { startAgentAppHost } from "../../server/candidates/agent-app-host.ts";
import { startConfiguredAgentAppHost, diagnoseAgentAppResourceFactory, type AgentAppExternalServices } from "../../server/candidates/agent-app-resources.ts";
import { loadAgentAppResourceConfiguration } from "../../server/candidates/agent-app-resource-configuration.ts";
import { agentAppHostEnvironment } from "../fixtures/agent-app-host.ts";
import { agentAppResourceFixture } from "../fixtures/agent-app-resources.ts";
import { ossStorageEnvironment, ossStorageFixture } from "../fixtures/oss-private-storage.ts";
import { createOssPrivateResultStorage } from "../../server/engines/oss-private-result-storage.ts";
import { agentAppPythonTransport } from "../fixtures/agent-app-python-transport.ts";
import { createPostgresAgentMediaRepository } from "../../server/storage/postgres/agent-app-media-repository.ts";
import { safetyEnvironment, safetyTransport } from "../fixtures/agent-safety-review.ts";
import { aliyunSafetyEnvironment, aliyunSafetyTransport } from "../fixtures/aliyun-image-safety.ts";
import { loadAgentSafetyConfiguration } from "../../server/candidates/agent-safety-configuration.ts";
import { createAgentSafetyProvider } from "../../server/candidates/agent-safety-provider.ts";
import { createPostgresSafetyReviewJournal } from "../../server/storage/postgres/agent-safety-review-repository.ts";
import { createAgentSafetyReviewService } from "../../server/orchestration/agent-safety-review-service.ts";
import { createAgentCompanyAssetOperations } from "../../server/candidates/agent-company-model-import.ts";
import { safetyHash } from "../../server/context/agent-safety-review.ts";
import { createMobileApiClient } from "../../apps/mobile/src/platform/network/apiClient.ts";
import { createAgentAppClient, commandReference, prepareCreative, prepareConfirmation, prepareDisplay,
  restoreCreateCommand, decodeReference, visibleTaskAssets } from "../../clients/agent-app/index.ts";

// A fully decodable reference; capture validates pixels as well as the signature.
const referencePng = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAIAAAACCAIAAAD91JpzAAAAEElEQVR4nGNQ7mUBIgYIBQAUOgLRQ6iALQAAAABJRU5ErkJggg==", "base64");

const url = process.env.AGENT_APP_TEST_DATABASE_URL, python = process.env.AGENT_APP_TEST_PYTHON;
const mount = process.env.AGENT_APP_TEST_MOUNT ?? "standalone";
const storageProvider = process.env.AGENT_APP_TEST_STORAGE ?? "s3";
const reviewProvider = process.env.AGENT_APP_TEST_REVIEW ?? "tencent-ims";
if (!["tencent-ims", "aliyun-green"].includes(reviewProvider)) throw Error("ISOLATED_AGENT_APP_REVIEW_INVALID");
if (!["s3", "aliyun-oss"].includes(storageProvider)) throw Error("ISOLATED_AGENT_APP_STORAGE_INVALID");
if (!["standalone", "app-api"].includes(mount)) throw Error("ISOLATED_AGENT_APP_MOUNT_INVALID");
if (url !== undefined && url !== "postgresql://agent_app_test:synthetic_only@127.0.0.1:56437/agent_app") throw Error("ISOLATED_AGENT_APP_DATABASE_REQUIRED");
describe.skipIf(!url || !python).sequential(`App HTTP → original Python dual Agents → private results over process restart (${mount}, ${storageProvider}, ${reviewProvider})`, () => {
  let database: Database, admin: Database, connection: string, fixture: ReturnType<typeof agentAppResourceFixture>;
  let upstream: Awaited<ReturnType<typeof agentAppPythonTransport>>, host: Pick<Awaited<ReturnType<typeof startAgentAppHost>>, "address" | "snapshot" | "shutdown"> | undefined;
  const dbName = `agent_python_${randomUUID().replaceAll("-", "")}`, schema = `agent_e2e_${randomUUID().replaceAll("-", "")}`;
  const userId = randomUUID(), foreign = randomUUID(), projectId = randomUUID();
  const logger = { info: vi.fn(), warn: vi.fn(), error: vi.fn() };
  let environment: Record<string, string>;
  const services: AgentAppExternalServices = {}, green = reviewProvider === "aliyun-green" ? aliyunSafetyTransport() : undefined, safety = green ?? safetyTransport();
  const reviewCalls = green?.moderations ?? safety.fetcher;
  const oss = storageProvider === "aliyun-oss" ? ossStorageFixture() : undefined;
  let objectStorage: ReturnType<typeof createOssPrivateResultStorage>;
  const nativeFetch = globalThis.fetch;
  async function boot() {
    const startHost = () => startConfiguredAgentAppHost({ environment: { ...fixture.environment, ...environment }, services,
      transports: { ...fixture.transports, agent: upstream.fetcher, artifacts: upstream.download, review: safety.fetcher, ...(oss ? { oss: oss.fetcher } : {}) }, logger });
    if (mount === "app-api") {
      // Bootstrap modules capture configuration at import. Every restart gets a fresh real pool/runtime.
      vi.resetModules();
      for (const key of Object.keys(process.env)) if (/^(DOUBAO_|OPENAI_|S3_|PAYMENT_|STRIPE_)/u.test(key)) vi.stubEnv(key, undefined);
      for (const [key, value] of Object.entries({ ...fixture.environment, ...environment, NODE_ENV: "test", APP_ENV: "staging",
        APP_RELEASE_SHA: "a".repeat(40), APP_ORIGIN: "https://app.synthetic.invalid", REQUIRE_ALERT_DELIVERY: "false",
        CANDIDATE_AGENT_APP_API_ENABLED: "local-acceptance-only", CANDIDATE_PRIVATE_OPERATIONS_SCOPE: loadAgentAppResourceConfiguration(fixture.environment).creative.scopeHash })) vi.stubEnv(key, value);
      // Only the synthetic issuer is mapped; the App API still verifies the exact same real JWT signature.
      vi.stubGlobal("fetch", (address: Parameters<typeof fetch>[0], init?: RequestInit) => String(address) === fixture.environment.OIDC_JWKS_URL
        ? fixture.transports.identity!(address, init) : nativeFetch(address, init));
      const { startAgentAppExperience } = await import("../../server/candidates/agent-app-experience-entry.mjs");
      host = await startAgentAppExperience({ startHost });
    } else host = await startHost();
    await vi.waitFor(() => expect(host!.snapshot().status).toBe("ready"), { timeout: 10000 });
    await upstream.mediaPort(host.address.port); await upstream.queues(true);
  }
  beforeAll(async () => {
    admin = createPostgresDatabase({ connectionString: url! }); await admin.query(`create database ${dbName}`);
    const parsed = new URL(url!); parsed.pathname = `/${dbName}`; connection = parsed.toString();
    database = createPostgresDatabase({ connectionString: connection }); await applyPostgresMigrations(database, agentAppRuntimeMigrations);
    fixture = agentAppResourceFixture(connection);
    if (oss) {
      for (const key of Object.keys(fixture.environment)) if (key.startsWith("AGENT_APP_S3_")) delete fixture.environment[key];
      Object.assign(fixture.environment, ossStorageEnvironment(oss.config));
    }
    objectStorage = oss ? createOssPrivateResultStorage(oss.config, oss.fetcher) : fixture.object.storage;
    const config = loadAgentAppResourceConfiguration(fixture.environment);
    const policy = { provider: "creative-agent", model: "synthetic", credits: 1, priceVersion: "synthetic-creative-v1", dispatchTtlSeconds: 300, undeliveredPolicy: "release_undelivered_v1" as const };
    environment = { ...agentAppHostEnvironment({ creative: { ...policy, scopeHash: config.creative.scopeHash }, display: { ...policy, scopeHash: config.display.scopeHash, provider: "presentation-agent", credits: 2, priceVersion: "synthetic-display-v1" } }), AGENT_APP_WORKER_STALE_MS: "30000",
      AGENT_APP_MEDIA_MODE: "private-gateway", AGENT_APP_MEDIA_ORIGIN: "https://media.synthetic.invalid", AGENT_APP_MEDIA_TTL_MS: "3600000", ...(green ? aliyunSafetyEnvironment() : safetyEnvironment()) };
    environment.AGENT_APP_STORAGE_IDENTITY = objectStorage.storageIdentity!;
    const safetyConfig = loadAgentSafetyConfiguration(environment), journal = createPostgresSafetyReviewJournal(database);
    const probe = await createAgentSafetyReviewService(journal, createAgentSafetyProvider(safetyConfig, safety.fetcher), safetyConfig).probe(randomUUID(), referencePng, "image/png", new AbortController().signal);
    environment.AGENT_APP_REVIEW_ACCEPTANCE_ID = probe.dataId;
    upstream = await agentAppPythonTransport(python!, schema, false); await boot();
  }, 60000);
  afterAll(async () => {
    await host?.shutdown(); await upstream?.close(); objectStorage?.close(); fixture?.close(); await database?.close();
    if (admin) { await admin.query(`drop database if exists ${dbName}`); await admin.query(`drop schema if exists ${schema} cascade`); await admin.close(); }
    vi.unstubAllGlobals(); vi.unstubAllEnvs();
  }, 30000);
  function request(path: string, body?: unknown, actor = userId, method = body === undefined ? "GET" : "POST") {
    return fetch(`http://127.0.0.1:${host!.address.port}${path}`, { method, headers: { Authorization: `Bearer ${fixture.token(actor)}`, ...(body === undefined ? {} : { "Content-Type": "application/json" }) }, ...(body === undefined ? {} : { body: JSON.stringify(body) }) });
  }
  function appClient(loseCreateReceipt = false) {
    const session = { accessToken: fixture.token(userId), sessionBinding: `synthetic-session-${userId}` };
    const transport = createMobileApiClient({ configuration: { status: "configured", baseUrl: `http://127.0.0.1:${host!.address.port}`, timeoutMs: 12000 },
      metadata: { platform: "android", version: "synthetic-agent-client" },
      sessionProvider: { readAccessSession: async () => session, recoverAccessSession: async () => session },
      fetchImplementation: async (url, init) => {
        const response = await fetch(url, init);
        if (loseCreateReceipt && init?.method === "POST" && String(url).endsWith("/creative")) {
          loseCreateReceipt = false; expect(response.status).toBe(202); await response.arrayBuffer();
          throw new TypeError("SYNTHETIC_APP_RESPONSE_LOST_AFTER_ADMISSION");
        }
        return response;
      } });
    return createAgentAppClient({ accountId: userId, transport, assertSessionBinding: () => {
      if (!host || host.snapshot().status !== "ready") throw Error("TEST_HOST_SESSION_ENDED");
    } });
  }
  async function task(id: string) { const response = await request(`/api/ai/agent-tasks/${id}`); expect(response.status).toBe(200); return response.json(); }
  async function completed(id: string, timeout = 25000) {
    await expect.poll(async () => ["completed", "failed", "cancelled", "needs_review", "unavailable"].includes((await task(id)).state), { timeout, interval: 400 }).toBe(true);
    const current = await task(id);
    if (current.state !== "completed") {
      const binding = (await database.query<{ task_id: string }>(`select task_id from ai_agent_submissions where generation_id=$1::uuid
        union all select task_id from ai_display_agent_submissions where generation_id=$1::uuid`, [id])).rows[0];
      const evidence = binding?.task_id ? (await admin.query(`select t.status,t.snapshot->>'error' as error,
        (select jsonb_agg(jsonb_build_object('event',e.event->>'event_type','diagnostic',e.event->'data'->'diagnostic','failure_code',e.event->'data'->'failure_code'))
         from ${schema}.agent_runtime_task_traces e where e.task_id=t.id and e.event->>'status'='failed') as failures
        from ${schema}.agent_runtime_tasks t where t.id=$1::uuid`, [binding.task_id])).rows : [];
      throw Error(`TERMINAL_FIXTURE_FAILURE ${JSON.stringify({ state: current.state, reason: current.reason, evidence })}`);
    }
    return current;
  }
  const creativeInput = () => ({ idempotencyKey: randomUUID(), expectedPriceVersion: "synthetic-creative-v1", input: { projectId, requestText: "蓝色滑雪服，保留口袋", productType: "ski_jacket" } });
  async function create() {
    const input = creativeInput(), response = await request("/api/ai/agent-tasks/creative", input);
    expect(response.status, await response.clone().text()).toBe(202); return input;
  }
  let source: Awaited<ReturnType<typeof task>>;
  let savedCreativeReference: string, savedDisplayReference: string;
  const companyAssetIds: string[] = [];
  function companyOperations() {
    const config = loadAgentSafetyConfiguration(environment);
    const review = createAgentSafetyReviewService(createPostgresSafetyReviewJournal(database), createAgentSafetyProvider(config, safety.fetcher), config);
    return createAgentCompanyAssetOperations(database, objectStorage, review);
  }
  async function approveModel() {
    const id = randomUUID(), assetId = randomUUID(), operations = companyOperations(); companyAssetIds.push(assetId);
    const asset = await operations.ingest({ assetId, userId, rightsRef: "synthetic-only", sha256: safetyHash(referencePng), byteLength: referencePng.length,
      contentType: "image/png", storageIdentity: objectStorage.storageIdentity!, expiresAt: new Date(Date.now() + 3600000).toISOString() }, referencePng, new AbortController().signal);
    const manifest = { version: 1, batchId: randomUUID(), ownerId: userId, models: [{ id, title: "Synthetic model reference", approvalRef: asset.rightsRef, assetId, sha256: asset.sha256 }] };
    const plan = await operations.prepareImport(manifest, new AbortController().signal);
    await operations.executeImport(manifest, plan.planSha256, new AbortController().signal);
    return id;
  }
  it("runs the independent original workflows and verifies signed identity, distinct images and one settlement", async () => {
    if (mount === "app-api") {
      const account = await request("/api/account"); expect(account.status).toBe(200); await account.json();
      const owned = await request("/api/content/publications/mine?limit=20"); expect(owned.status).toBe(200); await owned.json();
    }
    expect(diagnoseAgentAppResourceFactory({ environment: { ...fixture.environment, ...environment }, services })).toEqual({ ready: true, issues: [] });
    const client = appClient(true), policies = await client.policies();
    const input = creativeInput(), prepared = prepareCreative(userId, input.idempotencyKey, policies.creative, input.input);
    const savedCommand = JSON.stringify(prepared); savedCreativeReference = JSON.stringify(commandReference(prepared));
    await expect(client.create(restoreCreateCommand(JSON.parse(savedCommand)))).rejects.toMatchObject({ kind: "network" });
    await completed(input.idempotencyKey);
    source = await client.get(decodeReference(JSON.parse(savedCreativeReference)));
    expect((await client.create(restoreCreateCommand(JSON.parse(savedCommand)))).replayed).toBe(true);
    expect(source.assets).toHaveLength(1); expect(source.design.taskVersion).toBeGreaterThanOrEqual(3);
    const confirmCommand = prepareConfirmation(userId, randomUUID(), source);
    const confirmation = await client.confirm(confirmCommand);
    expect(await client.confirm(confirmCommand)).toMatchObject({ confirmationId: confirmation.confirmationId, replayed: true });
    const modelId = await approveModel();
    expect((await client.models()).models).toEqual([{ id: modelId, title: "Synthetic model reference", contentPath: `/api/ai/system-models/${modelId}/content` }]);
    const preview = await request(`/api/ai/system-models/${modelId}/content`, undefined, foreign);
    expect(preview.status).toBe(200); expect(safetyHash(Buffer.from(await preview.arrayBuffer()))).toBe(safetyHash(referencePng));
    const display = prepareDisplay(randomUUID(), policies.display, confirmation, { modelId, outputs: ["model_display", "scene"], scene: "雪地" });
    savedDisplayReference = JSON.stringify(commandReference(display));
    await client.create(display); await completed(display.body.idempotencyKey);
    const result = await client.get(decodeReference(JSON.parse(savedDisplayReference))); expect(result.assets).toHaveLength(2);
    expect(visibleTaskAssets(result, Date.now())).toHaveLength(2);
    expect(new Set((await client.list(projectId)).map(item => item.agent))).toEqual(new Set(["creative", "display"]));
    const hashes = [];
    for (const asset of result.assets) {
      const response = await request(asset.contentPath); expect(response.status).toBe(200); hashes.push(createHash("sha256").update(Buffer.from(await response.arrayBuffer())).digest("hex"));
      expect((await request(asset.contentPath, undefined, foreign)).status).toBe(404);
    }
    expect(new Set(hashes).size).toBe(2);
    // Actual App authentication -> configured reader -> Python progress DTO. GET
    // must not alter provider counts, credits, or either old task response.
    const beforeProgress = await upstream.stats();
    for (const saved of [source, result]) {
      const progressResponse = await request(`/api/ai/agent-tasks/${saved.id}/progress`);
      expect(progressResponse.status).toBe(200);
      const progress = await progressResponse.json();
      expect(progress).toMatchObject({ version: 1, task: { state: "completed" },
        delivery: { state: "authorized", authorizedAssetCount: saved.assets.length },
        runtime: { availability: "available", code: null, progress: { state: "completed" } } });
      const assetEvidence = (await admin.query<{ event: { event_type: string; data: { stage_id: string; role: string; duration_ms: number | null } } }>(
        `select event from ${schema}.agent_runtime_task_traces where task_id=$1::uuid and event->>'event_type' like 'asset_stage_%' order by sequence`,
        [progress.runtime.progress.taskId])).rows.map(row => row.event);
      const assetStarts = assetEvidence.filter(event => event.event_type === "asset_stage_started"), assetEnds = assetEvidence.filter(event => event.event_type === "asset_stage_completed");
      expect(assetStarts.length).toBeGreaterThan(0); expect(assetEnds).toHaveLength(assetStarts.length);
      expect(new Set(assetStarts.map(event => event.data.stage_id))).toEqual(new Set(assetEnds.map(event => event.data.stage_id)));
      expect(assetEnds.every(event => Number.isSafeInteger(event.data.duration_ms) && event.data.duration_ms! >= 0)).toBe(true);
      expect(new Set(assetStarts.map(event => event.data.role))).toEqual(new Set(saved.agent === "creative"
        ? ["generated_download", "review_capture"] : ["source_design", "selected_person", "generated_download", "review_capture"]));
      const deliveryEvents = logger.info.mock.calls.filter(([event, data]) => event === "agent_delivery_stage" && data.generationId === saved.id).map(([, data]) => data);
      const deliveryStarts = deliveryEvents.filter(event => event.state === "started"), deliveryEnds = deliveryEvents.filter(event => event.state === "completed");
      expect(deliveryStarts.length).toBeGreaterThan(0); expect(deliveryEnds).toHaveLength(deliveryStarts.length);
      expect(new Set(deliveryStarts.map(event => event.stageId))).toEqual(new Set(deliveryEnds.map(event => event.stageId)));
      expect(deliveryEnds.filter(event => event.stage === "storage_write")).toHaveLength(saved.assets.length);
      expect(deliveryEnds.filter(event => event.stage === "publication_commit")).toHaveLength(1);
      expect(new Set(deliveryEnds.map(event => event.stage))).toEqual(new Set(saved.agent === "creative"
        ? ["artifact_read", "content_review", "storage_write", "publication_prepare", "publication_commit", "design_metadata"]
        : ["artifact_read", "content_review", "storage_write", "storage_read", "publication_prepare", "publication_commit"]));
      expect(JSON.stringify({ assetEvidence, deliveryEvents })).not.toMatch(/Bearer|https:|base64|sha256|userId|storageIdentity/u);
      expect(new Set(progress.runtime.progress.modelStages.map((stage: { capability: string }) => stage.capability))).toEqual(new Set(["image", "vision"]));
      expect(JSON.stringify(progress)).not.toMatch(/Bearer|request_body|reference_images|storageIdentity|https:/u);
      expect((await request(`/api/ai/agent-tasks/${saved.id}/progress`, undefined, foreign)).status).toBe(404);
    }
    const afterProgress = await upstream.stats();
    // Each statistics command has its own receipt id; all business counters stay fixed.
    expect(afterProgress).toEqual({ ...beforeProgress, id: afterProgress.id });
    expect(await upstream.stats()).toMatchObject({ creative_posts: 1, display_posts: 1, provider_calls: 3,
      vision_calls: 3, model_image_used: 3, model_vision_used: 3 });
    expect(reviewCalls).toHaveBeenCalledTimes(5); // Probe, independent company photo, and three generated images.
    const references = (await upstream.stats()).reference_reads as string[];
    expect(references.length).toBeGreaterThanOrEqual(3);
    const designSha256 = (await createPostgresAgentMediaRepository(database).source(userId, source.id)).sha256;
    expect(designSha256).not.toBe(safetyHash(referencePng));
    expect(new Set(references)).toEqual(new Set([designSha256, safetyHash(referencePng)]));
    expect(JSON.stringify(logger.info.mock.calls)).not.toContain("access_token=");
    expect((await database.query("select reserved_credits,lifetime_charged_credits from ai_credit_accounts where user_id=$1", [userId])).rows[0]).toEqual({ reserved_credits: 0, lifetime_charged_credits: 3 });
    const forged = fixture.token(userId).slice(0, -16) + "a".repeat(16);
    expect((await fetch(`http://127.0.0.1:${host!.address.port}/api/ai/agent-tasks/policies`, { headers: { Authorization: `Bearer ${forged}` } })).status).toBe(401);
  }, 60000);
  it("restarts both processes with original completed tasks and keeps deleted private access revoked", async () => {
    const original = source.id; await host!.shutdown(); await upstream.close();
    upstream = await agentAppPythonTransport(python!, schema, false); await boot();
    const client = appClient();
    const history = await client.history();
    expect(history.nextAfter).toBeNull(); expect(history.items).toHaveLength(2);
    expect(new Set(history.items.map(item => item.agent))).toEqual(new Set(["creative", "display"]));
    expect((await client.history({ projectId })).items).toEqual(history.items);
    expect((await (await request("/api/ai/agent-tasks/history", undefined, foreign)).json()).items).toEqual([]);
    expect((await client.get(decodeReference(JSON.parse(savedCreativeReference)))).state).toBe("completed");
    expect((await client.get(decodeReference(JSON.parse(savedDisplayReference)))).assets).toHaveLength(2);
    const stored = await admin.query(`select count(*)::int total from ${schema}.agent_runtime_tasks`); expect(stored.rows[0]).toEqual({ total: 2 });
    expect(await upstream.stats()).toMatchObject({ creative_posts: 0, display_posts: 0, provider_calls: 0,
      vision_calls: 0, model_image_used: 3, model_vision_used: 3 });
    expect(reviewCalls).toHaveBeenCalledTimes(5);
    expect((await request(`/api/ai/private-results/${original}`, undefined, userId, "DELETE")).status).toBe(204);
    expect((await request(source.assets[0].contentPath)).status).toBe(404);
    expect(visibleTaskAssets(await client.get(decodeReference(JSON.parse(savedCreativeReference))), Date.now())).toEqual([]);
    expect((await client.history()).items.find(item => item.id === original)).toMatchObject({ state: "unavailable", assets: [] });
    const recoveredProgress = await request(`/api/ai/agent-tasks/${original}/progress`);
    expect(recoveredProgress.status).toBe(200);
    expect(await recoveredProgress.json()).toMatchObject({ task: { state: "unavailable" },
      delivery: { state: "unavailable", authorizedAssetCount: 0 },
      runtime: { availability: "available", progress: { state: "completed" } } });
    const durableAssetStages = await admin.query(`select count(*)::int total from ${schema}.agent_runtime_task_traces
      where task_id=$1::uuid and event->>'event_type'='asset_stage_completed'`, [source.design.taskId]);
    expect(durableAssetStages.rows[0].total).toBeGreaterThan(0);
    expect((await (await request("/api/ai/system-models")).json()).models).toHaveLength(1);
    await companyOperations().revoke(userId, companyAssetIds[0]!);
    expect((await (await request("/api/ai/system-models")).json()).models).toEqual([]);
    await host!.shutdown(); await boot(); expect((await request(source.assets[0].contentPath)).status).toBe(404);
  }, 30000);
  it("recovers a lost creative POST receipt from durable Python storage after both process restarts", async () => {
    await upstream.queues(false); upstream.controls.loseCreative = true;
    const input = await create();
    await expect.poll(async () => (await upstream.stats()).creative_posts, { timeout: 10000 }).toBe(1);
    await host!.shutdown(); await upstream.close();
    upstream = await agentAppPythonTransport(python!, schema, false); await boot();
    const result = await completed(input.idempotencyKey, 45000); source = result; expect(result.billing.state).toBe("charged");
    expect(await upstream.stats()).toMatchObject({ creative_posts: 0, provider_calls: 1,
      vision_calls: 1, model_image_used: 4, model_vision_used: 4 });
    expect((await admin.query(`select count(*)::int total from ${schema}.agent_runtime_tasks where operation='production.create'`)).rows[0]).toEqual({ total: 2 });
  }, 60000);
  it("recovers a lost display receipt through its own scoped lookup without a second presentation POST", async () => {
    const confirmation = await request(`/api/ai/agent-tasks/${source.id}/confirm`, { ...source.design, idempotencyKey: randomUUID() }); expect(confirmation.status).toBe(200);
    const input = { idempotencyKey: randomUUID(), expectedPriceVersion: "synthetic-display-v1", input: { projectId, modelId: await approveModel(), selection: {
      confirmationId: (await confirmation.json()).confirmationId, sourceTaskId: source.design.taskId, sourceTaskVersion: source.design.taskVersion,
      identityFingerprintSha256: source.design.identitySha256, outputs: ["model_display", "scene"], scene: "雪地" } } };
    await upstream.queues(false); upstream.controls.loseDisplay = true;
    expect((await request("/api/ai/agent-tasks/display", input)).status).toBe(202);
    await expect.poll(async () => (await upstream.stats()).display_posts, { timeout: 10000 }).toBe(1);
    await host!.shutdown(); await upstream.close(); upstream = await agentAppPythonTransport(python!, schema, false); await boot();
    const result = await completed(input.idempotencyKey, 45000); expect(result.assets).toHaveLength(2); expect(result.billing.state).toBe("charged");
    expect(await upstream.stats()).toMatchObject({ display_posts: 0, provider_calls: 2,
      vision_calls: 2, model_image_used: 6, model_vision_used: 6 });
    expect((await admin.query(`select count(*)::int total from ${schema}.agent_runtime_tasks where operation='presentation.create'`)).rows[0]).toEqual({ total: 2 });
  }, 60000);
});
