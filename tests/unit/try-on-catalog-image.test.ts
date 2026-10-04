// @vitest-environment node
import type { TestFetch } from "../fixtures/fetch.ts";
import { createHash } from "node:crypto";
import { describe, expect, it, vi } from "vitest";
import { createTryOnCatalogImageReader } from "../../server/integrations/try-on-catalog-image.ts";
import { safetyPng } from "../fixtures/agent-safety-review.ts";

const origin = "https://catalog.example.test", address = `${origin}/product.png?revision=2`;
const signal = () => new AbortController().signal;
function fixture(body: BodyInit = safetyPng, headers: HeadersInit = { "content-type": "image/png" }, status = 200) {
  const fetcher = vi.fn<(address: unknown, options: unknown) => void>();
  const transport: typeof fetch = async (address, options) => { fetcher(address, options); return new Response(body, { status, headers }); };
  return { fetcher, read: createTryOnCatalogImageReader([origin], transport) };
}
describe("authorized catalog image transport", () => {
  it("resolves same-origin catalog paths only against the configured allowed public origin", async () => {
    const transport = vi.fn<TestFetch>(async () => new Response(safetyPng, { headers: { "content-type": "image/png" } }));
    const read = createTryOnCatalogImageReader([origin], transport, origin);
    await expect(read("/mobile-candidate/static/product.png", signal())).resolves.toMatchObject({ contentType: "image/png" });
    expect(transport.mock.calls[0]?.[0]).toBe(`${origin}/mobile-candidate/static/product.png`);
    await expect(createTryOnCatalogImageReader([origin], transport, "https://unapproved.test")("/product.png", signal())).rejects.toMatchObject({ code: "AI_TRY_ON_IMAGE_ORIGIN_UNAVAILABLE" });
    expect(transport).toHaveBeenCalledTimes(1);
  });
  it.each(["//evil.test/a.png", "/\\evil.test/a.png", "/../a.png", "/%2e%2e/a.png", "/product.png#fragment", "/a\n.png"])("does not resolve ambiguous relative addresses %s", async address => {
    const transport = vi.fn<TestFetch>(async () => new Response(safetyPng, { headers: { "content-type": "image/png" } }));
    await expect(createTryOnCatalogImageReader([origin], transport, origin)(address, signal())).rejects.toMatchObject({ code: "AI_TRY_ON_IMAGE_ORIGIN_UNAVAILABLE" });
    expect(transport).not.toHaveBeenCalled();
  });
  it("reads exact bytes and SHA with no credentials, redirects or cache", async () => {
    const h = fixture(safetyPng, { "content-type": "IMAGE/PNG; charset=binary", "content-length": String(safetyPng.length) });
    const actual = await h.read(address, signal());
    expect(actual).toEqual({ bytes: safetyPng, contentType: "image/png", sha256: createHash("sha256").update(safetyPng).digest("hex") });
    expect(h.fetcher).toHaveBeenCalledExactlyOnceWith(address, { signal: expect.any(AbortSignal), redirect: "error", credentials: "omit", cache: "no-store",
      headers: { Accept: "image/png, image/jpeg, image/webp" } });
  });
  it.each(["not a URL", "http://catalog.example.test", `${origin}/path`, `${origin}?secret=1`, "https://u:p@catalog.example.test"])("rejects invalid configured origin %s", value => {
    expect(() => createTryOnCatalogImageReader([value])).toThrow(expect.objectContaining({ code: "AI_TRY_ON_MEDIA_CONFIGURATION_INVALID" }));
  });
  it.each(["broken URL", "http://catalog.example.test/a.png", "https://other.example.test/a.png", "https://u:p@catalog.example.test/a.png",
    `${origin}/a.png#part`, `${origin}/${"a".repeat(8192)}`])("rejects untrusted URL before fetch", async value => {
    const h = fixture(); await expect(h.read(value, signal())).rejects.toMatchObject({ code: "AI_TRY_ON_IMAGE_ORIGIN_UNAVAILABLE", statusCode: 409 });
    expect(h.fetcher).not.toHaveBeenCalled();
  });
  it("rejects a response flagged as redirected even if the injected transport ignored redirect:error", async () => {
    const response = new Response(safetyPng, { headers: { "content-type": "image/png" } });
    Object.defineProperty(response, "redirected", { value: true });
    const fetcher = vi.fn(async () => response), transport: typeof fetch = async () => fetcher();
    await expect(createTryOnCatalogImageReader([origin], transport)(address, signal())).rejects.toMatchObject({ code: "AI_TRY_ON_IMAGE_UNAVAILABLE" });
    expect(response.body!.locked).toBe(false); expect(fetcher).toHaveBeenCalledOnce();
  });
  it.each([302, 403, 404, 500])("rejects HTTP %s without following or retrying", async status => {
    const h = fixture(safetyPng, { "content-type": "image/png", location: `${origin}/next` }, status);
    await expect(h.read(address, signal())).rejects.toMatchObject({ code: "AI_TRY_ON_IMAGE_UNAVAILABLE" }); expect(h.fetcher).toHaveBeenCalledOnce();
  });
  it.each(["image/svg+xml", "text/html", "application/octet-stream", "image/gif"])("rejects public preview media type %s", async contentType => {
    const h = fixture(safetyPng, { "content-type": contentType });
    await expect(h.read(address, signal())).rejects.toMatchObject({ code: "AI_TRY_ON_IMAGE_UNAVAILABLE" });
  });
  it.each(["0", "15", "8388609", "2e3", "-5"])("rejects invalid declared length %s before draining", async length => {
    const pull = vi.fn(), cancel = vi.fn();
    const h = fixture(new ReadableStream({ pull, cancel }), { "content-type": "image/png", "content-length": length });
    await expect(h.read(address, signal())).rejects.toMatchObject({ code: "AI_TRY_ON_IMAGE_UNAVAILABLE" });
    expect(cancel).toHaveBeenCalledOnce();
  });
  it("rejects a length mismatch or forged content signature", async () => {
    const truncated = fixture(safetyPng, { "content-type": "image/png", "content-length": String(safetyPng.length + 1) });
    await expect(truncated.read(address, signal())).rejects.toMatchObject({ code: "AI_TRY_ON_IMAGE_INVALID" });
    const forged = fixture(Buffer.alloc(32)); await expect(forged.read(address, signal())).rejects.toMatchObject({ code: "AI_TRY_ON_IMAGE_INVALID" });
  });
  it("bounds actual streamed bytes even without content-length and cancels overflow", async () => {
    const cancel = vi.fn(); const h = fixture(new ReadableStream({ start(controller) { controller.enqueue(Buffer.alloc(8 * 1024 * 1024)); controller.enqueue(Buffer.alloc(1)); }, cancel }));
    await expect(h.read(address, signal())).rejects.toMatchObject({ code: "AI_TRY_ON_IMAGE_TOO_LARGE", statusCode: 413 }); expect(cancel).toHaveBeenCalledOnce();
  });
  it("does not fetch an already-cancelled request", async () => {
    const h = fixture(), controller = new AbortController(); controller.abort(Error("cancelled"));
    await expect(h.read(address, controller.signal)).rejects.toThrow("cancelled"); expect(h.fetcher).not.toHaveBeenCalled();
  });
  it("cancels a stalled stream immediately when the caller disconnects", async () => {
    const cancel = vi.fn(), controller = new AbortController(), body = new ReadableStream({ cancel });
    const h = fixture(body);
    const pending = h.read(address, controller.signal); await vi.waitFor(() => expect(body.locked).toBe(true));
    controller.abort(Error("caller disconnected"));
    await expect(pending).rejects.toThrow("caller disconnected"); expect(cancel).toHaveBeenCalledOnce();
  });
});
