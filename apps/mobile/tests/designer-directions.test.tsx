import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { DesignerClient, DesignerSession } from "../src/shared/ai/designerClient/types";
import { createDesignerSessionController } from "../src/features/create/designerSessionController";
import { offeredDirections } from "../src/features/create/designerDirections";
import { designerSession, designerTask, designerTemplate, designerUuid, readyDesign } from "./designer-fixtures";

// 2026-10-20 (approved UI item B): a vague request gets 2-3 directions; the server holds generation for the user's pick.
const controllers: ReturnType<typeof createDesignerSessionController>[] = [];
const flush = async () => { for (let i = 0; i < 30; i++) await Promise.resolve(); };
beforeEach(() => vi.useFakeTimers());
afterEach(() => { controllers.forEach(controller => controller.suspend()); controllers.length = 0; vi.useRealTimers(); });
const turnId = designerUuid(201), replyId = designerUuid(202);
const direction = (id: string, title: string) => ({ id, title, summary: "适合这个主题", keywords: ["对比", "利落", "克制", "现代", "多余"], palette: ["墨黑", "朱红"],
  designMoves: [`风格：${title}`], generationPrompt: `${title}的夹克` });
function offer(overrides: Partial<DesignerSession> = {}): DesignerSession {
  return designerSession({ version: 2, generationContinuationEnabled: true,
    generationIntent: { id: turnId, state: "needs_clarification", failureCode: null, taskId: null },
    design: { ...readyDesign(), concepts: [direction("direction-1", "极简线描"), direction("direction-2", "复古徽章")] },
    messages: [{ id: turnId, role: "user", content: "好看点", createdAt: new Date().toISOString() },
      { id: replyId, role: "assistant", content: "给你两个方向，选一个吧", createdAt: new Date().toISOString() }], ...overrides });
}

it("shows the offered directions only while the server holds generation for this turn's pick", () => {
  expect(offeredDirections(offer())).toEqual({ messageId: replyId, concepts: [
    { id: "direction-1", title: "极简线描", summary: "适合这个主题", keywords: ["对比", "利落", "克制", "现代"], palette: "墨黑、朱红" },
    { id: "direction-2", title: "复古徽章", summary: "适合这个主题", keywords: ["对比", "利落", "克制", "现代"], palette: "墨黑、朱红" }] });
  expect(offeredDirections(offer({ design: readyDesign() }))?.concepts).toHaveLength(1);  // One supported direction may still need a deliberate pick.
  expect(offeredDirections(offer({ design: readyDesign(), generationIntent: { id: turnId, state: "admitted", failureCode: null, taskId: turnId } }))).toBeNull();
  expect(offeredDirections(offer({ generationIntent: { id: turnId, state: "admitted", failureCode: null, taskId: turnId } }))).toBeNull();
  expect(offeredDirections(offer({ generationIntent: { id: designerUuid(9), state: "needs_clarification", failureCode: null, taskId: null } }))).toBeNull();
  expect(offeredDirections(offer({ messages: offer().messages.slice(0, 1) }))).toBeNull();
  expect(offeredDirections(null)).toBeNull();
});

it("generates exactly the picked direction, replays a repeated pick and never picks for the user", async () => {
  let session = offer();
  const client = {
    latest: vi.fn(async () => session), get: vi.fn(async () => session),
    create: vi.fn(async () => session), turn: vi.fn(async () => session),
    generate: vi.fn(async (_session, input) => {
      session = { ...session, latestGeneration: { id: input.idempotencyKey, sessionVersion: session.version } };
      return designerTask(input.idempotencyKey);
    }), generation: vi.fn(async (_session, id) => designerTask(id)),
  } satisfies DesignerClient;
  const controller = createDesignerSessionController("synthetic-session-account-A", designerTemplate, {}); controllers.push(controller);
  controller.activate(client); await flush();
  expect(client.generate).not.toHaveBeenCalled();  // Restoring an offer never spends.
  await controller.chooseConcept("creative-v1", "direction-2");
  expect(client.generate).toHaveBeenCalledOnce();
  const first = client.generate.mock.calls[0]![1];
  expect(first).toMatchObject({ expectedVersion: 2, expectedPriceVersion: "creative-v1", conceptId: "direction-2" });
  // The server keeps the dialogue intent in needs_clarification, and records the
  // explicit selection separately in latestGeneration. It must remain observable.
  expect(controller.snapshot().generationTaskId).toBe(first.idempotencyKey);
  await controller.refresh();
  expect(controller.snapshot().generationTaskId).toBe(first.idempotencyKey);
  controller.suspend(); controller.activate(client); await flush();
  expect(controller.snapshot().generationTaskId).toBe(first.idempotencyKey);
  expect(client.generate).toHaveBeenCalledOnce();
  expect(first.idempotencyKey).not.toBe(turnId);  // The held intent keeps its own id.
  await controller.chooseConcept("creative-v1", "direction-2");
  expect(client.generate.mock.calls[1]![1].idempotencyKey).toBe(first.idempotencyKey);  // Same pick, same key: replays.
  await controller.chooseConcept("creative-v1", "direction-9");
  expect(client.generate).toHaveBeenCalledTimes(2);  // Not offered: ignored.
  session = offer({ generationIntent: { id: turnId, state: "admitted", failureCode: null, taskId: turnId } });
  await controller.refresh(); await controller.chooseConcept("creative-v1", "direction-1");
  expect(client.generate).toHaveBeenCalledTimes(2);  // Already admitted by the server: nothing to pick.
});

