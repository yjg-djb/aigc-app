// @vitest-environment node
import type { TestFetch } from "../fixtures/fetch.ts";
import { randomUUID } from "node:crypto";
import { createServer } from "node:http";
import { afterEach, describe, expect, it, vi } from "vitest";
import { createMobileApiClient } from "../../apps/mobile/src/platform/network/apiClient.ts";
import { readPrivateImage } from "../../apps/mobile/src/platform/network/privateImageResponse.ts";
import { createAgentAppClient, isAgentPrivateImagePath } from "../../clients/agent-app/index.ts";
import { decodeImagePreview } from "../../clients/agent-app/images.ts";
import type { AgentAppTransport, AgentTask, SystemModel, TaskReference } from "../../clients/agent-app/types.ts";
import { createAgentAppCandidateRoutes } from "../../server/api/routes/agent-app-candidate-routes.ts";
import { createAgentMediaRoutes } from "../../server/api/routes/agent-app-media-routes.ts";

const accountId = randomUUID(), projectId = randomUUID(), id = randomUUID(), assetId = randomUUID(), modelId = randomUUID();
const ref: TaskReference = { version: 1, accountId, projectId, id, agent: "creative" };
const model: SystemModel = { id: modelId, title: "模特", contentPath: `/api/ai/system-models/${modelId}/content` };
const png = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+/mF8AAAAASUVORK5CYII=", "base64");
const future = () => new Date(Date.now() + 300000).toISOString();
const preview = () => ({ dataUri: `data:image/png;base64,${png.toString("base64")}`, expiresAt: future() });
function task(agent: "creative" | "display" = "creative"): AgentTask {
  return { id, projectId, agent, state: "completed", canCancel: false, taskVersion: 3, updatedAt: "2026-09-09T12:00:00.000Z",
    dispatchExpiresAt: null, reason: null, submissionState: null,
    billing: { credits: 1, priceVersion: "v1", state: "charged", undeliveredPolicy: "release_undelivered_v1" },
    design: agent === "creative" ? { taskId: randomUUID(), taskVersion: 3, identitySha256: "a".repeat(64) } : null,
    assets: [{ id: agent === "creative" ? id : assetId, kind: agent === "creative" ? "design" : "scene", expiresAt: future(),
      contentPath: agent === "creative" ? `/api/ai/private-results/${id}/content` : `/api/ai/display-results/${id}/assets/${assetId}/content` }] };
}
function fixture(handler?: (path: string, options: Parameters<AgentAppTransport["requestWithMetadata"]>[1]) => Promise<{ status: number; data: unknown }>) {
  let active = true, value = task();
  const fence = () => { if (!active) throw Error("SESSION_REPLACED"); };
  const calls = vi.fn(handler ?? (async (_path, options) => ({ status: 200, data: options.responseType ? preview() : value })));
  const transport: AgentAppTransport = { async requestWithMetadata<T>(path: string, options: Parameters<AgentAppTransport["requestWithMetadata"]>[1]) { return await calls(path, options) as { status: number; data: T }; } };
  return { client: createAgentAppClient({ accountId, transport, assertSessionBinding: fence }), calls,
    setTask: (next: AgentTask) => { value = next; }, dispose: () => { active = false; } };
}
afterEach(() => vi.restoreAllMocks());

