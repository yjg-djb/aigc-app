// @vitest-environment node
import { createServer, get } from "node:http";
import type { AddressInfo } from "node:net";
import { afterAll, beforeAll, expect, it } from "vitest";
import { candidateEdgeCacheControl, candidateEdgeResponsePolicy, createEdgeResponseCollector } from "../../ops/mobile-candidate/edge-response.ts";

const id = "80000000-0000-4000-8000-000000000001";
const images = [
  ...["work", "favorite", "cart"].map(source => `/api/ai/try-on/sources/${source}/${id}/content`),
  `/api/ai/try-on/person-photos/${id}/content`,
  "/api/ai/try-on/person-media/content?access_token=synthetic",
  "/api/ai/try-on/source-media/content?access_token=synthetic",
  "/api/ai/designer-reference/content?access_token=synthetic",
  `/api/ai/system-models/${id}/content`, `/api/ai/system-models/${id}/card`,
];
it.each(images)("uses bounded image transport and private cache policy for %s", path => {
  const route = { service: "api", path };
  expect(candidateEdgeResponsePolicy(route, "GET")).toEqual({ maxBytes: 8 * 1024 * 1024, timeoutMs: 30000 });
  expect(candidateEdgeCacheControl(route, "GET")).toBe("private, no-store");
});
it.each([
  "/api/ai/try-on/sources", `/api/ai/try-on/sources/cart/${id}`, `/api/ai/try-on/person-photos/${id}/upload`,
  "/api/ai/try-on/source-media/content/other", "/api/ai/designer-reference/content/other", "/api/catalog/products",
  `/api/ai/system-models/${id}/cards`, `/api/ai/system-models/${id}/card/other`, "/api/ai/system-models",
])("keeps ordinary API limits for %s", path => {
  expect(candidateEdgeResponsePolicy({ service: "api", path }, "GET")).toEqual({ maxBytes: 1048576, timeoutMs: 8000 });
});
it("does not widen uploads, other services or HEAD", () => {
  for (const method of ["POST", "HEAD", undefined])
    expect(candidateEdgeResponsePolicy({ service: "api", path: images[0]! }, method).maxBytes).toBe(1048576);
  expect(candidateEdgeResponsePolicy({ service: "agent", path: images[0]! }, "GET").maxBytes).toBe(1048576);
});

const bytes = Buffer.alloc(2 * 1024 * 1024, 0x5a);
const server = createServer((_request, response) => {
  response.writeHead(200, { "Content-Type": "image/png", "Content-Length": bytes.byteLength }); response.end(bytes);
});
let origin: string;
beforeAll(async () => {
  await new Promise<void>(resolve => server.listen(0, "127.0.0.1", resolve));
  origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});
afterAll(async () => { await new Promise<void>((resolve, reject) => { server.close(error => error ? reject(error) : resolve()); server.closeAllConnections(); }); });
const collect = createEdgeResponseCollector();
function read(path: string) {
  return new Promise<Buffer>((resolve, reject) => {
    const policy = candidateEdgeResponsePolicy({ service: "api", path }, "GET");
    get(origin, response => { void collect(response, policy.maxBytes).then(result => {
      try { resolve(result.bytes); } finally { result.release(); }
    }, reject); }).once("error", reject);
  });
}
it("passes real 2 MiB image responses and releases their buffer budget", async () => {
  for (const path of [images[2]!, images[5]!, images[6]!]) expect((await read(path)).equals(bytes)).toBe(true);
  await expect(read("/api/ai/try-on/sources")).rejects.toThrow("CANDIDATE_EDGE_RESPONSE_LIMIT");
  expect((await read(images[6]!)).equals(bytes)).toBe(true);
});
