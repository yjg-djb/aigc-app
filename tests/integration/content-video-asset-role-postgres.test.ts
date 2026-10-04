// @vitest-environment node
import { randomUUID } from "node:crypto";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { readJsonBody, send, sendError } from "../../server/api/http.mjs";
import { createContentCommunityRoutes } from "../../server/api/routes/content-community-routes.ts";
import type { IdentityPrincipal } from "../../server/context/account.ts";
import type { Database, DatabaseQueryResult } from "../../server/core/database.ts";
import { createContentCommunityService } from "../../server/orchestration/content-community-service.ts";
import { createPostgresContentRepository } from "../../server/storage/postgres/content-community-repository.ts";
import { installContentMutationReceiptSchema } from "../../server/storage/postgres/content-mutation-receipt-schema.ts";
import { createPostgresDatabase } from "../../server/storage/postgres/database.ts";
import { applyPostgresMigrations } from "../../server/storage/postgres/migrations.ts";
import { createPostgresPlatformGovernanceRepository } from "../../server/storage/postgres/platform-governance-repository.ts";
import { postgresSchemaMigrations } from "../../server/storage/postgres/schema-migrations.ts";

const url = process.env.CONTENT_VIDEO_TEST_DATABASE_URL;
const name = process.env.CONTENT_VIDEO_TEST_DATABASE_NAME;
if (url !== undefined && url !== "postgresql://agent_app_test:synthetic_only@127.0.0.1:56437/postgres") throw Error("ISOLATED_VIDEO_DATABASE_REQUIRED");
if (url && (!name || !/^phase40_[0-9a-f]{32}$/u.test(name))) throw Error("ISOLATED_VIDEO_DATABASE_NAME_REQUIRED");
function principal(role: "consumer" | "admin" = "consumer"): IdentityPrincipal {
  return { accountId: randomUUID(), subject: randomUUID(), issuer: "synthetic", email: "video-role@example.test", displayName: "Video role fixture", avatarUrl: null, role, assuranceLevel: role === "admin" ? "aal2" : "aal1", authenticationMethods: [] };
}
function object(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value)) throw Error("EXPECTED_HTTP_OBJECT");
  return value as Record<string, unknown>;
}
const owner = principal(), other = principal(), moderator = principal("admin");
const reason = "Synthetic publication role verification";
const deferred = () => { let resolve!: () => void; const promise = new Promise<void>(done => { resolve = done; }); return { promise, resolve }; };

