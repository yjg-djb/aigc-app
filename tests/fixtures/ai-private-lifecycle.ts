import { createHash, randomUUID } from "node:crypto";
import { createServer, type IncomingMessage } from "node:http";
import { expect, vi } from "vitest";
import type { Database, QueryExecutor } from "../../server/core/database.ts";
import type { IdentityPrincipal } from "../../server/context/account.ts";
import { assessGenerationSafety, generationAttemptFence } from "../../server/context/ai-generation.ts";
import { createPostgresAiGenerationRepository } from "../../server/storage/postgres/ai-generation-repository.ts";
import { createPostgresAgentSubmissionRepository } from "../../server/storage/postgres/creative-agent-submission-repository.ts";
import { createPostgresAgentPrivateReceiptRepository } from "../../server/storage/postgres/creative-agent-private-result-repository.ts";
import { createPostgresPrivatePublicationRepository } from "../../server/storage/postgres/ai-private-publication-repository.ts";
import { createPostgresPrivateResultRepository } from "../../server/storage/postgres/ai-private-result-repository.ts";
import { createPostgresPrivateCleanupRepository } from "../../server/storage/postgres/ai-private-cleanup-repository.ts";
import { createPostgresPrivateRecoveryRepository } from "../../server/storage/postgres/ai-private-recovery-repository.ts";
import { createPostgresPrivateOperationsRepository } from "../../server/storage/postgres/ai-private-operations-repository.ts";
import { createCreativeAgentSubmissionService } from "../../server/orchestration/creative-agent-submission-service.ts";
import { createAiPrivateCandidate } from "../../server/orchestration/ai-private-candidate.ts";
import { createPrivateOperationsService } from "../../server/orchestration/ai-private-operations-service.ts";
import { createAiEngineStagingAdapter } from "../../server/integrations/ai-engine-staging-adapter.ts";
import { createPrivateResultCandidateRoutes } from "../../server/api/routes/ai-private-result-candidate-routes.ts";
import { createPrivateOperationsCandidateRoutes } from "../../server/api/routes/ai-private-operations-candidate-routes.ts";
import { createMobileApiClient } from "../../apps/mobile/src/platform/network/apiClient.ts";
import { createAiPrivateResultController } from "../../apps/mobile/src/shared/ai/aiPrivateResultController.ts";
import { createPrivateRecoveryApi } from "../../src/app/features/admin/privateRecoveryApi";
import { syntheticPrivateS3 } from "./private-result-s3.ts";

