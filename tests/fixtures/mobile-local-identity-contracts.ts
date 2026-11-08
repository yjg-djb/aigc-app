import { randomUUID } from "node:crypto";
import { execFileSync } from "node:child_process";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { Database } from "../../server/core/database.ts";
import { createPostgresDatabase } from "../../server/storage/postgres/database.ts";
import { startLocalCandidate } from "../../scripts/local-candidate-runtime.ts";
import { startLocalCandidateIdentity } from "../../scripts/local-candidate-identity.ts";
import { createLocalCandidateSeed, seedLocalCandidateCatalog } from "../../scripts/local-candidate-seed.ts";
import { createMobileApiClient } from "../../apps/mobile/src/platform/network/apiClient.ts";
import { createPublicCatalogRepository } from "../../apps/mobile/src/shared/catalog/publicCatalogRepository.ts";
import { assessRuntimeReadiness, createRuntimeReadinessRepository } from "../../apps/mobile/src/shared/api/runtimeReadinessRepository.ts";

export function registerMobileLocalIdentityContracts() {
  const connection = process.env.TEST_DATABASE_URL;
  (connection ? describe : describe.skip).sequential("owned local JWT identity and synthetic commerce environment", () => {
    let control: Database, database: Database, runtime: Awaited<ReturnType<typeof startLocalCandidate>> | undefined;
    let identity: Awaited<ReturnType<typeof startLocalCandidateIdentity>> | undefined, databaseUrl: string, created = false;
    const name = `ido_mobile_candidate_${randomUUID().replaceAll("-", "")}`, seed = createLocalCandidateSeed();
    const releaseSha = execFileSync("git", ["rev-parse", "HEAD"], { encoding: "utf8" }).trim();
    const start = () => startLocalCandidate(process.cwd(), { databaseUrl, releaseSha, identity: identity!.configuration });
    const client = (token?: string) => createMobileApiClient({ configuration: { status: "configured", baseUrl: runtime!.baseUrl, timeoutMs: 5000 },
      metadata: { platform: "android", version: "local-identity-contract" }, sessionProvider: {
        async readAccessSession() { return token ? { accessToken: token, sessionBinding: "synthetic-session" } : null; },
        async recoverAccessSession() { return null; },
      } });
    const buyer = (id: string) => client(identity!.issue(id));
    let orderId: string, addressId: string, cartId: string, checkout: object;
    const orderKey = randomUUID();
    beforeAll(async () => {
      const url = new URL(connection!);
      if (url.protocol !== "postgresql:" || url.hostname !== "127.0.0.1" || !url.port || url.pathname !== "/aigc_app_test" || url.username !== "postgres"
        || !/^[a-f0-9]{64}$/u.test(url.password) || url.search || url.hash) throw Error("LOCAL_CANDIDATE_PARENT_NOT_ISOLATED");
      control = createPostgresDatabase({ connectionString: connection! });
      await control.query(`create database ${name} template template0`); created = true;
      url.pathname = `/${name}`; databaseUrl = url.href; database = createPostgresDatabase({ connectionString: databaseUrl });
      identity = await startLocalCandidateIdentity(); runtime = await start();
      await seedLocalCandidateCatalog(database, seed);
    }, 30000);
    afterAll(async () => {
      try { await runtime?.stop(); if (runtime) expect(runtime.isStopped()).toBe(true); }
      finally {
        try { await identity?.stop(); if (identity) expect(identity.isStopped()).toBe(true); }
        finally {
          try { await database?.close(); }
          finally {
            try { if (created) { await control.query(`drop database ${name} with (force)`); expect((await control.query("select datname from pg_database where datname=$1", [name])).rows).toHaveLength(0); } }
            finally { await control?.close(); }
          }
        }
      }
    });
    it("authenticates A/B through actual HTTP JWKS and installs distinct server profiles while AI stays blocked", async () => {
      for (const id of [seed.buyerA, seed.buyerB]) {
        const result = await buyer(id).requestWithMetadata("/api/account");
        expect(result.data).toMatchObject({ profile: { display_name: "合成消费者", account_status: "active" } }); expect(result.requestId).toBeTruthy();
      }
      expect(identity!.keyReads()).toBeGreaterThan(0);
      const snapshots = await createRuntimeReadinessRepository(client()).getSnapshots();
      expect(assessRuntimeReadiness(snapshots, "protected-core").status).toBe("ready");
      expect(assessRuntimeReadiness(snapshots, "ai").status).toBe("blocked");
      expect((await database.query("select id from profiles where id=any($1::uuid[])", [[seed.buyerA, seed.buyerB]])).rows).toHaveLength(2);
    });
    it("rejects absent, wrong-audience, wrong-issuer, expired and tampered tokens without creating an account", async () => {
      const id = randomUUID();
      const valid = identity!.issue(id), [header, payload, signature] = valid.split(".");
      const tampered = `${header}.${payload}.${signature![0] === "A" ? "B" : "A"}${signature!.slice(1)}`;
      for (const token of [identity!.issue(id, { audience: "different-audience" }), identity!.issue(id, { issuer: "https://other.example.test" }), identity!.issue(id, { expiresAt: Math.floor(Date.now() / 1000) - 120 }), tampered]) {
        await expect(client(token).request("/api/account", { replayPolicy: "never" })).rejects.toMatchObject({ status: 401 });
      }
      await expect(client().request("/api/account", { auth: "none" })).rejects.toMatchObject({ status: 401 });
      expect((await database.query("select id from profiles where id=$1", [id])).rows).toHaveLength(0);
    });
    it("reads seeded catalog and creates A's address/cart through the real mobile HTTP client, isolated from B", async () => {
      const a = buyer(seed.buyerA), b = buyer(seed.buyerB);
      const product = await createPublicCatalogRepository(client()).getProductDetail(seed.product);
      expect(product.value.product.id).toBe(seed.product); expect(product.requestId).toBeTruthy();
      const address = await a.request<{ id: string }>("/api/addresses", { method: "POST", idempotencyKey: randomUUID(), body: { recipient: "合成A", phone: "00000000000", detail: "仅本地合成地址", isDefault: true } }); addressId = address.id;
      const cart = await a.request<{ id: string }>("/api/cart", { method: "POST", idempotencyKey: randomUUID(), body: { productId: seed.product, variantId: seed.variant, quantity: 2 } }); cartId = cart.id;
      const snapshot = await a.request<{ cart_version: string; items: { products: { base_price: number; price_version: string } }[] }>("/api/cart");
      expect(snapshot.items[0]?.products).toMatchObject({ base_price: 35, price_version: seed.priceVersion });
      expect(await b.request("/api/addresses")).toMatchObject({ items: [] }); expect(await b.request("/api/cart")).toMatchObject({ items: [] });
      for (const path of [`/api/addresses/${addressId}`, `/api/cart/${cartId}`]) await expect(b.request(path)).rejects.toMatchObject({ status: 404 });
      checkout = { items: [{ product_id: seed.product, variant_id: seed.variant, quantity: 2, expected_price_version: seed.priceVersion }], addressId, expectedCartVersion: snapshot.cart_version, note: "本地合成待支付订单" };
    });
    it("creates a pending order through server checkout authority and replays its original key without reserving twice", async () => {
      const a = buyer(seed.buyerA);
      await a.request("/api/orders/preflight", { method: "POST", body: checkout });
      const first = await a.requestWithMetadata<{ id: string; status: string; payment_status: string; total: number }>("/api/orders", { method: "POST", body: checkout, idempotencyKey: orderKey });
      orderId = first.data.id; expect(first.data).toMatchObject({ status: "pending_payment", payment_status: "unpaid", total: 75 }); expect(first.idempotencyReplayed).toBe(false);
      const repeated = await a.requestWithMetadata("/api/orders", { method: "POST", body: checkout, idempotencyKey: orderKey });
      expect(repeated.data).toEqual(first.data); expect(repeated.idempotencyReplayed).toBe(true);
      expect((await database.query("select stock from product_variants where id=$1", [seed.variant])).rows[0]).toEqual({ stock: 8 });
      expect((await database.query("select id from orders")).rows).toEqual([{ id: orderId }]);
    });
    it("keeps order detail/original-key reads scoped to the owner and refuses consumer admin access", async () => {
      const a = buyer(seed.buyerA), b = buyer(seed.buyerB);
      expect(await a.request(`/api/orders/${orderId}`)).toMatchObject({ id: orderId, payment_status: "unpaid" });
      expect(await a.request(`/api/orders/by-idempotency/${orderKey}`)).toMatchObject({ id: orderId });
      for (const path of [`/api/orders/${orderId}`, `/api/orders/by-idempotency/${orderKey}`]) await expect(b.request(path)).rejects.toMatchObject({ status: 404 });
      expect(await b.request("/api/orders")).toMatchObject({ items: [] });
      // Since the separate management identity (09-13), /api/admin authenticates only with that provider; this consumer
      // candidate has none, so a consumer token is refused before any admin route (503). Was 403 before; stale since.
      await expect(a.request("/api/admin/orders")).rejects.toMatchObject({ status: 503, code: "MANAGEMENT_IDENTITY_NOT_CONFIGURED" });
    });
    it("replays seed without resetting reservations, refuses foreign/drifted content and preserves authority across restart", async () => {
      await seedLocalCandidateCatalog(database, seed);
      await expect(seedLocalCandidateCatalog(database, createLocalCandidateSeed())).rejects.toThrow("LOCAL_SEED_CONTENT_CONFLICT");
      try {
        await database.query("update products set name='drift' where id=$1", [seed.product]);
        await expect(seedLocalCandidateCatalog(database, seed)).rejects.toThrow("LOCAL_SEED_CONTENT_CONFLICT");
        expect((await database.query("select name from products where id=$1", [seed.product])).rows[0]).toEqual({ name: "drift" });
      } finally { await database.query("update products set name='合成候选商品' where id=$1", [seed.product]); }
      await runtime!.stop(); expect(runtime!.isStopped()).toBe(true); runtime = await start();
      expect(await buyer(seed.buyerA).request(`/api/orders/${orderId}`)).toMatchObject({ id: orderId, payment_status: "unpaid" });
      expect((await database.query("select stock from product_variants where id=$1", [seed.variant])).rows[0]).toEqual({ stock: 8 });
      const health = await client().request("/api/health", { auth: "none" });
      expect(health).toMatchObject({ paymentConfigured: false, refundConfigured: false, aiRealUserTrafficAllowed: false });
    }, 30000);
  });
}
