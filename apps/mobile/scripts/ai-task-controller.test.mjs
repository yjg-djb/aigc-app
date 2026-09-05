import { syntheticSessionProvider } from "./synthetic-session-provider.mjs";
import assert from "node:assert/strict";
import test from "node:test";
import { createAiTaskController } from "../src/shared/ai/aiTaskController.ts";
import { createMobileApiClient } from "../src/platform/network/apiClient.ts";
import { MobileApiError } from "../src/platform/network/apiError.ts";
import { decodeAiGenerationJob } from "../src/shared/ai/aiDecoder.ts";
import { assertAiPollProgress, pollAiGeneration } from "../src/shared/ai/aiPolling.ts";

const binding = "synthetic-account-a-session-1";
const id = "80000000-0000-4000-8000-000000000003";
const time = "2026-09-06T00:00:00.000Z";
const later = "2026-09-06T00:00:01.000Z";
const input = { title: "测试作品", productType: "服装", prompt: "合成文字", billingPriceVersion: "synthetic-v1" };
const queued = {
  generationId: id, status: "queued", mode: "live", model: "synthetic-offline-model",
  imageUrl: null, errorMessage: null, retryable: true, attemptCount: 0,
  createdAt: time, updatedAt: time, startedAt: null, cancelRequestedAt: null, completedAt: null,
  billing: { estimatedCredits: 4, priceVersion: input.billingPriceVersion, failurePolicy: "provider_invoked" },
};
const running = { ...queued, status: "processing", attemptCount: 1, startedAt: later, updatedAt: later };
const completed = { ...running, status: "completed", imageUrl: "https://synthetic.invalid/owned-result.webp", retryable: false, completedAt: later };
const cancelling = { ...running, status: "cancel_requested", cancelRequestedAt: later };
const cancelled = { ...cancelling, status: "cancelled", retryable: false, completedAt: later };
const error = (kind, status) => new MobileApiError({ kind, code: `TEST_${kind}`, message: "synthetic failure", status, traceId: "synthetic-trace" });
const deferred = () => Promise.withResolvers();

function harness({ onRead, onWrite, wait = async () => {}, maximumPolls = 2 } = {}) {
  const reads = [], writes = [], delays = [];
  let currentBinding = binding;
  const client = {
    async request(path, options) {
      reads.push({ path, options });
      return onRead ? onRead(path, reads.length) : queued;
    },
    async requestWithMetadata(path, options) {
      const { assertSessionBinding, ...wireOptions } = options;
      assertSessionBinding?.();
      writes.push({ path, options: structuredClone(wireOptions) });
      const data = onWrite ? await onWrite(path, options, writes.length) : { ...queued, generationId: options.idempotencyKey };
      return {
        data, status: path.endsWith("/cancel") ? 200 : 202,
        clientRequestId: "synthetic-client", requestId: "synthetic-server", traceId: "synthetic-trace",
        idempotencyKey: options.idempotencyKey, idempotencyReplayed: false,
      };
    },
  };
  const controller = createAiTaskController({
    client, sessionBinding: binding, currentSessionBinding: () => currentBinding,
    wait: async (delay, signal) => { delays.push(delay); return wait(delay, signal); }, maximumPolls,
  });
  return { controller, reads, writes, delays, switchAccount(value) { currentBinding = value; } };
}

test("AI controller verifies POST receipt and GET before displaying progress and the owned terminal result", async () => {
  let generationId;
  const h = harness({
    onWrite(_path, options) { generationId = options.idempotencyKey; return { ...queued, generationId }; },
    onRead(_path, count) { return { ...[queued, running, completed][count - 1], generationId }; },
  });
  const states = [];
  h.controller.subscribe(() => states.push(h.controller.getState()));
  assert.equal(await h.controller.submit("product", input), "settled");
  assert.deepEqual(states.filter((s) => s.job).map((s) => s.job.status), ["queued", "running", "succeeded"]);
  assert.deepEqual(h.delays, [1000, 1600]);
  assert.equal(h.reads.length, 3);
  assert.equal(h.controller.getState().pendingOperation, null);
  assert.equal(h.controller.getState().job.imageUrl, completed.imageUrl);
  assert.equal(h.controller.reset(), true);
  assert.equal(h.controller.getState().job, null);
});

test("AI controller rejects overlapping submissions before any second key/write", async () => {
  const write = deferred();
  const h = harness({ onWrite: () => write.promise });
  const first = h.controller.submit("product", input);
  assert.equal(await h.controller.submit("scene", input), "blocked");
  assert.equal(await h.controller.cancel(), "blocked");
  assert.equal(h.writes.length, 1);
  h.controller.dispose();
  write.resolve(queued);
  assert.equal(await first, "discarded");
});