describe("Agent private image reads", () => {
  it.each(["creative", "display"] as const)("reads the selected %s asset between two authoritative task reads", async agent => {
    const f = fixture(), value = task(agent); f.setTask(value);
    const result = await f.client.taskImage({ ...ref, agent }, value.assets[0]!.id);
    expect(result.dataUri).toBe(preview().dataUri); expect(Object.isFrozen(result)).toBe(true);
    expect(Date.parse(result.expiresAt) - Date.now()).toBeGreaterThan(0);
    expect(Date.parse(result.expiresAt) - Date.now()).toBeLessThanOrEqual(60000);
    expect(f.calls.mock.calls.map(([path]) => path)).toEqual([`/api/ai/agent-tasks/${id}`, value.assets[0]!.contentPath, `/api/ai/agent-tasks/${id}`]);
    expect(f.calls.mock.calls[1]![1]).toMatchObject({ method: "GET", auth: "required", replayPolicy: "safe-read", responseType: "private-image" });
    expect(f.calls.mock.calls.every(([, options]) => options.body === undefined && options.idempotencyKey === undefined)).toBe(true);
  });
  it("reads a catalog model with authentication and no generation request", async () => {
    const f = fixture(); expect((await f.client.modelImage(model)).dataUri).toBe(preview().dataUri);
    expect(f.calls).toHaveBeenCalledOnce(); expect(f.calls.mock.calls[0]![0]).toBe(model.contentPath);
  });
  it("reads a model's list card from its card path with the same private-image request", async () => {
    const f = fixture(); expect((await f.client.modelCard(model)).dataUri).toBe(preview().dataUri);
    expect(f.calls).toHaveBeenCalledOnce(); expect(f.calls.mock.calls[0]![0]).toBe(`/api/ai/system-models/${modelId}/card`);
    expect(f.calls.mock.calls[0]![1]).toMatchObject({ method: "GET", auth: "required", responseType: "private-image" });
  });
  it.each(["queued", "unavailable", "expired", "wrong asset"])("rejects %s before reading image bytes", async reason => {
    const f = fixture(), value = task();
    f.setTask(reason === "queued" ? { ...value, state: "processing", assets: [] }
      : reason === "unavailable" ? { ...value, state: "unavailable", assets: [], design: null }
      : reason === "expired" ? { ...value, assets: [{ ...value.assets[0]!, expiresAt: "2020-01-01T00:00:00.000Z" }] } : value);
    await expect(f.client.taskImage(ref, reason === "wrong asset" ? randomUUID() : id)).rejects.toMatchObject({ code: "AI_AGENT_APP_IMAGE_UNAVAILABLE" });
    expect(f.calls).toHaveBeenCalledOnce();
  });
  it("discards a result revoked while its bytes were downloading", async () => {
    let reads = 0; const value = task();
    const f = fixture(async (_path, options) => ({ status: 200, data: options.responseType ? preview()
      : ++reads === 1 ? value : { ...value, state: "unavailable", assets: [], design: null } }));
    await expect(f.client.taskImage(ref, id)).rejects.toMatchObject({ code: "AI_AGENT_APP_IMAGE_UNAVAILABLE" });
    expect(f.calls).toHaveBeenCalledTimes(3);
  });
  it("uses the earliest image and task deadline", async () => {
    const now = Date.now(); vi.spyOn(Date, "now").mockReturnValue(now);
    const original = task(), value = { ...original, assets: [{ ...original.assets[0]!, expiresAt: new Date(now + 20000).toISOString() }] };
    const f = fixture(async (_path, options) => ({ status: 200, data: options.responseType ? { ...preview(), expiresAt: new Date(now + 10000).toISOString() } : value }));
    expect((await f.client.taskImage(ref, id)).expiresAt).toBe(new Date(now + 10000).toISOString());
  });
  it.each(["success", "failure"])("discards late image %s after logout or same-account relogin", async outcome => {
    let release!: () => void; const gate = new Promise<void>(resolve => { release = resolve; });
    const f = fixture(async () => { await gate; if (outcome === "failure") throw Error("OLD_SESSION_ERROR"); return { status: 200, data: preview() }; });
    const pending = f.client.modelImage(model); await vi.waitFor(() => expect(f.calls).toHaveBeenCalledOnce());
    f.dispose(); release(); await expect(pending).rejects.toThrow("SESSION_REPLACED");
  });
  it("discards a preview that expires during the final task query", async () => {
    const now = Date.now(), clock = vi.spyOn(Date, "now").mockReturnValue(now); let reads = 0;
    const value = task(), f = fixture(async (_path, options) => {
      if (options.responseType) return { status: 200, data: { ...preview(), expiresAt: new Date(now + 1000).toISOString() } };
      if (++reads === 2) clock.mockReturnValue(now + 1001);
      return { status: 200, data: value };
    });
    await expect(f.client.taskImage(ref, id)).rejects.toMatchObject({ code: "AI_AGENT_APP_IMAGE_UNAVAILABLE" });
  });
  it("does not return downloaded pixels when the final task query fails", async () => {
    let reads = 0;
    const value = task(), f = fixture(async (_path, options) => {
      if (options.responseType) return { status: 200, data: preview() };
      if (++reads === 2) throw Error("STATUS_UNRESOLVED");
      return { status: 200, data: value };
    });
    await expect(f.client.taskImage(ref, id)).rejects.toThrow("STATUS_UNRESOLVED"); expect(f.calls).toHaveBeenCalledTimes(3);
  });
  it("discards a cancelled download even when a transport ignores cancellation", async () => {
    const controller = new AbortController();
    const f = fixture(async () => { controller.abort(); return { status: 200, data: preview() }; });
    await expect(f.client.modelImage(model, controller.signal)).rejects.toMatchObject({ name: "AbortError" });
  });
  it("does not access the network for a foreign reference, invalid model URL or an aborted read", async () => {
    const f = fixture(), controller = new AbortController(); controller.abort();
    expect(() => f.client.taskImage({ ...ref, accountId: randomUUID() }, id)).toThrow();
    await expect(f.client.modelImage({ ...model, contentPath: "https://example.invalid/model.png" })).rejects.toBeDefined();
    await expect(f.client.taskImage(ref, id, controller.signal)).rejects.toMatchObject({ name: "AbortError" });
    expect(f.calls).not.toHaveBeenCalled();
  });
  it.each([404, 410, 503])("keeps HTTP %s unavailable without retry or generation", async status => {
    const error = { status, code: "IMAGE_UNAVAILABLE" }, f = fixture(async () => { throw error; });
    await expect(f.client.modelImage(model)).rejects.toBe(error); expect(f.calls).toHaveBeenCalledOnce();
  });
  it("rejects malformed or stale transport previews", () => {
    for (const data of [
      { ...preview(), dataUri: "https://example.invalid/image.png" }, { ...preview(), dataUri: "data:image/svg+xml;base64,AAAA" },
      { ...preview(), dataUri: "data:image/png;base64,AAAA=AAA" }, { ...preview(), dataUri: "data:image/png;base64,A===" },
      { ...preview(), dataUri: "data:image/png;base64,AAA\n" },
      { ...preview(), dataUri: `data:image/png;base64,${"A".repeat(4 * Math.ceil(8 * 1024 * 1024 / 3))}` },
      { ...preview(), expiresAt: "2020-01-01T00:00:00.000Z" }, { ...preview(), token: "synthetic-only" },
    ]) expect(() => decodeImagePreview(data)).toThrow();
    // Boundary-sized images validate without a recursive regex or another byte buffer.
    const dataUri = `data:image/png;base64,${"A".repeat(11184810)}A=`;
    expect(decodeImagePreview({ dataUri, expiresAt: future() }).dataUri).toBe(dataUri);
  });
  it("allows exactly the three bound image path families", () => {
    for (const path of [task().assets[0]!.contentPath, task("display").assets[0]!.contentPath, model.contentPath]) {
      expect(isAgentPrivateImagePath(path)).toBe(true);
      for (const invalid of [`https://example.invalid${path}`, `${path}?access_token=secret`, `${path}#fragment`, `${path}/`, `${path}\n`, path.replace(id, id.toUpperCase())]) {
        if (invalid !== path) expect(isAgentPrivateImagePath(invalid)).toBe(false);
      }
    }
    for (const path of ["/api/ai/agent-media/content?access_token=secret", "/api/ai/agent-tasks/history", `/api/ai/system-models/${modelId}/../content`, {}, null]) expect(isAgentPrivateImagePath(path)).toBe(false);
    // Only a system model has a card path.
    expect(isAgentPrivateImagePath(`/api/ai/system-models/${modelId}/card`)).toBe(true);
    for (const path of [task().assets[0]!.contentPath.replace(/\/content$/u, "/card"), `/api/ai/system-models/${modelId}/card?x=1`]) expect(isAgentPrivateImagePath(path)).toBe(false);
  });
});

