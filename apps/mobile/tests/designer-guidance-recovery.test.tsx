import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { createDesignerSessionController } from "../src/features/create/designerSessionController.ts";
import type { DesignerClient, DesignerSession } from "../src/shared/ai/designerClient/types.ts";
import { designerSessionCopy as copy } from "../src/shared/messages/designerSession.zh-CN.ts";
import { offeredDirections } from "../src/features/create/designerDirections.ts";
import { designerSession, designerTask, designerTemplate, designerUuid, readyDesign } from "./designer-fixtures.ts";

const controllers: ReturnType<typeof createDesignerSessionController>[] = [];
const flush = async () => { for (let i = 0; i < 60; i++) await Promise.resolve(); };
beforeEach(() => vi.useFakeTimers());
afterEach(() => { controllers.forEach(controller => controller.suspend()); controllers.length = 0; vi.useRealTimers(); });
const turnId = designerUuid(701);
const advice = "这款戒指暂时没有实测外侧刻字区域，可以改为内侧刻字，或换一件支持外侧刻字的商品。";
const guidanceError = (status: number | undefined = 409) => Object.assign(Error("bounded guidance"), { code: "AI_DESIGNER_GUIDANCE_REQUIRED", status });
function offer(): DesignerSession {
  const design = readyDesign();
  return designerSession({ version: 2, generationContinuationEnabled: true,
    generationIntent: { id: turnId, state: "needs_clarification", failureCode: null, taskId: null },
    latestGeneration: { id: designerUuid(702), sessionVersion: 1 },
    messages: [{ id: turnId, role: "user", content: "戒指刻字", createdAt: new Date().toISOString() },
      { id: `${turnId}:assistant`, role: "assistant", content: "选择一个方向", createdAt: new Date().toISOString() }],
    design: { ...design, concepts: [design.concepts[0]!, { ...design.concepts[0]!, id: "outer" }] } });
}
function clarify(previous: DesignerSession): DesignerSession {
  const design = readyDesign();
  return { ...previous, version: previous.version + 1, status: "idle",
    design: { ...design, status: "needs_clarification", reply: advice, nextQuestion: "改为内侧刻字吗？",
      missingFields: ["supported_position"], concepts: [], generationPrompt: "" },
    messages: [...previous.messages, { id: `${designerUuid(703)}:assistant`, role: "assistant", content: advice, createdAt: new Date().toISOString() }] };
}
function setup() {
  let session = offer();
  const client = {
    latest: vi.fn(async () => session), get: vi.fn(async () => session),
    create: vi.fn(async () => session), turn: vi.fn(async () => session),
    generate: vi.fn(async (submitted, input) => {
      expect(submitted.id).toBe(session.id); expect(input.expectedVersion).toBe(session.version);
      session = clarify(session); throw guidanceError();
    }),
    generation: vi.fn(async (_session, id) => designerTask(id)),
  } satisfies DesignerClient;
  const controller = createDesignerSessionController("synthetic-guidance-account-A", designerTemplate, {});
  controllers.push(controller); controller.activate(client);
  return { controller, client, getSession: () => session, setSession: (next: DesignerSession) => { session = next; } };
}

it("reads persisted AI guidance after a rejected direction and allows another dialogue turn without a phantom task", async () => {
  const h = setup(); await flush();
  h.controller.setDraft("保留我正在输入的内容");
  await h.controller.chooseConcept("creative-v1", "outer");
  expect(h.controller.snapshot()).toMatchObject({ uncertain: false, busy: false, startingGeneration: false, generationTaskId: null,
    error: null, draft: "保留我正在输入的内容", session: { version: 3, design: { status: "needs_clarification" } } });
  expect(h.controller.snapshot().session?.messages.at(-1)?.content).toBe(advice);
  expect(offeredDirections(h.controller.snapshot().session)).toBeNull();
  expect(h.client.get).toHaveBeenCalledOnce(); expect(h.client.generation).not.toHaveBeenCalled();
  await vi.advanceTimersByTimeAsync(120000); expect(h.client.generate).toHaveBeenCalledOnce();
  h.client.turn.mockImplementation(async (_session, input) => {
    const current = h.getSession();
    const next = { ...current, status: "queued" as const, design: null,
      messages: [...current.messages, { id: input.idempotencyKey, role: "user" as const, content: input.message, createdAt: new Date().toISOString() }],
      generationIntent: { id: input.idempotencyKey, state: "pending" as const, failureCode: null, taskId: null } };
    h.setSession(next); return next;
  });
  await h.controller.submit("creative-v1", "那就改为内侧");
  expect(h.client.turn).toHaveBeenCalledOnce(); expect(h.client.generate).toHaveBeenCalledOnce();
});

