// @vitest-environment node
import type { TestFetch } from "../fixtures/fetch.ts";
import { randomUUID } from "node:crypto";
import { describe, expect, it, vi } from "vitest";
import { createMobileApiClient } from "../../apps/mobile/src/platform/network/apiClient.ts";
import { createAgentAppClient } from "../../apps/mobile/src/shared/ai/agentClient/client.ts";
import { decodeTask } from "../../apps/mobile/src/shared/ai/agentClient/decoder.ts";
import { decodeTryOnSourcePage } from "../../apps/mobile/src/shared/ai/agentClient/tryOn.ts";
import { decodeWearableSourcePage } from "../../apps/mobile/src/shared/ai/agentClient/wearable.ts";
import { isAgentPrivateImagePath } from "../../apps/mobile/src/shared/ai/agentClient/images.ts";
import { prepareVehicleProduct, restoreVehicleProductCommand } from "../../apps/mobile/src/shared/ai/agentClient/vehicleProduct.ts";
const id = randomUUID(), accountId = randomUUID(), modelId = randomUUID(), projectId = randomUUID();
const status = { id, state: "uploading", contentType: "image/png", byteLength: 16,
  expiresAt: new Date(Date.now() + 86400000).toISOString(), uploadExpiresAt: new Date(Date.now() + 900000).toISOString(),
  consentVersion: "personal-try-on-v1", purpose: "personal_try_on", deletionPending: false };