for (const kind of ["network", "timeout", "cancelled", "protocol", "server"]) {
  test(`AI controller retains original key and nested input after uncertain ${kind} write`, async () => {
    const h = harness({ onWrite() { throw error(kind, kind === "server" ? 503 : undefined); } });
    const editable = { ...input, attributes: { tone: "blue" }, extra: { detail: { engraving: "first" } } };
    await h.controller.submit("product", editable);
    editable.prompt = "changed";
    editable.attributes.tone = "red";
    editable.extra.detail.engraving = "changed";
    assert.equal(h.controller.getState().job, null);
    assert.equal(h.controller.getState().pendingOperation, "create");
    assert.equal(h.controller.reset(), false);
    assert.equal(await h.controller.submit("product", editable), "blocked");
    await h.controller.retryUnconfirmed();
    assert.equal(h.writes.length, 2);
    assert.deepEqual(h.writes[1].options, h.writes[0].options);
    assert.equal(h.writes[1].options.body.extra, undefined);
    assert.equal(h.writes[1].options.body.detail.engraving, "first");
    assert.equal(h.controller.getState().failure.traceId, "synthetic-trace");
  });
}

test("AI controller recovers an unknown creation through GET without another POST", async () => {
  let key;
  const h = harness({
    onWrite(_path, options) { key = options.idempotencyKey; throw error("timeout"); },
    onRead() { return { ...completed, generationId: key }; },
  });
  await h.controller.submit("product", input);
  assert.equal(await h.controller.resume(), "settled");
  assert.equal(h.writes.length, 1);
  assert.equal(h.controller.getState().pendingOperation, null);
  assert.equal(h.controller.getState().job.status, "succeeded");
});

test("AI controller never turns a recovery 404 into a fresh submission", async () => {
  const h = harness({ onWrite() { throw error("timeout"); }, onRead() { throw error("server", 404); } });
  await h.controller.submit("product", input);
  await h.controller.resume();
  assert.equal(h.writes.length, 1);
  assert.equal(h.controller.getState().job, null);
  assert.equal(h.controller.reset(), false);
  assert.equal(await h.controller.submit("product", input), "blocked");
  assert.equal(h.controller.getState().canRetryUnconfirmed, true);
  await h.controller.retryUnconfirmed();
  assert.equal(h.writes.length, 2);
  assert.equal(h.writes[0].options.idempotencyKey, h.writes[1].options.idempotencyKey);
});

test("AI controller keeps a committed creation unresolved if its follow-up GET returns 404", async () => {
  const h = harness({ onRead() { throw error("server", 404); } });
  await h.controller.submit("product", input);
  assert.equal(h.writes.length, 1);
  assert.equal(h.reads.length, 1);
  assert.equal(h.controller.getState().pendingOperation, "create");
  assert.equal(h.controller.reset(), false);
  assert.equal(await h.controller.submit("product", input), "blocked");
});

test("AI controller cannot infer creation from missing receipt metadata", async () => {
  let reads = 0;
  const controller = createAiTaskController({
    sessionBinding: binding, currentSessionBinding: () => binding,
    client: {
      async request() { reads++; return completed; },
      async requestWithMetadata(_path, options) {
        return { data: { ...queued, generationId: options.idempotencyKey }, status: 202,
          idempotencyKey: null, idempotencyReplayed: null, traceId: "synthetic-trace" };
      },
    },
  });
  await controller.submit("product", input);
  assert.equal(reads, 0);
  assert.equal(controller.getState().job, null);
  assert.equal(controller.getState().failure.code, "AI_GENERATION_IDEMPOTENCY_RECEIPT_INVALID");
  assert.equal(controller.getState().canRetryUnconfirmed, true);
});

test("AI controller restores only a reference and verifies its target with an authenticated GET", async () => {
  const h = harness({ onRead: () => completed });
  assert.equal(await h.controller.restore(id), "settled");
  assert.equal(h.reads[0].path, `/api/ai/generations/${id}`);
  assert.equal(h.reads[0].options.auth, "required");
  assert.equal(h.writes.length, 0);
  assert.equal(await h.controller.restore(id), "blocked");
});

test("AI controller rejects a different account-owned target and demo result", async () => {
  for (const authority of [{ ...completed, generationId: "other" }, { ...completed, mode: "demo" }]) {
    const h = harness({ onRead: () => authority });
    await h.controller.restore(id);
    assert.equal(h.controller.getState().phase, "paused");
    assert.equal(h.controller.getState().job, null);
  }
});

