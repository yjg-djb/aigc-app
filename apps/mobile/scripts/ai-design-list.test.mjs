import assert from "node:assert/strict";
import test from "node:test";
import { readDesignSessionPage } from "../src/shared/ai/aiDesignList.ts";
import { createAiDesignListController } from "../src/shared/ai/aiDesignListController.ts";
import { MobileApiError } from "../src/platform/network/apiError.ts";

const binding = "synthetic-design-list-account", uuid = n => `99000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const row = n => ({ id: uuid(n), title: `作品 ${n}`, productType: "服装", status: "active", version: 1, createdAt: "2026-09-06T00:00:00.123456Z", updatedAt: "2026-09-06T00:00:00.124Z" });
const page = (start = 0, count = 20, nextCursor = null) => ({ items: Array.from({ length: count }, (_, i) => row(start + i)), nextCursor });
const metadata = data => ({ data, status: 200, requestId: "synthetic-server", clientRequestId: "synthetic-client", traceId: null, idempotencyKey: null, idempotencyReplayed: null });
function harness() {
  let current = binding; const calls = [], steps = [];
  const client = { async requestWithMetadata(path, options) { options.assertSessionBinding?.(); calls.push({ path, options }); const step = steps.shift(); return metadata(step ? await step() : page(0, 1)); } };
  const controller = createAiDesignListController({ client, binding, currentBinding: () => current });
  return { controller, calls, enqueue: step => steps.push(step), setBinding: value => { current = value; } };
}
test("list requires explicit GET, validates metadata and strips private properties", async () => {
  const h = harness(); assert.equal(h.calls.length, 0);
  h.enqueue(() => ({ items: [{ ...row(1), intent: { secret: true }, manufacturingProfile: { secret: true } }], nextCursor: null }));
  assert.equal(await h.controller.refresh(), "ready"); const request = h.calls[0];
  assert.equal(request.path, "/api/ai/design/sessions?limit=20"); assert.equal(request.options.auth, "required"); assert.equal(request.options.method, undefined); assert.equal(request.options.body, undefined); assert.equal(request.options.idempotencyKey, undefined);
  assert.deepEqual(h.controller.getState().items, [row(1)]); assert.equal(await h.controller.nextPage(), "blocked");
});
for (const [name, data] of [
  ["duplicate IDs", { items: [row(1), row(1)], nextCursor: null }], ["too many rows", page(0, 21)],
  ["short continuation", page(0, 1, "cursor")], ["bad ID", { items: [{ ...row(1), id: "bad" }], nextCursor: null }],
  ["invalid state", { items: [{ ...row(1), status: "invented" }], nextCursor: null }],
  ["zero version", { items: [{ ...row(1), version: 0 }], nextCursor: null }],
  ["string version", { items: [{ ...row(1), version: "1" }], nextCursor: null }],
  ["overlong title", { items: [{ ...row(1), title: "a".repeat(161) }], nextCursor: null }],
  ["invalid date", { items: [{ ...row(1), updatedAt: "2026-02-30T00:00:00Z" }], nextCursor: null }],
  ["missing cursor", { items: [] }], ["bad cursor", page(0, 20, "not/a/cursor")],
]) test(`list rejects ${name}`, async () => {
  const h = harness(); h.enqueue(() => data); assert.equal(await h.controller.refresh(), "failed"); assert.equal(h.controller.getState().failure.code, "AI_DESIGN_PAGE_INVALID"); assert.deepEqual(h.controller.getState().items, []);
});
for (const change of [{ status: 201 }, { status: 202 }, { requestId: null }]) test(`list rejects unverified metadata ${JSON.stringify(change)}`, async () => {
  await assert.rejects(readDesignSessionPage({ requestWithMetadata: async () => ({ ...metadata(page(0, 1)), ...change }) }), { code: "AI_DESIGN_PAGE_INVALID" });
});
test("invalid local pagination is rejected before network", async () => {
  let reads = 0; const client = { requestWithMetadata: async () => { reads++; return metadata(page()); } };
  for (const limit of [0, 51, 1.5]) await assert.rejects(readDesignSessionPage(client, { limit }), { code: "AI_DESIGN_PAGE_LIMIT_INVALID" });
  await assert.rejects(readDesignSessionPage(client, { cursor: "bad cursor" }), { code: "AI_DESIGN_PAGE_INVALID" }); assert.equal(reads, 0);
});
test("next pages replace visible rows and failures preserve the current page for explicit retry", async () => {
  const h = harness(); h.enqueue(() => page(0, 20, "cursor1")); await h.controller.refresh();
  h.enqueue(() => { throw new MobileApiError({ kind: "network", code: "OFFLINE", message: "synthetic" }); }); await h.controller.nextPage();
  assert.equal(h.controller.getState().page, 1); assert.equal(h.controller.getState().items[0].id, uuid(0)); assert.equal(h.controller.getState().nextCursor, "cursor1");
  h.enqueue(() => page(20, 3)); await h.controller.nextPage(); assert.equal(h.controller.getState().page, 2); assert.equal(h.controller.getState().items.length, 3); assert.equal(h.controller.getState().items[0].id, uuid(20));
  assert.equal(h.calls[1].path, "/api/ai/design/sessions?limit=20&cursor=cursor1"); assert.equal(h.calls[2].path, h.calls[1].path);
  h.enqueue(() => page(100, 1)); await h.controller.refresh(); assert.equal(h.controller.getState().page, 1); assert.equal(h.controller.getState().failure, null);
});
test("duplicate continuation items cannot replace a verified page", async () => {
  const h = harness(); h.enqueue(() => page(0, 20, "cursor1")); await h.controller.refresh(); h.enqueue(() => page(19, 2)); await h.controller.nextPage();
  assert.equal(h.controller.getState().failure.code, "AI_DESIGN_PAGE_CYCLE"); assert.equal(h.controller.getState().page, 1);
});
test("immediate and cyclic cursor continuations are rejected", async () => {
  const h = harness(); h.enqueue(() => page(0, 20, "cursor1")); await h.controller.refresh();
  h.enqueue(() => page(20, 20, "cursor1")); await h.controller.nextPage(); assert.equal(h.controller.getState().failure.code, "AI_DESIGN_PAGE_INVALID");
  h.enqueue(() => page(20, 20, "cursor2")); await h.controller.nextPage();
  h.enqueue(() => page(40, 20, "cursor1")); await h.controller.nextPage(); assert.equal(h.controller.getState().failure.code, "AI_DESIGN_PAGE_CYCLE"); assert.equal(h.controller.getState().page, 2);
});
test("pagination stops at ten pages and only an explicit refresh resets the bound", async () => {
  const h = harness();
  for (let i = 0; i < 10; i++) { h.enqueue(() => page(i * 20, 20, `cursor${i + 1}`)); await (i ? h.controller.nextPage() : h.controller.refresh()); assert.equal(h.controller.getState().items.length, 20); }
  assert.equal(h.controller.getState().atLimit, true); assert.equal(await h.controller.nextPage(), "blocked"); assert.equal(h.calls.length, 10);
  await h.controller.refresh(); assert.equal(h.controller.getState().atLimit, false); assert.equal(h.controller.getState().page, 1);
});
test("session change clears rows, discards late reads and permanently closes retained callbacks", async () => {
  let release; const h = harness(); await h.controller.refresh(); h.enqueue(() => new Promise(resolve => { release = resolve; })); const pending = h.controller.refresh();
  h.setBinding(null); assert.deepEqual(h.controller.getState().items, []); release(page(20, 1)); assert.equal(await pending, "discarded");
  h.setBinding(binding); assert.equal(await h.controller.refresh(), "blocked"); assert.deepEqual(h.controller.getState().items, []); assert.equal(h.calls.length, 2);
});
test("pause aborts its request and a late finally cannot unlock a newer request", async () => {
  let releaseOld, releaseNew; const h = harness(); h.enqueue(() => new Promise(resolve => { releaseOld = resolve; })); const old = h.controller.refresh();
  assert.equal(await h.controller.refresh(), "blocked"); h.controller.pause(); assert.equal(h.calls[0].options.signal.aborted, true);
  h.enqueue(() => new Promise(resolve => { releaseNew = resolve; })); const newer = h.controller.refresh(); releaseOld(page(0, 1)); assert.equal(await old, "discarded");
  assert.equal(await h.controller.refresh(), "blocked"); releaseNew(page(20, 1)); assert.equal(await newer, "ready"); assert.equal(h.controller.getState().items[0].id, uuid(20));
});
test("disposing a mounted scope aborts reads and makes every callback inert", async () => {
  let release; const h = harness(); h.enqueue(() => new Promise(resolve => { release = resolve; })); const pending = h.controller.refresh(); h.controller.dispose(); release(page(0, 1));
  assert.equal(await pending, "discarded"); assert.equal(h.calls[0].options.signal.aborted, true); assert.equal(await h.controller.refresh(), "blocked"); assert.equal(await h.controller.nextPage(), "blocked"); assert.deepEqual(h.controller.getState().items, []);
});
