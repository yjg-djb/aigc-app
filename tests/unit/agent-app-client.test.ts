// @vitest-environment node
import type { TestFetch } from "../fixtures/fetch.ts";
import { randomUUID } from "node:crypto";
import { describe, expect, it, vi } from "vitest";
import { createMobileApiClient } from "../../apps/mobile/src/platform/network/apiClient.ts";
import { AgentAppClientError, commandReference, createAgentAppClient, prepareConfirmation, prepareCreative, prepareDisplay,
  restoreConfirmedDesign, restoreConfirmCommand, restoreCreateCommand, visibleTaskAssets } from "../../clients/agent-app/index.ts";
import { decodeHistory, decodeModels, decodeTask } from "../../clients/agent-app/decoder.ts";
import type { AgentTask, AgentTerms } from "../../clients/agent-app/types.ts";

const accountId = randomUUID(), projectId = randomUUID(), id = randomUUID(), originalId = randomUUID();
const terms: AgentTerms = { priceVersion: "creative-v1", credits: 1, dispatchTtlSeconds: 300, undeliveredPolicy: "release_undelivered_v1" };
const command = () => prepareCreative(accountId, id, terms, { projectId, requestText: "蓝色滑雪服" });
const reference = () => commandReference(command());
function task(overrides: Partial<AgentTask> = {}): AgentTask {
  return { id, agent: "creative", projectId, state: "queued", dispatchExpiresAt: "2026-09-09T12:00:00.000Z", canCancel: true,
    reason: null, submissionState: null, taskVersion: null, updatedAt: "2026-09-09T11:59:00.000Z", design: null, assets: [],
    billing: { credits: 1, priceVersion: terms.priceVersion, state: "reserved", undeliveredPolicy: terms.undeliveredPolicy }, ...overrides };
}
function completed(): AgentTask {
  return task({ state: "completed", canCancel: false, taskVersion: 3,
    billing: { ...task().billing, state: "charged" }, design: { taskId: originalId, taskVersion: 3, identitySha256: "a".repeat(64) },
    assets: [{ id, kind: "design", contentPath: `/api/ai/private-results/${id}/content`, expiresAt: "2026-09-09T13:00:00.000Z" }] });
}
function fixture(handler: (url: string, init?: RequestInit) => Promise<Response> = async () => Response.json(task())) {
  let active = true;
  const fence = () => { if (!active) throw new AgentAppClientError("TEST_SESSION_CHANGED"); };
  const fetcher = vi.fn<TestFetch>(async (url, init) => handler(String(url), init));
  const session = { accessToken: "synthetic-only", sessionBinding: "synthetic-account-session-1" };
  const recover = vi.fn(async () => session);
  const transport = createMobileApiClient({ configuration: { status: "configured", baseUrl: "http://127.0.0.1:1", timeoutMs: 1000 },
    metadata: { platform: "android", version: "synthetic-client-test" }, fetchImplementation: fetcher,
    sessionProvider: { readAccessSession: async () => session, recoverAccessSession: recover } });
  return { client: createAgentAppClient({ accountId, transport, assertSessionBinding: fence }), fetcher, recover, dispose: () => { active = false; } };
}

describe("read-only confirmed work contract", () => {
  const fresh = () => { const item = completed(); return { ...item, assets: item.assets.map(asset => ({ ...asset, expiresAt: new Date(Date.now() + 60000).toISOString() })) }; };
  it("reads the exact saved work with GET and keeps confirmation writes separate", async () => {
    const item = fresh(), confirmationId = randomUUID(), f = fixture(async () => Response.json({ item, confirmationId }));
    expect(await f.client.getConfirmedWork(id)).toEqual({ item, confirmed: { source: reference(), design: item.design, confirmationId, replayed: true } });
    expect(f.fetcher).toHaveBeenCalledOnce(); expect(f.fetcher.mock.calls[0]![1]!.method).toBe("GET");
    expect(f.fetcher.mock.calls[0]![0]).toBe(`http://127.0.0.1:1/api/ai/agent-tasks/${id}/confirmation`);
  });
  it.each(["foreign-id", "expired", "pending", "receipt-invalid"])("rejects %s without a fallback confirmation", async kind => {
    const item = fresh();
    const payload = { item: kind === "foreign-id" ? { ...item, id: randomUUID() } : kind === "pending" ? task()
      : kind === "expired" ? { ...item, assets: item.assets.map(asset => ({ ...asset, expiresAt: new Date(Date.now() - 1000).toISOString() })) } : item,
      confirmationId: kind === "receipt-invalid" ? "invalid" : randomUUID() };
    const f = fixture(async () => Response.json(payload));
    await expect(f.client.getConfirmedWork(id)).rejects.toBeInstanceOf(AgentAppClientError);
    expect(f.fetcher).toHaveBeenCalledOnce(); expect(f.fetcher.mock.calls[0]![1]!.method).toBe("GET");
  });
  it("preserves the confirmed-creative filter on continuation pages and rejects unsupported filter values", async () => {
    const f = fixture(async () => Response.json({ items: [], nextAfter: null }));
    await f.client.history({ creative: "confirmed", after: id });
    expect(f.fetcher.mock.calls[0]![0]).toBe(`http://127.0.0.1:1/api/ai/agent-tasks/history?after=${id}&creative=confirmed`);
    expect(() => decodeHistory({ items: [], nextAfter: null }, JSON.parse('{"creative":"all"}'))).toThrow();
  });
});