test("AI controller pauses at the poll budget while leaving the server task running", async () => {
  const h = harness({ onRead: () => running, maximumPolls: 3 });
  assert.equal(await h.controller.restore(id), "paused");
  assert.equal(h.controller.getState().pauseReason, "attempt-limit");
  assert.equal(h.controller.getState().job.status, "running");
  assert.equal(h.reads.length, 4);
  assert.equal(h.writes.length, 0);
  assert.equal(h.controller.reset(), false);
});

test("AI controller preserves last verified progress when observation goes offline", async () => {
  const h = harness({ onRead(_path, count) { if (count === 3) throw error("network"); return count === 1 ? queued : running; } });
  await h.controller.restore(id);
  assert.equal(h.controller.getState().phase, "paused");
  assert.equal(h.controller.getState().job.status, "running");
  assert.equal(h.controller.getState().failure.kind, "offline");
  assert.equal(h.controller.getState().failure.recovery, "read");
});

test("AI controller discards a late poll after pause and does not issue cancellation", async () => {
  const poll = deferred(), started = deferred();
  const h = harness({ onRead(_path, count) { if (count === 1) return running; started.resolve(); return poll.promise; } });
  const observing = h.controller.restore(id);
  await started.promise;
  h.controller.pause();
  poll.resolve(completed);
  assert.equal(await observing, "discarded");
  assert.equal(h.controller.getState().job.status, "running");
  assert.equal(h.controller.getState().pauseReason, "client-stopped");
  assert.equal(h.writes.length, 0);
});

test("AI controller pause clears the default wait without polling again", async () => {
  const ready = deferred();
  let reads = 0;
  const controller = createAiTaskController({
    client: { async request() { reads++; return running; }, async requestWithMetadata() { assert.fail("no mutation"); } },
    sessionBinding: binding, currentSessionBinding: () => binding,
  });
  controller.subscribe(() => { if (controller.getState().phase === "observing") ready.resolve(); });
  const observing = controller.restore(id);
  await ready.promise;
  controller.pause();
  assert.equal(await observing, "discarded");
  assert.equal(reads, 1);
});

test("AI controller can cancel during active observation, preserving cancelling until authority is terminal", async () => {
  const ready = deferred();
  let cancellationWritten = false;
  const h = harness({
    onRead() { return cancellationWritten ? cancelled : running; },
    onWrite() { cancellationWritten = true; return cancelling; },
    wait(_delay, signal) {
      if (cancellationWritten) return Promise.resolve();
      ready.resolve();
      return new Promise((resolve) => signal.addEventListener("abort", resolve, { once: true }));
    },
  });
  const observing = h.controller.restore(id);
  await ready.promise;
  assert.equal(await h.controller.cancel(), "settled");
  assert.equal(await observing, "discarded");
  assert.equal(h.writes.length, 1);
  assert.equal(h.writes[0].options.body.expected_status, "processing");
  assert.equal(h.writes[0].options.body.expected_attempt_count, 1);
  assert.equal(h.controller.getState().job.status, "cancelled");
});

test("AI controller cancellation timeout retains the exact status, attempt and key", async () => {
  const h = harness({ onRead: () => running, onWrite() { throw error("timeout"); } });
  await h.controller.restore(id);
  await h.controller.cancel();
  assert.equal(h.controller.getState().job.status, "running");
  assert.equal(h.controller.getState().pendingOperation, "cancel");
  await h.controller.resume();
  await h.controller.retryUnconfirmed();
  assert.equal(h.writes.length, 2);
  assert.deepEqual(h.writes[0].options, h.writes[1].options);
});

test("AI controller reconciles a cancel conflict by reading completion and never retries a standalone generation", async () => {
  let conflicted = false;
  const h = harness({ onRead: () => conflicted ? completed : running, onWrite() { conflicted = true; throw error("server", 409); } });
  await h.controller.restore(id);
  await h.controller.cancel();
  assert.equal(h.controller.getState().failure.recovery, "read");
  h.controller.pause();
  assert.equal(await h.controller.retryUnconfirmed(), "blocked");
  await h.controller.resume();
  assert.equal(h.controller.getState().job.status, "succeeded");
  assert.equal(h.controller.getState().pendingOperation, null);
  assert.equal(await h.controller.cancel(), "blocked");
  assert.equal(h.writes.length, 1);
});

