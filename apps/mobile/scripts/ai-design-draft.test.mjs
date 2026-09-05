import assert from "node:assert/strict";
import test from "node:test";
import { createAiDesignDraftController } from "../src/shared/ai/aiDesignDraftController.ts";
import { assertAiDesignDraftProgress, canEditAiDesignDraft } from "../src/shared/ai/aiDesignDraftState.ts";
import { decodeAiDesignSession } from "../src/shared/ai/aiDecoder.ts";
import { MobileApiError } from "../src/platform/network/apiError.ts";

const binding = "synthetic-account-a-session-1";
const id = "80000000-0000-4000-8000-000000000023";
const otherId = "80000000-0000-4000-8000-000000000024";
const time = "2026-09-06T00:00:00.000Z";
const later = "2026-09-06T00:00:01.000Z";
const input = { template: { title: "测试作品", productType: "服装", detail: { tone: "blue" } }, manufacturingProfile: { fabric: "cotton" } };
const fresh = { sessionId: id, currentStage: "intent", status: "active", ...input,
  intent: {}, strategies: [], finalDesign: {}, generationJob: null, version: 1, createdAt: time, updatedAt: time };
const withIntent = (prompt = "蓝色", history = [], version = 2) => ({ ...fresh, currentStage: "strategy_generation", version,
  intent: { prompt, history, updatedAt: later }, updatedAt: later });
const failure = (kind, status) => new MobileApiError({ kind, status, code: `TEST_${kind}`, message: "synthetic-only", traceId: "synthetic-trace" });

function harness({ onRead, onWrite, metadata } = {}) {
  let currentBinding = binding, authority = structuredClone(fresh);
  const reads = [], writes = [];
  const client = {
    async request(path, options) {
      options.assertSessionBinding?.(); reads.push({ path, auth: options.auth });
      return onRead ? onRead(path, reads.length, authority) : structuredClone(authority);
    },
    async requestWithMetadata(path, options) {
      const { assertSessionBinding: _assert, ...wire } = options;
      _assert?.();
      writes.push({ path, options: structuredClone(wire) });
      const isIntent = path.endsWith("/intent");
      authority = isIntent ? withIntent(options.body.prompt, structuredClone(options.body.history), options.body.expected_version + 1)
        : { ...fresh, template: structuredClone(options.body.template), manufacturingProfile: structuredClone(options.body.manufacturingProfile) };
      const data = onWrite ? await onWrite(path, options, writes.length, authority) : structuredClone(authority);
      return { data, status: isIntent ? 200 : 201, idempotencyKey: options.idempotencyKey, idempotencyReplayed: false,
        clientRequestId: "synthetic-client", requestId: "synthetic-server", traceId: "synthetic-trace", ...metadata };
    },
  };
  const controller = createAiDesignDraftController({ client, sessionBinding: binding, currentSessionBinding: () => currentBinding });
  return { controller, reads, writes, switchAccount(value = "synthetic-account-b-session-2") { currentBinding = value; } };
}

test("draft creation uses server session ID, verified receipt plus GET, and the exact normalized template", async () => {
  const h = harness();
  assert.equal(await h.controller.createDraft(input), "ready");
  assert.notEqual(h.writes[0].options.idempotencyKey, id);
  assert.equal(h.reads[0].path, `/api/ai/design/sessions/${id}`);
  assert.equal(h.reads[0].auth, "required");
  assert.equal(h.controller.getState().sessionId, id);
  assert.equal(h.controller.getState().lastResolution, "receipt-verified");
  assert.equal(h.controller.getState().pending, null);
  assert.equal(await h.controller.createDraft(input), "blocked");
});

