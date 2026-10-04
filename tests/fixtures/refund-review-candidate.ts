import { randomUUID } from "node:crypto";
import { Readable } from "node:stream";
import type { IncomingMessage, ServerResponse } from "node:http";
import { vi } from "vitest";
import { readJsonBody, send, sendError } from "../../server/api/http.mjs";
import { createAlipayRefundCandidateRoutes } from "../../server/api/routes/alipay-refund-candidate-routes.ts";
import { createWechatpayRefundCandidateRoutes } from "../../server/api/routes/wechatpay-refund-candidate-routes.ts";
import { createAlipayRefundCandidate } from "../../server/orchestration/alipay-refund-candidate.ts";
import { createWechatpayRefundCandidate } from "../../server/orchestration/wechatpay-refund-candidate.ts";
import { createPostgresAlipayRefundCommandRepository } from "../../server/storage/postgres/alipay-refund-command-repository.ts";
import { createPostgresWechatpayRefundCommandRepository } from "../../server/storage/postgres/wechatpay-refund-command-repository.ts";
import { createPostgresAlipayRefundOperationsRepository } from "../../server/storage/postgres/alipay-refund-operations-repository.ts";
import { createPostgresWechatpayRefundOperationsRepository } from "../../server/storage/postgres/wechatpay-refund-operations-repository.ts";
import { createPostgresWechatpayRefundNotificationRepository } from "../../server/storage/postgres/wechatpay-refund-notification-repository.ts";
import { createRefundReviewApi, type RefundProvider } from "../../src/app/features/admin/refundReviewApi";
import { apiRequestWithMetadata } from "../../src/app/services/httpClient";
import { createAlipayRefundBusinessFixture } from "./alipay-refund-business-contracts.ts";
import { createWechatpayRefundBusinessFixture } from "./wechatpay-refund-business-contracts.ts";
import { createWechatpayRefundNotificationFixture } from "./wechatpay-refund-notification.ts";

