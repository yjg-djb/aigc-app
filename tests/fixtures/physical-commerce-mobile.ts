import { randomUUID } from "node:crypto";
import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import { createCommerceRoutes } from "../../server/api/routes/commerce-routes.ts";
import { createCommerceService } from "../../server/orchestration/commerce-service.ts";
import { createPostgresCommerceRepository } from "../../server/storage/postgres/commerce-repository.ts";
import { createCommerceRepository } from "../../apps/mobile/src/shared/commerce/commerceRepository.ts";
import type { IdentityPrincipal } from "../../server/context/account.ts";
import { createPostgresDatabase } from "../../server/storage/postgres/database.ts";
import { applyPostgresMigrations } from "../../server/storage/postgres/migrations.ts";
import { postgresSchemaMigrations } from "../../server/storage/postgres/schema-migrations.ts";
import { createPhysicalCommerceCandidate, type PhysicalCommerceCandidateOptions } from "../../server/orchestration/physical-commerce-candidate.ts";
import { createPhysicalCommerceCandidateRoutes } from "../../server/api/routes/physical-commerce-candidate-routes.ts";
import { physicalCommerceRepositories } from "./physical-commerce-candidate.ts";
import { createWechatpayCandidateFixture } from "./wechatpay-candidate.ts";
import { createAlipayCandidateFixture } from "./alipay-candidate.ts";
import { createMobileApiClient } from "../../apps/mobile/src/platform/network/apiClient.ts";
import { createPhysicalCommercePaymentRuntime } from "../../apps/mobile/src/shared/payments/paymentRuntime.ts";
import type { PhysicalPaymentAdapter } from "../../apps/mobile/src/platform/payments/physicalPaymentAdapter.ts";

export function deferred<T>() { let resolve!: (value: T) => void; const promise = new Promise<T>(done => { resolve = done; }); return { promise, resolve }; }