it("keeps an actionable read failure without replaying a generation when the guidance GET fails", async () => {
  const h = setup(); await flush(); h.client.get.mockRejectedValueOnce(Error("offline"));
  await h.controller.chooseConcept("creative-v1", "outer");
  expect(h.controller.snapshot()).toMatchObject({ uncertain: false, busy: false, generationTaskId: null, error: copy.guidanceReadFailed });
  await h.controller.refresh();
  expect(h.controller.snapshot().session?.messages.at(-1)?.content).toBe(advice);
  expect(h.controller.snapshot().error).toBeNull();
  expect(h.client.generate).toHaveBeenCalledOnce(); expect(h.client.generation).not.toHaveBeenCalled();
});

it("releases a full guidance-history rejection without blocking continued dialogue or looking for a nonexistent task", async () => {
  const h = setup(); await flush();
  h.client.generate.mockRejectedValueOnce(Object.assign(Error("history full"), { code: "AI_DESIGNER_GUIDANCE_HISTORY_FULL", status: 409 }));
  await h.controller.chooseConcept("creative-v1", "outer");
  expect(h.controller.snapshot()).toMatchObject({ uncertain: false, busy: false, generationTaskId: null, error: copy.guidanceHistoryFull });
  await h.controller.submit("creative-v1", "继续讨论可行方案");
  expect(h.client.turn).toHaveBeenCalledOnce(); expect(h.client.generation).not.toHaveBeenCalled();
  expect(h.client.generate).toHaveBeenCalledOnce();
});

it.each([undefined, 500])("does not infer non-admission from the guidance code with status %s", async status => {
  const h = setup(); await flush(); h.client.generate.mockRejectedValueOnce(Object.assign(guidanceError(), { status }));
  await h.controller.chooseConcept("creative-v1", "outer");
  expect(h.controller.snapshot().uncertain).toBe(true);
  expect(h.controller.snapshot().generationTaskId).not.toBeNull();
  expect(h.client.get).not.toHaveBeenCalled();
});

it.each([false, true])("retains an exact guidance receipt arriving after blur, already returned=%s", async returned => {
  const h = setup(); await flush(); let reject!: (error: Error) => void;
  h.client.generate.mockImplementationOnce(() => new Promise<never>((_resolve, fail) => { reject = fail; }));
  const run = h.controller.chooseConcept("creative-v1", "outer"); await flush(); h.controller.suspend();
  if (returned) {
    h.client.generation.mockRejectedValueOnce(Error("no task admitted"));
    h.controller.activate(h.client); await flush();
  }
  h.setSession(clarify(h.getSession())); reject(guidanceError()); await run; await flush();
  if (!returned) { h.controller.activate(h.client); await flush(); }
  expect(h.controller.snapshot()).toMatchObject({ uncertain: false, startingGeneration: false, generationTaskId: null, error: null });
  expect(h.controller.snapshot().session?.messages.at(-1)?.content).toBe(advice);
  expect(h.client.generate).toHaveBeenCalledOnce();
});

it.each([null, { id: designerUuid(704), sessionVersion: 1 }])("uses legacy continuation guidance without reviving previous generation %s", async latestGeneration => {
  const h = setup(); h.setSession(designerSession({ generationContinuationEnabled: false, latestGeneration })); await flush();
  h.client.turn.mockImplementation(async (_session, input) => {
    const next = { ...h.getSession(), version: 2, status: "idle" as const, design: readyDesign(),
      messages: [{ id: input.idempotencyKey, role: "user" as const, content: input.message, createdAt: new Date().toISOString() }] };
    h.setSession(next); return next;
  });
  await h.controller.refresh(); await h.controller.submit("creative-v1", "外侧刻字");
  expect(h.client.generate).toHaveBeenCalledOnce();
  expect(h.controller.snapshot()).toMatchObject({ uncertain: false, generationTaskId: null, error: null });
  expect(h.controller.snapshot().session?.messages.at(-1)?.content).toBe(advice);
});

it("waits for late persisted guidance on a returned page before sending a new versioned turn", async () => {
  const h = setup(); await flush(); let reject!: (error: Error) => void;
  h.client.generate.mockImplementationOnce(() => new Promise<never>((_resolve, fail) => { reject = fail; }));
  const selection = h.controller.chooseConcept("creative-v1", "outer"); await flush(); h.controller.suspend();
  h.client.generation.mockRejectedValueOnce(Error("task not admitted"));
  h.controller.activate(h.client); await flush();
  let release!: (session: DesignerSession) => void;
  h.client.get.mockImplementationOnce(() => new Promise<DesignerSession>(resolve => { release = resolve; }));
  h.setSession(clarify(h.getSession())); reject(guidanceError()); await flush();
  h.controller.setDraft("那就改为内侧");
  await h.controller.submit("creative-v1");
  expect(h.client.turn).not.toHaveBeenCalled(); expect(h.controller.snapshot().loading).toBe(true);
  release(h.getSession()); await selection; await flush();
  expect(h.controller.snapshot()).toMatchObject({ loading: false, busy: false, uncertain: false, draft: "那就改为内侧" });
  await h.controller.submit("creative-v1");
  expect(h.client.turn).toHaveBeenCalledOnce(); expect(h.client.turn.mock.calls[0]?.[1].expectedVersion).toBe(3);
});