/** Real candidate services, repositories, SDK and loopback HTTP. Only identity, upstream and S3 transport are synthetic. */
export async function privateLifecycle(database: Database) {
  const userId = randomUUID(), generationId = randomUUID(), projectId = randomUUID(), taskId = randomUUID();
  const principal = (role: IdentityPrincipal["role"], accountId = randomUUID()): IdentityPrincipal => ({ accountId, role, subject: accountId, issuer: "https://synthetic.invalid", email: null, displayName: "Synthetic lifecycle", avatarUrl: null, assuranceLevel: "aal2", authenticationMethods: [] });
  const owner = principal("consumer", userId), foreign = principal("consumer"), admin = principal("admin");
  const controls = { failCompletion: false, loseReview: false, loseRevocation: false };
  const wrapped = (tx: QueryExecutor): QueryExecutor => ({ query: async <Row extends object = Record<string, unknown>>(sql: string, params?: readonly unknown[]) => {
    // Isolate this fixture's jobs while preserving production locking, triggers, clocks and backoff.
    const actual = sql.replace("where status='queued' and available_at", `where id='${generationId}'::uuid and status='queued' and available_at`)
      .replace("where s.eligible_at<=clock_timestamp()", `where s.generation_id='${generationId}'::uuid and s.eligible_at<=clock_timestamp()`);
    const result = await tx.query<Row>(actual, params);
    if (controls.failCompletion && sql.includes("insert into ai_private_results(")) throw Error("SYNTHETIC_FINAL_COMMIT_FAULT");
    return result;
  } });
  const scoped: Database = { query: (sql, params) => wrapped(database).query(sql, params), run: fn => database.run(tx => fn(wrapped(tx))), health: () => database.health(), close: () => database.close() };
  const generation = createPostgresAiGenerationRepository(scoped);
  await Promise.all([owner, foreign, admin].map(actor => generation.ensurePrincipal(actor)));
  await generation.admit(userId, { id: generationId, kind: "product", prompt: "private synthetic prompt", input: {}, fingerprint: "a".repeat(64), priceVersion: "synthetic-lifecycle", estimatedCredits: 1, provider: "contract", model: "synthetic", mode: "live", safety: assessGenerationSafety({}) });
  await database.query("update ai_generation_jobs set project_id=$2::uuid where id=$1::uuid", [generationId, projectId]);
  const job = await generation.claimNext("original-lifecycle", 300), fence = generationAttemptFence(job!, "original-lifecycle");
  await generation.markProviderInvoked(fence);
  const agentCalls: string[] = [];
  const agent = createAiEngineStagingAdapter({ AI_ENGINE_ENABLED: "true", AI_ENGINE_BASE_URL: `https://${generationId}.synthetic.invalid/api/v1`, AI_ENGINE_REAL_USER_TRAFFIC_ALLOWED: "false" }, async (address, options) => {
    const path = new URL(String(address)).pathname; agentCalls.push(`${options?.method ?? "GET"} ${path}`);
    if (path.endsWith("manifest")) return new Response(JSON.stringify({ contract_version: "1.0.0", release_scope: "pre_integration_only", real_user_traffic_allowed: false }));
    return new Response(JSON.stringify({ task_id: taskId, status: options?.method === "POST" ? "queued" : "completed" }));
  });
  const submissions = createPostgresAgentSubmissionRepository(scoped), submitter = createCreativeAgentSubmissionService(submissions, agent), key = randomUUID();
  await submitter.submit(fence, { project_id: projectId, idempotency_key: key, creative: { text: "synthetic original" } });
  const checkpoint = await submitter.checkpoint(userId, generationId);
  const bytes = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jXioAAAAASUVORK5CYII=", "base64");
  const artifact = { userId, generationId, projectId, taskId, scopeHash: agent.submissionScope!, idempotencyKey: key, requestFingerprint: checkpoint.submission.requestFingerprint,
    sha256: createHash("sha256").update(bytes).digest("hex"), byteLength: bytes.length, contentType: "image/png" as const, expiresAt: new Date(Date.now() + 3600000).toISOString(), bytes, artifactId: "synthetic-lifecycle", providerRequestId: "synthetic-request" };
  const object = syntheticPrivateS3(5000), artifacts = { scopeHash: artifact.scopeHash, read: vi.fn(async () => artifact) };
  const review = { review: vi.fn(async () => ({ decision: "allow" as "allow" | "block", sha256: artifact.sha256, reviewId: "synthetic-review", policyVersion: "synthetic-v1" })) };
  const fresh = () => createAiPrivateCandidate({ submissions: createPostgresAgentSubmissionRepository(scoped), receipts: createPostgresAgentPrivateReceiptRepository(scoped),
    publications: createPostgresPrivatePublicationRepository(scoped), results: createPostgresPrivateResultRepository(scoped), recovery: createPostgresPrivateRecoveryRepository(scoped), cleanup: createPostgresPrivateCleanupRepository(scoped) },
    { agent, artifacts, review, storage: object.storage }, { workerId: "lifecycle-worker" });
  const operations = () => createPrivateOperationsService(createPostgresPrivateOperationsRepository(scoped), artifact.scopeHash);
  const authenticate = async (req: IncomingMessage) => {
    const actor = [owner, foreign, admin].find(value => req.headers.authorization === `Bearer ${value.accountId}`);
    if (!actor) throw Object.assign(Error("Synthetic identity rejected"), { statusCode: 401, code: "SYNTHETIC_IDENTITY_INVALID" });
    return actor;
  };
  const requests: { method: string; path: string; key: string | undefined; body: string; status: number }[] = [];
  const server = createServer((req, res) => {
    let body = "";
    res.on("finish", () => requests.push({ method: req.method!, path: req.url!, key: typeof req.headers["idempotency-key"] === "string" ? req.headers["idempotency-key"] : undefined, body, status: res.statusCode }));
    const context = { req, res, url: new URL(req.url!, "http://127.0.0.1") };
    const adminRoute = createPrivateOperationsCandidateRoutes({ operations: operations(), authenticate,
      readJsonBody: async request => { for await (const chunk of request) body += String(chunk); return JSON.parse(body) as unknown; },
      send: (response, status, payload) => { response.statusCode = status; response.setHeader("Content-Type", "application/json"); response.end(JSON.stringify(payload)); } });
    void (async () => {
      if (await adminRoute(context)) return;
      if (await createPrivateResultCandidateRoutes({ service: fresh().results, authenticate })(context)) return;
      res.statusCode = 404; res.end();
    })().catch((cause: unknown) => {
      const error = cause && typeof cause === "object" ? cause : {};
      res.statusCode = "statusCode" in error ? Number(error.statusCode) : 500;
      res.setHeader("Content-Type", "application/json"); res.end(JSON.stringify({ code: "code" in error ? error.code : "SYNTHETIC_ERROR" }));
    });
  });
  try { await new Promise<void>((resolve, reject) => { server.once("error", reject); server.listen(0, "127.0.0.1", resolve); }); }
  catch (error) { object.storage.close(); throw error; }
  const address = server.address(); if (!address || typeof address === "string") throw Error("Synthetic address missing");
  const baseUrl = `http://127.0.0.1:${address.port}`, network = globalThis.fetch.bind(globalThis);
  const transport = vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
    const url = new URL(String(input), baseUrl);
    if (url.origin !== baseUrl || !/^\/api\/(?:admin\/ai-private-recovery|ai\/private-results)(?:\/|$)/u.test(url.pathname)) throw Error("Unexpected lifecycle network");
    const response = await network(url, init);
    const lose = init?.method === "POST" && controls.loseReview || init?.method === "DELETE" && controls.loseRevocation;
    if (lose) { if (init?.method === "POST") controls.loseReview = false; else controls.loseRevocation = false; await response.body?.cancel(); throw Error("SYNTHETIC_ACK_LOST_AFTER_COMMIT"); }
    return response;
  });
  const mobiles: ReturnType<typeof createAiPrivateResultController>[] = [];
  const mobile = (actor = owner) => {
    const binding = `synthetic-lifecycle-${actor.accountId}`;
    const api = createMobileApiClient({ configuration: { status: "configured", baseUrl, timeoutMs: 5000 }, metadata: { platform: "ios", version: "synthetic" },
      sessionProvider: { readAccessSession: async () => ({ accessToken: actor.accountId, sessionBinding: binding }), recoverAccessSession: async () => null } });
    const controller = createAiPrivateResultController({ client: api, generationId, sessionBinding: binding, currentSessionBinding: () => binding }); mobiles.push(controller);
    return { api, controller };
  };
  const adminClient = createPrivateRecoveryApi({ accessToken: admin.accountId, isCurrent: () => true }, admin.accountId);
  const expire = () => database.query("update ai_generation_jobs set lease_until=clock_timestamp()-interval '1 second' where id=$1::uuid", [generationId]);
  const state = async () => ({ job: await generation.findJob(userId, generationId),
    credits: (await database.query("select lifetime_charged_credits,reserved_credits from ai_credit_accounts where user_id=$1::uuid", [userId])).rows[0],
    result: (await database.query("select state from ai_private_results where generation_id=$1::uuid", [generationId])).rows[0] });
  return { generationId, userId, admin, foreign, bytes, artifact, controls, object, artifacts, review, agentCalls, requests, fresh, adminClient, mobile, expire, state,
    async waitDue(table: "ai_private_cleanup_sources" | "ai_private_recovery_jobs") {
      const column = table === "ai_private_cleanup_sources" ? "eligible_at" : "next_at";
      const found = await database.query(`select pg_sleep(greatest(0,extract(epoch from (${column}-clock_timestamp())))+0.05) from ${table} where generation_id=$1::uuid`, [generationId]);
      expect(found.rows).toHaveLength(1);
    },
    async close() { mobiles.forEach(value => value.dispose()); transport.mockRestore(); object.storage.close(); server.closeAllConnections(); await new Promise<void>((resolve, reject) => server.close(error => error ? reject(error) : resolve())); },
  };
}
