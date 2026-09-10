import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { DesignerClient, DesignerSession } from "../src/shared/ai/designerClient/types";
import { createDesignerSessionController } from "../src/features/create/designerSessionController";
import { designerSession, designerTask, designerTemplate, readyDesign } from "./designer-fixtures";

const controllers: ReturnType<typeof createDesignerSessionController>[] = [];
const flush = async () => { for (let i = 0; i < 30; i++) await Promise.resolve(); };
beforeEach(() => vi.useFakeTimers());
afterEach(() => { controllers.forEach(controller => controller.suspend()); controllers.length = 0; vi.useRealTimers(); });
function setup(existing: DesignerSession | null = null) {
  let session = existing;
  const client = {
    latest: vi.fn(async () => session), get: vi.fn(async () => session!),
    create: vi.fn(async (_template, attributes) => (session = designerSession({ attributes }))),
    turn: vi.fn(async (_session, input) => (session = { ...session!, status: "queued", design: null, attributes: input.attributes,
      messages: [...session!.messages, { id: input.idempotencyKey, role: "user", content: input.message, createdAt: new Date().toISOString() }] })),
    generate: vi.fn(async (_session, input) => {
      session = { ...session!, latestGeneration: { id: input.idempotencyKey, sessionVersion: session!.version } };
      return designerTask(input.idempotencyKey);
    }), generation: vi.fn(async (_session, id) => designerTask(id)),
  } satisfies DesignerClient;
  const controller = createDesignerSessionController("synthetic-session-account-A", designerTemplate, {}); controllers.push(controller); controller.activate(client);
  return { controller, client, complete(clarify = false) {
    const design = readyDesign(); session = { ...session!, status: "idle", version: session!.version + 1,
      design: clarify ? { ...design, status: "needs_clarification", nextQuestion: "主要在哪种场景使用？", missingFields: ["use_case"], concepts: [], generationPrompt: "" } : design,
      messages: [...session!.messages, { id: `${session!.messages.at(-1)!.id}:assistant`, role: "assistant", content: clarify ? "主要在哪种场景使用？" : design.reply, createdAt: new Date().toISOString() }] };
  }, current: () => session };
}

it("sending talks without generating, preserving the selected attributes and server reply", async () => {
  const h = setup(); await flush(); h.controller.setDraft("只改为灰色");
  await h.controller.submit(); expect(h.client.create).toHaveBeenCalledWith(designerTemplate, {}, expect.any(String));
  expect(h.client.turn).toHaveBeenCalledTimes(1); expect(h.client.generate).not.toHaveBeenCalled(); expect(h.controller.snapshot().draft).toBe("");
  h.complete(); await vi.advanceTimersByTimeAsync(2000);
  expect(h.controller.snapshot().session?.messages.at(-1)?.content).toContain("灰色");
  expect(h.client.generate).not.toHaveBeenCalled();
});

it.each([false, true])("explicit generation waits for the draft's true design and stops on clarification=%s", async clarify => {
  const h = setup(); await flush(); h.controller.setDraft("设计灰色夹克");
  const run = h.controller.generate("creative-v1"); void h.controller.generate("creative-v1"); await flush();
  expect(h.client.turn).toHaveBeenCalledTimes(1); expect(h.client.generate).not.toHaveBeenCalled();
  h.complete(clarify); await vi.advanceTimersByTimeAsync(2000); await run;
  expect(h.client.generate).toHaveBeenCalledTimes(clarify ? 0 : 1);
  if (!clarify) expect(h.client.generate.mock.calls[0]![1]).toMatchObject({ expectedVersion: 2, expectedPriceVersion: "creative-v1" });
});

it("unknown turn receipts trigger reads only, including when Generate is pressed", async () => {
  const h = setup(); await flush(); const turn = h.client.turn.getMockImplementation()!;
  h.client.turn.mockImplementation(async (...args) => { await turn(...args); throw Error("receipt lost"); });
  h.controller.setDraft("灰色"); await h.controller.submit(); expect(h.controller.snapshot().uncertain).toBe(true);
  await h.controller.generate("creative-v1"); expect(h.client.turn).toHaveBeenCalledTimes(1); expect(h.client.generate).not.toHaveBeenCalled();
  expect(h.controller.snapshot().session?.status).toBe("queued");
  h.complete(); await vi.advanceTimersByTimeAsync(2000); expect(h.controller.snapshot().uncertain).toBe(false);
});

it("unknown generation receipts recover the same task without another generate command", async () => {
  const h = setup(designerSession({ design: readyDesign(), version: 2 })); await flush();
  const generate = h.client.generate.getMockImplementation()!;
  h.client.generate.mockImplementation(async (...args) => { await generate(...args); throw Error("receipt lost"); });
  await h.controller.generate("creative-v1"); expect(h.controller.snapshot().uncertain).toBe(true);
  const id = h.client.generate.mock.calls[0]![1].idempotencyKey;
  await h.controller.generate("creative-v1");
  expect(h.controller.snapshot().generationTaskId).toBe(id); expect(h.controller.snapshot().uncertain).toBe(false);
  expect(h.client.generate).toHaveBeenCalledTimes(1);
});

