// @vitest-environment node
import type { TestFetch } from "../fixtures/fetch.ts";
import { randomUUID } from "node:crypto";
import { describe, expect, it, vi } from "vitest";
import { captureRuntimeProgress } from "../../server/context/agent-app-progress.ts";
import type { AgentAppTaskObservation } from "../../server/context/agent-app-task.ts";
import { createAgentRuntimeProgressReader } from "../../server/integrations/agent-runtime-progress.ts";
import { createAgentAppProgressService } from "../../server/orchestration/agent-app-progress-service.ts";
import { runtimeProgressWire } from "../fixtures/agent-app-progress.ts";

const scopeHash = "a".repeat(64), taskId = randomUUID(), userId = randomUUID(), projectId = randomUUID();
const binding = { scopeHash, taskId, userId, projectId };
const signal = () => new AbortController().signal;
function snapshot(state: AgentAppTaskObservation["item"]["state"] = "processing"): AgentAppTaskObservation {
  return { admittedAt: "2026-09-27T00:00:00.000Z", observedAt: "2026-09-27T01:00:05.000Z", binding,
    item: { id: randomUUID(), agent: "creative", projectId, state, updatedAt: "2026-09-27T01:00:04.000Z",
      reason: null, submissionState: "bound", dispatchExpiresAt: null, canCancel: false, taskVersion: null, design: null,
      billing: { credits: 1, priceVersion: "test", state: "reserved", undeliveredPolicy: "hold_for_review_v1" },
      assets: state === "completed" ? [{ id: randomUUID(), kind: "design", contentPath: "/private/content", expiresAt: "2099-01-01T00:00:00Z" }] : [] } };
}
const reader = (fetcher: typeof fetch, agent: "creative" | "display" = "creative", timeoutMs = 1000) => createAgentRuntimeProgressReader({
  agent, baseUrl: "https://synthetic.invalid/api/v1", token: "synthetic-secret-only".repeat(2), scopeHash, timeoutMs, fetcher,
});