describe("App dual Agent client through the existing mobile network boundary", () => {
  it("reads exact display source separately without changing legacy task payloads or submitting", async () => {
    const ref = { ...reference(), agent: "display" as const };
    const source = { id, projectId, workId: randomUUID(), design: completed().design, modelId: null, scene: "灰色摄影棚" };
    const f = fixture(async () => Response.json(source));
    expect(await f.client.displaySource(ref)).toEqual(source);
    expect(f.fetcher.mock.calls[0]?.[0]).toBe(`http://127.0.0.1:1/api/ai/agent-tasks/${id}/display-source`);
    expect(f.fetcher.mock.calls[0]?.[1]?.method).toBe("GET");
    expect(() => f.client.displaySource(reference())).toThrow();
    const other = fixture(async () => Response.json({ ...source, projectId: randomUUID() }));
    await expect(other.client.displaySource(ref)).rejects.toMatchObject({ code: "AI_AGENT_APP_TASK_BINDING_MISMATCH" });
  });
  it("persists an immutable creation command and sends only the original wire body and key", async () => {
    const constraints = ["保留口袋"], prepared = prepareCreative(accountId, id, terms, { projectId, requestText: " 蓝色滑雪服 ", constraints });
    constraints[0] = "changed";
    const restored = restoreCreateCommand(JSON.parse(JSON.stringify(prepared)));
    expect(restored).toEqual(prepared); expect(Object.isFrozen(restored.body.input)).toBe(true);
    const f = fixture(async () => Response.json({ item: task(), replayed: false }, { status: 202 }));
    expect((await f.client.create(restored)).reference).toEqual(reference());
    const [url, init] = f.fetcher.mock.calls[0]!;
    expect(url).toBe("http://127.0.0.1:1/api/ai/agent-tasks/creative");
    expect(JSON.parse(init!.body as string)).toEqual({ idempotencyKey: id, expectedPriceVersion: "creative-v1", input: { projectId, requestText: "蓝色滑雪服", constraints: ["保留口袋"] } });
    expect(new Headers(init!.headers).get("idempotency-key")).toBe(id);
    expect(new Headers(init!.headers).get("authorization")).toBe("Bearer synthetic-only");
  });
  it("keeps the original design identity distinct from the App task when preparing display", async () => {
    const confirmationId = randomUUID(), key = randomUUID();
    const f = fixture(async () => Response.json({ confirmationId, replayed: true }));
    const saved = restoreConfirmCommand(JSON.parse(JSON.stringify(prepareConfirmation(accountId, key, completed()))));
    const confirmed = restoreConfirmedDesign(JSON.parse(JSON.stringify(await f.client.confirm(saved))));
    const display = prepareDisplay(randomUUID(), { ...terms, credits: 2, priceVersion: "display-v1" }, confirmed,
      { modelId: randomUUID(), outputs: ["model_display", "scene"], scene: "雪地" });
    expect(display.agent).toBe("display");
    if (display.agent !== "display") throw Error("DISPLAY_EXPECTED");
    expect(display.body.input.selection).toMatchObject({ confirmationId, sourceTaskId: originalId, sourceTaskVersion: 3, identityFingerprintSha256: "a".repeat(64) });
    expect(display.body.input.projectId).toBe(projectId);
    expect(String(f.fetcher.mock.calls[0]![0])).toContain(`/${id}/confirm`);
    expect(() => prepareDisplay(randomUUID(), terms, confirmed, { modelId: null, outputs: ["model_display"], scene: "雪地" })).toThrow(AgentAppClientError);
    expect(() => prepareDisplay(randomUUID(), terms, confirmed, { modelId: randomUUID(), outputs: ["scene"], scene: "雪地" })).toThrow(AgentAppClientError);
    expect(() => prepareConfirmation(accountId, key, task())).toThrow(/核对/u);
  });
  it.each(["network", "authentication", "price changed"])("does not automatically resubmit a creation after %s", async kind => {
    const f = fixture(async () => {
      if (kind === "network") throw new TypeError("synthetic disconnect");
      return Response.json({ code: kind === "authentication" ? "UNAUTHORIZED" : "AI_AGENT_APP_PRICE_CHANGED" }, { status: kind === "authentication" ? 401 : 409 });
    });
    await expect(f.client.create(command())).rejects.toBeDefined();
    expect(f.fetcher).toHaveBeenCalledTimes(1); expect(f.recover).not.toHaveBeenCalled();
  });
  it("recovers only by GET with the saved reference; a missing task remains unresolved", async () => {
    const f = fixture(async () => Response.json({ code: "AI_AGENT_APP_TASK_NOT_FOUND" }, { status: 404 }));
    await expect(f.client.get(reference())).rejects.toMatchObject({ code: "AI_AGENT_APP_TASK_NOT_FOUND", status: 404 });
    expect(f.fetcher).toHaveBeenCalledTimes(1); expect(f.fetcher.mock.calls[0]![1]!.method).toBe("GET");
  });
  it("allows authentication refresh only for safe reads", async () => {
    let attempts = 0;
    const f = fixture(async () => ++attempts === 1 ? Response.json({ code: "UNAUTHORIZED" }, { status: 401 }) : Response.json(task()));
    expect((await f.client.get(reference())).id).toBe(id);
    expect(f.recover).toHaveBeenCalledTimes(1); expect(f.fetcher).toHaveBeenCalledTimes(2);
  });
  it("rejects commands and references from another account before network access", () => {
    const f = fixture();
    expect(() => f.client.create({ ...command(), accountId: randomUUID() })).toThrow(AgentAppClientError);
    expect(() => f.client.get({ ...reference(), accountId: randomUUID() })).toThrow(AgentAppClientError);
    expect(f.fetcher).not.toHaveBeenCalled();
  });
  it.each([true, false])("discards a late %s response after the bound session ends", async success => {
    let release!: () => void;
    const gate = new Promise<void>(resolve => { release = resolve; });
    const f = fixture(async () => { await gate; return Response.json(success ? task() : { code: "OLD_ACCOUNT_ERROR" }, { status: success ? 200 : 500 }); });
    const pending = f.client.get(reference());
    await vi.waitFor(() => expect(f.fetcher).toHaveBeenCalledOnce());
    f.dispose(); release();
    await expect(pending).rejects.toMatchObject({ code: "TEST_SESSION_CHANGED" });
  });
  it("honors an already aborted request without sending", async () => {
    const f = fixture(), controller = new AbortController(); controller.abort();
    await expect(f.client.get(reference(), controller.signal)).rejects.toMatchObject({ kind: "cancelled" });
    expect(f.fetcher).not.toHaveBeenCalled();
  });
  it.each([
    () => ({ item: task({ id: randomUUID() }), replayed: false }),
    () => ({ item: task({ agent: "display" }), replayed: false }),
    () => ({ item: task({ projectId: randomUUID() }), replayed: false }),
    () => ({ item: task({ billing: { ...task().billing, credits: 2 } }), replayed: false }),
    () => ({ item: task(), replayed: "false" }),
    () => ({ item: task(), replayed: false, secret: "do-not-echo" }),
  ])("rejects a mismatched or malformed creation acknowledgement", async payload => {
    const f = fixture(async () => Response.json(payload(), { status: 202 }));
    await expect(f.client.create(command())).rejects.toBeInstanceOf(AgentAppClientError);
  });
  it("accepts a replay that is already completed without assuming it is a new queued task", async () => {
    const f = fixture(async () => Response.json({ item: completed(), replayed: true }, { status: 202 }));
    expect(await f.client.create(command())).toMatchObject({ item: { state: "completed" }, replayed: true });
  });
  it.each([
    "https://example.invalid/image.png", "//example.invalid/image.png", `/api/ai/private-results/${randomUUID()}/content`,
    `/api/ai/private-results/${id}/content?access_token=secret`, `/api/ai/private-results/${id}/content#fragment`,
  ])("rejects unbound private image paths: %s", path => {
    const value = completed();
    expect(() => decodeTask({ ...value, assets: [{ ...value.assets[0], contentPath: path }] })).toThrow(AgentAppClientError);
  });
  it("validates display assets, terminal state, and design version before showing results", () => {
    const assetId = randomUUID();
    const display = { ...completed(), agent: "display", design: null,
      assets: [{ id: assetId, kind: "scene", expiresAt: "2026-09-09T13:00:00.000Z", contentPath: `/api/ai/display-results/${id}/assets/${assetId}/content` }] };
    expect(decodeTask(display).assets).toHaveLength(1);
    expect(() => decodeTask({ ...display, assets: [...display.assets, ...display.assets] })).toThrow(AgentAppClientError);
    expect(() => decodeTask({ ...completed(), taskVersion: 4 })).toThrow(AgentAppClientError);
    expect(() => decodeTask({ ...completed(), billing: task().billing })).toThrow(AgentAppClientError);
    expect(() => decodeTask({ ...completed(), updatedAt: "2026-02-30T00:00:00.000Z" })).toThrow(AgentAppClientError);
    expect(visibleTaskAssets(decodeTask(completed()), Date.parse("2026-09-09T12:00:00Z"))).toHaveLength(1);
    expect(visibleTaskAssets(decodeTask(completed()), Date.parse("2026-09-09T13:00:00Z"))).toEqual([]);
    expect(visibleTaskAssets(task({ state: "unavailable" }), Date.now())).toEqual([]);
  });
  it("validates cancellation release against the same task and credits", async () => {
    const key = randomUUID(), cancelled = task({ state: "cancelled", canCancel: false, reason: "user_cancelled", billing: { ...task().billing, state: "released" } });
    const receipt = { generationId: id, reason: "user_cancelled", resolvedAt: "2026-09-09T12:00:00.000Z", releasedCredits: 1 };
    const f = fixture(async () => Response.json({ resolution: receipt, replayed: false, item: cancelled }));
    expect((await f.client.cancel(reference(), key)).item.state).toBe("cancelled");
    expect(JSON.parse(f.fetcher.mock.calls[0]![1]!.body as string)).toEqual({ idempotencyKey: key });
    receipt.releasedCredits = 2;
    await expect(f.client.cancel(reference(), key)).rejects.toBeInstanceOf(AgentAppClientError);
  });
  it("decodes policy, project list and ordered model pages without inventing pagination", async () => {
    const models = Array.from({ length: 100 }, (_, i) => { const id = `00000000-0000-4000-8000-${String(i + 1).padStart(12, "0")}`;
      return { id, title: "模特", contentPath: `/api/ai/system-models/${id}/content` }; });
    const page = { models, nextAfter: models.at(-1)!.id };
    const f = fixture(async url => Response.json(url.includes("policies") ? { creative: terms, display: { ...terms, credits: 2 } }
      : url.includes("system-models") ? page : { items: [task()] }));
    expect((await f.client.policies()).display.credits).toBe(2);
    expect(await f.client.list(projectId)).toEqual([task()]);
    expect((await f.client.models()).nextAfter).toBe(page.nextAfter);
    expect(() => decodeModels(page, page.nextAfter)).toThrow(AgentAppClientError);
    expect(() => decodeModels({ ...page, nextAfter: null })).toThrow(AgentAppClientError);
    expect(decodeModels({ models: [], nextAfter: null }, page.nextAfter).models).toEqual([]);
    await expect(f.client.list(randomUUID())).rejects.toBeInstanceOf(AgentAppClientError);
  });
  it("rejects hostile persisted structures and overlong input without executing getters", () => {
    const getter = vi.fn();
    const hostile = Object.defineProperty({ ...command() }, "accountId", { enumerable: true, get: getter });
    expect(() => restoreCreateCommand(hostile)).toThrow(AgentAppClientError); expect(getter).not.toHaveBeenCalled();
    expect(() => prepareCreative(accountId, id, terms, { projectId, requestText: "字".repeat(5001) })).toThrow(AgentAppClientError);
    expect(() => prepareCreative(accountId, id, terms, { projectId, requestText: "字", constraints: new Array(2) })).toThrow(AgentAppClientError);
  });
  it("reads account history and an explicit project page through the existing authenticated GET", async () => {
    const other = task({ id: randomUUID(), projectId: randomUUID(), agent: "display" });
    const f = fixture(async () => Response.json({ items: [task(), other], nextAfter: null }));
    const page = await f.client.history();
    expect(page.items).toEqual([task(), other]); expect(Object.isFrozen(page.items)).toBe(true);
    expect(String(f.fetcher.mock.calls[0]![0])).toBe("http://127.0.0.1:1/api/ai/agent-tasks/history");
    expect(f.fetcher.mock.calls[0]![1]!.method).toBe("GET");
    expect(new Headers(f.fetcher.mock.calls[0]![1]!.headers).get("authorization")).toBe("Bearer synthetic-only");
    const after = randomUUID(), scoped = fixture(async () => Response.json({ items: [task()], nextAfter: null }));
    await scoped.client.history({ projectId, after });
    expect(String(scoped.fetcher.mock.calls[0]![0])).toBe(`http://127.0.0.1:1/api/ai/agent-tasks/history?projectId=${projectId}&after=${after}`);
    await expect(f.client.history({ projectId })).rejects.toBeInstanceOf(AgentAppClientError);
    expect(() => f.client.history({ after: "?token=secret" })).toThrow(AgentAppClientError);
  });
  it("checks history lookahead cursors without confusing update time with admission order", () => {
    const items = Array.from({ length: 50 }, () => task({ id: randomUUID() }));
    const nextAfter = items.at(-1)!.id;
    expect(decodeHistory({ items, nextAfter }, {}).nextAfter).toBe(nextAfter);
    expect(decodeHistory({ items, nextAfter: null }, {}).items).toHaveLength(50);
    for (const page of [{ items, nextAfter: randomUUID() }, { items: [], nextAfter },
      { items: items.slice(1), nextAfter }, { items: [...items, task()], nextAfter },
      { items: [task(), task()], nextAfter: null }]) expect(() => decodeHistory(page, {})).toThrow(AgentAppClientError);
    expect(() => decodeHistory({ items, nextAfter }, { after: items[0]!.id })).toThrow(AgentAppClientError);
    expect(decodeHistory({ items: [], nextAfter: null }, { after: nextAfter }).items).toEqual([]);
  });
  it("discards late history responses after logout and keeps cursor errors without restarting pagination", async () => {
    let release!: () => void;
    const gate = new Promise<void>(resolve => { release = resolve; });
    const f = fixture(async () => { await gate; return Response.json({ items: [task()], nextAfter: null }); });
    const pending = f.client.history(); await vi.waitFor(() => expect(f.fetcher).toHaveBeenCalledOnce());
    f.dispose(); release(); await expect(pending).rejects.toMatchObject({ code: "TEST_SESSION_CHANGED" });
    const missing = fixture(async () => Response.json({ code: "AI_AGENT_HISTORY_CURSOR_UNAVAILABLE" }, { status: 404 }));
    await expect(missing.client.history({ after: id })).rejects.toMatchObject({ code: "AI_AGENT_HISTORY_CURSOR_UNAVAILABLE" });
    expect(missing.fetcher).toHaveBeenCalledOnce();
  });
});

