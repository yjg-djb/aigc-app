import assert from "node:assert/strict";
import test from "node:test";
import { createAiDesignDraftController } from "../src/shared/ai/aiDesignDraftController.ts";
import { createSessionBoundAiRepository } from "../src/shared/ai/aiSessionRepository.ts";
import { presentAiDesignDraft } from "../src/features/create/aiDesignDraftPresentation.ts";
import { initialAiDesignDraftState } from "../src/shared/ai/aiDesignDraftState.ts";
import { MobileApiError } from "../src/platform/network/apiError.ts";

const binding = "synthetic-design-lookup-account", id = "80000000-0000-4000-8000-000000000023", other = "80000000-0000-4000-8000-000000000024";
const input = { template: { title: "合成作品", productType: "服装", details: { color: "blue" } }, manufacturingProfile: {} };
const time = "2026-09-06T00:00:00.000Z";
const session = { sessionId: id, currentStage: "intent", status: "active", ...input, intent: {}, strategies: [], finalDesign: {}, generationJob: null, version: 1, createdAt: time, updatedAt: time };
function harness({ data, metadata, onRead } = {}) {
  let current = binding, key = null; const requests = [];
  const client = { async requestWithMetadata(path, options) {
    options.assertSessionBinding?.(); requests.push({ path, options });
    if (options.method === "POST") { key = options.idempotencyKey; throw new MobileApiError({ kind: "network", code: "SYNTHETIC_NETWORK", message: "synthetic" }); }
    if (onRead) await onRead();
    return { data: data ? data(key) : { idempotencyKey: key, session: structuredClone(session) }, status: 200, requestId: "synthetic-server", clientRequestId: "synthetic-client", traceId: null,
      idempotencyKey: null, idempotencyReplayed: null, ...metadata };
  } };
  const controller = createAiDesignDraftController({ client, sessionBinding: binding, currentSessionBinding: () => current });
  return { controller, requests, key: () => key, setBinding(value) { current = value; } };
}

test("unconfirmed creation resolves from its exact owned GET without another POST or guessed session ID", async () => {
  const h = harness(); await h.controller.createDraft(input); const key = h.key();
  assert.equal(h.controller.getState().sessionId, null); assert.notEqual(key, id);
  assert.equal(await h.controller.readUnconfirmedCreation(), "ready");
  assert.equal(h.requests.length, 2); assert.equal(h.requests[1].path, `/api/ai/design/sessions/by-idempotency/${key}`);
  assert.equal(h.requests[1].options.auth, "required"); assert.equal(h.requests[1].options.method, undefined);
  assert.equal(h.requests[1].options.idempotencyKey, undefined); assert.equal(h.requests[1].options.body, undefined);
  assert.equal(h.controller.getState().sessionId, id); assert.equal(h.controller.getState().pending, null);
  assert.equal(h.controller.getState().lastResolution, "creation-lookup-verified");
  assert.equal(await h.controller.readUnconfirmedCreation(), "blocked"); assert.equal(h.requests.length, 2);
});

test("read recovery may show a legitimately newer saved intent without claiming its old write receipt", async () => {
  const h = harness({ data: key => ({ idempotencyKey: key, session: { ...session, version: 3, currentStage: "strategy_generation", intent: { prompt: "更新后的说明" } } }) });
  await h.controller.createDraft(input); assert.equal(await h.controller.readUnconfirmedCreation(), "ready");
  assert.equal(h.controller.getState().session.version, 3); assert.equal(h.requests.filter(item => item.options.method === "POST").length, 1);
});