describe("strict runtime progress read adapter", () => {
  it.each(["creative", "display"] as const)("uses one scoped GET for %s without request or result reads", async agent => {
    const fetcher = vi.fn<TestFetch>(async (address, init) => {
      const url = new URL(String(address));
      expect(url.pathname).toBe(`/api/v1/${agent === "creative" ? "tasks" : "presentations"}/${taskId}/progress`);
      expect(Object.fromEntries(url.searchParams)).toEqual({ user_id: userId, project_id: projectId });
      expect(init).toMatchObject({ method: "GET", redirect: "error", cache: "no-store" });
      expect(init?.body).toBeUndefined(); expect(new Headers(init?.headers).has("Authorization")).toBe(true);
      return Response.json(runtimeProgressWire(taskId));
    });
    const result = await reader(fetcher, agent).read(binding, signal());
    expect(result).toMatchObject({ taskId, state: "completed", elapsedMs: 3000, createdAt: "2026-09-27T01:00:00.123Z" });
    expect(result.modelStages.map(stage => stage.capability)).toEqual(["image", "vision"]);
    expect(fetcher).toHaveBeenCalledOnce();
    expect(JSON.stringify(result)).not.toMatch(/secret|https:|user_id|project_id/u);
  });
  it.each([
    ["version", (wire: ReturnType<typeof runtimeProgressWire>) => { wire.protocol_version = 2; }],
    ["other task", (wire: ReturnType<typeof runtimeProgressWire>) => { wire.task_id = randomUUID(); }],
    ["negative time", (wire: ReturnType<typeof runtimeProgressWire>) => { wire.elapsed_ms = -1; }],
    ["no terminal time", (wire: ReturnType<typeof runtimeProgressWire>) => { wire.finished_at = null; }],
    ["unknown capability", (wire: ReturnType<typeof runtimeProgressWire>) => { wire.model_stages[0]!.capability = "text"; }],
    ["duplicate stage", (wire: ReturnType<typeof runtimeProgressWire>) => { wire.model_stages[1]!.stage_id = wire.model_stages[0]!.stage_id; }],
    ["too many stages", (wire: ReturnType<typeof runtimeProgressWire>) => { wire.model_stages = Array.from({ length: 65 }, () => ({ ...wire.model_stages[0]!, stage_id: randomUUID() })); }],
    ["completed without duration", (wire: ReturnType<typeof runtimeProgressWire>) => { wire.model_stages[0]!.duration_ms = null; }],
  ] as const)("rejects %s without making new model work", (_name, change) => {
    const wire = runtimeProgressWire(taskId); change(wire);
    expect(() => captureRuntimeProgress(wire, taskId)).toThrow();
  });
  it("rejects raw payload additions and never invokes an accessor", () => {
    expect(() => captureRuntimeProgress({ ...runtimeProgressWire(taskId), context: { input: "secret" } }, taskId)).toThrow();
    const getter = vi.fn(() => 1), wire = runtimeProgressWire(taskId);
    Object.defineProperty(wire, "protocol_version", { enumerable: true, get: getter });
    expect(() => captureRuntimeProgress(wire, taskId)).toThrow(); expect(getter).not.toHaveBeenCalled();
  });
  it("rejects scope mismatch or caller cancellation before transport", async () => {
    const fetcher = vi.fn<TestFetch>(), port = reader(fetcher);
    await expect(port.read({ ...binding, scopeHash: "b".repeat(64) }, signal())).rejects.toMatchObject({ code: "AI_AGENT_PROGRESS_SCOPE_MISMATCH" });
    const controller = new AbortController(); controller.abort();
    await expect(port.read(binding, controller.signal)).rejects.toThrow(); expect(fetcher).not.toHaveBeenCalled();
  });
  it("bounds a stalled transport and makes no retry", async () => {
    const fetcher = vi.fn<TestFetch>(() => new Promise(() => {}));
    await expect(reader(fetcher, "creative", 20).read(binding, signal())).rejects.toMatchObject({ code: "AI_ENGINE_TIMEOUT" });
    expect(fetcher).toHaveBeenCalledOnce();
  });
});

