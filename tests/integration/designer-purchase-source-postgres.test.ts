// @vitest-environment node
import { randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { Database, QueryExecutor } from "../../server/core/database.ts";
import { createPostgresDatabase } from "../../server/storage/postgres/database.ts";
import { applyPostgresMigrations } from "../../server/storage/postgres/migrations.ts";
import { managementAppRuntimeMigrations, tryOnAppRuntimeMigrations } from "../../server/candidates/agent-app-migrations.ts";
import { createDesignerSessionService } from "../../server/candidates/designer-session-service.ts";
import { createPostgresConfirmedDesignRepository } from "../../server/storage/postgres/confirmed-design-repository.ts";
import { createPostgresPrivateResultRepository } from "../../server/storage/postgres/ai-private-result-repository.ts";
import { resolveDesignerPurchaseSource, type DesignerPurchaseSelection } from "../../server/storage/postgres/designer-purchase-source.ts";
import { agentAppFixture } from "../fixtures/agent-app-runtime.ts";
import { designerGuide } from "../fixtures/designer-guide.ts";

const url = process.env.DESIGNER_TEST_DATABASE_URL;
if (url !== undefined && url !== "postgresql://agent_app_test:synthetic_only@127.0.0.1:56437/agent_app") throw Error("ISOLATED_DESIGNER_DATABASE_REQUIRED");
describe.skipIf(!url).sequential("confirmed Designer purchase source in PostgreSQL", () => {
  let database: Database, admin: Database;
  const name = `purchase_source_${randomUUID().replaceAll("-", "")}`, cleanups: (() => Promise<void>)[] = [];
  beforeAll(async () => {
    admin = createPostgresDatabase({ connectionString: url! }); await admin.query(`create database ${name}`);
    const connection = new URL(url!); connection.pathname = `/${name}`;
    database = createPostgresDatabase({ connectionString: connection.toString() });
    await applyPostgresMigrations(database, tryOnAppRuntimeMigrations);
    await database.query(await readFile("ido-ai-engine/backend/migrations/0003_durable_creative_tasks.sql", "utf8"));
    await applyPostgresMigrations(database, managementAppRuntimeMigrations);
  }, 60000);
  afterAll(async () => {
    for (const close of cleanups.reverse()) await close();
    await database?.close();
    if (admin) { await admin.query(`drop database if exists ${name}`); await admin.close(); }
  });

  async function setup(merchant = true) {
    const h = await agentAppFixture(database); cleanups.push(h.close);
    const store = randomUUID(), product = randomUUID(), category = randomUUID();
    if (merchant) {
      await database.query("insert into product_categories(id,name,slug) values($1::uuid,'服装',$1)", [category]);
      await database.query("insert into stores(id,owner_id,name,slug,store_type,status,qualification_expires_at) values($1::uuid,$2::uuid,'原店铺',$1,'merchant','active',clock_timestamp()+interval '1 day')", [store, h.userId]);
      await database.query("insert into products(id,store_id,category_id,name,category,base_price,status) values($1::uuid,$2::uuid,$3::uuid,'原商品','服装',10,'active')", [product, store, category]);
    }
    const service = createDesignerSessionService(database, h.policies.creative, {
      engine: { guideConfigured: true, guideProvider: "synthetic", guideModel: "synthetic", guide: async () => designerGuide() },
      allowance: { id: randomUUID(), maximumCalls: 10, dailyUserLimit: 10, expiresAt: new Date(Date.now() + 3600000).toISOString() }, generationEnabled: true,
    });
    const session = (await service.create(h.userId, { idempotencyKey: randomUUID(), template: {
      id: product, title: "客户端名称不能覆盖商家来源", productType: "服装", ...(merchant ? { productId: product } : {}),
    }, attributes: {} })).item;
    async function generate(version = 1, confirm = true): Promise<DesignerPurchaseSelection> {
      await service.turn(h.userId, session.id, { idempotencyKey: randomUUID(), expectedVersion: version, message: "蓝色夹克，保留口袋", attributes: {} });
      await service.runOnce();
      const generated = await service.generate(h.userId, session.id, { idempotencyKey: randomUUID(), expectedVersion: version + 1, expectedPriceVersion: h.policies.creative.priceVersion });
      await h.runtime().scheduler.runOnce();
      const task = await h.runtime().service.get(h.userId, generated.item.id);
      expect(task.state).toBe("completed"); expect(task.design).not.toBeNull();
      const choice = { generationId: task.id, ...task.design!, idempotencyKey: randomUUID() };
      const confirmationId = confirm ? (await createPostgresConfirmedDesignRepository(database).confirm(h.userId, choice)).confirmationId : randomUUID();
      return { confirmationId, generationId: choice.generationId, taskId: choice.taskId, taskVersion: choice.taskVersion, identitySha256: choice.identitySha256 };
    }
    const choice = await generate();
    return { h, product, store, session, choice, generate, service,
      resolve: (selection = choice, user = h.userId) => database.run(tx => resolveDesignerPurchaseSource(tx, user, selection)) };
  }

  it("resolves persisted merchant origin and the exact confirmed asset without creating commerce state", async () => {
    const t = await setup();
    const counts = () => database.query("select (select count(*) from creation_projects)::text creations,(select count(*) from cart_items)::text carts,(select count(*) from orders)::text orders");
    const before = await counts(), source = await t.resolve();
    expect(source).toMatchObject({ ...t.choice, userId: t.h.userId, sessionId: t.session.id, sessionVersion: 2, productId: t.product, storeId: t.store,
      asset: { generationId: t.choice.generationId, userId: t.h.userId } });
    expect(source).not.toHaveProperty("creationId"); expect(source).not.toHaveProperty("price");
    expect(source.asset).not.toHaveProperty("url");
    const extra = { ...t.choice, creationId: randomUUID(), price: 0, url: "https://synthetic.invalid/untrusted" };
    expect(await t.resolve(extra)).toEqual(source);
    expect((await counts()).rows).toEqual(before.rows);
    expect(await t.resolve()).toEqual(source);
  });

  it("keeps two generations of one SKU distinct after the session advances", async () => {
    const t = await setup(), first = await t.resolve(), secondChoice = await t.generate(2);
    expect(secondChoice.generationId).not.toBe(t.choice.generationId);
    expect(await t.resolve()).toEqual(first);
    expect(await t.resolve(secondChoice)).toMatchObject({ ...secondChoice, sessionVersion: 3, productId: t.product, storeId: t.store });
    await expect(t.resolve({ ...t.choice, confirmationId: secondChoice.confirmationId })).rejects.toMatchObject({ code: "AI_DESIGNER_PURCHASE_SOURCE_UNAVAILABLE" });
  });

  it("retains historical origin when mutable session labels change", async () => {
    const t = await setup(), first = await t.resolve();
    await database.query("update ai_designer_sessions set template=jsonb_set(template,'{productId}',to_jsonb($2::text)) where id=$1::uuid", [t.session.id, randomUUID()]);
    expect(await t.resolve()).toEqual(first);
  });

  it("rejects another account and unconfirmed generations", async () => {
    const t = await setup();
    await expect(t.resolve(t.choice, t.h.foreign)).rejects.toMatchObject({ code: "AI_DESIGNER_PURCHASE_SOURCE_UNAVAILABLE" });
    const unconfirmed = await t.generate(2, false);
    await expect(t.resolve(unconfirmed)).rejects.toMatchObject({ code: "AI_DESIGNER_PURCHASE_SOURCE_UNAVAILABLE" });
  });

  it.each(["taskId", "taskVersion", "identitySha256"] as const)("rejects changed selection %s", async key => {
    const t = await setup();
    const changed = { ...t.choice, [key]: key === "taskVersion" ? t.choice.taskVersion + 1 : key === "taskId" ? randomUUID() : "a".repeat(64) };
    await expect(t.resolve(changed)).rejects.toMatchObject({ code: "AI_DESIGNER_PURCHASE_SOURCE_CONFLICT" });
  });

  it("does not invent a merchant origin for local templates", async () => {
    const t = await setup(false);
    await expect(t.resolve()).rejects.toMatchObject({ code: "AI_DESIGNER_MERCHANT_SOURCE_REQUIRED" });
  });

  it("does not reinterpret a non-Designer generation as a merchant creation", async () => {
    const t = await setup(), input = t.h.createInput();
    expect((await t.h.request("/api/ai/agent-tasks/creative", input)).status).toBe(202);
    await t.h.runtime().scheduler.runOnce();
    const task = await t.h.runtime().service.get(t.h.userId, input.idempotencyKey);
    expect(task.state).toBe("completed");
    const choice = { generationId: task.id, ...task.design!, idempotencyKey: randomUUID() };
    const confirmation = await createPostgresConfirmedDesignRepository(database).confirm(t.h.userId, choice);
    await expect(t.resolve({ ...choice, confirmationId: confirmation.confirmationId })).rejects.toMatchObject({ code: "AI_DESIGNER_PURCHASE_SOURCE_UNAVAILABLE" });
  });

  it("rejects revoked results and inactive accounts", async () => {
    const t = await setup();
    await createPostgresPrivateResultRepository(database).revoke(t.h.userId, t.choice.generationId);
    await expect(t.resolve()).rejects.toMatchObject({ code: "AI_DESIGNER_PURCHASE_SOURCE_UNAVAILABLE" });
    const other = await setup();
    await database.query("update profiles set account_status='suspended' where id=$1::uuid", [other.h.userId]);
    await expect(other.resolve()).rejects.toMatchObject({ code: "AI_DESIGNER_PURCHASE_SOURCE_UNAVAILABLE" });
  });

  it("holds the private-result revocation lock for the caller's capture transaction", async () => {
    const t = await setup();
    await database.run(async tx => {
      await resolveDesignerPurchaseSource(tx, t.h.userId, t.choice);
      await expect(database.run(async competing => {
        await competing.query("set local lock_timeout='200ms'");
        const bound: Database = { query: (sql, params) => competing.query(sql, params), run: work => work(competing),
          health: () => database.health(), close: async () => { throw Error("CALLER_OWNS_CONNECTION"); } };
        await createPostgresPrivateResultRepository(bound).revoke(t.h.userId, t.choice.generationId);
      })).rejects.toMatchObject({ code: "55P03" });
    });
    await createPostgresPrivateResultRepository(database).revoke(t.h.userId, t.choice.generationId);
    await expect(t.resolve()).rejects.toMatchObject({ code: "AI_DESIGNER_PURCHASE_SOURCE_UNAVAILABLE" });
  });

  it.each(["template", "version", "fingerprint", "brief"])("rejects inconsistent %s evidence returned by the database boundary", async fault => {
    const t = await setup();
    await expect(database.run(tx => {
      const corrupt: QueryExecutor = { async query<Row extends object>(sql: string, params?: readonly unknown[]) {
        const result = await tx.query<Record<string, unknown>>(sql, params);
        if (!sql.startsWith("select d.session_id")) return result as { rows: Row[]; rowCount: number };
        const rows = structuredClone(result.rows);
        const row = rows[0]!, snapshot = row.snapshot as { template: { productId: string } };
        if (fault === "template") snapshot.template.productId = randomUUID();
        if (fault === "version") row.session_version = 900;
        if (fault === "fingerprint") row.command_fingerprint = "a".repeat(64);
        if (fault === "brief") row.brief_json = "{}";
        return { rows: rows as Row[], rowCount: result.rowCount };
      } };
      return resolveDesignerPurchaseSource(corrupt, t.h.userId, t.choice);
    })).rejects.toMatchObject({ code: "AI_DESIGNER_PURCHASE_SOURCE_CONFLICT" });
  });
});