describe.skipIf(!url).sequential("video publication asset role through real HTTP and PostgreSQL", () => {
  let database: Database, admin: Database, server: Server, origin: string;
  let created = false;
  async function request(path: string, method = "GET", fields?: Record<string, unknown>, actor = owner, key = randomUUID()) {
    const response = await fetch(origin + path, { method, headers: { "Content-Type": "application/json", "X-Synthetic-Actor": actor.accountId, "Idempotency-Key": key },
      ...(fields ? { body: JSON.stringify({ ...fields, idempotency_key: key }) } : {}), signal: AbortSignal.timeout(5000) });
    return { status: response.status, body: object(await response.json()), key: response.headers.get("X-Idempotency-Key"), replayed: response.headers.get("X-Idempotency-Replayed") };
  }
  async function draft(actor = owner) {
    const response = await request("/api/creations", "POST", { title: "Synthetic video work", payload: { story: "Synthetic original work" } }, actor);
    expect(response.status).toBe(201);
    return String(response.body.id);
  }
  async function asset(id: string, type: string, reference = `https://assets.example.test/${randomUUID()}.bin`) {
    const assetId = randomUUID();
    await database.query("insert into creation_assets(id,project_id,asset_type,url) values($1::uuid,$2::uuid,$3,$4)", [assetId, id, type, reference]);
    return { id: assetId, reference };
  }
  function publication(reference: string | null, kind = "video", cover: string | null = null) {
    return { content_kind: kind, title: "Synthetic public work", body: "Original public description", expected_version: 0,
      related_product_ids: [], cover_asset_ref: cover, video_asset_ref: reference };
  }
  async function snapshot(id: string) {
    return (await database.query(`select to_jsonb(c) creation,
      (select count(*)::integer from content_publication_events where creation_id=c.id) publication_events,
      (select count(*)::integer from content_moderation_events where resource_type='creation' and resource_id=c.id) moderation_events,
      (select count(*)::integer from platform_admin_audit_events where resource_id=c.id::text) audits,
      (select count(*)::integer from content_mutation_receipts.receipts where creation_id=c.id) receipts,
      (select coalesce(jsonb_agg(to_jsonb(a) order by id),'[]'::jsonb) from content_publication_appeals a where creation_id=c.id) appeals
      from creation_projects c where id=$1::uuid`, [id])).rows[0];
  }
  async function rejectsUnchanged(id: string, operation: () => ReturnType<typeof request>, code = "CONTENT_VIDEO_ASSET_TYPE_CONFLICT") {
    const before = await snapshot(id);
    expect(await operation()).toMatchObject({ status: 409, body: { code } });
    expect(await snapshot(id)).toEqual(before);
  }
  async function legacy(status: "pending_review" | "rejected" | "published", type: string | null = "image", moderation = "active") {
    const id = await draft(), saved = type === null ? null : await asset(id, type);
    // Emulate a pre-fix persisted video publication; the HTTP command under test remains real.
    await database.query(`update creation_projects set content_kind='video',public_title='Legacy video',public_body='Original legacy description',
      video_asset_ref=$2,publication_status=$3,publication_version=1,visibility='public',moderation_status=$4,
      status=case when $3='published' then 'published' else 'completed' end,published_at=case when $3='published' then now() else null end where id=$1::uuid`,
    [id, saved?.reference ?? null, status, moderation]);
    return { id, asset: saved };
  }
  async function appeal(id: string) {
    const response = await request(`/api/content/publications/${id}/appeals`, "POST", { expected_version: 1, reason });
    expect(response.status).toBe(201);
    return String(response.body.id);
  }
  async function report(id: string) {
    const response = await request("/api/content/reports", "POST", { resource_type: "creation", resource_id: id, category: "other", details: reason }, other);
    expect(response.status).toBe(201);
    return String(response.body.id);
  }
  beforeAll(async () => {
    admin = createPostgresDatabase({ connectionString: url! });
    await admin.query(`create database ${name}`); created = true;
    const target = new URL(url!); target.pathname = `/${name}`;
    database = createPostgresDatabase({ connectionString: target.href, maxConnections: 8, applicationName: "phase40-video-role" });
    await applyPostgresMigrations(database, postgresSchemaMigrations); await installContentMutationReceiptSchema(database);
    const repository = createPostgresContentRepository(database);
    for (const actor of [owner, other, moderator]) await repository.ensurePrincipal(actor);
    await database.query("insert into platform_admin_role_assignments(user_id,role,status,assigned_by,reason) values($1::uuid,'super_admin','active',$1::uuid,'Synthetic role fixture')", [moderator.accountId]);
    const service = createContentCommunityService(repository, createPostgresPlatformGovernanceRepository(database));
    const authenticate = async (req: import("node:http").IncomingMessage) => {
      const actor = [owner, other, moderator].find(value => value.accountId === req.headers["x-synthetic-actor"]);
      if (!actor) throw Error("SYNTHETIC_ACTOR_REQUIRED");
      return actor;
    };
    const route = createContentCommunityRoutes({ service, authenticate, optionalAuthenticate: authenticate, readJsonBody, send });
    server = createServer(async (req, res) => {
      try { if (!await route({ req, res, url: new URL(req.url!, "http://127.0.0.1") })) send(res, 404, {}); }
      catch (error) { sendError(res, error); }
    });
    await new Promise<void>(resolve => server.listen(0, "127.0.0.1", resolve));
    origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  }, 60_000);
  afterAll(async () => {
    try { if (server) await new Promise<void>((resolve, reject) => server.close(error => error ? reject(error) : resolve())); }
    finally {
      try { await database?.close(); }
      finally { try { if (created) await admin.query(`drop database ${name} with (force)`); } finally { await admin?.close(); } }
    }
  }, 30_000);

  it.each(["image", "cover", "Video"])("rejects a registered %s asset as a video reference without writes", async type => {
    const id = await draft(), saved = await asset(id, type);
    await rejectsUnchanged(id, () => request(`/api/content/publications/${id}`, "PATCH", publication(saved.reference)));
  });
  it("keeps the video-kind missing-reference rejection", async () => {
    const id = await draft(); await rejectsUnchanged(id, () => request(`/api/content/publications/${id}`, "PATCH", publication(null)), "CONTENT_VIDEO_ASSET_REQUIRED");
  });
  it("rejects a video URL without a server asset record", async () => {
    const id = await draft(); await rejectsUnchanged(id, () => request(`/api/content/publications/${id}`, "PATCH", publication("https://assets.example.test/missing.mp4")), "CONTENT_ASSET_OWNERSHIP_CONFLICT");
  });
  it.each(["other-account", "same-account-other-work"])("rejects a video record from %s", async scope => {
    const id = await draft(), source = await draft(scope === "other-account" ? other : owner), saved = await asset(source, "video");
    await rejectsUnchanged(id, () => request(`/api/content/publications/${id}`, "PATCH", publication(saved.reference)), "CONTENT_ASSET_OWNERSHIP_CONFLICT");
  });
  it("publishes a registered video role and exposes its exact reference through the public HTTP read", async () => {
    const id = await draft(), video = await asset(id, "video"), cover = await asset(id, "cover");
    const response = await request(`/api/content/publications/${id}`, "PATCH", publication(video.reference, "video", cover.reference));
    expect(response).toMatchObject({ status: 200, replayed: "false", body: { publication_status: "published", publication_version: 1, video_asset_ref: video.reference } });
    expect(await request(`/api/content/creations/${id}`)).toMatchObject({ status: 200, body: { kind: "video", video_url: video.reference, cover_url: cover.reference } });
  });
  it.each(["product", "scene"])("preserves %s publication with the existing image cover", async kind => {
    const id = await draft(), cover = await asset(id, "image");
    expect(await request(`/api/content/publications/${id}`, "PATCH", publication(null, kind, cover.reference))).toMatchObject({ status: 200, body: { kind, publication_status: "published" } });
  });
  it("validates a nonempty video reference even when content_kind is product", async () => {
    const id = await draft(), cover = await asset(id, "cover");
    await rejectsUnchanged(id, () => request(`/api/content/publications/${id}`, "PATCH", publication(cover.reference, "product")));
  });
  it("replays the original publication receipt after withdrawal and asset deletion", async () => {
    const id = await draft(), video = await asset(id, "video"), key = randomUUID(), fields = publication(video.reference);
    const first = await request(`/api/content/publications/${id}`, "PATCH", fields, owner, key); expect(first.status).toBe(200);
    expect((await request(`/api/content/publications/${id}`, "DELETE", { expected_version: 1, reason })).status).toBe(200);
    await database.query("delete from creation_assets where id=$1::uuid", [video.id]);
    const before = await snapshot(id), replay = await request(`/api/content/publications/${id}`, "PATCH", fields, owner, key);
    expect(replay).toEqual({ ...first, replayed: "true" }); expect(await snapshot(id)).toEqual(before);
    expect((await request(`/api/content/creations/${id}`)).status).toBe(404);
  });
  it("does not let a fresh publication key reuse a video role that changed to image", async () => {
    const id = await draft(), saved = await asset(id, "video");
    expect((await request(`/api/content/publications/${id}`, "PATCH", publication(saved.reference))).status).toBe(200);
    await database.query("update creation_assets set asset_type='image' where id=$1::uuid", [saved.id]);
    await rejectsUnchanged(id, () => request(`/api/content/publications/${id}`, "PATCH", { ...publication(saved.reference), expected_version: 1 }));
  });
  it.each(["image", null])("rejects approval of a legacy video publication with %s source", async type => {
    const item = await legacy("pending_review", type);
    await rejectsUnchanged(item.id, () => request(`/api/admin/content-publications/${item.id}`, "PATCH", { action: "approve", expected_version: 1, reason }, moderator), type === null ? "CONTENT_VIDEO_ASSET_REQUIRED" : undefined);
  });
  it("approves a registered video and preserves platform replay after source removal", async () => {
    const item = await legacy("pending_review", "video"), key = randomUUID(), fields = { action: "approve", expected_version: 1, reason };
    const first = await request(`/api/admin/content-publications/${item.id}`, "PATCH", fields, moderator, key); expect(first.status).toBe(200);
    await database.query("delete from creation_assets where project_id=$1::uuid", [item.id]);
    const before = await snapshot(item.id); expect(await request(`/api/admin/content-publications/${item.id}`, "PATCH", fields, moderator, key)).toEqual(first);
    expect(await snapshot(item.id)).toEqual(before);
  });
  it("still permits platform rejection of an invalid video source", async () => {
    const item = await legacy("pending_review");
    expect(await request(`/api/admin/content-publications/${item.id}`, "PATCH", { action: "reject", reason }, moderator)).toMatchObject({ status: 200, body: { publication_status: "rejected" } });
  });
  it("rejects an appeal approval without changing appeal or creation state when source is an image", async () => {
    const item = await legacy("rejected"), appealId = await appeal(item.id);
    await rejectsUnchanged(item.id, () => request(`/api/admin/content-publication-appeals/${appealId}`, "PATCH", { action: "approve", reason }, moderator));
  });
  it("approves an appeal with video role and preserves replay after source removal", async () => {
    const item = await legacy("rejected", "video"), appealId = await appeal(item.id), key = randomUUID(), fields = { action: "approve", reason };
    const first = await request(`/api/admin/content-publication-appeals/${appealId}`, "PATCH", fields, moderator, key);
    expect(first).toMatchObject({ status: 200, body: { status: "approved" } });
    await database.query("delete from creation_assets where project_id=$1::uuid", [item.id]);
    const before = await snapshot(item.id); expect(await request(`/api/admin/content-publication-appeals/${appealId}`, "PATCH", fields, moderator, key)).toEqual(first);
    expect(await snapshot(item.id)).toEqual(before);
  });
  it("still permits appeal rejection with an invalid source", async () => {
    const item = await legacy("rejected"), appealId = await appeal(item.id);
    expect(await request(`/api/admin/content-publication-appeals/${appealId}`, "PATCH", { action: "reject", reason }, moderator)).toMatchObject({ status: 200, body: { status: "rejected" } });
  });
  it.each(["restore", "dismiss"])("rejects %s that would make an invalid legacy video publicly visible", async action => {
    const item = await legacy("published"), reportId = await report(item.id);
    await database.query("update creation_projects set moderation_status=$2 where id=$1::uuid", [item.id, action === "restore" ? "hidden" : "reviewing"]);
    await rejectsUnchanged(item.id, () => request(`/api/admin/content-cases/creation/${item.id}`, "PATCH", { action, reason, report_id: reportId }, moderator));
  });
  it.each(["restore", "dismiss"])("permits %s with video role and keeps original moderation replay after source removal", async action => {
    const item = await legacy("published", "video"), reportId = await report(item.id), key = randomUUID(), fields = { action, reason, report_id: reportId };
    await database.query("update creation_projects set moderation_status=$2 where id=$1::uuid", [item.id, action === "restore" ? "hidden" : "reviewing"]);
    const first = await request(`/api/admin/content-cases/creation/${item.id}`, "PATCH", fields, moderator, key);
    expect(first).toMatchObject({ status: 200, body: { to_status: "active" } });
    await database.query("delete from creation_assets where project_id=$1::uuid", [item.id]);
    const before = await snapshot(item.id); expect(await request(`/api/admin/content-cases/creation/${item.id}`, "PATCH", fields, moderator, key)).toEqual(first);
    expect(await snapshot(item.id)).toEqual(before);
  });
  it("still permits hiding a legacy video with the wrong asset role", async () => {
    const item = await legacy("published"), reportId = await report(item.id);
    expect(await request(`/api/admin/content-cases/creation/${item.id}`, "PATCH", { action: "hide", reason, report_id: reportId }, moderator)).toMatchObject({ status: 200, body: { to_status: "hidden" } });
  });
  it("does not bypass current platform permission on an otherwise valid approval", async () => {
    const item = await legacy("pending_review", "video"), before = await snapshot(item.id);
    expect((await request(`/api/admin/content-publications/${item.id}`, "PATCH", { action: "approve", reason }, other)).status).toBe(403);
    expect(await snapshot(item.id)).toEqual(before);
  });
  it.each(["delete", "change-role"])("holds the referenced asset stable against concurrent %s until publication commits", async action => {
    const id = await draft(), saved = await asset(id, "video"), entered = deferred(), release = deferred();
    const scoped: Database = { query: database.query.bind(database), health: database.health.bind(database), close: async () => {},
      run: operation => database.run(tx => operation({ async query<Row extends object = Record<string, unknown>>(statement: string, parameters?: readonly unknown[]): Promise<DatabaseQueryResult<Row>> {
        const result = await tx.query<Row>(statement, parameters);
        if (statement.includes("from creation_assets a")) { entered.resolve(); await release.promise; }
        return result;
      } })),
    };
    const service = createContentCommunityService(createPostgresContentRepository(scoped));
    const key = randomUUID(), pending = service.publish(owner, id, { ...publication(saved.reference), idempotency_key: key }, key);
    try {
      await entered.promise;
      await expect(database.run(async tx => {
        await tx.query("set local lock_timeout='150ms'");
        await tx.query(action === "delete" ? "delete from creation_assets where id=$1::uuid" : "update creation_assets set asset_type='image' where id=$1::uuid", [saved.id]);
      })).rejects.toMatchObject({ code: "55P03" });
    } finally { release.resolve(); }
    expect(await pending).toMatchObject({ item: { publication_status: "published" } });
  });
  it("rejects a source deleted before the publication reference read", async () => {
    const id = await draft(), saved = await asset(id, "video");
    await database.query("delete from creation_assets where id=$1::uuid", [saved.id]);
    await rejectsUnchanged(id, () => request(`/api/content/publications/${id}`, "PATCH", publication(saved.reference)), "CONTENT_ASSET_OWNERSHIP_CONFLICT");
  });
});
