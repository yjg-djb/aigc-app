// @vitest-environment node
import { createServer, get } from "node:http";
import { readPrivateImage } from "../../apps/mobile/src/platform/network/privateImageResponse.ts";
import type { AddressInfo } from "node:net";
import { afterAll, beforeAll, expect, it } from "vitest";
import { candidateEdgeCacheControl, candidateEdgeResponsePolicy, createEdgeResponseCollector } from "../../ops/mobile-candidate/edge-response.ts";

const id = "80000000-0000-4000-8000-000000000001";
const images = [
  ...["try-on", "wearable", "vehicle-product"].flatMap(family => [
    ...["work", "favorite", "cart"].map(source => `/api/ai/${family}/sources/${source}/${id}/content`),
    `/api/ai/${family}/source-media/content?access_token=synthetic`,
  ]),
  `/api/ai/private-results/${id}/content`, `/api/ai/display-results/${id}/assets/${id}/content`,
  "/api/ai/agent-media/content?access_token=synthetic",
  `/api/ai/try-on/person-photos/${id}/content`,
  "/api/ai/try-on/person-media/content?access_token=synthetic",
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
  ...["wearable", "vehicle-product"].flatMap(family => [
    `/api/ai/${family}/sources`, `/api/ai/${family}/sources/work/${id}`,
    `/api/ai/${family}/sources/not-a-source/${id}/content`, `/api/ai/${family}/sources/work/invalid/content`,
    `/api/ai/${family}/sources/work/${id}/content/other`, `/api/ai/${family}/source-media/content/other`,
    `/api/ai/${family}/person-media/content`, `/api/ai/${family}/person-photos/${id}/content`,
  ]),
  "/api/ai/try-on/source-media/content/other", "/api/ai/designer-reference/content/other", "/api/catalog/products",
  `/api/ai/system-models/${id}/cards`, `/api/ai/system-models/${id}/card/other`, "/api/ai/system-models",
])("keeps ordinary API limits for %s", path => {
  const route = { service: "api", path };
  expect(candidateEdgeResponsePolicy(route, "GET")).toEqual({ maxBytes: 1048576, timeoutMs: 8000 });
  expect(candidateEdgeCacheControl(route, "GET")).toBe("no-store");
});
it("does not widen uploads, other services or HEAD", () => {
  for (const path of images) {
    for (const method of ["POST", "PUT", "DELETE", "HEAD", undefined]) {
      expect(candidateEdgeResponsePolicy({ service: "api", path }, method).maxBytes).toBe(1048576);
      expect(candidateEdgeCacheControl({ service: "api", path }, method)).toBe("no-store");
    }
    for (const service of ["agent", "identity"]) {
      expect(candidateEdgeResponsePolicy({ service, path }, "GET").maxBytes).toBe(1048576);
      expect(candidateEdgeCacheControl({ service, path }, "GET")).toBe("no-store");
    }
  }
});

// Synthetic signature-bearing bytes exercise the transport contract, not native bitmap decoding.
const bytes = Buffer.alloc(2 * 1024 * 1024, 0x5a);
bytes.set([137,80,78,71,13,10,26,10]);
const server = createServer((request, response) => {
  const url = new URL(request.url!, "http://fixture.test"), size = url.searchParams.get("small") ? 32 : bytes.length;
  const status = Number(url.searchParams.get("status") ?? 200), expired = url.searchParams.has("expired");
  response.writeHead(status, { "Content-Type": "image/png", "Content-Length": size, "Cache-Control": "private, no-store",
    "X-AI-Result-Expires-At": new Date(Date.now() + (expired ? -60_000 : 60_000)).toISOString() });
  response.end(bytes.subarray(0,size));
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
  for (const path of [`/api/ai/try-on/sources/work/${id}/content`, `/api/ai/wearable/sources/work/${id}/content`, `/api/ai/vehicle-product/sources/work/${id}/content`]) expect((await read(path)).equals(bytes)).toBe(true);
  await expect(read("/api/ai/try-on/sources")).rejects.toThrow("CANDIDATE_EDGE_RESPONSE_LIMIT");
  expect((await read(`/api/ai/system-models/${id}/content`)).equals(bytes)).toBe(true);
});


function proxied(path: string, fixtureQuery: string) {
  return new Promise<Response>((resolve, reject) => {
    const route = { service: "api", path }, policy = candidateEdgeResponsePolicy(route, "GET");
    get(origin + "/?" + fixtureQuery, response => { void collect(response, policy.maxBytes).then(result => {
      try {
        // The edge preserves upstream authorization status/expiry and replaces cache policy.
        resolve(new Response(new Uint8Array(result.bytes), { status: response.statusCode, headers: {
          "Content-Type": String(response.headers["content-type"]), "Content-Length": String(result.bytes.length),
          "X-AI-Result-Expires-At": String(response.headers["x-ai-result-expires-at"]),
          "Cache-Control": candidateEdgeCacheControl(route, "GET"),
        } }));
      } catch (error) { reject(error); } finally { result.release(); }
    }, reject); }).once("error", reject);
  });
}

it.each(["wearable", "vehicle-product"])("delivers small and 2 MiB %s works through the edge policy into the actual mobile reader", async family => {
  const path = `/api/ai/${family}/sources/work/${id}/content`;
  for (const query of ["small=1", ""]) {
    const preview = await readPrivateImage(await proxied(path, query), new AbortController().signal);
    expect(Buffer.from(preview.dataUri.split(",")[1]!, "base64")).toEqual(query ? bytes.subarray(0,32) : bytes);
  }
});

it.each(["wearable", "vehicle-product"])("keeps rejected or expired %s image responses unusable", async family => {
  const path = `/api/ai/${family}/sources/work/${id}/content`;
  for (const query of ["small=1&status=401", "small=1&status=403", "small=1&status=404", "small=1&status=410", "small=1&expired=1"]) {
    await expect(readPrivateImage(await proxied(path,query), new AbortController().signal))
      .rejects.toMatchObject({ code: "PRIVATE_IMAGE_RESPONSE_INVALID" });
  }
});
