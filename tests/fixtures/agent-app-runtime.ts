import type { AgentConfirmationTimingEvent } from "../../server/orchestration/agent-confirmation-timing.ts";
import type { AgentDeliveryTimingEvent } from "../../server/orchestration/agent-delivery-timing.ts";
import { createHash, randomUUID } from "node:crypto";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { vi } from "vitest";
import type { Database } from "../../server/core/database.ts";
import type { AgentUndeliveredPolicy } from "../../server/context/agent-app-task.ts";
import type { AgentPrivateReviewPort } from "../../server/context/creative-agent-private-result.ts";
import type { IdentityPrincipal } from "../../server/context/account.ts";
import type { CreativeAgentTask } from "../../server/context/creative-agent-task.ts";
import type { DisplaySubmission } from "../../server/context/display-agent-submission.ts";
import { captureAgentSubmission } from "../../server/context/creative-agent-submission.ts";
import { createAgentAppRuntime, type AgentAppRuntimeOptions } from "../../server/candidates/agent-app-runtime.ts";
import { createPostgresAiGenerationRepository } from "../../server/storage/postgres/ai-generation-repository.ts";
import { createCreativeAgentArtifactAdapter } from "../../server/integrations/creative-agent-artifact-adapter.ts";
import { createDisplayAgentArtifactAdapter } from "../../server/integrations/display-agent-artifact-adapter.ts";
import { sendError } from "../../server/api/http.mjs";
import { syntheticPrivateS3 } from "./private-result-s3.ts";
import { reviewedDesignWire } from "./creative-agent-reviewed-design.ts";
import { displayResultWire } from "./display-agent-result.ts";