test("draft intent saves the last authority version and only becomes ready after a matching GET", async () => {
  const h = harness();
  await h.controller.restore(id);
  assert.equal(await h.controller.saveIntent("蓝色", [{ role: "user", content: "合成输入" }]), "ready");
  assert.equal(h.writes[0].options.body.expected_version, 1);
  assert.equal(h.controller.getState().session.version, 2);
  assert.equal(h.controller.getState().session.intent.prompt, "蓝色");
  await h.controller.saveIntent("绿色");
  assert.equal(h.writes[1].options.body.expected_version, 2);
  assert.notEqual(h.writes[0].options.idempotencyKey, h.writes[1].options.idempotencyKey);
});

for (const kind of ["network", "timeout", "protocol", "cancelled", "server"]) {
  test(`unknown ${kind} creation keeps original key and nested input, never guesses GET ID`, async () => {
    const h = harness({ onWrite() { throw failure(kind, kind === "server" ? 503 : undefined); } });
    const form = structuredClone(input);
    await h.controller.createDraft(form);
    form.template.detail.tone = "red";
    form.manufacturingProfile.fabric = "wool";
    assert.equal(h.controller.getState().sessionId, null);
    assert.equal(h.controller.getState().canRetryUnconfirmed, true);
    assert.equal(await h.controller.refresh(), "blocked");
    assert.equal(await h.controller.restore(id), "blocked");
    assert.equal(await h.controller.createDraft(form), "blocked");
    await h.controller.retryUnconfirmed();
    assert.deepEqual(h.writes[1], h.writes[0]);
    assert.equal(h.writes[1].options.body.template.detail.tone, "blue");
    assert.equal(h.reads.length, 0);
    assert.equal(h.controller.getState().failure.traceId, "synthetic-trace");
  });
}

test("an unknown creation can recover through the original replayed receipt, with a server-assigned ID", async () => {
  let writes = 0;
  const h = harness({ metadata: { status: 200, idempotencyReplayed: true }, onWrite(_path, _options, _count, authority) {
    if (++writes === 1) throw failure("timeout");
    return authority;
  } });
  await h.controller.createDraft(input);
  assert.equal(await h.controller.retryUnconfirmed(), "ready");
  assert.deepEqual(h.writes[1], h.writes[0]);
  assert.equal(h.controller.getState().session.id, id);
  assert.equal(h.controller.getState().pending, null);
});

test("a POST followed by GET 404 retains a retryable original command", async () => {
  const h = harness({ onRead() { throw failure("server", 404); } });
  await h.controller.createDraft(input);
  assert.equal(h.controller.getState().canRetryUnconfirmed, true);
  assert.equal(h.controller.getState().session, null);
  assert.equal(await h.controller.createDraft(input), "blocked");
  await h.controller.retryUnconfirmed();
  assert.deepEqual(h.writes[1], h.writes[0]);
});

for (const metadata of [{ idempotencyKey: null }, { idempotencyReplayed: null }, { status: 202 }]) {
  test(`missing or wrong creation receipt cannot create a displayed session: ${JSON.stringify(metadata)}`, async () => {
    const h = harness({ metadata });
    await h.controller.createDraft(input);
    assert.equal(h.controller.getState().session, null);
    assert.equal(h.controller.getState().canRetryUnconfirmed, true);
    assert.equal(h.reads.length, 0);
  });
}

test("different GET target never confirms a create receipt", async () => {
  const h = harness({ onRead: () => ({ ...fresh, sessionId: otherId }) });
  await h.controller.createDraft(input);
  assert.equal(h.controller.getState().session, null);
  assert.equal(h.controller.getState().pending.operation, "create");
});

test("matching newer intent on GET does not assert the uncertain command received its receipt", async () => {
  const h = harness({ onRead: (_path, count) => count === 1 ? fresh : withIntent(), onWrite() { throw failure("timeout"); } });
  await h.controller.restore(id);
  await h.controller.saveIntent("蓝色");
  const key = h.controller.getState().pending.key;
  await h.controller.refresh();
  assert.equal(h.writes.length, 1);
  assert.equal(h.controller.getState().session.version, 2);
  assert.equal(h.controller.getState().pending.key, key);
  assert.equal(h.controller.getState().lastResolution, null);
  assert.equal(h.controller.getState().canUseLatestVersion, true);
  assert.equal(await h.controller.saveIntent("新的说明"), "blocked");
  assert.equal(h.controller.useLatestVersion(), true);
  assert.equal(h.controller.getState().lastResolution, "using-latest-authority");
  assert.equal(h.controller.getState().pending, null);
});