test("AI controller rereads changed attempt before permitting a new cancellation intent", async () => {
  let conflict = false;
  const h = harness({ onRead: () => conflict ? { ...running, attemptCount: 2 } : running, onWrite() { conflict = true; throw error("server", 409); } });
  await h.controller.restore(id);
  await h.controller.cancel();
  await h.controller.resume();
  assert.equal(h.controller.getState().pendingOperation, null);
  await h.controller.cancel();
  assert.notEqual(h.writes[0].options.idempotencyKey, h.writes[1].options.idempotencyKey);
  assert.equal(h.writes[1].options.body.expected_attempt_count, 2);
});

test("AI controller account switch between POST and authority GET blocks that GET and discards all old state", async () => {
  const write = deferred();
  const h = harness({ onWrite: () => write.promise });
  const submission = h.controller.submit("product", input);
  h.switchAccount("synthetic-account-b-session-1");
  write.resolve({ ...queued, generationId: h.writes[0].options.idempotencyKey });
  assert.equal(await submission, "discarded");
  assert.equal(h.reads.length, 0);
  assert.equal(h.controller.getState().job, null);
  assert.equal(h.controller.getState().generationId, null);
  h.switchAccount(binding);
  assert.equal(await h.controller.submit("product", input), "blocked");
});

test("AI controller ignores delayed authority after account switch or disposal", async () => {
  for (const dispose of [false, true]) {
    const read = deferred();
    const h = harness({ onRead: () => read.promise });
    const restoring = h.controller.restore(id);
    if (dispose) h.controller.dispose(); else h.switchAccount(null);
    read.resolve(completed);
    assert.equal(await restoring, "discarded");
    assert.equal(h.controller.getState().job, null);
    assert.equal(await h.controller.resume(), "blocked");
  }
});

test("AI controller disposal between POST and GET prevents a subsequent authority request", async () => {
  const write = deferred();
  const h = harness({ onWrite: () => write.promise });
  const submitting = h.controller.submit("product", input);
  const generationId = h.writes[0].options.idempotencyKey;
  h.controller.dispose();
  write.resolve({ ...queued, generationId });
  assert.equal(await submitting, "discarded");
  assert.equal(h.reads.length, 0);
});

test("AI controller rejects regressed progress without replacing the last verified job", async () => {
  const h = harness({ onRead(_path, count) { return count === 1 ? running : { ...queued, attemptCount: 0 }; } });
  await h.controller.restore(id);
  assert.equal(h.controller.getState().job.status, "running");
  assert.equal(h.controller.getState().failure.code, "AI_GENERATION_POLL_AUTHORITY_INVALID");
});

test("AI controller cancelling is observable until a subsequent GET confirms cancellation", async () => {
  let sent = false;
  const h = harness({ onRead: () => sent ? cancelling : running, onWrite() { sent = true; return cancelling; }, maximumPolls: 1 });
  await h.controller.restore(id);
  await h.controller.cancel();
  assert.equal(h.controller.getState().job.status, "cancelling");
  assert.equal(h.controller.getState().phase, "paused");
  assert.equal(h.controller.reset(), false);
  assert.equal(await h.controller.cancel(), "blocked");
});

test("AI controller older observer completion cannot overwrite a newer recovery result", async () => {
  const late = deferred(), started = deferred();
  const h = harness({ onRead(_path, count) {
    if (count === 1) return queued;
    if (count === 2) { started.resolve(); return late.promise; }
    return completed;
  } });
  const first = h.controller.restore(id);
  await started.promise;
  assert.equal(await h.controller.resume(), "settled");
  late.resolve(running);
  assert.equal(await first, "discarded");
  assert.equal(h.controller.getState().job.status, "succeeded");
});

test("AI controller maintains terminal failure as server fact without automatic retry", async () => {
  const h = harness({ onRead: () => ({ ...running, status: "failed", errorMessage: "provider failed", completedAt: later }) });
  assert.equal(await h.controller.restore(id), "settled");
  assert.equal(h.controller.getState().job.status, "failed");
  assert.equal(await h.controller.retryUnconfirmed(), "blocked");
  assert.equal(h.delays.length, 0);
});

test("AI progress allows server requeue before the next attempt and rejects nonfinite poll bounds", async () => {
  const job = decodeAiGenerationJob(running);
  assert.equal(assertAiPollProgress(job, { ...job, status: "queued" }).status, "queued");
  for (const maximumPolls of [NaN, Infinity, -Infinity]) {
    await assert.rejects(pollAiGeneration({ initialJob: job, load: async () => job, wait: async () => {}, signal: new AbortController().signal, maximumPolls }), /连续性/u);
  }
});

