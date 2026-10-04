import { afterEach, expect, it, vi } from "vitest";
import { readMerchantDesign } from "../../src/app/features/orders/merchantDesignDownloadApi";
const id = "b5000000-0000-4000-8000-000000000006";
const scope = { accessToken: "synthetic-store-token", isCurrent: () => true };
afterEach(() => vi.unstubAllGlobals());
it.each(["constructor", "__proto__", "toString"])("rejects the inherited property %s as an image MIME type", async type => {
  vi.stubGlobal("fetch", vi.fn().mockResolvedValue(new Response(new Uint8Array([1, 2, 3]), { headers: { "Content-Type": type, "Content-Length": "3" } })));
  await expect(readMerchantDesign(id, scope, new AbortController().signal)).rejects.toThrow("订单设计文件格式或大小无效");
});
it.each(["0x3", "3e0", "+3", "3.0"])("rejects non-decimal Content-Length %s", async length => {
  vi.stubGlobal("fetch", vi.fn().mockResolvedValue(new Response(new Uint8Array([1, 2, 3]), { headers: { "Content-Type": "image/png", "Content-Length": length } })));
  await expect(readMerchantDesign(id, scope, new AbortController().signal)).rejects.toThrow("订单设计文件格式或大小无效");
});

it.each([["image/png", "png"], ["image/jpeg", "jpg"], ["image/webp", "webp"]])("still reads an allowed %s file from multiple chunks", async (type, extension) => {
  const stream = new ReadableStream<Uint8Array>({ start(controller) {
    controller.enqueue(new Uint8Array([1])); controller.enqueue(new Uint8Array([2, 3])); controller.close();
  } });
  vi.stubGlobal("fetch", vi.fn().mockResolvedValue(new Response(stream, { headers: { "Content-Type": type, "Content-Length": "003" } })));
  const result = await readMerchantDesign(id, scope, new AbortController().signal);
  expect(result.extension).toBe(extension); expect(result.blob.size).toBe(3); expect(result.blob.type).toBe(type);
});

it("cancels an unread response body when its MIME type is invalid", async () => {
  const cancel = vi.fn();
  const stream = new ReadableStream<Uint8Array>({ cancel });
  vi.stubGlobal("fetch", vi.fn().mockResolvedValue(new Response(stream, { headers: { "Content-Type": "constructor", "Content-Length": "3" } })));
  await expect(readMerchantDesign(id, scope, new AbortController().signal)).rejects.toThrow();
  expect(cancel).toHaveBeenCalledOnce();
});