test("409 requires a fresh authority read before explicit adoption of another writer's version", async () => {
  const h = harness({ onRead: (_path, count) => count === 1 ? fresh : withIntent("另一个编辑器", [], 3), onWrite() { throw failure("server", 409); } });
  await h.controller.restore(id);
  await h.controller.saveIntent("本地输入");
  assert.equal(h.controller.getState().phase, "conflict");
  assert.equal(await h.controller.retryUnconfirmed(), "blocked");
  assert.equal(h.controller.useLatestVersion(), false);
  await h.controller.refresh();
  assert.equal(h.controller.useLatestVersion(), true);
  assert.equal(h.controller.getState().session.intent.prompt, "另一个编辑器");
  assert.equal(h.writes.length, 1);
});

test("unchanged authority cannot discard an unresolved intent", async () => {
  const h = harness({ onRead: () => fresh, onWrite() { throw failure("timeout"); } });
  await h.controller.restore(id);
  await h.controller.saveIntent("蓝色");
  await h.controller.refresh();
  assert.equal(h.controller.useLatestVersion(), false);
  assert.equal(h.controller.getState().pending.operation, "intent");
  await h.controller.retryUnconfirmed();
  assert.deepEqual(h.writes[1], h.writes[0]);
});

test("intent retry retains nested conversation despite subsequent form edits", async () => {
  const h = harness({ onWrite() { throw failure("timeout"); } });
  const history = [{ role: "user", content: { text: "原文" } }];
  await h.controller.restore(id);
  await h.controller.saveIntent("蓝色", history);
  history[0].content.text = "改动";
  await h.controller.retryUnconfirmed();
  assert.deepEqual(h.writes[1], h.writes[0]);
  assert.equal(h.writes[1].options.body.history[0].content.text, "原文");
});

test("failed refresh revokes the option to discard an unconfirmed command using earlier evidence", async () => {
  const h = harness({ onRead(_path, count) { if (count > 2) throw failure("network"); return count === 1 ? fresh : withIntent(); }, onWrite() { throw failure("timeout"); } });
  await h.controller.restore(id);
  await h.controller.saveIntent("蓝色");
  await h.controller.refresh();
  assert.equal(h.controller.getState().canUseLatestVersion, true);
  await h.controller.refresh();
  assert.equal(h.controller.useLatestVersion(), false);
  assert.equal(h.controller.getState().pending.operation, "intent");
});

test("overlapping commands are blocked while a create awaits its receipt", async () => {
  const write = Promise.withResolvers();
  const h = harness({ onWrite: () => write.promise });
  const pending = h.controller.createDraft(input);
  assert.equal(await h.controller.createDraft(input), "blocked");
  assert.equal(await h.controller.restore(id), "blocked");
  assert.equal(await h.controller.saveIntent("蓝色"), "blocked");
  assert.equal(h.writes.length, 1);
  write.resolve(fresh);
  assert.equal(await pending, "ready");
});

for (const action of ["pause", "dispose", "switchAccount"]) {
  test(`${action} rejects late draft write results without publishing another account's state`, async () => {
    const write = Promise.withResolvers();
    const h = harness({ onWrite: () => write.promise });
    const pending = h.controller.createDraft(input);
    if (action === "switchAccount") h.switchAccount(); else h.controller[action]();
    write.resolve(fresh);
    assert.equal(await pending, "discarded");
    assert.equal(h.controller.getState().session, null);
    if (action === "pause") {
      assert.equal(h.controller.getState().canRetryUnconfirmed, true);
      assert.equal(await h.controller.retryUnconfirmed(), "ready");
      assert.deepEqual(h.writes[1], h.writes[0]);
    } else assert.equal(h.reads.length, 0);
  });
}