type Context = Parameters<typeof createAlipayRefundBusinessFixture>;
export async function createRefundReviewCandidate(provider: RefundProvider, args: Context) {
  let elapsed = 0;
  // Fixture-only scheduler time travel; no production policy or clock injection is changed.
  const scheduled = (database: ReturnType<Context[0]>["database"]): typeof database => ({ ...database,
    run: operation => database.run(tx => operation({ query: ((sql: string, values?: readonly unknown[]) => tx.query(sql.replaceAll("clock_timestamp()", `(clock_timestamp()+interval '${elapsed} seconds')`), values)) as typeof tx.query })),
  });
  const create = async () => {
    if (provider === "alipay") {
      const seller = `2088${(BigInt(`0x${randomUUID().replaceAll("-", "").slice(0, 12)}`) % 1000000000000n).toString().padStart(12, "0")}`;
      const s = await createAlipayRefundBusinessFixture(...args)("cancel_refund", 100, true, seller);
      const fresh = () => createAlipayRefundCandidate({ platform: s.platform, business: s.business, commands: createPostgresAlipayRefundCommandRepository(s.database), operations: createPostgresAlipayRefundOperationsRepository(scheduled(s.database)) }, { ...s.options, reason: "Synthetic review", workerId: "synthetic-review-worker" });
      return { ...s, run: () => fresh().scheduler.runOnce(), route: (authenticate: () => Promise<typeof s.principal>) => createAlipayRefundCandidateRoutes({ candidate: fresh(), authenticate, readJsonBody, send }) };
    }
    const merchant = `19${BigInt(`0x${randomUUID().replaceAll("-", "").slice(0, 16)}`)}`;
    const s = await createWechatpayRefundBusinessFixture(...args)("cancel_refund", 100, true, merchant);
    const notification = createWechatpayRefundNotificationFixture(s.options.now!(), merchant, "PUB_KEY_ID_3000000002");
    const fresh = () => createWechatpayRefundCandidate({ platform: s.platform, business: s.business, commands: createPostgresWechatpayRefundCommandRepository(s.database), notifications: createPostgresWechatpayRefundNotificationRepository(s.database), operations: createPostgresWechatpayRefundOperationsRepository(scheduled(s.database)) }, { ...s.options, trustedKeys: [...s.options.trustedKeys, ...notification.options.trustedKeys], apiV3Key: notification.options.apiV3Key, reason: "Synthetic review", workerId: "synthetic-review-worker" });
    return { ...s, run: () => fresh().scheduler.runOnce(), route: (authenticate: () => Promise<typeof s.principal>) => createWechatpayRefundCandidateRoutes({ candidate: fresh(), authenticate, readJsonBody, send }) };
  };
  const s = await create();
  let principal = s.principal, current = true, fault: "recheck-receipt" | "detail" | "session" | null = null;
  const token = `synthetic-review-${randomUUID()}`, scope = { accessToken: token, isCurrent: () => current };
  const requests: { path: string; method: string; key: string | null; body: string | null; status: number; cache: string | null; payload: unknown }[] = [];
  // Only the HTTP network and identity-provider boundaries are synthetic. Client, JSON/error handling,
  // candidate routes, repositories, signed channel observations and settlement code are the real modules.
  const transport = vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
    const url = new URL(String(input), "https://refund-candidate.example.test"), headers = new Headers(init?.headers);
    if (!url.pathname.startsWith("/api/admin/")) throw new Error("Unexpected candidate network request");
    if (headers.get("authorization") !== `Bearer ${token}`) throw new Error("Unexpected candidate identity");
    if (init?.signal?.aborted) throw new DOMException("Aborted", "AbortError");
    const req = Object.assign(Readable.from(init?.body ? [Buffer.from(String(init.body))] : []), { method: init?.method ?? "GET", headers: Object.fromEntries(headers) }) as IncomingMessage;
    const receiptHeaders = new Headers(); let status = 0, body = "";
    const res = { setHeader(name: string, value: string) { receiptHeaders.set(name, value); }, writeHead(code: number, values: Record<string, string>) { status = code; for (const [name, value] of Object.entries(values)) receiptHeaders.set(name, value); }, end(value: string) { body = value; } } as unknown as ServerResponse;
    try { if (!await s.route(async () => principal)({ req, res, url })) send(res, 404, { message: "Candidate route unavailable" }); }
    catch (error) { sendError(res, error); }
    requests.push({ path: url.pathname, method: req.method!, key: headers.get("idempotency-key"), body: typeof init?.body === "string" ? init.body : null, status, cache: receiptHeaders.get("cache-control"), payload: JSON.parse(body) as unknown });
    const recheck = url.pathname.endsWith("/recheck"), detail = req.method === "GET" && /\/[0-9a-f-]{36}$/u.test(url.pathname) && !url.search;
    if (fault === "recheck-receipt" && recheck || fault === "detail" && detail) { fault = null; throw new TypeError("Synthetic response lost after committed request"); }
    if (fault === "session") { fault = null; current = false; }
    return new Response(body, { status, headers: receiptHeaders });
  });
  const client = createRefundReviewApi(scope, provider);
  async function prepare() {
    const result = await apiRequestWithMetadata<{ refundId: string }>(`/api/admin/after-sales/${s.saleId}/${provider}-refund`, { method: "POST", headers: { "Idempotency-Key": s.intent }, body: "{}" }, scope);
    if (result.status !== 200 || typeof result.data.refundId !== "string") throw new Error("Invalid candidate preparation receipt");
    return result.data.refundId;
  }
  return { ...s, client, prepare, requests, scope, close: () => transport.mockRestore(), advance: () => { elapsed += 11; },
    confirmed: () => s.state(provider === "alipay" ? "REFUND_SUCCESS" : "SUCCESS"),
    loseNext: (value: typeof fault) => { fault = value; }, actor: (value: typeof principal) => { principal = value; },
  };
}
