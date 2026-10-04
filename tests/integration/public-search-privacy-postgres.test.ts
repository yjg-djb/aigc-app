// @vitest-environment node
import { randomUUID } from "node:crypto";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { createMobileApiClient } from "../../apps/mobile/src/platform/network/apiClient.ts";
import { createPublicCatalogRepository } from "../../apps/mobile/src/shared/catalog/publicCatalogRepository.ts";
import { createPublicCatalogRoutes } from "../../server/api/routes/public-catalog-routes.ts";
import { send, sendError } from "../../server/api/http.mjs";
import type { IdentityPrincipal } from "../../server/context/account.ts";
import { createPublicCatalogService } from "../../server/orchestration/public-catalog-service.ts";
import { createPostgresAccountRepository } from "../../server/storage/postgres/account-repository.ts";
import { createPostgresCatalogReadRepository } from "../../server/storage/postgres/catalog-read-repository.ts";
import { createPostgresDatabase } from "../../server/storage/postgres/database.ts";
import { applyPostgresMigrations } from "../../server/storage/postgres/migrations.ts";
import { postgresSchemaMigrations } from "../../server/storage/postgres/schema-migrations.ts";

const databaseUrl = process.env.AGENT_APP_TEST_DATABASE_URL ?? process.env.TEST_DATABASE_URL;
const suite = databaseUrl ? describe : describe.skip;
const databaseName = `search_privacy_test_${randomUUID().replaceAll("-", "")}`;
type SearchType = "creator" | "all" | "content";
let admin: ReturnType<typeof createPostgresDatabase>;
let database: ReturnType<typeof createPostgresDatabase>;
let accounts: ReturnType<typeof createPostgresAccountRepository>;
let service: ReturnType<typeof createPublicCatalogService>;
let databaseCreated = false;

function principal(id: string, name: string): IdentityPrincipal {
  return { accountId: id, subject: id, issuer: "https://synthetic.example.test", email: null,
    displayName: name, avatarUrl: null, role: "consumer", assuranceLevel: "aal1", authenticationMethods: [] };
}

async function setDiscoverable(id: string, discoverable: boolean) {
  const { preferences } = await accounts.getCenter(id);
  const receipt = await accounts.updatePreferences(id, {
    ...preferences, expected_version: preferences.version,
    discoverable_profile: discoverable, idempotency_key: randomUUID(),
  }, randomUUID());
  expect(receipt.item.discoverable_profile).toBe(discoverable);
}

async function creator(name: string, visibility: "default" | "hidden" | "legacy" = "default") {
  const id = randomUUID(), workId = randomUUID();
  await accounts.ensureIdentity(principal(id, name));
  await database.query("update profiles set updated_at='2026-10-04T00:00:00.123456Z' where id=$1", [id]);
  await database.query(`insert into creation_projects
    (id,user_id,public_title,public_body,content_kind,publication_status,moderation_status,visibility,published_at)
    values ($1,$2,'公开作品','已公开的作品说明','design','published','active','public','2026-10-04T00:00:00.123456Z')`, [workId, id]);
  if (visibility === "hidden") await setDiscoverable(id, false);
  if (visibility === "legacy") await database.query("delete from account_preferences where user_id=$1", [id]);
  return { id, workId };
}

function search(query: string, type: SearchType, cursor: string | null = null, limit = "20", authenticated = false) {
  return service.search({ query, type, cursor, limit, authenticated });
}

async function collect(query: string, type: SearchType, firstCursor: string | null = null, limit = "3") {
  const items: Awaited<ReturnType<typeof search>>["items"][number][] = [];
  let cursor = firstCursor;
  const seenCursors = new Set<string>();
  for (let pageNumber = 0; pageNumber < 50; pageNumber += 1) {
    const page = await search(query, type, cursor, limit);
    expect(page.items.length).toBeLessThanOrEqual(Number(limit));
    items.push(...page.items);
    cursor = page.next_cursor;
    if (!cursor) return items;
    expect(seenCursors.has(cursor)).toBe(false);
    seenCursors.add(cursor);
  }
  throw new Error("Search pagination did not terminate");
}