it("keeps a single supported direction selectable without generating automatically", async () => {
  let session = offer({ design: readyDesign() });
  const client = {
    latest: vi.fn(async () => session), get: vi.fn(async () => session),
    create: vi.fn(async () => session), turn: vi.fn(async () => session),
    generate: vi.fn(async (_session, input) => {
      session = { ...session, latestGeneration: { id: input.idempotencyKey, sessionVersion: session.version } };
      return designerTask(input.idempotencyKey);
    }), generation: vi.fn(async (_session, id) => designerTask(id)),
  } satisfies DesignerClient;
  const controller = createDesignerSessionController("synthetic-session-account-A", designerTemplate, {}); controllers.push(controller);
  controller.activate(client); await flush();
  expect(offeredDirections(controller.snapshot().session)?.concepts).toHaveLength(1);
  expect(client.generate).not.toHaveBeenCalled();
  await controller.chooseConcept("creative-v1", readyDesign().concepts[0]!.id);
  expect(client.generate).toHaveBeenCalledOnce();
  expect(controller.snapshot().generationTaskId).toBe(client.generate.mock.calls[0]![1].idempotencyKey);
});

// User, 2026-11-10: the canvas shows progress only once a generation is sent, never while the designer only thinks.
it("marks a generation as starting only while the picked direction is being sent", async () => {
  let session = offer(), release!: () => void;
  const client = {
    latest: vi.fn(async () => session), get: vi.fn(async () => session),
    create: vi.fn(async () => session), turn: vi.fn(async () => session),
    generate: vi.fn(async (_session, input) => {
      await new Promise<void>(resolve => { release = resolve; });
      session = { ...session, latestGeneration: { id: input.idempotencyKey, sessionVersion: session.version } };
      return designerTask(input.idempotencyKey);
    }), generation: vi.fn(async (_session, id) => designerTask(id)),
  } satisfies DesignerClient;
  const controller = createDesignerSessionController("synthetic-session-account-A", designerTemplate, {}); controllers.push(controller);
  controller.activate(client); await flush();
  expect(controller.snapshot().startingGeneration).toBe(false);  // Directions offered: thinking is over, nothing sent.
  const picked = controller.chooseConcept("creative-v1", "direction-2"); await flush();
  expect(controller.snapshot().startingGeneration).toBe(true);
  release(); await picked; await flush();
  expect(controller.snapshot().startingGeneration).toBe(false);
});


it.each(["same", "new-version", "hidden", "failed"] as const)("handles a pick during an observation (%s)", async outcome => {
  let session = offer(), finish!: (value: DesignerSession) => void, fail!: (cause: Error) => void;
  const client = {
    latest: vi.fn(async () => session), get: vi.fn(async () => session),
    create: vi.fn(async () => session), turn: vi.fn(async () => session),
    generate: vi.fn(async (_session, input) => {
      session = { ...session, latestGeneration: { id: input.idempotencyKey, sessionVersion: session.version } };
      return designerTask(input.idempotencyKey);
    }), generation: vi.fn(async (_session, id) => designerTask(id)),
  } satisfies DesignerClient;
  const controller = createDesignerSessionController("synthetic-session-account-A", designerTemplate, {}); controllers.push(controller);
  controller.activate(client); await flush();
  client.get.mockImplementationOnce(() => new Promise<DesignerSession>((resolve, reject) => { finish = resolve; fail = reject; }));
  const refreshing = controller.refresh(); await flush();
  const picked = controller.chooseConcept("creative-v1", "direction-2"); await flush();
  expect(client.generate).not.toHaveBeenCalled();
  if (outcome === "hidden") controller.suspend();
  if (outcome === "failed") fail(new Error("offline"));
  else finish(outcome === "new-version" ? offer({ version: 3 }) : session);
  await refreshing; await picked;
  if (outcome === "same") {
    expect(client.generate).toHaveBeenCalledOnce();
    expect(controller.snapshot().generationTaskId).toBe(client.generate.mock.calls[0]![1].idempotencyKey);
  } else expect(client.generate).not.toHaveBeenCalled();
});

it.each(["pending", "rejected", "needs_clarification"] as const)("does not show a previous version's task for a %s intent", async intentState => {
  const session = offer({ latestGeneration: { id: designerUuid(888), sessionVersion: 1 },
    generationIntent: { id: turnId, state: intentState, taskId: null, failureCode: intentState === "rejected" ? "AI_AGENT_INPUT_REVIEW_REQUIRED" : null } });
  const client = {
    latest: vi.fn(async () => session), get: vi.fn(async () => session),
    create: vi.fn(async () => session), turn: vi.fn(async () => session),
    generate: vi.fn(async (_session, input) => designerTask(input.idempotencyKey)),
    generation: vi.fn(async (_session, id) => designerTask(id)),
  } satisfies DesignerClient;
  const controller = createDesignerSessionController("synthetic-session-account-A", designerTemplate, {}); controllers.push(controller);
  controller.activate(client); await flush();
  expect(controller.snapshot().generationTaskId).toBeNull();
  expect(client.generate).not.toHaveBeenCalled();
});