describe("explicit saved work deletion", () => {
  it("sends one authenticated DELETE for the generation ID and accepts only an empty 204", async () => {
    const f = fixture(async () => new Response(null, { status: 204 }));
    await f.client.removeWork(id);
    expect(f.fetcher).toHaveBeenCalledOnce();
    expect(f.fetcher.mock.calls[0]![0]).toBe(`http://127.0.0.1:1/api/ai/private-results/${id}`);
    expect(f.fetcher.mock.calls[0]![1]?.method).toBe("DELETE");
    expect(new Headers(f.fetcher.mock.calls[0]![1]?.headers).get("Authorization")).toBe("Bearer synthetic-only");
  });
  it.each([200, 202, 404, 500])("does not treat status %s as successful deletion or replay the request", async status => {
    const f = fixture(async () => Response.json({}, { status }));
    await expect(f.client.removeWork(id)).rejects.toBeDefined();
    expect(f.fetcher).toHaveBeenCalledOnce(); expect(f.recover).not.toHaveBeenCalled();
  });
  it("rejects malformed IDs before making a request", async () => {
    const f = fixture(); await expect(f.client.removeWork("../foreign")).rejects.toBeDefined(); expect(f.fetcher).not.toHaveBeenCalled();
  });
  it("fences an otherwise successful receipt after the session is replaced", async () => {
    const f = fixture(async () => { f.dispose(); return new Response(null, { status: 204 }); });
    await expect(f.client.removeWork(id)).rejects.toMatchObject({ code: "TEST_SESSION_CHANGED" }); expect(f.fetcher).toHaveBeenCalledOnce();
  });
});