describe("App delivery authority over runtime observations", () => {
  it("does not call the runtime before an owned submission is bound", async () => {
    const first = { ...snapshot(), item: { ...snapshot().item, submissionState: "prepared" }, binding: null }, read = vi.fn(), observe = vi.fn(async () => first);
    const service = createAgentAppProgressService({ observe }, { creative: { scopeHash, read }, display: { scopeHash, read } });
    expect(await service.get(userId, first.item.id, signal())).toMatchObject({ runtime: { availability: "not_bound", progress: null } });
    expect(read).not.toHaveBeenCalled();
  });
  it("leaves completed engine work pending until the App publishes", async () => {
    const first = snapshot(), read = vi.fn(async () => captureRuntimeProgress(runtimeProgressWire(taskId), taskId));
    const service = createAgentAppProgressService({ observe: async () => first }, { creative: { scopeHash, read }, display: { scopeHash, read } });
    expect(await service.get(userId, first.item.id, signal())).toMatchObject({ task: { state: "processing" },
      delivery: { state: "pending", authorizedAssetCount: 0 }, runtime: { availability: "available", progress: { state: "completed" } } });
  });
  it("re-reads revocation after a slow runtime response", async () => {
    const first = snapshot("completed"), latest = { ...snapshot("unavailable"), item: { ...first.item, state: "unavailable" as const, assets: [] } };
    const observe = vi.fn().mockResolvedValueOnce(first).mockResolvedValueOnce(latest);
    const read = vi.fn(async () => captureRuntimeProgress(runtimeProgressWire(taskId), taskId));
    const service = createAgentAppProgressService({ observe }, { creative: { scopeHash, read }, display: { scopeHash, read } });
    expect(await service.get(userId, first.item.id, signal())).toMatchObject({ task: { state: "unavailable" }, delivery: { state: "unavailable", authorizedAssetCount: 0 } });
    expect(observe).toHaveBeenCalledTimes(2); expect(read).toHaveBeenCalledOnce();
  });
  it.each(["AI_ENGINE_TASK_NOT_FOUND", "AI_ENGINE_TIMEOUT", "AI_AGENT_PROGRESS_INVALID_RESPONSE", "secret_error"]) (
    "keeps known App publication when runtime reading fails with %s", async code => {
      const first = snapshot("completed"), read = vi.fn(async () => { throw Object.assign(Error("private-provider-secret"), { code }); });
      const service = createAgentAppProgressService({ observe: async () => first }, { creative: { scopeHash, read }, display: { scopeHash, read } });
      const result = await service.get(userId, first.item.id, signal());
      expect(result).toMatchObject({ delivery: { state: "authorized", authorizedAssetCount: 1 }, runtime: { availability: "unavailable", progress: null } });
      expect(result.runtime.code).toMatch(/^AI_AGENT_PROGRESS_/u); expect(JSON.stringify(result)).not.toContain("secret");
    });
  it("stops disclosure if account ownership is no longer available", async () => {
    const first = snapshot(), observe = vi.fn().mockResolvedValueOnce(first).mockResolvedValueOnce(null);
    const read = vi.fn(async () => captureRuntimeProgress(runtimeProgressWire(taskId), taskId));
    const service = createAgentAppProgressService({ observe }, { creative: { scopeHash, read }, display: { scopeHash, read } });
    await expect(service.get(userId, first.item.id, signal())).rejects.toMatchObject({ statusCode: 404 });
  });
  it("reports a missing owned binding without reading another task", async () => {
    const first = { ...snapshot(), binding: null }, read = vi.fn();
    const service = createAgentAppProgressService({ observe: async () => first }, { creative: { scopeHash, read }, display: { scopeHash, read } });
    expect(await service.get(userId, first.item.id, signal())).toMatchObject({ runtime: { availability: "unavailable", code: "AI_AGENT_PROGRESS_BINDING_MISMATCH" } });
    expect(read).not.toHaveBeenCalled();
  });
  it("discards a runtime version older than the already published result", async () => {
    const initial = snapshot("completed"), first = { ...initial, item: { ...initial.item, taskVersion: 3 } };
    const read = vi.fn(async () => captureRuntimeProgress(runtimeProgressWire(taskId, "running"), taskId));
    const service = createAgentAppProgressService({ observe: async () => first }, { creative: { scopeHash, read }, display: { scopeHash, read } });
    expect(await service.get(userId, first.item.id, signal())).toMatchObject({ delivery: { state: "authorized" }, runtime: { availability: "unavailable", code: "AI_AGENT_PROGRESS_STALE", progress: null } });
  });
  it("does not attach an observation if the binding changes during the read", async () => {
    const first = snapshot(), latest = { ...first, binding: { ...binding, taskId: randomUUID() } };
    const observe = vi.fn().mockResolvedValueOnce(first).mockResolvedValueOnce(latest);
    const read = vi.fn(async () => captureRuntimeProgress(runtimeProgressWire(taskId), taskId));
    const service = createAgentAppProgressService({ observe }, { creative: { scopeHash, read }, display: { scopeHash, read } });
    expect(await service.get(userId, first.item.id, signal())).toMatchObject({ runtime: { availability: "unavailable", code: "AI_AGENT_PROGRESS_BINDING_CHANGED", progress: null } });
  });
  it("cancellation after runtime reading does not return a stale success", async () => {
    const first = snapshot(), controller = new AbortController();
    const read = vi.fn(async () => { controller.abort(); return captureRuntimeProgress(runtimeProgressWire(taskId), taskId); });
    const service = createAgentAppProgressService({ observe: async () => first }, { creative: { scopeHash, read }, display: { scopeHash, read } });
    await expect(service.get(userId, first.item.id, controller.signal)).rejects.toThrow();
  });
});
