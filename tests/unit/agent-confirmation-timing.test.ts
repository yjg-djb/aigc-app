// @vitest-environment node
import { randomUUID } from "node:crypto";
import { expect, it, vi } from "vitest";
import { createAgentConfirmationTiming, type AgentConfirmationTimingEvent } from "../../server/orchestration/agent-confirmation-timing.ts";

it("measures save steps with monotonic time without logging the receipt or its private content", async () => {
  const events: AgentConfirmationTimingEvent[] = [], times = [1, 10, 25.8, 27, 49.9, 51.4];
  let wall = 10000;
  const timing = createAgentConfirmationTiming(event => events.push(event), { now: () => new Date(wall--), monotonic: () => times.shift()! });
  const result = { confirmationId: randomUUID(), url: "https://private.invalid", prompt: "private input" };
  const generationId = randomUUID();
  expect(await timing.run(generationId, async measure => {
    await measure("task_read", async () => result);
    return measure("confirmation_commit", async () => result);
  })).toBe(result);
  expect(events.filter(event => event.state === "returned").map(event => [event.stage, event.durationMs]))
    .toEqual([["task_read", 15], ["confirmation_commit", 22], ["confirmation", 50]]);
  expect(new Set(events.map(event => event.requestId)).size).toBe(1);
  expect(new Set(events.map(event => event.stageId)).size).toBe(3);
  for (const start of events.filter(event => event.state === "started")) {
    expect(start.generationId).toBe(generationId); expect(start.durationMs).toBeNull();
    expect(events.filter(event => event.stageId === start.stageId)).toHaveLength(2);
    expect(Object.isFrozen(start)).toBe(true);
  }
  expect(JSON.stringify(events)).not.toMatch(/confirmationId|prompt|url|private|userId|idempotency/u);
});
it("separates concurrent calls and retries even for the same generation", async () => {
  const events: AgentConfirmationTimingEvent[] = [], timing = createAgentConfirmationTiming(event => events.push(event)), id = randomUUID();
  await Promise.all([id, id, randomUUID()].map(generation => timing.run(generation, async measure => {
    await Promise.resolve(); return measure("confirmation_commit", async () => generation);
  })));
  expect(new Set(events.map(event => event.requestId)).size).toBe(3);
  for (const request of new Set(events.map(event => event.requestId))) {
    const own = events.filter(event => event.requestId === request);
    expect(own).toHaveLength(4); expect(new Set(own.map(event => event.generationId)).size).toBe(1);
  }
});
it("preserves an uncertain commit failure without replaying the write or logging its details", async () => {
  const events: AgentConfirmationTimingEvent[] = [], timing = createAgentConfirmationTiming(event => events.push(event));
  const failure = Error("database receipt lost: private parameters"), commit = vi.fn(async () => { throw failure; });
  await expect(timing.run(randomUUID(), measure => measure("confirmation_commit", commit))).rejects.toBe(failure);
  expect(commit).toHaveBeenCalledOnce();
  expect(events.map(event => [event.stage, event.state])).toEqual([
    ["confirmation", "started"], ["confirmation_commit", "started"], ["confirmation_commit", "threw"], ["confirmation", "threw"],
  ]);
  expect(JSON.stringify(events)).not.toMatch(/private|receipt|parameters/u);
});
it.each([null, false, undefined])("does not replace a falsy operation failure (%s)", async failure => {
  const timing = createAgentConfirmationTiming(() => {});
  await expect(timing.run(randomUUID(), async () => { throw failure; })).rejects.toBe(failure);
});
it.each(["started", "returned"] as const)("reports %s logging failure without retrying confirmation", async state => {
  const operation = vi.fn(async () => "committed");
  const timing = createAgentConfirmationTiming(event => { if (event.stage === "confirmation_commit" && event.state === state) throw Error("sink offline"); });
  await expect(timing.run(randomUUID(), measure => measure("confirmation_commit", operation)))
    .rejects.toMatchObject({ code: "AI_AGENT_TIMING_EVIDENCE_FAILED" });
  expect(operation).toHaveBeenCalledTimes(state === "started" ? 0 : 1);
});
it("retains both original and diagnostic errors when both fail", async () => {
  const original = Error("uncertain commit");
  const timing = createAgentConfirmationTiming(event => { if (event.stage === "confirmation_commit" && event.state === "threw") throw Error("sink offline"); });
  await expect(timing.run(randomUUID(), measure => measure("confirmation_commit", async () => { throw original; })))
    .rejects.toMatchObject({ errors: [original, { code: "AI_AGENT_TIMING_EVIDENCE_FAILED" }] });
});
it("keeps optional internal consumers free of invented timing evidence", async () => {
  const clock = { now: vi.fn(() => new Date()), monotonic: vi.fn(() => 0) }, timing = createAgentConfirmationTiming(undefined, clock);
  const commit = vi.fn(async () => ({ replayed: true }));
  expect(await timing.run(randomUUID(), measure => measure("confirmation_commit", commit))).toEqual({ replayed: true });
  expect(commit).toHaveBeenCalledOnce(); expect(clock.now).not.toHaveBeenCalled(); expect(clock.monotonic).not.toHaveBeenCalled();
});
