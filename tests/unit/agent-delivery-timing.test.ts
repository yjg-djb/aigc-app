// @vitest-environment node
import { randomUUID } from "node:crypto";
import { expect, it, vi } from "vitest";
import { createAgentDeliveryTiming, type AgentDeliveryTimingEvent } from "../../server/orchestration/agent-delivery-timing.ts";

const fence = () => ({ generationId: randomUUID(), userId: randomUUID(), workerId: "timing-test", attemptCount: 1 });
const signal = () => new AbortController().signal;
it("uses elapsed time while wall time moves backwards and never copies operation data", async () => {
  const events: AgentDeliveryTimingEvent[] = [], times = [12, 35.9], dates = [new Date(2000), new Date(1000)];
  const timing = createAgentDeliveryTiming(event => events.push(event), { monotonic: () => times.shift()!, now: () => dates.shift()! });
  const source = fence(), secret = { url: "https://private.invalid/signed", userId: source.userId, bytes: Buffer.from("secret") };
  expect(await timing.run("creative", source, signal(), () => timing.measure("storage_write", async () => secret))).toBe(secret);
  expect(events.map(event => [event.state, event.durationMs])).toEqual([["started", null], ["completed", 23]]);
  expect(events[0]!.stageId).toBe(events[1]!.stageId);
  expect(JSON.stringify(events)).not.toMatch(/secret|https:|userId|workerId|bytes/u);
});
it("separates concurrent tasks and leaves ordinary image reads outside task timing", async () => {
  const events: AgentDeliveryTimingEvent[] = [], timing = createAgentDeliveryTiming(event => events.push(event));
  const first = fence(), second = fence();
  await Promise.all([timing.run("creative", first, signal(), () => timing.measure("artifact_read", async () => { await Promise.resolve(); })),
    timing.run("display", second, signal(), () => timing.measure("storage_read", async () => { await Promise.resolve(); }))]);
  expect(events.filter(event => event.generationId === first.generationId).map(event => event.agent)).toEqual(["creative", "creative"]);
  expect(events.filter(event => event.generationId === second.generationId).map(event => event.agent)).toEqual(["display", "display"]);
  await timing.measure("storage_read", async () => {}); expect(events).toHaveLength(4);
});
it("retains the exact storage error and does not retry or log its message", async () => {
  const events: AgentDeliveryTimingEvent[] = [], timing = createAgentDeliveryTiming(event => events.push(event));
  const failure = Error("private URL or provider error"), operation = vi.fn(async () => { throw failure; });
  await expect(timing.run("display", fence(), signal(), () => timing.measure("storage_write", operation))).rejects.toBe(failure);
  expect(operation).toHaveBeenCalledOnce(); expect(events[1]!.state).toBe("failed");
  expect(JSON.stringify(events)).not.toContain("private");
});
it("observes the inner IO cancellation even when the outer worker is still active", async () => {
  const events: AgentDeliveryTimingEvent[] = [], timing = createAgentDeliveryTiming(event => events.push(event)), inner = new AbortController();
  const committed = { state: "durably_committed" };
  expect(await timing.run("display", fence(), signal(), () => timing.measure("storage_write", async () => {
    inner.abort(); return committed;
  }, inner.signal))).toBe(committed);
  expect(events[1]!.state).toBe("aborted");
});
it("does not start work for an already cancelled task", async () => {
  const sink = vi.fn(), timing = createAgentDeliveryTiming(sink), controller = new AbortController(), operation = vi.fn(); controller.abort();
  await expect(timing.run("creative", fence(), controller.signal, () => timing.measure("artifact_read", operation))).rejects.toThrow();
  expect(sink).not.toHaveBeenCalled(); expect(operation).not.toHaveBeenCalled();
});
it.each(["started", "completed"] as const)("reports %s evidence failure without replaying work", async state => {
  const timing = createAgentDeliveryTiming(event => { if (event.state === state) throw Error("sink offline"); });
  const operation = vi.fn(async () => "ack");
  await expect(timing.run("creative", fence(), signal(), () => timing.measure("publication_commit", operation))).rejects.toMatchObject({ code: "AI_AGENT_TIMING_EVIDENCE_FAILED" });
  expect(operation).toHaveBeenCalledTimes(state === "started" ? 0 : 1);
});
it("keeps both operation and evidence failures observable", async () => {
  const operationError = Error("private storage failure");
  const timing = createAgentDeliveryTiming(event => { if (event.state === "failed") throw Error("log sink failed"); });
  await expect(timing.run("display", fence(), signal(), () => timing.measure("storage_read", async () => { throw operationError; })))
    .rejects.toMatchObject({ errors: [operationError, { code: "AI_AGENT_TIMING_EVIDENCE_FAILED" }] });
});