describe("existing mobile private-image transport compatibility", () => {
  function mobile(handler: typeof fetch) {
    return createMobileApiClient({ configuration: { status: "configured", baseUrl: "http://127.0.0.1:1", timeoutMs: 1000 },
      metadata: { platform: "android", version: "synthetic-preview-test" }, fetchImplementation: handler,
      sessionProvider: { readAccessSession: async () => ({ accessToken: "synthetic-only", sessionBinding: "synthetic-account-session-1" }), recoverAccessSession: async () => null } });
  }
  it("reads creative pixels through real auth, stream, signature and expiry checks", async () => {
    const value = task();
    const handler = vi.fn<TestFetch>(async (_url, init) => {
      expect(new Headers(init?.headers).get("Authorization")).toBe("Bearer synthetic-only");
      if (new Headers(init?.headers).get("Accept")?.includes("image/png")) {
        expect(init).toMatchObject({ redirect: "error", credentials: "omit", cache: "no-store" });
        return new Response(png, { headers: { "Content-Type": "image/png", "Content-Length": String(png.length), "Cache-Control": "private, no-store", "X-AI-Result-Expires-At": future() } });
      }
      return Response.json(value);
    });
    const client = createAgentAppClient({ accountId, transport: mobile(handler), assertSessionBinding() {} });
    expect((await client.taskImage(ref, id)).dataUri).toBe(preview().dataUri); expect(handler).toHaveBeenCalledTimes(3);
  });
  it("reads display and system model images through the same bounded mobile transport", async () => {
    const value = task("display"), handler = vi.fn<TestFetch>(async (url, init) => {
      expect(new Headers(init?.headers).get("Authorization")).toBe("Bearer synthetic-only");
      return String(url).endsWith("/content") ? new Response(png, { headers: { "Content-Type": "image/png", "Content-Length": String(png.length), "Cache-Control": "private, no-store", "X-AI-Result-Expires-At": future() } }) : Response.json(value);
    });
    const client = createAgentAppClient({ accountId, transport: mobile(handler), assertSessionBinding() {} });
    expect((await client.taskImage({ ...ref, agent: "display" }, assetId)).dataUri).toBe(preview().dataUri);
    expect((await client.modelImage(model)).dataUri).toBe(preview().dataUri);
    expect(handler).toHaveBeenCalledTimes(4);
  });
  it("rejects a view from an earlier login before any network request", async () => {
    const handler = vi.fn<TestFetch>();
    await expect(mobile(handler).request("/api/ai/agent-tasks/session", { expectedSessionBinding: "another-account-session" })).rejects.toMatchObject({ code: "REQUEST_SESSION_CHANGED" });
    expect(handler).not.toHaveBeenCalled();
  });
  it("decodes real display/model HTTP route responses with the existing bounded media decoder", async () => {
    const expiresAt = future(), read = vi.fn(async () => ({ bytes: png, contentType: "image/png" as const, expiresAt }));
    const card = vi.fn(async () => ({ bytes: png, contentType: "image/png" as const, expiresAt }));
    const authenticate = vi.fn(async () => ({ accountId }));
    const unused = async () => { throw Error("UNEXPECTED_TASK_WRITE"); };
    const routes = [createAgentAppCandidateRoutes({ authenticate, displayResults: { read }, service: {
      policies: unused, create: unused, get: unused, displaySource: unused, list: unused, history: unused, confirmation: unused, confirm: unused, cancel: unused,
    } }), createAgentMediaRoutes({ authenticate, media: { read: unused, readModel: read, readModelCard: card, listModels: unused } })];
    const server = createServer(async (req, res) => {
      try { for (const route of routes) if (await route({ req, res, url: new URL(req.url!, "http://localhost") })) return;
        res.writeHead(404).end();
      } catch { res.writeHead(500).end(); }
    });
    await new Promise<void>(resolve => server.listen(0, "127.0.0.1", resolve));
    try {
      const address = server.address(); if (!address || typeof address === "string") throw Error("PORT_REQUIRED");
      for (const path of [task("display").assets[0]!.contentPath, model.contentPath, model.contentPath.replace(/\/content$/u, "/card")]) {
        const response = await fetch(`http://127.0.0.1:${address.port}${path}`);
        expect(await readPrivateImage(response, new AbortController().signal)).toEqual({ dataUri: preview().dataUri, expiresAt });
      }
      expect(read.mock.calls[0]).toEqual([accountId, id, assetId, expect.any(AbortSignal)]);
      expect(read.mock.calls[1]).toEqual([accountId, modelId, expect.any(AbortSignal)]);
      // The card is the same authorized model read, only smaller (list cards).
      expect(card.mock.calls).toEqual([[accountId, modelId, expect.any(AbortSignal)]]);
      expect(authenticate).toHaveBeenCalledTimes(3);
    } finally { server.closeAllConnections(); await new Promise<void>((resolve, reject) => server.close(error => error ? reject(error) : resolve())); }
  });
});