it("suspending during design preparation cancels the deferred image intent; restoration never generates", async () => {
  const h = setup(); await flush(); h.controller.setDraft("灰色夹克");
  const run = h.controller.generate("creative-v1"); await flush(); h.controller.suspend(); await run;
  h.complete(); h.controller.activate(h.client); await flush(); await vi.advanceTimersByTimeAsync(60000);
  expect(h.client.generate).not.toHaveBeenCalled(); expect(h.controller.snapshot().session?.design?.status).toBe("ready_to_generate");
});

it("does not submit a stale design if the user changes text while waiting", async () => {
  const h = setup(); await flush(); h.controller.setDraft("灰色夹克");
  const run = h.controller.generate("creative-v1"); await flush(); h.controller.setDraft("保留黑色");
  h.complete(); await vi.advanceTimersByTimeAsync(2000); await run;
  expect(h.client.generate).not.toHaveBeenCalled(); expect(h.controller.snapshot().draft).toBe("保留黑色");
});

it("clearing engraving updates the design before generation and never restores the old value", async () => {
  const h = setup(designerSession({ design: readyDesign(), version: 2, attributes: { engraving: "旧刻字", tone: "灰色" } }));
  await flush();
  h.controller.setAttributes({ ...h.controller.snapshot().attributes, engraving: "" });
  const run = h.controller.generate("creative-v1"); await flush();
  expect(h.client.turn).toHaveBeenCalledTimes(1);
  expect(h.client.turn.mock.calls[0]![1].attributes).toEqual({ engraving: "", tone: "灰色" });
  expect(h.client.generate).not.toHaveBeenCalled();
  h.complete(); await vi.advanceTimersByTimeAsync(2000); await run;
  expect(h.client.generate).toHaveBeenCalledTimes(1);
  expect(h.client.generate.mock.calls[0]![0]).toMatchObject({ version: 3, attributes: { engraving: "", tone: "灰色" } });
  h.controller.suspend();
  const restored = createDesignerSessionController("synthetic-session-account-A", designerTemplate, {});
  controllers.push(restored); restored.activate(h.client); await flush();
  expect(restored.snapshot().attributes).toEqual({ engraving: "", tone: "灰色" });
  expect(h.client.turn).toHaveBeenCalledTimes(1); expect(h.client.generate).toHaveBeenCalledTimes(1);
});

it("bounds read polling and preserves uncertain outcome instead of silently treating it as failure", async () => {
  const h = setup(); await flush(); h.client.turn.mockRejectedValue(Error("unknown receipt"));
  h.controller.setDraft("灰色"); await h.controller.submit(); await vi.advanceTimersByTimeAsync(600000);
  const count = h.client.get.mock.calls.length; expect(count).toBe(8);
  await vi.advanceTimersByTimeAsync(600000); expect(h.client.get).toHaveBeenCalledTimes(count);
  expect(h.controller.snapshot().uncertain).toBe(true); expect(h.client.turn).toHaveBeenCalledTimes(1);
});

it("a failed restore must be reconciled before any new session or paid turn", async () => {
  const h = setup(); await flush(); h.controller.suspend(); h.client.latest.mockRejectedValue(Error("read failed"));
  h.controller.activate(h.client); await flush(); h.controller.setDraft("保留我的输入"); await h.controller.submit();
  expect(h.client.create).not.toHaveBeenCalled(); expect(h.client.turn).not.toHaveBeenCalled(); expect(h.controller.snapshot().draft).toBe("保留我的输入");
});

it("a later unrelated version cannot resolve an unacknowledged turn key", async () => {
  const h = setup(); await flush(); h.client.turn.mockRejectedValue(Error("unknown receipt"));
  h.controller.setDraft("仅改颜色"); await h.controller.submit();
  h.client.get.mockResolvedValue(designerSession({ version: 3, design: readyDesign() }));
  await h.controller.refresh(); expect(h.controller.snapshot().uncertain).toBe(true);
  await h.controller.generate("creative-v1"); expect(h.client.generate).not.toHaveBeenCalled();
});

it.each(["AI_DESIGNER_GENERATION_DISABLED", "AI_DESIGNER_PRODUCT_CHANGED", "AI_DESIGNER_REVISION_TOO_LARGE"])("keeps %s as a rejected intent, without retrying or claiming an admitted task", async code => {
  const h = setup(designerSession({ design: readyDesign(), version: 2 })); await flush();
  h.client.generate.mockRejectedValue(Object.assign(Error("not admitted"), { code }));
  await h.controller.generate("creative-v1"); await vi.advanceTimersByTimeAsync(60000);
  expect(h.controller.snapshot().uncertain).toBe(false); expect(h.controller.snapshot().generationTaskId).toBeNull();
  expect(h.controller.snapshot().error).not.toBeNull(); expect(h.client.generate).toHaveBeenCalledTimes(1);
});