function fixture(handler: TestFetch = async () => Response.json(status)) {
  let active = true;
  const fence = () => { if (!active) throw Error("SESSION_CHANGED"); };
  const fetcher = vi.fn<TestFetch>(handler), recover = vi.fn(async () => ({ accessToken: "fixture-only", sessionBinding: "fixture-account-session-1" }));
  const transport = createMobileApiClient({ configuration: { status: "configured", baseUrl: "http://127.0.0.1:1", timeoutMs: 1000 },
    metadata: { platform: "ios", version: "fixture" }, fetchImplementation: (input, init) => fetcher(input, init),
    sessionProvider: { readAccessSession: recover, recoverAccessSession: recover } });
  return { client: createAgentAppClient({ accountId, transport, assertSessionBinding: fence }), transport, fetcher, recover,
    dispose: () => { active = false; } };
}
const bytes = () => new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10, 0, 0, 0, 0, 0, 0, 0, 0]);
describe("try-on typed client and private photo transport", () => {
  it("reads a vehicle product through an account-bound private endpoint", async () => {
    const row = { source: "favorite", id, productKey: id, productId: id, variantId: null, title: "车身贴膜",
      contentPath: `/api/ai/vehicle-product/sources/favorite/${id}/content` };
    const f = fixture(async () => Response.json(row));
    expect(await f.client.vehicleProductSource("favorite", id)).toEqual(row);
    expect(new Headers(f.fetcher.mock.calls[0]![1]?.headers).get("Authorization")).toBe("Bearer fixture-only");
    expect(isAgentPrivateImagePath(row.contentPath)).toBe(true);
    expect(isAgentPrivateImagePath(`/api/ai/vehicle-product/source-media/content?access_token=${"a".repeat(43)}`)).toBe(false);
    const foreign = fixture(async () => Response.json({ ...row, id: randomUUID() }));
    await expect(foreign.client.vehicleProductSource("favorite", id)).rejects.toThrow();
    f.dispose(); await expect(f.client.vehicleProductSource("favorite", id)).rejects.toThrow("SESSION_CHANGED");
  });
  it("freezes the vehicle product command and rejects altered account or terms", async () => {
    const terms = { priceVersion: "v1", credits: 2, dispatchTtlSeconds: 60, undeliveredPolicy: "release_undelivered_v1" as const };
    const input = { mode: "vehicle_product_v1" as const, projectId, item: { source: "cart" as const, id },
      vehicle: { id: modelId, sha256: "a".repeat(64), revision: "v1" }, scene: "自然光" };
    const command = prepareVehicleProduct(accountId, randomUUID(), terms, input);
    expect(restoreVehicleProductCommand(command)).toEqual(command);
    expect(() => restoreVehicleProductCommand({ ...command, body: { ...command.body, expectedPriceVersion: "wrong" } })).toThrow();
    const other = prepareVehicleProduct(randomUUID(), randomUUID(), terms, input), f = fixture();
    expect(() => f.client.saveVehicleProductDraft(other)).toThrow();
    expect(f.fetcher).not.toHaveBeenCalled();
  });
  it("reads wearable products using the authenticated versioned endpoint and strict decoder", async () => {
    const row = { source: "favorite", id, productKey: id, productId: id, variantId: null, title: "戒指", slot: "hand",
      contentPath: `/api/ai/wearable/sources/favorite/${id}/content`, unavailableReason: null };
    const f = fixture(async () => Response.json({ items: [row], nextAfter: null }));
    expect((await f.client.wearableSources("favorite")).items[0]).toEqual(row);
    const [url, init] = f.fetcher.mock.calls[0]!;
    expect(String(url)).toContain("/api/ai/wearable/sources?source=favorite");
    expect(new Headers(init?.headers).get("Authorization")).toBe("Bearer fixture-only");
    expect(isAgentPrivateImagePath(row.contentPath)).toBe(true);
    expect(isAgentPrivateImagePath(`/api/ai/wearable/source-media/content?access_token=${"w".repeat(43)}`)).toBe(false);
    for (const change of [{ contentPath: "https://private.example/image?token=secret" }, { slot: null }, { source: "cart" }, { extra: "private" }])
      expect(() => decodeWearableSourcePage({ items: [{ ...row, ...change }], nextAfter: null }, "favorite")).toThrow();
    const disposed = fixture(async () => { disposed.dispose(); return Response.json({ items: [row], nextAfter: null }); });
    await expect(disposed.client.wearableSources("favorite")).rejects.toThrow("SESSION_CHANGED");
  });
  it("reads a wearable preview through the bounded private image transport", async () => {
    const row = { source: "favorite" as const, id, productKey: id, productId: id, variantId: null, title: "戒指", slot: "hand" as const,
      contentPath: `/api/ai/wearable/sources/favorite/${id}/content`, unavailableReason: null };
    const data = bytes(), expiresAt = new Date(Date.now() + 60000).toISOString();
    const f = fixture(async () => new Response(data, { headers: { "Content-Type": "image/png", "Content-Length": String(data.length),
      "Cache-Control": "no-store, private", "X-AI-Result-Expires-At": expiresAt } }));
    expect((await f.client.wearableSourceImage(row)).dataUri).toMatch(/^data:image\/png;base64,/u);
    const [url, init] = f.fetcher.mock.calls[0]!;
    expect(String(url)).toContain(row.contentPath);
    expect(new Headers(init?.headers).get("Authorization")).toBe("Bearer fixture-only");
    expect(init?.redirect).toBe("error");
  });
  it("reads an authenticated display recommendation without treating an unavailable product as selectable", async () => {
    const profile = { version: 1, source: "favorite", id, subject: "vehicle", placement: "vehicle_window", selectionRoute: "unavailable", garmentSlot: null };
    const f = fixture(async () => Response.json(profile));
    expect(await f.client.displayProductProfile("favorite", id)).toEqual(profile);
    const [url, init] = f.fetcher.mock.calls[0]!;
    expect(String(url)).toContain(`/api/ai/try-on/display-profile/favorite/${id}`);
    expect(new Headers(init?.headers).get("Authorization")).toBe("Bearer fixture-only");
    for (const change of [{ id: randomUUID() }, { source: "cart" }, { placement: "hand" }, { selectionRoute: "try_on", garmentSlot: "top" }, { unexpected: true }]) {
      const invalid = fixture(async () => Response.json({ ...profile, ...change }));
      await expect(invalid.client.displayProductProfile("favorite", id)).rejects.toThrow();
    }
    const disposed = fixture(async () => { disposed.dispose(); return Response.json(profile); });
    await expect(disposed.client.displayProductProfile("favorite", id)).rejects.toThrow("SESSION_CHANGED");
  });
  it("uses the one authenticated transport with binary bytes rather than JSON/base64 and refuses auto replay", async () => {
    const f = fixture(); const body = bytes();
    await f.client.personalPhotos.upload(id, body, "image/png");
    const [url, init] = f.fetcher.mock.calls[0]!;
    expect(String(url)).toContain(`/person-photos/${id}/upload`);
    expect(init?.body).toBeInstanceOf(ArrayBuffer);
    expect(new Uint8Array(init?.body as ArrayBuffer)).toEqual(body);
    expect(init?.body).not.toBe(body.buffer);
    expect(new Headers(init?.headers).get("Content-Type")).toBe("image/png");
    expect(new Headers(init?.headers).get("Authorization")).toBe("Bearer fixture-only");
    expect(init?.redirect).toBe("error");
    const lost = fixture(async () => Response.json({ code: "UNAUTHORIZED" }, { status: 401 }));
    await expect(lost.client.personalPhotos.upload(id, body, "image/png")).rejects.toThrow();
    expect(lost.fetcher).toHaveBeenCalledTimes(1);
  });
  it("rejects external paths, wrong methods, unauthenticated uploads and excessive bytes before networking", async () => {
    const f = fixture(), path = `/api/ai/try-on/person-photos/${id}/upload`;
    const base = { method: "POST" as const, auth: "required" as const, idempotencyKey: id, replayPolicy: "never" as const,
      photoUpload: { bytes: bytes(), contentType: "image/png" as const } };
    for (const options of [{ ...base, auth: "none" as const }, { ...base, method: "GET" as const }, { ...base, body: {} },
      { ...base, photoUpload: { ...base.photoUpload, bytes: new Uint8Array(7000001) } }]) {
      await expect(f.transport.request(path, options)).rejects.toThrow();
    }
    await expect(f.transport.request("https://untrusted.example/upload", base)).rejects.toThrow();
    expect(f.fetcher).not.toHaveBeenCalled();
  });
  it("does not start an upload or accept a pending reply after the account view is disposed", async () => {
    const f = fixture(); f.dispose();
    await expect(f.client.personalPhotos.upload(id, bytes(), "image/png")).rejects.toThrow("SESSION_CHANGED");
    expect(f.fetcher).not.toHaveBeenCalled();
    const g = fixture(async () => { g.dispose(); return Response.json(status); });
    await expect(g.client.personalPhotos.complete(id)).rejects.toThrow("SESSION_CHANGED");
  });
  it("rejects substituted source IDs, capability URLs and missing garment classifications", async () => {
    const row = { source: "work", id, garmentKey: id, productId: null, variantId: null, title: "上衣", slot: "top",
      contentPath: `/api/ai/try-on/sources/work/${id}/content`, unavailableReason: null };
    expect(decodeTryOnSourcePage({ items: [row], nextAfter: null }, "work").items).toHaveLength(1);
    for (const change of [{ contentPath: "https://private.example/image?token=secret" }, { slot: null }, { source: "favorite" }]) {
      expect(() => decodeTryOnSourcePage({ items: [{ ...row, ...change }], nextAfter: null }, "work")).toThrow();
    }
    const f = fixture(async () => Response.json({ ...row, id: randomUUID() }));
    await expect(f.client.tryOnSource("work", id)).rejects.toThrow();
  });
  it("restores authoritative outfit inputs and refuses a scene as a completed try-on result", () => {
    const assetId = randomUUID();
    const task = { id, agent: "display", projectId, state: "completed", dispatchExpiresAt: null, canCancel: false,
      reason: null, submissionState: "bound", taskVersion: 3, updatedAt: new Date().toISOString(),
      billing: { credits: 1, priceVersion: "display-v1", state: "charged", undeliveredPolicy: "hold_for_review_v1" }, design: null,
      assets: [{ id: assetId, kind: "model_display", contentPath: `/api/ai/display-results/${id}/assets/${assetId}/content`, expiresAt: status.expiresAt }],
      tryOn: { modelId, items: [{ source: "work", id, slot: "top" }], scene: "灰色摄影棚" } };
    expect(decodeTask(task).tryOn).toEqual(task.tryOn);
    expect(() => decodeTask({ ...task, assets: [{ ...task.assets[0], kind: "scene" }] })).toThrow();
  });
});
