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

function send(h: ReturnType<typeof setup>, text = "设计灰色夹克") { h.controller.setDraft(text); return h.controller.submit("creative-v1"); }
it("keeps input and stops paid continuation when the server rejects expired or exhausted allowance", async () => {
  const h = setup(); await flush();
  h.client.turn.mockRejectedValue(Object.assign(Error("expired allowance"), { code: "AI_DESIGNER_ALLOWANCE_EXHAUSTED" }));
  await send(h, "保留这段刻字设计");
  expect(h.controller.snapshot()).toMatchObject({ draft: "保留这段刻字设计", uncertain: false, busy: false });
  expect(h.controller.snapshot().outgoingMessage).toMatchObject({ content: "保留这段刻字设计", delivery: "failed" });
  expect(h.controller.snapshot().error).toContain("额度已到期或用完");
  await vi.advanceTimersByTimeAsync(120000); await h.controller.refresh();
  expect(h.client.turn).toHaveBeenCalledOnce(); expect(h.client.generate).not.toHaveBeenCalled();
});
it.each([false, true])("one submitted turn follows the AI decision, clarification=%s", async clarify => {
  const h = setup(); await flush(); const run = send(h); void h.controller.submit("creative-v1"); await flush();
  expect(h.client.turn).toHaveBeenCalledTimes(1); expect(h.client.generate).not.toHaveBeenCalled(); expect(h.controller.snapshot().draft).toBe("");
  h.complete(clarify); await vi.advanceTimersByTimeAsync(2000); await run;
  expect(h.client.generate).toHaveBeenCalledTimes(clarify ? 0 : 1);
  if (!clarify) expect(h.client.generate.mock.calls[0]![1]).toEqual({ expectedVersion: 2, expectedPriceVersion: "creative-v1", idempotencyKey: h.client.turn.mock.calls[0]![1].idempotencyKey });
});
it("reconciles a lost turn receipt before continuing its one image intent", async () => {
  const h = setup(); await flush(); const turn = h.client.turn.getMockImplementation()!;
  h.client.turn.mockImplementation(async (...args) => { await turn(...args); throw Error("receipt lost"); });
  await send(h); expect(h.controller.snapshot().uncertain).toBe(true);
  expect(h.controller.snapshot().outgoingMessage).toMatchObject({ delivery: "unknown" });
  await h.controller.refresh(); expect(h.client.generate).not.toHaveBeenCalled(); h.complete(); await vi.advanceTimersByTimeAsync(2000);
  expect(h.controller.snapshot().outgoingMessage).toBeNull();
  expect(h.client.turn).toHaveBeenCalledTimes(1); expect(h.client.generate).toHaveBeenCalledTimes(1); expect(h.controller.snapshot().uncertain).toBe(false);
});
it("recovers uncertain image admission using its persisted turn key without another POST", async () => {
  const h = setup(); await flush(); const generate = h.client.generate.getMockImplementation()!;
  h.client.generate.mockImplementation(async (...args) => { await generate(...args); throw Error("receipt lost"); });
  const run = send(h); await flush(); h.complete(); await vi.advanceTimersByTimeAsync(2000); await run;
  expect(h.controller.snapshot().uncertain).toBe(true); const id = h.client.turn.mock.calls[0]![1].idempotencyKey;
  await h.controller.refresh(); expect(h.controller.snapshot().generationTaskId).toBe(id);
  const restored = createDesignerSessionController("synthetic-session-account-A", designerTemplate, {}); controllers.push(restored); restored.activate(h.client); await flush();
  expect(restored.snapshot().generationTaskId).toBe(id); expect(h.client.generate).toHaveBeenCalledTimes(1);
});
it("leaving during preparation stops the local continuation; restoring alone does not spend", async () => {
  const h = setup(); await flush(); const run = send(h); await flush(); h.controller.suspend(); await run;
  h.complete(); h.controller.activate(h.client); await flush(); await vi.advanceTimersByTimeAsync(60000);
  expect(h.client.generate).not.toHaveBeenCalled(); expect(h.controller.snapshot().session?.design?.status).toBe("ready_to_generate");
});
it("new text while waiting prevents generation of an outdated design", async () => {
  const h = setup(); await flush(); const run = send(h); await flush(); h.controller.setDraft("改为黑色");
  h.complete(); await vi.advanceTimersByTimeAsync(2000); await run;
  expect(h.client.generate).not.toHaveBeenCalled(); expect(h.controller.snapshot().draft).toBe("改为黑色");
});
it("sends cleared attributes to the AI and generates only the returned revision", async () => {
  const h = setup(designerSession({ design: readyDesign(), version: 2, attributes: { engraving: "旧刻字", tone: "灰色" } })); await flush();
  h.controller.setAttributes({ engraving: "", tone: "灰色" }); const run = send(h, "删除刻字"); await flush();
  expect(h.client.turn.mock.calls[0]![1].attributes).toEqual({ engraving: "", tone: "灰色" });
  h.complete(); await vi.advanceTimersByTimeAsync(2000); await run;
  expect(h.client.generate.mock.calls[0]![0]).toMatchObject({ version: 3, attributes: { engraving: "", tone: "灰色" } });
  h.controller.suspend(); h.controller.activate(h.client); await flush(); expect(h.client.generate).toHaveBeenCalledTimes(1);
  expect(h.controller.snapshot().attributes).toEqual({ engraving: "", tone: "灰色" });
});
it("bounds unresolved reads without guessing that an unacknowledged turn succeeded", async () => {
  const h = setup(); await flush(); h.client.turn.mockRejectedValue(Error("unknown receipt"));
  await send(h); await vi.advanceTimersByTimeAsync(600000); expect(h.client.get).toHaveBeenCalledTimes(8);
  await vi.advanceTimersByTimeAsync(600000); expect(h.client.get).toHaveBeenCalledTimes(8); expect(h.controller.snapshot().uncertain).toBe(true);
  expect(h.client.turn).toHaveBeenCalledTimes(1); expect(h.client.generate).not.toHaveBeenCalled();
});
it("an unrelated newer version cannot consume the pending turn's image intent", async () => {
  const h = setup(); await flush(); h.client.turn.mockRejectedValue(Error("unknown receipt")); await send(h);
  h.client.get.mockResolvedValue(designerSession({ version: 3, design: readyDesign() })); await h.controller.refresh();
  expect(h.controller.snapshot().uncertain).toBe(true); expect(h.client.generate).not.toHaveBeenCalled();
});
it.each(["AI_DESIGNER_GENERATION_DISABLED", "AI_DESIGNER_PRODUCT_CHANGED", "AI_DESIGNER_REVISION_TOO_LARGE"])("does not retry or claim admission for %s", async code => {
  const h = setup(); await flush(); h.client.generate.mockRejectedValue(Object.assign(Error("not admitted"), { code }));
  const run = send(h); await flush(); h.complete(); await vi.advanceTimersByTimeAsync(2000); await run; await vi.advanceTimersByTimeAsync(60000);
  expect(h.controller.snapshot().uncertain).toBe(false); expect(h.controller.snapshot().generationTaskId).toBeNull();
  expect(h.controller.snapshot().error).not.toBeNull(); expect(h.client.generate).toHaveBeenCalledTimes(1);
});
it("does not spend when restore fails or the price is missing", async () => {
  const h = setup(); await flush(); h.controller.setDraft("保留我的输入"); await h.controller.submit(undefined);
  expect(h.client.turn).not.toHaveBeenCalled(); h.controller.suspend(); h.client.latest.mockRejectedValue(Error("restore failed"));
  h.controller.activate(h.client); await flush(); await h.controller.submit("creative-v1");
  expect(h.client.create).not.toHaveBeenCalled(); expect(h.controller.snapshot().draft).toBe("保留我的输入");
});
it("preserves new typing while a submitted turn is awaiting admission", async () => {
  const h = setup(); await flush();
  const turn = h.client.turn.getMockImplementation()!;
  let release!: () => void;
  const held = new Promise<void>(resolve => { release = resolve; });
  h.client.turn.mockImplementation(async (...args) => { await held; return turn(...args); });
  const run = send(h, "一条龙刺绣"); await flush();
  expect(h.controller.snapshot()).toMatchObject({ draft: "", outgoingMessage: { content: "一条龙刺绣", delivery: "sending" } });
  h.controller.setDraft("再加金色"); release(); await flush();
  expect(h.controller.snapshot().outgoingMessage).toBeNull();
  expect(h.controller.snapshot().draft).toBe("再加金色");
  h.complete(); await vi.advanceTimersByTimeAsync(2000); await run;
  expect(h.client.generate).not.toHaveBeenCalled();
});