export async function agentAppFixture(database: Database, dispatchTtlSeconds = 300, undeliveredPolicy: AgentUndeliveredPolicy = "hold_for_review_v1", identityIssuer = "https://synthetic.invalid") {
  const userId = randomUUID(), foreign = randomUUID(), projectId = randomUUID(), creativeScope = createHash("sha256").update(userId).digest("hex"), displayScope = createHash("sha256").update(foreign).digest("hex");
  const principal = (id: string): IdentityPrincipal => ({ accountId: id, issuer: identityIssuer, subject: id, role: "consumer", email: null, displayName: "Synthetic App", avatarUrl: null, assuranceLevel: "aal2", authenticationMethods: [] });
  const generations = createPostgresAiGenerationRepository(database);
  for (const id of [userId, foreign]) await generations.ensurePrincipal(principal(id));
  const object = syntheticPrivateS3(5000), bytes = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jXioAAAAASUVORK5CYII=", "base64");
  const controls = { storageAckLost: false, creativeLost: false, displayLost: false, notFound: false, status: "completed" as CreativeAgentTask["status"], partial: false, validPartial: false, block: false, metadataMissing: false };
  const creativeTasks = new Map<string, { task: CreativeAgentTask; userId: string; projectId: string; key: string; digest: string }>();
  const creative = { submissionScope: creativeScope, preflightSubmission: vi.fn(async () => {}),
    createTask: vi.fn(async (user: string, input: Record<string, unknown>) => {
      const command = captureAgentSubmission(creativeScope, user, input), taskId = randomUUID();
      const wire = reviewedDesignWire({ artifactId: randomUUID(), sha256: createHash("sha256").update(bytes).digest("hex"), byteLength: bytes.length, contentType: "image/png" });
      const task: CreativeAgentTask = { taskId, taskVersion: 3, status: controls.status, providerStatus: controls.status, result: wire.result, error: null, createdAt: new Date().toISOString(), updatedAt: new Date().toISOString() };
      creativeTasks.set(taskId, { task, userId: user, projectId: String(input.project_id), key: command.idempotencyKey, digest: command.requestFingerprint });
      if (controls.creativeLost) throw Error("synthetic lost creative receipt"); return task;
    }),
    task: vi.fn(async (id: string) => {
      const task = creativeTasks.get(id)!.task;
      if (controls.metadataMissing) return { ...task, result: { ...(task.result as Record<string, unknown>), creative_agent: {} } };
      return { ...task, status: controls.status };
    }),
    findSubmission: vi.fn(async (user: string, project: string, key: string) => {
      if (controls.notFound) return null;
      const saved = [...creativeTasks.values()].find(row => row.userId === user && row.projectId === project && row.key === key);
      return saved ? { task: saved.task, requestFingerprint: saved.digest } : null;
    }),
  };
  const displayTasks = new Map<string, ReturnType<typeof displayResultWire>>();
  const display = { submissionScope: displayScope, preflightSubmission: vi.fn(async () => {}),
    createTask: vi.fn(async (submission: DisplaySubmission) => {
      const taskId = randomUUID(), wire = displayResultWire({ ...submission, taskId });
      if (controls.partial) { wire.result.completion_state = "partial"; const missing = wire.result.generated_assets.pop();
        if (controls.validPartial) wire.snapshot = { ...wire.snapshot, result: { ...wire.result, failed_assets: [{ kind: missing!.kind, stage: "generation", attempts: 1, reason: "synthetic generation failed" }] } };
      }
      displayTasks.set(submission.generationId, wire);
      if (controls.displayLost) throw Error("synthetic lost display receipt"); return { taskId, taskVersion: 3, status: controls.status };
    }),
    findSubmission: vi.fn(async (submission: DisplaySubmission) => {
      if (controls.notFound) return null; const found = displayTasks.get(submission.generationId);
      return found ? { taskId: found.snapshot.taskId, taskVersion: 3, status: controls.status } : null;
    }),
    completedResult: vi.fn(async (submission: DisplaySubmission) => displayTasks.get(submission.generationId)!.snapshot),
  };
  const creativeArtifacts = createCreativeAgentArtifactAdapter({ scopeHash: creativeScope, retentionMs: 3600000, allowedOrigins: ["https://synthetic.invalid"], fetcher: vi.fn(async () => new Response(bytes, { headers: { "Content-Type": "image/png" } })) });
  const displayArtifacts = createDisplayAgentArtifactAdapter({ retentionMs: 3600000, allowedOrigins: ["https://assets.example"], fetcher: vi.fn(async address => {
    const data = [...displayTasks.values()].map(row => row.data.get(String(address))).find(Boolean)!;
    return new Response(new Uint8Array(data), { headers: { "Content-Type": "image/png" } });
  }) });
  const review = { review: vi.fn(async (meta: { sha256: string }): Promise<Awaited<ReturnType<AgentPrivateReviewPort["review"]>>> => ({ decision: controls.block ? "block" : "allow", sha256: meta.sha256, reviewId: randomUUID(), policyVersion: "synthetic-only" })) };
  const policies = { creative: { scopeHash: creativeScope, provider: "creative-agent", model: "synthetic", credits: 1, priceVersion: "synthetic-creative-v1", dispatchTtlSeconds, undeliveredPolicy }, display: { scopeHash: displayScope, provider: "presentation-agent", model: "synthetic", credits: 2, priceVersion: "synthetic-display-v1", dispatchTtlSeconds, undeliveredPolicy } };
  let progress: AgentAppRuntimeOptions["progress"];
  const timingEvents: AgentDeliveryTimingEvent[] = [];
  const confirmationEvents: AgentConfirmationTimingEvent[] = [];
  const runtimeOptions = (): AgentAppRuntimeOptions => ({ progress, confirmationTimingSink: event => { confirmationEvents.push(event); }, timingSink: event => { timingEvents.push(event); }, database, workerId: "app-test", policies, creative, display, creativeArtifacts, displayArtifacts, review, storage: { ...object.storage,
      async write(...args) { const receipt = await object.storage.write(...args); if (controls.storageAckLost) throw Error("SYNTHETIC_LOST_WRITE_ACK"); return receipt; },
    },
    issuer: { async issue(result) { return { url: "https://synthetic.invalid/authorized-design", expiresAt: result.expiresAt }; } },
    models: { async resolve() { return { url: "https://synthetic.invalid/approved-model" }; } },
    async authenticate(req) {
      const id = req.headers.authorization?.replace("Bearer ", "");
      if (id !== userId && id !== foreign) throw Object.assign(Error("authentication required"), { statusCode: 401, code: "UNAUTHORIZED" }); return { accountId: id };
    } });
  const make = () => createAgentAppRuntime(runtimeOptions());
  let runtime = make();
  const server = createServer((req, res) => { void (async () => {
    try { for (const handler of runtime.routes) if (await handler({ req, res, url: new URL(req.url!, "http://127.0.0.1") })) return; res.statusCode = 404; res.end(); }
    catch (error) { sendError(res, error); }
  })(); });
  await new Promise<void>(resolve => server.listen(0, "127.0.0.1", resolve));
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  const request = (path: string, body?: unknown, actor: string | null = userId, method = body === undefined ? "GET" : "POST") => fetch(`${base}${path}`, {
    method, headers: { ...(actor ? { Authorization: `Bearer ${actor}` } : {}), ...(body === undefined ? {} : { "Content-Type": "application/json" }) }, ...(body === undefined ? {} : { body: JSON.stringify(body) }) });
  const createInput = () => ({ idempotencyKey: randomUUID(), expectedPriceVersion: policies.creative.priceVersion, input: { projectId, requestText: "蓝色滑雪服，保留口袋" } });
  const due = async () => database.query("update ai_agent_app_tasks set next_check_at=clock_timestamp()-interval '1 second' where user_id=$1::uuid", [userId]);
  const credit = async () => (await database.query("select available_credits,reserved_credits,lifetime_charged_credits from ai_credit_accounts where user_id=$1::uuid", [userId])).rows[0];
  return { base, confirmationEvents, timingEvents, userId, foreign, projectId, controls, creative, display, review, policies, object, request, createInput, due, credit, generations, make, runtimeOptions,
    setProgress(value: AgentAppRuntimeOptions["progress"]) { progress = value; runtime = make(); },
    runtime: () => runtime, restart() { runtime = make(); },
    async close() { await new Promise<void>((resolve, reject) => { server.close(error => error ? reject(error) : resolve()); server.closeAllConnections(); }); object.storage.close(); } };
}