for (const [label, value] of [
  ["wrong key", key => ({ idempotencyKey: key === other ? id : other, session })],
  ["missing envelope", () => session], ["missing session", key => ({ idempotencyKey: key })],
  ["changed template", key => ({ idempotencyKey: key, session: { ...session, template: { ...input.template, title: "other" } } })],
  ["changed nested input", key => ({ idempotencyKey: key, session: { ...session, template: { ...input.template, details: { color: "red" } } } })],
  ["changed profile", key => ({ idempotencyKey: key, session: { ...session, manufacturingProfile: { unexpected: true } } })],
  ["invalid version", key => ({ idempotencyKey: key, session: { ...session, version: 0 } })],
  ["invalid session ID", key => ({ idempotencyKey: key, session: { ...session, sessionId: "invalid" } })],
]) {
  test(`creation lookup rejects ${label} and retains the original command`, async () => {
    const h = harness({ data: value }); await h.controller.createDraft(input); const key = h.key();
    assert.equal(await h.controller.readUnconfirmedCreation(), "unconfirmed");
    assert.equal(h.controller.getState().pending.key, key); assert.equal(h.controller.getState().lastResolution, null);
    assert.equal(h.requests.filter(item => item.options.method === "POST").length, 1);
  });
}
for (const metadata of [{ status: 201 }, { status: 202 }, { requestId: null }]) {
  test(`creation lookup requires verified read metadata ${JSON.stringify(metadata)}`, async () => {
    const h = harness({ metadata }); await h.controller.createDraft(input); await h.controller.readUnconfirmedCreation();
    assert.equal(h.controller.getState().failure.code, "AI_DESIGN_CREATE_LOOKUP_INVALID"); assert.equal(h.controller.getState().pending.key, h.key());
  });
}
for (const status of [404, 503]) {
  test(`lookup ${status} does not prove absence of a committed creation or trigger a write`, async () => {
    const h = harness({ onRead: () => { throw new MobileApiError({ kind: "server", code: "SYNTHETIC", message: "synthetic", status }); } });
    await h.controller.createDraft(input); await h.controller.readUnconfirmedCreation(); await h.controller.readUnconfirmedCreation();
    assert.equal(h.controller.getState().pending.key, h.key()); assert.equal(h.controller.getState().canRetryUnconfirmed, true);
    assert.equal(h.requests.length, 3); assert.equal(h.requests.filter(item => item.options.method === "POST").length, 1);
  });
}
test("late reads and retained callbacks cannot cross an account change", async () => {
  let release; const h = harness({ onRead: () => new Promise(resolve => { release = resolve; }) });
  await h.controller.createDraft(input); const pending = h.controller.readUnconfirmedCreation();
  h.setBinding(null); release(); assert.equal(await pending, "discarded");
  h.setBinding(binding); assert.equal(await h.controller.readUnconfirmedCreation(), "blocked");
  assert.equal(h.controller.getState().session, null); assert.equal(h.controller.getState().pending, null);
});
test("lookup uses the repository send-time account fence and rejects closed scopes before network", async () => {
  let current = binding, sends = 0;
  const repository = createSessionBoundAiRepository({ async requestWithMetadata(_path, options) { sends++; current = null;
    assert.throws(() => options.assertSessionBinding(), { code: "AI_TASK_SESSION_CHANGED" }); return {}; } }, binding, () => current);
  await assert.rejects(repository.readDesignSessionCreation(input, other), { code: "AI_TASK_SESSION_CHANGED" });
  await assert.rejects(repository.readDesignSessionCreation(input, other), { code: "AI_TASK_SESSION_CHANGED" }); assert.equal(sends, 1);
});
test("overlapping lookups and a paused late result do not release the pending command", async () => {
  let release; const h = harness({ onRead: () => new Promise(resolve => { release = resolve; }) });
  assert.equal(await h.controller.readUnconfirmedCreation(), "blocked"); await h.controller.createDraft(input);
  const pending = h.controller.readUnconfirmedCreation(); assert.equal(await h.controller.readUnconfirmedCreation(), "blocked");
  h.controller.pause(); release(); assert.equal(await pending, "discarded"); assert.equal(h.requests.length, 2);
  assert.equal(h.controller.getState().pending.key, h.key());
});
test("only an idle unresolved create command gets the readonly recovery button", () => {
  assert.equal(presentAiDesignDraft(initialAiDesignDraftState).canReadCreation, false);
  const pending = { operation: "create", key: other, expectedVersion: null };
  assert.equal(presentAiDesignDraft({ ...initialAiDesignDraftState, phase: "unconfirmed", pending }).canReadCreation, true);
  assert.equal(presentAiDesignDraft({ ...initialAiDesignDraftState, phase: "reading", pending }).canReadCreation, false);
  assert.equal(presentAiDesignDraft({ ...initialAiDesignDraftState, pending: { ...pending, operation: "intent" } }).canReadCreation, false);
});
