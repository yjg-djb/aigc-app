import assert from "node:assert/strict";
import test from "node:test";
import { createImageReader } from "../src/shared/ai/agentClient/images.ts";
import { readPrivateImage } from "../src/platform/network/privateImageResponse.ts";
import { assertNotAborted } from "../src/platform/network/assertNotAborted.ts";

// Match RN abort-controller 3: aborted and events exist; reason/throwIfAborted do not.
function nativeController() {
  const controller = new AbortController();
  Object.defineProperties(controller.signal, {
    throwIfAborted: { value: undefined }, reason: { value: undefined },
  });
  return controller;
}
const png = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jXioAAAAASUVORK5CYII=", "base64");
const model = { id: "d8f91716-536a-5625-abbc-cb78a64c033c", title: "model", contentPath: "/api/ai/system-models/d8f91716-536a-5625-abbc-cb78a64c033c/content" };
const headers = () => ({ "Content-Type": "image/png", "Content-Length": String(png.length), "Cache-Control": "private, no-store", "X-AI-Result-Expires-At": new Date(Date.now() + 120000).toISOString() });

test("native model signal reaches image IO and decodes the bounded response", async () => {
  const controller = nativeController(); let reads = 0;
  const reader = createImageReader({ assertSessionBinding() {}, get: async () => { throw Error("unexpected task read"); },
    read: async (path, signal) => {
      assert.equal(path, model.contentPath); reads++;
      return readPrivateImage(new Response(png, { headers: headers() }), signal);
    } });
  const result = await reader.model(model, controller.signal);
  assert.equal(reads, 1);
  assert.equal(result.dataUri, `data:image/png;base64,${png.toString("base64")}`);
});

test("already cancelled native model request never reaches IO", async () => {
  const controller = nativeController(); controller.abort(); let reads = 0;
  const reader = createImageReader({ assertSessionBinding() {}, get: async () => {}, read: async () => { reads++; } });
  await assert.rejects(reader.model(model, controller.signal), { code: "REQUEST_CANCELLED" });
  assert.equal(reads, 0);
});

test("native cancellation while reading rejects partial pixels and releases reader", async () => {
  const controller = nativeController(); let cancelled = 0;
  const response = new Response(new ReadableStream({
    pull(stream) { stream.enqueue(png.subarray(0, 8)); controller.abort(); },
    cancel() { cancelled++; },
  }, { highWaterMark: 0 }), { headers: headers() });
  await assert.rejects(readPrivateImage(response, controller.signal), { code: "REQUEST_CANCELLED" });
  assert.equal(cancelled, 1); assert.equal(response.body.locked, false);
});

test("native cancellation after image IO cannot publish a preview", async () => {
  const controller = nativeController();
  const reader = createImageReader({ assertSessionBinding() {}, get: async () => {}, read: async () => {
    controller.abort(); return { dataUri: `data:image/png;base64,${png.toString("base64")}`, expiresAt: headers()["X-AI-Result-Expires-At"] };
  } });
  await assert.rejects(reader.model(model, controller.signal), { code: "REQUEST_CANCELLED" });
});

test("modern signals preserve their original abort reason", () => {
  const controller = new AbortController(), reason = Error("cancelled by owner");
  controller.abort(reason); assert.throws(() => assertNotAborted(controller.signal), error => error === reason);
});
