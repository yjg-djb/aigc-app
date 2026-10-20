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

it("round-trips store customization choices chosen in the creation panel", async () => {
  // Keys are "定制·" + the store's option label (productAttributes.CUSTOM_ATTRIBUTE_PREFIX).
  const attributes = { tone: "云白", "定制·图案位置": "左胸", "定制·工艺": "电脑刺绣" };
  const session = designerSession({ attributes: { tone: "云白" } }), updated = { ...session, attributes };
  const requestWithMetadata = vi.fn().mockResolvedValueOnce({ status: 202, data: { item: updated, replayed: false } });
  const client = createDesignerClient({ requestWithMetadata }, () => {});
  const reply = await client.turn(session, { idempotencyKey: designerUuid(22), expectedVersion: 1, message: "印在左胸", attributes });
  expect(requestWithMetadata.mock.calls[0]![1].body.attributes).toEqual(attributes);
  expect(reply.attributes).toEqual(attributes);
  await expect((async () => client.turn(session, { idempotencyKey: designerUuid(23), expectedVersion: 1, message: "x",
    attributes: { "定制·": "空标签" } }))()).rejects.toThrow();  // An empty option label is never a key.
});

it("sends a continuation only with explicit capability and binds its task to the admitted turn", async () => {
  const id = designerUuid(20), session = designerSession({ generationContinuationEnabled: true, generationIntent: null });
  const pending = { ...session, messages: [{ id, role: "user" as const, content: "加一条蓝线", createdAt: new Date().toISOString() }],
    generationIntent: { id, state: "pending", taskId: null, failureCode: null } };
  const requestWithMetadata = vi.fn().mockResolvedValue({ status: 202, data: { item: pending, replayed: false } });
  const client = createDesignerClient({ requestWithMetadata }, () => {});
  const input = { idempotencyKey: id, expectedVersion: 1, message: "加一条蓝线", attributes: {}, generation: { expectedPriceVersion: "creative-v1" } };
  expect((await client.turn(session, input)).generationIntent?.id).toBe(id);
  expect(requestWithMetadata.mock.calls[0]![1]).toMatchObject({ replayPolicy: "never", body: { generation: { expectedPriceVersion: "creative-v1", directions: true } } });
  expect(() => client.turn(designerSession(), input)).toThrow();
  for (const generationIntent of [
    { id, state: "admitted", taskId: designerUuid(21), failureCode: null },
    { id, state: "rejected", taskId: null, failureCode: null },
    { id: designerUuid(21), state: "pending", taskId: null, failureCode: null },
  ]) {
    requestWithMetadata.mockResolvedValue({ status: 200, data: { ...pending, generationIntent } });
    await expect(client.get(session.id, designerTemplate)).rejects.toThrow();
  }
});