test("AI controller drives the actual typed client and repository over synthetic HTTP response contracts", async () => {
  const requests = [];
  let generationId;
  const client = createMobileApiClient({
    configuration: { status: "configured", baseUrl: "https://synthetic.invalid", timeoutMs: 1000 },
    metadata: { platform: "android", version: "synthetic" },
    sessionProvider: syntheticSessionProvider({ async readAccessToken() { return "synthetic-access-token"; }, async recoverAccessToken() { assert.fail("no recovery"); } }),
    async fetchImplementation(url, options) {
      requests.push({ url, options });
      const post = options.method === "POST";
      if (post) generationId = options.headers.get("Idempotency-Key");
      return new Response(JSON.stringify({ ...(post ? queued : completed), generationId }), {
        status: post ? 202 : 200,
        headers: { "Content-Type": "application/json", "X-Request-Id": "synthetic-server", "X-Trace-Id": "synthetic-trace",
          ...(post ? { "X-Idempotency-Key": generationId, "X-Idempotency-Replayed": "false" } : {}) },
      });
    },
  });
  const controller = createAiTaskController({ client, sessionBinding: binding, currentSessionBinding: () => binding });
  assert.equal(await controller.submit("product", input), "settled");
  assert.equal(controller.getState().job.status, "succeeded");
  assert.equal(requests.length, 2);
  assert.ok(requests.every((r) => r.options.headers.get("Authorization") === "Bearer synthetic-access-token"));
  assert.equal(JSON.parse(requests[0].options.body).idempotency_key, generationId);
  assert.ok(requests[1].url.endsWith(generationId));
});

for (const switchAt of ["access-token", "response", "recovery"]) {
  test(`AI HTTP session fence blocks a new-account request when switching during ${switchAt}`, async () => {
    let currentBinding = binding, sends = 0, recoveries = 0;
    const client = createMobileApiClient({
      configuration: { status: "configured", baseUrl: "https://synthetic.invalid", timeoutMs: 1000 },
      metadata: { platform: "ios", version: "synthetic" },
      sessionProvider: syntheticSessionProvider({
        async readAccessToken() { if (switchAt === "access-token") currentBinding = "synthetic-account-b-session"; return "synthetic-token"; },
        async recoverAccessToken() { recoveries++; currentBinding = "synthetic-account-b-session"; return "synthetic-new-token"; },
      }),
      async fetchImplementation() {
        sends++;
        if (switchAt === "response") currentBinding = "synthetic-account-b-session";
        return new Response(JSON.stringify({ code: "UNAUTHORIZED", message: "synthetic" }), { status: 401 });
      },
    });
    const controller = createAiTaskController({ client, sessionBinding: binding, currentSessionBinding: () => currentBinding });
    assert.equal(await controller.submit("product", input), "discarded");
    assert.equal(sends, switchAt === "access-token" ? 0 : 1);
    assert.equal(recoveries, switchAt === "recovery" ? 1 : 0);
    assert.equal(controller.getState().generationId, null);
  });
}

test("AI HTTP session fence permits same-session 401 recovery with the original key and body", async () => {
  let generationId, sends = 0;
  const posted = [];
  const client = createMobileApiClient({
    configuration: { status: "configured", baseUrl: "https://synthetic.invalid", timeoutMs: 1000 },
    metadata: { platform: "ios", version: "synthetic" },
    sessionProvider: syntheticSessionProvider({ async readAccessToken() { return "synthetic-token"; }, async recoverAccessToken() { return "synthetic-refreshed-token"; } }),
    async fetchImplementation(_url, options) {
      sends++;
      if (options.method === "POST") {
        posted.push({ key: options.headers.get("Idempotency-Key"), body: options.body });
        generationId = options.headers.get("Idempotency-Key");
      }
      if (sends === 1) return new Response("{}", { status: 401 });
      const post = options.method === "POST";
      return new Response(JSON.stringify({ ...(post ? queued : completed), generationId }), {
        status: post ? 202 : 200,
        headers: { "X-Idempotency-Key": generationId, "X-Idempotency-Replayed": "false", "X-Request-Id": "synthetic-server" },
      });
    },
  });
  const controller = createAiTaskController({ client, sessionBinding: binding, currentSessionBinding: () => binding });
  assert.equal(await controller.submit("product", input), "settled");
  assert.equal(sends, 3);
  assert.deepEqual(posted[0], posted[1]);
});
