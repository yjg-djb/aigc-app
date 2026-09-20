import type { AgentAppTransport } from "../ai/agentClient/types.ts";
import { array, boolean, choice, hash, integer, invalid, record, text, timestamp, uuid } from "../ai/agentClient/validation.ts";
import { decodeCommerceAddressList } from "./commerceDecoder.ts";
export type DesignerOrderInput = { idempotencyKey: string; addressId: string; note: string;
  lines: readonly { designVersionId: string; variantId: string | null; quantity: number; expectedQuoteVersion: string }[] };
export type DesignerIntent = { idempotencyKey: string; state: "prepared" | "expired" | "resolved"; expiresAt: string;
  order: { orderId: string; orderNo: string; status: string; paymentStatus: string } | null };
export type DesignerRecent = { idempotencyKey: string; state: DesignerIntent["state"]; orderId: string | null; expiresAt: string; createdAt: string };
function decodeIntent(value: unknown, key: string): DesignerIntent | null {
  const body = record(value, ["intent"]); if (body.intent === null) return null;
  const raw = record(body.intent, ["idempotencyKey", "state", "expiresAt", "order"]);
  if (uuid(raw.idempotencyKey) !== key) return invalid();
  const state = choice(raw.state, ["prepared", "expired", "resolved"]);
  let order: DesignerIntent["order"] = null;
  if (raw.order !== null) {
    const row = record(raw.order, ["orderId", "orderNo", "status", "paymentStatus"]);
    order = { orderId: uuid(row.orderId), orderNo: text(row.orderNo, 100),
      status: choice(row.status, ["pending_payment", "paid", "processing", "shipped", "completed", "cancelled", "refunded"]),
      paymentStatus: choice(row.paymentStatus, ["unpaid", "paid", "refunding", "refunded", "failed"]) };
  }
  if ((state === "resolved") !== (order !== null)) return invalid();
  return { idempotencyKey: key, state, expiresAt: timestamp(raw.expiresAt), order };
}
export function createDesignerOrderClient(transport: AgentAppTransport, fence: () => void) {
  const root = "/api/ai/designer/order-intents";
  async function request(path: string, body?: unknown, key?: string) {
    fence();
    try {
      const reply = await transport.requestWithMetadata<unknown>(path, { auth: "required", method: body === undefined ? "GET" : "POST",
        replayPolicy: body === undefined ? "safe-read" : "never", assertSessionBinding: fence,
        ...(body === undefined ? {} : { body, idempotencyKey: uuid(key) }) });
      fence(); if (reply.status !== 200) return invalid(); return reply.data;
    } catch (error) { fence(); throw error; }
  }
  return {
    async addresses() { return decodeCommerceAddressList(await request("/api/addresses")); },
    async recent(cursor?: string) {
      const raw = record(await request(root + (cursor ? `?beforeKey=${uuid(cursor)}` : "")), ["items", "hasMore", "nextKey"]);
      const items = array(raw.items, 20).map(value => {
        const row = record(value, ["idempotencyKey", "state", "expiresAt", "createdAt", "orderId"]);
        const state = choice(row.state, ["prepared", "expired", "resolved"]), orderId = row.orderId === null ? null : uuid(row.orderId);
        if ((state === "resolved") !== (orderId !== null)) return invalid();
        return { idempotencyKey: uuid(row.idempotencyKey), state, orderId, expiresAt: timestamp(row.expiresAt), createdAt: timestamp(row.createdAt) };
      });
      const hasMore = boolean(raw.hasMore), nextKey = raw.nextKey === null ? null : uuid(raw.nextKey);
      if (new Set(items.map(item => item.idempotencyKey)).size !== items.length || hasMore !== (nextKey !== null) || hasMore && nextKey !== items.at(-1)?.idempotencyKey) return invalid();
      return { items, hasMore, nextKey };
    },
    async inspect(key: string) { return decodeIntent(await request(`${root}/${uuid(key)}`), key); },
    async prepare(input: DesignerOrderInput) {
      const key = uuid(input.idempotencyKey);
      const body = { idempotencyKey: key, addressId: uuid(input.addressId), note: input.note,
        lines: array(input.lines, 50).map(value => { const line = record(value, ["designVersionId", "variantId", "quantity", "expectedQuoteVersion"]);
          return { designVersionId: uuid(line.designVersionId), variantId: line.variantId === null ? null : uuid(line.variantId), quantity: integer(line.quantity, 1, 99), expectedQuoteVersion: hash(line.expectedQuoteVersion) }; }) };
      if (typeof body.note !== "string" || body.note.length > 500 || !body.lines.length) return invalid();
      const intent = decodeIntent(await request(root, body, key), key); return intent ?? invalid();
    },
    async commit(key: string) { const intent = decodeIntent(await request(`${root}/${uuid(key)}/commit`, {}, key), key); return intent ?? invalid(); },
  };
}
