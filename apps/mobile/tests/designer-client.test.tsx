import { expect, it, vi } from "vitest";
import { createDesignerClient } from "../src/shared/ai/designerClient/index";
import { designerSession, designerTask, designerTemplate, designerUuid, readyDesign } from "./designer-fixtures";

it("uses required auth, non-replaying commands and the stable generation UUID/project/price", async () => {
  const session = designerSession({ design: readyDesign() }), id = designerUuid(30);
  const requestWithMetadata = vi.fn().mockResolvedValueOnce({ status: 201, data: { item: session, replayed: false } })
    .mockResolvedValueOnce({ status: 202, data: { item: session, replayed: false } })
    .mockResolvedValueOnce({ status: 202, data: { item: designerTask(id), replayed: false } });
  const fence = vi.fn(), client = createDesignerClient({ requestWithMetadata }, fence);
  await client.create(designerTemplate, {}, designerUuid(10));
  await client.turn(session, { idempotencyKey: designerUuid(20), expectedVersion: 1, message: "灰色", attributes: { tone: "灰色" } });
  expect((await client.generate(session, { idempotencyKey: id, expectedVersion: 1, expectedPriceVersion: "creative-v1" })).id).toBe(id);
  for (const [, options] of requestWithMetadata.mock.calls) expect(options).toMatchObject({ method: "POST", auth: "required", replayPolicy: "never", assertSessionBinding: fence });
  expect(requestWithMetadata.mock.calls[0]![1].body).toEqual({ idempotencyKey: designerUuid(10), template: designerTemplate, attributes: {} });
  expect(requestWithMetadata.mock.calls[2]![1].body).not.toHaveProperty("userId");
});

it("decodes actual assistant message identifiers and rejects demo responses, crossed templates, invalid source and task binding", async () => {
  const id = designerUuid(20), session = designerSession({ design: readyDesign(), messages: [
    { id, role: "user", content: "灰色", createdAt: new Date().toISOString() },
    { id: `${id}:assistant`, role: "assistant", content: "已理解", createdAt: new Date().toISOString() },
  ] });
  const requestWithMetadata = vi.fn().mockResolvedValue({ status: 200, data: session });
  const client = createDesignerClient({ requestWithMetadata }, () => {});
  expect((await client.get(session.id, designerTemplate)).messages).toHaveLength(2);
  for (const invalid of [
    { ...session, design: { ...session.design, mode: "demo" } },
    { ...session, template: { ...session.template, id: "other" } },
    { ...session, template: { ...session.template, storeId: designerUuid(500) } },
    { ...session, projectId: designerUuid(600) },
  ]) {
    requestWithMetadata.mockResolvedValue({ status: 200, data: invalid });
    await expect(client.get(session.id, designerTemplate)).rejects.toThrow();
  }
  requestWithMetadata.mockResolvedValue({ status: 202, data: { item: designerTask(designerUuid(300)), replayed: false } });
  await expect(client.generate(session, { idempotencyKey: designerUuid(301), expectedVersion: 1, expectedPriceVersion: "creative-v1" })).rejects.toThrow();
});

it("fences late account receipts and uses only GET for restoration", async () => {
  let release!: (value: unknown) => void;
  const requestWithMetadata = vi.fn().mockImplementation(() => new Promise(resolve => { release = resolve; }));
  let active = true;
  const client = createDesignerClient({ requestWithMetadata }, () => { if (!active) throw Error("account changed"); });
  const pending = client.latest(designerTemplate); active = false;
  release({ status: 200, data: { item: designerSession() } });
  await expect(pending).rejects.toThrow("account changed");
  expect(requestWithMetadata).toHaveBeenCalledWith(expect.stringContaining("latest?templateId=lava"), expect.objectContaining({ method: "GET", auth: "required", replayPolicy: "safe-read" }));
});

it("preserves explicit empty attribute deletion markers in the request and restored response", async () => {
  const session = designerSession({ attributes: { engraving: "旧刻字", tone: "灰色" } });
  const cleared = { ...session, attributes: { engraving: "", tone: "灰色" } };
  const requestWithMetadata = vi.fn().mockResolvedValueOnce({ status: 202, data: { item: cleared, replayed: false } })
    .mockResolvedValueOnce({ status: 200, data: { item: cleared } });
  const client = createDesignerClient({ requestWithMetadata }, () => {});
  const reply = await client.turn(session, { idempotencyKey: designerUuid(21), expectedVersion: 1, message: "删除刻字", attributes: cleared.attributes });
  expect(requestWithMetadata.mock.calls[0]![1].body.attributes).toEqual({ engraving: "", tone: "灰色" });
  expect(reply.attributes).toEqual(cleared.attributes);
  expect((await client.latest(designerTemplate))?.attributes).toEqual(cleared.attributes);
});