suite.sequential("public search applies account discovery preferences in PostgreSQL", () => {
  beforeAll(async () => {
    const connection = new URL(databaseUrl!);
    if (!["localhost", "127.0.0.1", "[::1]"].includes(connection.hostname)) {
      throw new Error("Search privacy tests require a loopback PostgreSQL instance");
    }
    admin = createPostgresDatabase({ connectionString: connection.toString() });
    await admin.query(`create database ${databaseName}`);
    databaseCreated = true;
    connection.pathname = `/${databaseName}`;
    database = createPostgresDatabase({ connectionString: connection.toString() });
    await applyPostgresMigrations(database, postgresSchemaMigrations);
    accounts = createPostgresAccountRepository(database);
    service = createPublicCatalogService(createPostgresCatalogReadRepository(database));
  }, 90_000);

  afterAll(async () => {
    await database?.close();
    if (admin) {
      try { if (databaseCreated) await admin.query(`drop database ${databaseName}`); }
      finally { await admin.close(); }
    }
  });

  it("keeps the existing opt-in default and legacy profiles without preference rows searchable", async () => {
    const current = await creator("默认发现设计师"), legacy = await creator("默认发现旧设计师", "legacy");
    expect((await accounts.getCenter(current.id)).preferences.discoverable_profile).toBe(true);
    const page = await search("默认发现", "creator");
    expect(new Set(page.items.map(item => item.id))).toEqual(new Set([current.id, legacy.id]));
  });

  it.each([
    { type: "creator" as const, authenticated: false },
    { type: "all" as const, authenticated: false },
    { type: "creator" as const, authenticated: true },
    { type: "all" as const, authenticated: true },
  ])("excludes an opted-out creator from $type searches (authenticated=$authenticated)", async ({ type, authenticated }) => {
    const query = `关闭搜索${type}${authenticated}`, hidden = await creator(query, "hidden");
    const page = await search(query, type, null, "20", authenticated);
    expect(page.items.filter(item => item.type === "creator").map(item => item.id)).not.toContain(hidden.id);
    expect(page.suggestions).not.toContain(query);
  });

  it("restores discovery after a real preference write and leaves published work search public", async () => {
    const query = "恢复搜索设计师", owner = await creator(query);
    expect((await search(query, "creator")).items.map(item => item.id)).toContain(owner.id);
    await setDiscoverable(owner.id, false);
    expect((await search(query, "creator")).items).toEqual([]);
    expect((await search(query, "content")).items.map(item => item.id)).toContain(owner.workId);
    const hiddenAll = await search(query, "all");
    expect(hiddenAll.items.map(item => `${item.type}:${item.id}`)).toEqual([`content:${owner.workId}`]);
    await setDiscoverable(owner.id, true);
    expect((await search(query, "creator")).items.map(item => item.id)).toContain(owner.id);
    expect(new Set((await search(query, "all")).items.map(item => `${item.type}:${item.id}`)))
      .toEqual(new Set([`creator:${owner.id}`, `content:${owner.workId}`]));
  });

  it("keeps creator and all-result cursors complete and duplicate-free around filtered same-time rows", async () => {
    const query = "分页隐私设计师", expectedCreators: string[] = [], expectedWorks: string[] = [];
    for (let index = 0; index < 23; index += 1) {
      const hidden = index % 3 === 0;
      const owner = await creator(`${query}${index}`, hidden ? "hidden" : index === 1 ? "legacy" : "default");
      expectedWorks.push(`content:${owner.workId}`);
      if (!hidden) expectedCreators.push(`creator:${owner.id}`);
    }
    for (const type of ["creator", "all"] as const) {
      const items = await collect(query, type);
      const keys = items.map(item => `${item.type}:${item.id}`);
      expect(keys).toHaveLength(new Set(keys).size);
      expect(new Set(keys)).toEqual(new Set(type === "creator" ? expectedCreators : [...expectedCreators, ...expectedWorks]));
    }
  });

  it("rechecks a pending creator's preference on the next cursor request without hiding their public work", async () => {
    const query = "续页更新设计师";
    for (let index = 0; index < 5; index += 1) await creator(`${query}${index}`);
    const before = await collect(query, "creator", null, "1"), first = await search(query, "creator", null, "1");
    const hiddenId = before[1]!.id;
    if (typeof hiddenId !== "string") throw new Error("Search result lacks a creator ID");
    expect(first.next_cursor).not.toBeNull();
    await setDiscoverable(hiddenId, false);
    const remaining = await collect(query, "creator", first.next_cursor, "1");
    expect([first.items[0]!.id, ...remaining.map(item => item.id)])
      .toEqual(before.filter(item => item.id !== hiddenId).map(item => item.id));
    expect((await collect(query, "content")).length).toBe(5);
    await setDiscoverable(hiddenId, true);
    expect((await collect(query, "creator", null, "1")).map(item => item.id)).toEqual(before.map(item => item.id));
  });

  it("serves the filtered anonymous HTTP result through the mobile typed decoder", async () => {
    const query = "手机隐私设计师", hidden = await creator(query, "hidden"), visible = await creator(`${query}公开`);
    const route = createPublicCatalogRoutes(service, send);
    const server = createServer(async (req, res) => {
      res.setHeader("X-Request-Id", randomUUID());
      try { if (!await route({ req, res, url: new URL(req.url!, "http://localhost") })) send(res, 404, {}); }
      catch (error) { sendError(res, error); }
    });
    await new Promise<void>(resolve => server.listen(0, "127.0.0.1", resolve));
    try {
      const origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
      const mobile = createPublicCatalogRepository(createMobileApiClient({
        configuration: { status: "configured", baseUrl: origin, timeoutMs: 5000 },
        metadata: { platform: "ios", version: "test" },
        sessionProvider: { readAccessSession: async () => null, recoverAccessSession: async () => null },
      }));
      const result = await mobile.search({ query, type: "all" });
      expect(result.value.items.filter(item => item.type === "creator").map(item => item.id)).toEqual([visible.id]);
      expect(result.value.items.filter(item => item.type === "content").map(item => item.id)).toContain(hidden.workId);
      expect(result.requestId).toBeTruthy();
    } finally {
      await new Promise<void>((resolve, reject) => server.close(error => error ? reject(error) : resolve()));
    }
  });
});
