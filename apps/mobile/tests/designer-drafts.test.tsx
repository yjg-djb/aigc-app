import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { createDesignerDraftWorkspace } from "../src/features/create/designerDraftWorkspace";
import type { DesignerClient, DesignerSession } from "../src/shared/ai/designerClient/types";
import type { DesignerDraft, DesignerWorkspaceClient } from "../src/shared/ai/designerWorkspaceClient";
import { designerSession, designerTemplate } from "./designer-fixtures";
const workspaces: ReturnType<typeof createDesignerDraftWorkspace>[] = [];
beforeEach(() => vi.useFakeTimers());
afterEach(async () => { for (const w of workspaces) { await w.flush(); w.controller.suspend(); } workspaces.length = 0; vi.useRealTimers(); });
const settle = async () => { for (let n = 0; n < 30; n++) await Promise.resolve(); };
function setup() {
  const sessions = new Map<string, DesignerSession>(), drafts = new Map<string, DesignerDraft>();
  const client = {
    latest: vi.fn(async () => designerSession()), get: vi.fn(async id => sessions.get(id)!),
    create: vi.fn(async (template, attributes, id) => { const row = designerSession({ id, projectId: id, template: { ...template, productId: null, storeId: null, storeName: null }, attributes }); sessions.set(id, row); return row; }),
    turn: vi.fn(), generate: vi.fn(), generation: vi.fn(),
  } satisfies DesignerClient;
  const storage = {
    readDraft: vi.fn(async id => drafts.get(id) ?? null),
    saveDraft: vi.fn(async (id, input) => { const row = { sessionId: id, text: input.text, attributes: input.attributes, revision: input.expectedRevision + 1, pendingTurnId: input.pendingTurnId ?? null, updatedAt: new Date().toISOString() }; drafts.set(id, row); return row; }),
    credits: vi.fn(), drafts: vi.fn(), templates: vi.fn(),
  } satisfies DesignerWorkspaceClient;
  const create = (id?: string) => { const w = createDesignerDraftWorkspace("synthetic-account-0001", designerTemplate, client, storage, id); workspaces.push(w); return w; };
  return { create, client, storage, drafts };
}
it("starts clean for the same template, persists separate entries on blur, and restores only the selected draft", async () => {
  const h = setup(), first = h.create(); first.controller.activate(h.client); await settle();
  expect(h.client.latest).not.toHaveBeenCalled(); expect(first.controller.snapshot().session).toBeNull();
  first.controller.setDraft("只将金色改成银色"); first.controller.setAttributes({ tone: "银色" }); first.controller.suspend();
  expect(await first.flush()).toBe(true);
  const second = h.create(); second.controller.activate(h.client); await settle();
  expect(second.id).not.toBe(first.id); expect(second.controller.snapshot().draft).toBe("");
  second.controller.setDraft("改成玫瑰金"); await second.flush(); expect(h.drafts.size).toBe(2);
  const resumed = h.create(first.id); await resumed.initialize(); resumed.controller.activate(h.client); await settle();
  expect(resumed.controller.snapshot()).toMatchObject({ draft: "只将金色改成银色", attributes: { tone: "银色" }, session: { id: first.id } });
  expect(h.client.turn).not.toHaveBeenCalled(); expect(h.client.generate).not.toHaveBeenCalled();
});
it("serializes a newer input behind an in-flight save and never overwrites it with an old receipt", async () => {
  const h = setup(), w = h.create(); let finish!: (row: DesignerDraft) => void;
  h.storage.saveDraft.mockImplementationOnce(() => new Promise(resolve => { finish = resolve; }));
  w.controller.setDraft("第一版"); const saving = w.flush(); await settle();
  w.controller.setDraft("第二版"); finish({ sessionId: w.id, text: "第一版", attributes: {}, revision: 1, pendingTurnId: null, updatedAt: new Date().toISOString() });
  expect(await saving).toBe(true); expect(h.storage.saveDraft).toHaveBeenCalledTimes(2);
  expect(h.storage.saveDraft.mock.calls[1]?.[1]).toMatchObject({ text: "第二版", expectedRevision: 1 });
  expect(w.controller.snapshot().draft).toBe("第二版");
});
it("replays the same failed save key before advancing to a changed input", async () => {
  const h = setup(), w = h.create(); h.storage.saveDraft.mockRejectedValueOnce(Error("lost acknowledgement"));
  w.controller.setDraft("保留这段话"); expect(await w.flush()).toBe(false); expect(w.snapshot().error).toContain("尚未保存");
  const failed = h.storage.saveDraft.mock.calls[0]; w.controller.setDraft("继续修改"); expect(await w.flush()).toBe(true);
  expect(h.storage.saveDraft.mock.calls[1]).toEqual(failed); expect(h.storage.saveDraft.mock.calls[2]?.[1]).toMatchObject({ text: "继续修改", expectedRevision: 1 });
});
it("retains the creation key after a lost create response and does not start paid work", async () => {
  const h = setup(), w = h.create(); h.client.create.mockRejectedValueOnce(Error("lost create receipt"));
  w.controller.setDraft("银色"); expect(await w.flush()).toBe(false); w.controller.setAttributes({ tone: "银" });
  expect(await w.flush()).toBe(true); expect(h.client.create.mock.calls[1]).toEqual(h.client.create.mock.calls[0]);
  expect(h.client.create.mock.calls[0]?.[1]).toEqual({}); expect(h.client.generate).not.toHaveBeenCalled();
});
it("reports multi-device conflict without overwriting the remote revision or discarding local input", async () => {
  const h = setup(), w = h.create(); h.storage.saveDraft.mockRejectedValue(Object.assign(Error("conflict"), { code: "AI_DESIGNER_DRAFT_CONFLICT" }));
  w.controller.setDraft("本机修改"); expect(await w.flush()).toBe(false);
  expect(w.snapshot().error).toContain("其他设备"); expect(w.controller.snapshot().draft).toBe("本机修改");
  expect(h.drafts.size).toBe(0);
});

it("does not submit from a restored draft whose original send is still uncertain", async () => {
  const h = setup(), id = "80000000-0000-4000-8000-000000000765";
  h.storage.readDraft.mockResolvedValueOnce({ sessionId: id, text: "尚待确认", attributes: {}, revision: 1, updatedAt: new Date().toISOString(), pendingTurnId: "80000000-0000-4000-8000-000000000766" });
  const w = h.create(id); await expect(w.initialize()).rejects.toThrow("DRAFT_TURN_UNCONFIRMED");
  expect(w.controller.snapshot().draft).toBe("尚待确认");
  expect(w.snapshot().error).toContain("发送结果待确认"); expect(w.initialized()).toBe(false);
  await w.controller.submit("creative-v1"); expect(h.client.turn).not.toHaveBeenCalled(); expect(h.client.generate).not.toHaveBeenCalled();
});