test("switching account before authority GET completes clears all draft data and pending input", async () => {
  const read = Promise.withResolvers();
  const h = harness({ onRead: () => read.promise });
  const pending = h.controller.restore(id);
  h.switchAccount();
  read.resolve(fresh);
  assert.equal(await pending, "discarded");
  assert.equal(h.controller.getState().phase, "unavailable");
  assert.equal(h.controller.getState().sessionId, null);
  assert.equal(h.controller.getState().pending, null);
  assert.equal(await h.controller.createDraft(input), "blocked");
});

test("invalid input is rejected before retaining a command, so a corrected draft remains usable", async () => {
  for (const invalid of [{ template: {} }, { ...input, template: { ...input.template, image: "data:image/png;base64,AAAA" } },
    { ...input, manufacturingProfile: { oversized: "a".repeat(256 * 1024) } }]) {
    const h = harness();
    await h.controller.createDraft(invalid);
    assert.equal(h.writes.length, 0);
    assert.equal(h.controller.getState().pending, null);
    assert.equal(await h.controller.createDraft(input), "ready");
  }
});

test("intent cannot silently truncate prompt or conversation, or retain embedded media", async () => {
  const h = harness();
  await h.controller.restore(id);
  for (const [prompt, history] of [["a".repeat(5001), []], ["test", Array(11).fill("line")], ["data:audio/wav;base64,AAAA", []]]) {
    await h.controller.saveIntent(prompt, history);
    assert.equal(h.controller.getState().pending, null);
    assert.equal(h.writes.length, 0);
  }
  assert.equal(await h.controller.saveIntent("蓝色"), "ready");
});

for (const change of [
  { version: 1, intent: { prompt: "同版本被改写" } },
  { version: 2, template: { title: "替换模板", productType: "服装" } },
  { version: 2, manufacturingProfile: { fabric: "wool" } },
  { version: 2, createdAt: later },
  { version: 2, updatedAt: "2026-09-05T00:00:00.000Z" },
]) {
  test(`immutable fields and monotonic authority reject ${JSON.stringify(change)}`, async () => {
    const h = harness({ onRead: (_path, count) => count === 1 ? fresh : { ...fresh, ...change } });
    await h.controller.restore(id);
    await h.controller.refresh();
    assert.deepEqual(h.controller.getState().session, decodeAiDesignSession(fresh));
    assert.equal(h.controller.getState().failure.code, "AI_DESIGN_DRAFT_AUTHORITY_INVALID");
    assert.equal(h.writes.length, 0);
  });
}

test("older versions cannot replace a verified intent", () => {
  assert.throws(() => assertAiDesignDraftProgress(decodeAiDesignSession(withIntent()), decodeAiDesignSession(fresh)), { code: "AI_DESIGN_DRAFT_AUTHORITY_INVALID" });
});

test("finalized, abandoned or generation-stage sessions are never edited as drafts", async () => {
  for (const change of [{ status: "completed" }, { status: "abandoned" }, { currentStage: "generation" }, { finalDesign: { locked: true } }]) {
    const value = { ...fresh, ...change };
    assert.equal(canEditAiDesignDraft(decodeAiDesignSession(value)), false);
    const h = harness({ onRead: () => value });
    await h.controller.restore(id);
    assert.equal(await h.controller.saveIntent("蓝色"), "blocked");
    assert.equal(h.writes.length, 0);
  }
});

test("draft controller exposes no provider, cancellation, strategy or application commands", () => {
  const h = harness();
  for (const key of ["generate", "createStrategies", "apply", "cancel", "upload"]) assert.equal(h.controller[key], undefined);
});
