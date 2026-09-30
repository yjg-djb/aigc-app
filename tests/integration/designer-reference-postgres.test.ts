// @vitest-environment node
import { createHash, randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import type { Database } from "../../server/core/database.ts";
import { createPostgresDatabase } from "../../server/storage/postgres/database.ts";
import { applyPostgresMigrations } from "../../server/storage/postgres/migrations.ts";
import { designerAppRuntimeMigrations } from "../../server/candidates/agent-app-migrations.ts";
import { installDesignerGenerationSchema } from "../../server/storage/postgres/designer-generation-schema.ts";
import { createPostgresDesignerReferenceRepository } from "../../server/storage/postgres/designer-reference-repository.ts";
import { createDesignerReferenceService } from "../../server/orchestration/designer-reference-service.ts";
import { createDesignerSessionService } from "../../server/candidates/designer-session-service.ts";
import { createAgentAppRuntime } from "../../server/candidates/agent-app-runtime.ts";
import { agentAppFixture } from "../fixtures/agent-app-runtime.ts";
import { designerGuide } from "../fixtures/designer-guide.ts";

const url = process.env.DESIGNER_TEST_DATABASE_URL;
const details = (error: unknown): string => error instanceof AggregateError ? error.errors.map(details).join(" | ") : error instanceof Error ? `${error.message} ${"code" in error ? error.code : ""}` : String(error);
// Fixed loopback fallback for Windows hosts that reserve the original test port.
if (url !== undefined && !["postgresql://agent_app_test:synthetic_only@127.0.0.1:56437/agent_app",
  "postgresql://agent_app_test:synthetic_only@127.0.0.1:25437/agent_app"].includes(url)) throw Error("ISOLATED_DESIGNER_DATABASE_REQUIRED");
describe.skipIf(!url).sequential("designer references across durable dispatch", () => {
  let database: Database, admin: Database;
  const name = `reference_${randomUUID().replaceAll("-", "")}`, cleanups: (() => Promise<void>)[] = [];
  beforeAll(async () => {
    admin = createPostgresDatabase({ connectionString: url! }); await admin.query(`create database ${name}`);
    const connection = new URL(url!); connection.pathname = `/${name}`;
    database = createPostgresDatabase({ connectionString: connection.toString() });
    await applyPostgresMigrations(database, designerAppRuntimeMigrations); await installDesignerGenerationSchema(database);
  }, 60000);
  afterAll(async () => { for (const close of cleanups.reverse()) await close(); await database?.close();
    if (admin) { await admin.query(`drop database if exists ${name}`); await admin.close(); } });
  async function setup() {
    const h = await agentAppFixture(database); cleanups.push(h.close);
    const store = randomUUID(), product = randomUUID(), category = randomUUID();
    await database.query("insert into product_categories(id,name,slug) values($1::uuid,'服装',$2)", [category, category]);
    await database.query("insert into stores(id,owner_id,name,slug,store_type,status,qualification_expires_at) values($1::uuid,$2::uuid,'参考图测试店',$3,'merchant','active',clock_timestamp()+interval '1 day')", [store, h.userId, store]);
    await database.query("insert into products(id,store_id,category_id,name,category,base_price,status,cover_url) values($1::uuid,$2::uuid,$3::uuid,'测试夹克','服装',10,'active','https://catalog.example/template.png')", [product, store, category]);
    const engine = { guideConfigured: true, guideProvider: "synthetic", guideModel: "designer-test", guide: vi.fn(async () => designerGuide()) };
    const service = createDesignerSessionService(database, h.policies.creative, { engine, generationEnabled: true,
      allowance: { id: randomUUID(), maximumCalls: 10, dailyUserLimit: 10, expiresAt: new Date(Date.now() + 3600000).toISOString() } });
    const session = (await service.create(h.userId, { idempotencyKey: randomUUID(), template: { id: product, productId: product, title: "ignored", productType: "ignored" }, attributes: {} })).item;
    await service.turn(h.userId, session.id, { idempotencyKey: randomUUID(), expectedVersion: 1, message: "保留剪裁，改为灰色山脊图案", attributes: {} });
    await service.runOnce();
    const id = randomUUID(); await service.generate(h.userId, session.id, { idempotencyKey: id, expectedVersion: 2, expectedPriceVersion: h.policies.creative.priceVersion });
    const bytes = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jXioAAAAASUVORK5CYII=", "base64");
    const catalog = vi.fn(async () => ({ bytes, sha256: createHash("sha256").update(bytes).digest("hex"), contentType: "image/png" as const }));
    const repository = createPostgresDesignerReferenceRepository(database);
    const references = createDesignerReferenceService({ repository, storage: h.object.storage, catalog, origin: "https://app.example", ttlMs: 3600000 });
    const runtime = createAgentAppRuntime({ ...h.runtimeOptions(), designerReferences: references });
    return { h, id, product, service, session, catalog, references, repository, runtime, bytes };
  }
  it("sends real template bytes and recovers the exact prepared request without changing reference tokens or repeating generation", async () => {
    const t = await setup();
    t.h.creative.preflightSubmission.mockRejectedValueOnce(Error("synthetic preflight outage"));
    const failed = await t.runtime.scheduler.runOnce().catch(error => error as AggregateError);
    expect(failed).toBeInstanceOf(AggregateError);
    expect(details(failed)).toContain("synthetic preflight outage");
    expect(t.h.creative.createTask).not.toHaveBeenCalled();
    const first = (await database.query<{ request_body: string }>("select request_body from ai_agent_submissions where generation_id=$1::uuid", [t.id])).rows[0];
    expect(first).toBeDefined();
    const body = JSON.parse(first!.request_body), reference = body.image.reference_images[0] as string;
    expect(body.creative.images).toEqual([reference]);
    const token = new URL(reference).searchParams.get("access_token")!;
    expect((await t.references.read(token, new AbortController().signal)).bytes).toEqual(t.bytes);
    await t.h.due(); await t.runtime.scheduler.runOnce();
    expect(t.h.creative.createTask).toHaveBeenCalledOnce();
    expect(t.h.creative.createTask.mock.calls[0]![1]).toMatchObject({ creative: { images: [reference] }, image: { reference_images: [reference] } });
    expect((await t.runtime.service.get(t.h.userId, t.id)).state).toBe("completed");
    const grants = await database.query("select token_sha256 from ai_designer_reference_grants where generation_id=$1::uuid", [t.id]);
    expect(grants.rows).toHaveLength(1);
    await expect(t.references.read(token, new AbortController().signal)).rejects.toMatchObject({ code: "AI_DESIGNER_REFERENCE_UNAVAILABLE" });
  });
  it("binds grants to owner, current source and immutable digest; prevents reuse after source change", async () => {
    const t = await setup(), signal = new AbortController().signal;
    await expect(t.repository.resolve(t.h.foreign, t.id)).rejects.toMatchObject({ code: "AI_DESIGNER_REFERENCE_UNAVAILABLE" });
    const job = (await database.query<{ input: { creative_agent: Record<string, unknown> } }>("select input from ai_generation_jobs where id=$1::uuid", [t.id])).rows[0]!;
    const prepared = await t.references.prepare(t.h.userId, t.id, job.input.creative_agent, signal);
    const token = new URL((prepared.image as { reference_images: string[] }).reference_images[0]!).searchParams.get("access_token")!;
    await expect(database.query("update ai_designer_reference_grants set sha256=$2 where generation_id=$1::uuid", [t.id, "f".repeat(64)])).rejects.toThrow("AI_DESIGNER_REFERENCE_IMMUTABLE");
    await database.query("update products set cover_url='https://catalog.example/changed.png' where id=$1::uuid", [t.product]);
    await expect(t.references.read(token, signal)).rejects.toMatchObject({ code: "AI_DESIGNER_REFERENCE_UNAVAILABLE" });
    expect(t.h.creative.createTask).not.toHaveBeenCalled();
  });
  it("does not let an issued reference authorize a changed design instruction", async () => {
    const t = await setup();
    const runtime = createAgentAppRuntime({ ...t.h.runtimeOptions(), designerReferences: {
      ...t.references,
      async prepare(...args: Parameters<typeof t.references.prepare>) {
        const prepared = await t.references.prepare(...args);
        return { ...prepared, creative: { ...(prepared.creative as Record<string, unknown>), text: "Replace the approved design" } };
      },
    } });
    const failure = await runtime.scheduler.runOnce().catch(error => error as AggregateError);
    expect(failure).toBeInstanceOf(AggregateError);
    expect(details(failure)).toContain("AI_AGENT_ROUTE_COMMAND_CONFLICT");
    expect(t.h.creative.createTask).not.toHaveBeenCalled();
    expect((await database.query("select generation_id from ai_agent_submissions where generation_id=$1::uuid", [t.id])).rows).toHaveLength(0);
  });
});
