import { createHash } from "node:crypto";
import { afterEach, describe, expect, it, vi } from "vitest";
import { assertDisplaySourceProof, tryOnError } from "../../server/context/display-try-on.ts";
import { createConfirmedDisplaySourcePreflight, createDisplaySourcePreflight } from "../../server/orchestration/display-source-preflight.ts";
import { createWearableTaskService } from "../../server/orchestration/wearable-task-service.ts";
import { createAgentAppTaskService } from "../../server/orchestration/agent-app-task-service.ts";
import { captureWearableAppCommand } from "../../server/context/wearable-command.ts";
import type { AgentAppPolicy, AgentAppTaskRepository, AgentAppTaskView } from "../../server/context/agent-app-task.ts";

const id = (n: number) => `80000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const user = id(1), taskId = id(2), projectId = id(3), modelId = id(4);
const bytes = Buffer.alloc(32, 1), sha256 = createHash("sha256").update(bytes).digest("hex");
const policy: AgentAppPolicy = { scopeHash: "a".repeat(64), provider: "test", model: "test", priceVersion: "v1", credits: 1,
  dispatchTtlSeconds: 300, undeliveredPolicy: "release_undelivered_v1" };
function sourceFixture() {
  const item = { source: "favorite" as const, id: id(5), slot: "top" };
  const source = { ...item, snapshotJson: "source-1" };
  const read = { bytes, sha256, source, expiresAt: new Date(Date.now() + 60000).toISOString() };
  const ports = { resolve: vi.fn(async () => source), readSource: vi.fn(async (_user: string, _source: string, _id: string, _signal: AbortSignal) => { void [_user, _source, _id, _signal]; return read; }) };
  return { item, source, read, ports, check: createDisplaySourcePreflight(ports) };
}
afterEach(() => vi.useRealTimers());
describe("display source admission preflight", () => {
  it("reads selected bytes once and returns only the snapshot proof", async () => {
    const h = sourceFixture(), proof = await h.check(user, [h.item]);
    expect(proof).toEqual([{ source: h.item.source, id: h.item.id, snapshotJson: h.source.snapshotJson }]);
    expect(h.ports.readSource).toHaveBeenCalledTimes(1);
    expect(JSON.stringify(proof)).not.toMatch(/bytes|sha256|token|url/);
    expect(() => assertDisplaySourceProof([h.source], proof)).not.toThrow();
    expect(() => assertDisplaySourceProof([{ ...h.source, snapshotJson: "changed-after-read" }], proof))
      .toThrowError(expect.objectContaining({ code: "AI_TRY_ON_SOURCE_CHANGED" }));
  });
  it("preserves business rejection and does not read unsupported or stale selections", async () => {
    const h = sourceFixture(); h.ports.resolve.mockRejectedValueOnce(tryOnError("AI_TRY_ON_SLOT_UNAVAILABLE", 409));
    await expect(h.check(user, [h.item])).rejects.toMatchObject({ code: "AI_TRY_ON_SLOT_UNAVAILABLE", statusCode: 409 });
    h.ports.resolve.mockResolvedValueOnce({ ...h.source, slot: "hand" });
    await expect(h.check(user, [h.item])).rejects.toMatchObject({ code: "AI_TRY_ON_SLOT_CHANGED" });
    expect(h.ports.readSource).not.toHaveBeenCalled();
  });
  it.each(["bytes", "digest", "expired", "changed"])("rejects %s before admission", async fault => {
    const h = sourceFixture();
    h.ports.readSource.mockResolvedValueOnce({ ...h.read,
      ...(fault === "bytes" ? { bytes: Buffer.alloc(1) } : {}),
      ...(fault === "digest" ? { sha256: "f".repeat(64) } : {}),
      ...(fault === "expired" ? { expiresAt: "2000-01-01T00:00:00Z" } : {}),
      ...(fault === "changed" ? { source: { ...h.source, snapshotJson: "changed" } } : {}) });
    await expect(h.check(user, [h.item])).rejects.toHaveProperty("code", /bytes|digest/.test(fault) ? "AI_TRY_ON_IMAGE_UNAVAILABLE" : "AI_TRY_ON_SOURCE_CHANGED");
  });
  it("treats transport failure as retryable, never unsupported", async () => {
    const h = sourceFixture(); h.ports.readSource.mockRejectedValueOnce(Error("connection reset"));
    await expect(h.check(user, [h.item])).rejects.toMatchObject({ code: "AI_TRY_ON_SOURCE_CHECK_UNAVAILABLE", statusCode: 503 });
  });
  it("aborts the other in-flight source read when one fails and releases the timer", async () => {
    vi.useFakeTimers();
    const h = sourceFixture(), items = [h.item, { ...h.item, id: id(6), slot: "bottom" }];
    let aborted = false;
    const check = createDisplaySourcePreflight({
      async resolve(_user, item) { void _user; return { ...item, snapshotJson: item.id }; },
      async readSource(_user, _source, sourceId, signal) {
        void [_user, _source];
        if (sourceId === h.item.id) { await Promise.resolve(); throw Error("connection reset"); }
        return new Promise<never>((_resolve, reject) => {
          signal.addEventListener("abort", () => { aborted = true; reject(signal.reason); }, { once: true });
        });
      },
    });
    await expect(check(user, items)).rejects.toMatchObject({ code: "AI_TRY_ON_SOURCE_CHECK_UNAVAILABLE" });
    expect(aborted).toBe(true);
    expect(vi.getTimerCount()).toBe(0);
  });
  it("bounds a stalled reader and aborts the shared signal", async () => {
    vi.useFakeTimers(); const h = sourceFixture(); h.ports.readSource.mockReturnValueOnce(new Promise(() => {}));
    const result = h.check(user, [h.item]);
    const rejected = expect(result).rejects.toMatchObject({ code: "AI_TRY_ON_SOURCE_CHECK_TIMEOUT", statusCode: 503 });
    await vi.advanceTimersByTimeAsync(5000); await rejected;
    expect(h.ports.readSource.mock.calls[0]?.[3]?.aborted).toBe(true);
  });
});

function taskFixture() {
  const item: AgentAppTaskView = { id: taskId, agent: "display", projectId, state: "queued", reason: null, submissionState: null,
    dispatchExpiresAt: null, canCancel: true, taskVersion: null, updatedAt: new Date().toISOString(),
    billing: { credits: 1, priceVersion: "v1", state: "reserved", undeliveredPolicy: "release_undelivered_v1" }, assets: [], design: null };
  let current: AgentAppTaskView | null = null;
  const repository: AgentAppTaskRepository = { find: vi.fn(async () => current), admit: vi.fn(async () => {
    const replayed = current !== null; current = item; return { id: taskId, replayed }; }),
    observe: vi.fn(), displaySource: vi.fn(), list: vi.fn(), history: vi.fn(), claim: vi.fn(), defer: vi.fn() };
  const h = sourceFixture();
  const check = vi.fn(async () => h.check(user, [h.item]));
  const model = vi.fn(async () => {}), verifyDesignSource = vi.fn(async () => {});
  const wearable = createWearableTaskService({ policy, find: repository.find, admit: (user, request, price, proof) => repository.admit(user, captureWearableAppCommand(request), price, proof),
    readIntent: vi.fn(), preflight: vi.fn(async () => {}), assertModelAccess: model, verifySources: check });
  const legacy = createAgentAppTaskService(repository, { creative: policy, display: policy }, {
    verifyDesignSource, assertModelAccess: model, assertTryOnModelAccess: model, verifyTryOnSources: check,
    cancel: vi.fn(), readConfirmation: vi.fn(), confirm: vi.fn() });
  const base = { projectId, modelId, scene: "自然光", items: [h.item] };
  const request = (wearable: boolean) => ({ idempotencyKey: taskId, expectedPriceVersion: "v1", input: wearable
    ? { ...base, mode: "wearable_v1", view: "overall", overallGenerationId: null } : { ...base, mode: "try_on" } });
  const confirmed = { idempotencyKey: taskId, expectedPriceVersion: "v1", input: {
    projectId, modelId: null, selection: { confirmationId: id(10), sourceTaskId: id(11), sourceTaskVersion: 1,
      identityFingerprintSha256: "a".repeat(64), outputs: ["scene"], scene: "自然光" } } };
  return { ...h, repository, check, verifyDesignSource, submitConfirmed: () => legacy.create(user, "display", confirmed), submit: (newer: boolean) => newer ? wearable.create(user, request(true)) : legacy.create(user, "display", request(false)) };
}
describe.each([true, false])("display admission wearable=%s", newer => {
  it("does not enqueue/reserve when source image checks fail", async () => {
    const h = taskFixture(); h.ports.readSource.mockRejectedValueOnce(Error("missing object"));
    await expect(h.submit(newer)).rejects.toMatchObject({ code: "AI_TRY_ON_SOURCE_CHECK_UNAVAILABLE" });
    expect(h.repository.admit).not.toHaveBeenCalled();
  });
  it("passes snapshot proof into admission and does not re-read on an idempotent replay", async () => {
    const h = taskFixture();
    expect((await h.submit(newer)).replayed).toBe(false);
    expect((await h.submit(newer)).replayed).toBe(true);
    expect(h.check).toHaveBeenCalledTimes(1);
    expect(h.ports.readSource).toHaveBeenCalledTimes(1);
    expect(vi.mocked(h.repository.admit).mock.calls[0]?.[3]).toEqual([{ source: h.item.source, id: h.item.id, snapshotJson: h.source.snapshotJson }]);
  });
});

describe("confirmed-work scene and poster image admission", () => {
  const input = { projectId, modelId: null, selection: { confirmationId: id(10), sourceTaskId: id(11), sourceTaskVersion: 1,
    identityFingerprintSha256: "a".repeat(64), outputs: ["scene" as const], scene: "自然光" } };
  const row = { user_id: user, project_id: projectId, generation_id: id(12), task_id: id(11), task_version: 1,
    identity_sha256: "a".repeat(64), asset_sha256: sha256 };
  it("reads the owned immutable confirmed image before acceptance", async () => {
    const ports = { find: vi.fn(async () => row), read: vi.fn(async () => ({ bytes })) };
    await createConfirmedDisplaySourcePreflight(ports)(user, input);
    expect(ports.read).toHaveBeenCalledExactlyOnceWith(user, row.generation_id);
  });
  it.each(["owner", "project", "version", "identity"])("rejects mismatched %s before image access", async fault => {
    const ports = { find: vi.fn(async () => ({ ...row,
      ...(fault === "owner" ? { user_id: id(99) } : {}), ...(fault === "project" ? { project_id: id(99) } : {}),
      ...(fault === "version" ? { task_version: 9 } : {}), ...(fault === "identity" ? { identity_sha256: "f".repeat(64) } : {}) })),
      read: vi.fn(async () => ({ bytes })) };
    await expect(createConfirmedDisplaySourcePreflight(ports)(user, input)).rejects.toMatchObject({ code: "AI_TRY_ON_SOURCE_UNAVAILABLE" });
    expect(ports.read).not.toHaveBeenCalled();
  });
  it.each(["missing", "timeout", "storage", "digest"])("rejects %s with a recoverable accurate reason", async fault => {
    const ports = { find: vi.fn(async () => row), read: vi.fn(async () => {
      if (fault === "missing") throw Object.assign(Error("revoked"), { code: "AI_PRIVATE_RESULT_UNAVAILABLE", statusCode: 404 });
      if (fault === "timeout") throw Object.assign(Error("timeout"), { code: "AI_PRIVATE_RESULT_TIMEOUT", statusCode: 504 });
      if (fault === "storage") throw Error("connection reset");
      return { bytes: Buffer.alloc(32, 2) };
    }) };
    await expect(createConfirmedDisplaySourcePreflight(ports)(user, input)).rejects.toMatchObject({ code: {
      missing: "AI_TRY_ON_SOURCE_UNAVAILABLE", timeout: "AI_TRY_ON_SOURCE_CHECK_TIMEOUT",
      storage: "AI_TRY_ON_SOURCE_CHECK_UNAVAILABLE", digest: "AI_TRY_ON_SOURCE_CHANGED",
    }[fault] });
  });
  it("never calls admission after a failed image read, and skips the read on replay", async () => {
    const h = taskFixture(); h.verifyDesignSource.mockRejectedValueOnce(tryOnError("AI_TRY_ON_SOURCE_CHECK_UNAVAILABLE", 503));
    await expect(h.submitConfirmed()).rejects.toMatchObject({ code: "AI_TRY_ON_SOURCE_CHECK_UNAVAILABLE" });
    expect(h.repository.admit).not.toHaveBeenCalled();
    expect((await h.submitConfirmed()).replayed).toBe(false);
    expect((await h.submitConfirmed()).replayed).toBe(true);
    expect(h.verifyDesignSource).toHaveBeenCalledTimes(2);
  });
});
