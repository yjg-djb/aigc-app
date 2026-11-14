import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { prepareWearable, restoreWearableCommand, wearableCommandReference } from "../../apps/mobile/src/shared/ai/agentClient/wearableCommand.ts";
import { decodeWearableInput } from "../../apps/mobile/src/shared/ai/agentClient/wearable.ts";
import { createAgentAppClient } from "../../apps/mobile/src/shared/ai/agentClient/client.ts";
import { clearAgentReads } from "../../apps/mobile/src/shared/ai/agentReadCache.ts";
import type { AgentAppTransport, AgentTerms } from "../../apps/mobile/src/shared/ai/agentClient/types.ts";

const id = (n: number) => `80000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const terms: AgentTerms = { priceVersion: "display-v1", credits: 2, dispatchTtlSeconds: 300, undeliveredPolicy: "release_undelivered_v1" };
const input = () => decodeWearableInput({ mode: "wearable_v1", projectId: id(2), modelId: id(3), scene: "自然光", view: "hand",
  overallGenerationId: null, items: [{ source: "favorite", id: id(4), slot: "hand" }] });
function client(response: unknown, status = 202) {
  const request = vi.fn<(...args: Parameters<AgentAppTransport["requestWithMetadata"]>) => Promise<{ status: number; data: unknown }>>(async () => ({ status, data: response }));
  const transport = { requestWithMetadata: request } as unknown as AgentAppTransport;
  return { request, api: createAgentAppClient({ accountId: id(1), transport, assertSessionBinding() {} }) };
}
function task() {
  return { id: id(5), agent: "display", projectId: id(2), state: "queued", dispatchExpiresAt: null, canCancel: true,
    reason: null, submissionState: null, taskVersion: null, updatedAt: "2026-11-06T00:00:00.000Z", design: null, assets: [],
    billing: { credits: terms.credits, priceVersion: terms.priceVersion, state: "reserved", undeliveredPolicy: terms.undeliveredPolicy } };
}
describe("wearable mobile command", () => {
  // Each capability case models a fresh service response, not a different transport for one cached account.
  beforeEach(clearAgentReads);
  afterEach(clearAgentReads);
  it.each([
    { version: "wearable_display_v1", available: true, accepted: true },
    { version: "wearable_display_v1", available: false, accepted: false },
    { version: "unknown", available: true, accepted: false },
  ])("requires positively confirmed capability: version=$version available=$available", async ({ version, available, accepted }) => {
    const x = client({ version, available }, 200);
    if (accepted) expect(await x.api.wearableAvailability()).toEqual({ available: true });
    else await expect(x.api.wearableAvailability()).rejects.toMatchObject({ code: "AI_WEARABLE_UNAVAILABLE" });
    expect(x.request).toHaveBeenCalledOnce();
    expect(x.request.mock.calls[0]![0]).toBe("/api/ai/wearable/capability");
  });
  it("retains the original ordered selection and validates parent views", () => {
    const mixed = { ...input(), view: "overall", items: [{ source: "favorite", id: id(4), slot: "hand" },
      { source: "work", id: id(6), slot: "top" }], overallGenerationId: null };
    const decoded = decodeWearableInput(mixed);
    expect(decoded.items.map(item => item.slot)).toEqual(["hand", "top"]);
    expect(() => decodeWearableInput({ ...mixed, view: "hand", overallGenerationId: null })).toThrow();
    expect(decodeWearableInput({ ...mixed, view: "hand", overallGenerationId: id(7) }).overallGenerationId).toBe(id(7));
    expect(() => decodeWearableInput({ ...mixed, items: [...mixed.items, { source: "work", id: id(8), slot: "hand" }] })).toThrow();
  });
  it("sends only the persisted immutable command with its original key and checks the receipt", async () => {
    const command = prepareWearable(id(1), id(5), terms, input()), restored = restoreWearableCommand(JSON.parse(JSON.stringify(command)));
    const x = client({ item: task(), replayed: false });
    expect((await x.api.createWearable(restored)).reference).toEqual(wearableCommandReference(command));
    expect(x.request).toHaveBeenCalledOnce();
    expect(x.request.mock.calls[0]![0]).toBe("/api/ai/wearable/tasks");
    expect(x.request.mock.calls[0]![1]).toMatchObject({ method: "POST", replayPolicy: "never", body: command.body, idempotencyKey: id(5) });
    const wrong = client({ item: { ...task(), billing: { ...task().billing, credits: 9 } }, replayed: false });
    await expect(wrong.api.createWearable(command)).rejects.toMatchObject({ code: "AI_AGENT_APP_TERMS_MISMATCH" });
    expect(() => x.api.createWearable({ ...command, accountId: id(9) })).toThrow();
  });
  it("checks account and project binding when restoring task source", async () => {
    const command = prepareWearable(id(1), id(5), terms, input()), ref = wearableCommandReference(command);
    const x = client({ id: id(5), intent: input() }, 200);
    expect(await x.api.wearableTaskSource(ref)).toEqual({ id: id(5), intent: input() });
    const other = client({ id: id(5), intent: { ...input(), projectId: id(9) } }, 200);
    await expect(other.api.wearableTaskSource(ref)).rejects.toMatchObject({ code: "AI_AGENT_APP_TASK_BINDING_MISMATCH" });
  });
  it("saves and submits the exact account-bound draft without a replayable write", async () => {
    const command = prepareWearable(id(1), id(5), terms, input());
    const draft = { command, createdAt: "2026-11-06T00:00:00.000Z", expiresAt: "2026-11-07T00:00:00.000Z" };
    const saved = client(draft, 200);
    expect(await saved.api.saveWearableDraft(command)).toEqual(draft);
    expect(saved.request.mock.calls[0]![1]).toMatchObject({ body: command, replayPolicy: "never", idempotencyKey: id(5) });
    const submit = client({ item: task(), replayed: true });
    expect((await submit.api.submitWearableDraft(draft)).replayed).toBe(true);
    expect(submit.request.mock.calls[0]![0]).toBe(`/api/ai/wearable/drafts/${id(5)}/submit`);
    expect(submit.request.mock.calls[0]![1]).toMatchObject({ body: {}, replayPolicy: "never", idempotencyKey: id(5) });
    const tampered = client({ ...draft, command: { ...command, accountId: id(9) } }, 200);
    await expect(tampered.api.saveWearableDraft(command)).rejects.toMatchObject({ code: "AI_AGENT_APP_ACCOUNT_MISMATCH" });
  });
});