/** Actual loopback HTTP/PG/signatures; only external provider/native and identity tokens are synthetic. */
export async function physicalCommerceMobileFixture(databaseUrl: string) {
  const database = createPostgresDatabase({ connectionString: databaseUrl, applicationName: "d3-mobile-c255", maxConnections: 6 });
  await applyPostgresMigrations(database, postgresSchemaMigrations);
  const repositories = physicalCommerceRepositories(database);
  const commerceService = createCommerceService(createPostgresCommerceRepository(database));
  const principal: IdentityPrincipal = { accountId: randomUUID(), subject: randomUUID(), issuer: "synthetic-d3", email: null, displayName: "Synthetic D3", avatarUrl: null, role: "consumer", assuranceLevel: "aal1", authenticationMethods: [] };
  const other = { ...principal, accountId: randomUUID(), subject: randomUUID() };
  await repositories.payments.ensurePrincipal(principal); await repositories.payments.ensurePrincipal(other);
  const storeId = randomUUID();
  await database.query("insert into stores(id,owner_id,name,slug,store_type,status,qualification_expires_at) values($1::uuid,$2::uuid,'Synthetic D3',$3,'merchant','active',now()+interval '1 year')", [storeId, principal.accountId, storeId]);
  const wx = createWechatpayCandidateFixture(), ali = createAlipayCandidateFixture();
  const options: PhysicalCommerceCandidateOptions = { enabled: true, wechatpay: { ...wx.options, refundNotifyUrl: "https://merchant.example.test/api/payments/refunds/provider-events/wechatpay", reason: "Synthetic refund", workerId: "d3-wx" }, alipay: { ...ali.options, reason: "Synthetic refund", workerId: "d3-ali" } };
  let candidate = createPhysicalCommerceCandidate(repositories, options)!;
  const requests: { path: string; method: string; key?: string; token?: string }[] = [];
  let hold: { entered: ReturnType<typeof deferred<void>>; release: ReturnType<typeof deferred<void>> } | null = null, revoked = false, loseCreate = false;
  const server = createServer(async (req, res) => {
    const url = new URL(req.url!, "http://localhost");
    requests.push({ path: url.pathname, method: req.method!, key: String(req.headers["idempotency-key"] ?? ""), token: req.headers.authorization });
    const authenticate = async () => {
      if (!revoked && req.headers.authorization === "Bearer synthetic-owner") return principal;
      if (req.headers.authorization === "Bearer synthetic-other") return other;
      throw Object.assign(new Error("Synthetic session revoked"), { statusCode: 401, code: "SESSION_REVOKED" });
    };
    const readJsonBody = async (request: IncomingMessage) => { const chunks: Buffer[] = []; for await (const chunk of request) chunks.push(Buffer.from(chunk)); return JSON.parse(Buffer.concat(chunks).toString()); };
    const send = (response: ServerResponse, status: number, value: unknown) => {
      response.statusCode = status; response.setHeader("content-type", "application/json");
      if (loseCreate && req.method === "POST" && url.pathname.endsWith("/payment-intents")) { loseCreate = false; response.destroy(); return; }
      if (hold && url.pathname.endsWith("/app-action")) { const gate = hold; hold = null; gate.entered.resolve(); void gate.release.promise.then(() => response.end(JSON.stringify(value))); return; }
      response.end(JSON.stringify(value));
    };
    const route = createPhysicalCommerceCandidateRoutes({ candidate, authenticate, readJsonBody, send });
    const commerceRoute = createCommerceRoutes({ service: commerceService, authenticate, readJsonBody, send });
    try { if (!await route({ req, res, url }) && !await commerceRoute({ req, res, url })) { res.statusCode = 404; res.end("{}"); } }
    catch (error) { const value = error as { statusCode?: number; code?: string }; res.statusCode = value.statusCode ?? 500; res.end(JSON.stringify({ code: value.code ?? "SYNTHETIC_ERROR", message: "Synthetic candidate failure" })); }
  });
  await new Promise<void>(resolve => server.listen(0, "127.0.0.1", resolve));
  const address = server.address(); if (!address || typeof address === "string") throw new Error("Loopback not bound");
  const baseUrl = `http://127.0.0.1:${address.port}`;
  let session: { accessToken: string; sessionBinding: string } | null = { accessToken: "synthetic-owner", sessionBinding: `synthetic-d3-owner-${randomUUID()}` };
  const client = createMobileApiClient({ configuration: { status: "configured", baseUrl, timeoutMs: 5000 }, metadata: { platform: "ios", version: "synthetic-d3" },
    sessionProvider: { readAccessSession: async () => session, recoverAccessSession: async () => null }, fetchImplementation: fetch });
  const config = { enabled: true as const, wechatpay: { appId: wx.options.appId, merchantId: wx.options.merchantId }, alipay: { appId: ali.options.appId, sellerId: ali.options.sellerId, notifyUrl: ali.options.notifyUrl } };
  async function order() {
    const orderId = randomUUID(), fulfillmentId = randomUUID();
    await database.query(`insert into orders(id,order_no,user_id,status,payment_status,subtotal,total,currency,idempotency_key,checkout_request_fingerprint,payment_due_at)
      values($1::uuid,$2,$3::uuid,'pending_payment','unpaid',100,100,'CNY',$4::uuid,$5,now()+interval '30 minutes')`, [orderId, `D3-${orderId}`, principal.accountId, randomUUID(), "c".repeat(64)]);
    await database.query("insert into order_fulfillments(id,order_id,store_id,store_name,status,subtotal) values($1::uuid,$2::uuid,$3::uuid,'Synthetic D3','pending_payment',100)", [fulfillmentId, orderId, storeId]);
    return orderId;
  }
  return { database, repositories, principal, storeId, commerce: createCommerceRepository(client), wx, ali, options, config, client, requests, order,
    runtime: (adapter: PhysicalPaymentAdapter) => createPhysicalCommercePaymentRuntime(config, { client, adapter }),
    binding: () => session?.sessionBinding ?? null,
    switchAccount() { session = { accessToken: "synthetic-other", sessionBinding: `synthetic-d3-other-${randomUUID()}` }; },
    revoke() { revoked = true; },
    loseCreateResponse() { loseCreate = true; },
    restartServerCandidate() { candidate = createPhysicalCommerceCandidate(physicalCommerceRepositories(database), options)!; },
    holdAction() { const gate = { entered: deferred<void>(), release: deferred<void>() }; hold = gate; return gate; },
    async close() { server.closeAllConnections(); await new Promise<void>((resolve, reject) => server.close(error => error ? reject(error) : resolve())); await database.close(); },
  };
}
