import { afterEach, expect, it, vi } from "vitest";
import { readMerchantDesign, saveMerchantDesign } from "../../src/app/features/orders/merchantDesignDownloadApi";
import { setApiSessionRecoveryProvider } from "../../src/app/services/httpClient";

const id = "b5000000-0000-4000-8000-000000000006";
const scope = { accessToken: "synthetic-store-token", isCurrent: () => true };
const response = (body = new Uint8Array([1, 2, 3]), headers: Record<string, string> = {}) => new Response(body, { headers: { "Content-Type": "image/png", "Content-Length": "3", ...headers } });
afterEach(() => { vi.unstubAllGlobals(); setApiSessionRecoveryProvider(null); window.history.replaceState({}, "", "/"); });

it("reads private bytes using the bound store identity without public URLs", async () => {
  window.history.replaceState({}, "", "/manage/store/orders");
  const fetcher = vi.fn().mockResolvedValue(response()); vi.stubGlobal("fetch", fetcher);
  const result = await readMerchantDesign(id, scope, new AbortController().signal);
  expect(result.blob.size).toBe(3); expect(result.blob.type).toBe("image/png");
  expect(result.filename).toBe(`order-design-${id}.png`);
  expect(fetcher).toHaveBeenCalledWith(expect.stringContaining(`/api/merchant/order-items/${id}/design-content`), expect.objectContaining({ method: "GET", cache: "no-store", redirect: "error", credentials: "omit", headers: expect.objectContaining({ Authorization: "Bearer synthetic-store-token", "X-IDO-Identity-Scope": "store" }) }));
});
it.each([401, 403, 404, 503])("rejects HTTP %s without retrying or refreshing credentials", async status => {
  const recover = vi.fn(); setApiSessionRecoveryProvider(recover);
  const fetcher = vi.fn().mockResolvedValue(new Response("unavailable", { status })); vi.stubGlobal("fetch", fetcher);
  await expect(readMerchantDesign(id, scope, new AbortController().signal)).rejects.toMatchObject({ status });
  expect(fetcher).toHaveBeenCalledTimes(1); expect(recover).not.toHaveBeenCalled();
});
it.each<Record<string, string>>([{ "Content-Type": "text/html" }, { "Content-Length": "8388609" }, { "Content-Length": "0" }, { "Content-Length": "4" }, { "Content-Length": "2" }])("rejects invalid or incomplete files: %j", async headers => {
  vi.stubGlobal("fetch", vi.fn().mockResolvedValue(response(undefined, headers)));
  await expect(readMerchantDesign(id, scope, new AbortController().signal)).rejects.toThrow();
});
it("rejects invalid item identifiers and stale sessions before requesting", async () => {
  const fetcher = vi.fn(); vi.stubGlobal("fetch", fetcher);
  await expect(readMerchantDesign("../other", scope, new AbortController().signal)).rejects.toThrow();
  await expect(readMerchantDesign(id, { ...scope, isCurrent: () => false }, new AbortController().signal)).rejects.toThrow();
  expect(fetcher).not.toHaveBeenCalled();
});
it("discards and cancels a stream when the account changes during body reading", async () => {
  let current = true;
  const cancel = vi.fn();
  const stream = new ReadableStream<Uint8Array>({ pull(controller) { current = false; controller.enqueue(new Uint8Array([1, 2, 3])); }, cancel });
  vi.stubGlobal("fetch", vi.fn().mockResolvedValue(new Response(stream, { headers: { "Content-Type": "image/png", "Content-Length": "3" } })));
  await expect(readMerchantDesign(id, { ...scope, isCurrent: () => current }, new AbortController().signal)).rejects.toMatchObject({ code: "API_SESSION_CHANGED" });
  expect(cancel).toHaveBeenCalled();
});
it("releases the private blob URL after initiating the browser download", () => {
  vi.useFakeTimers();
  const create = vi.fn(() => "blob:synthetic-private-image"), revoke = vi.fn();
  vi.stubGlobal("URL", Object.assign(URL, { createObjectURL: create, revokeObjectURL: revoke }));
  const click = vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(function(this: HTMLAnchorElement) {
    expect(this.download).toBe("order-design.png"); expect(this.href).toBe("blob:synthetic-private-image");
  });
  try {
    saveMerchantDesign({ blob: new Blob(["image"]), filename: "order-design.png", extension: "png" });
    expect(click).toHaveBeenCalledOnce(); expect(document.querySelector("a[download]")).toBeNull();
    expect(revoke).not.toHaveBeenCalled(); vi.advanceTimersByTime(1000); expect(revoke).toHaveBeenCalledWith("blob:synthetic-private-image");
  } finally { click.mockRestore(); vi.useRealTimers(); }
});
