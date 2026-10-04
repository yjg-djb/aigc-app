import type { AgentAppTransport } from "../ai/agentClient/types.ts";
import { array, boolean, choice, hash, integer, invalid, record, text, timestamp, uuid } from "../ai/agentClient/validation.ts";
import { decodeCommerceAddressList } from "./commerceDecoder.ts";
export type DesignerOrderInput = { idempotencyKey: string; addressId: string; note: string;
  lines: readonly { designVersionId: string; variantId: string | null; quantity: number; expectedQuoteVersion: string }[] };
export type DesignerIntent = { idempotencyKey: string; state: "prepared" | "expired" | "invalidated" | "resolved"; expiresAt: string;
  order: { orderId: string; orderNo: string; status: string; paymentStatus: string } | null };
export type DesignerRecent = { idempotencyKey: string; state: DesignerIntent["state"]; orderId: string | null; expiresAt: string; createdAt: string };
export type DesignerOrderReview = { idempotencyKey: string; reviewVersion: string; address: { recipient: string; phone: string; province: string; city: string; district: string; detail: string };
  lines: readonly { designVersionId: string; variantId: string | null; productName: string; variantName: string | null; quantity: number; unitPriceMinor: number; shippingFeeMinor: number; totalMinor: number }[];
  totalMinor: number; note: string; currency: "CNY"; amountUnit: "CNY_fen" };
function decodeReview(value: unknown, key: string): DesignerOrderReview {
  const raw = record(value, ["idempotencyKey", "reviewVersion", "address", "lines", "totalMinor", "note", "currency", "amountUnit"]);
  if (raw.idempotencyKey !== key || raw.currency !== "CNY" || raw.amountUnit !== "CNY_fen" || typeof raw.note !== "string" || raw.note.length > 500) return invalid();
  const a = record(raw.address, ["recipient", "phone", "province", "city", "district", "detail"]);
  const part = (value: unknown) => typeof value === "string" && value.length <= 1000 ? value : invalid();
  const address = { recipient: text(a.recipient, 1000), phone: text(a.phone, 1000), province: part(a.province), city: part(a.city), district: part(a.district), detail: text(a.detail, 1000) };
  const money = (value: unknown) => integer(value, 0, 999_999_999_999);
  const lines = array(raw.lines, 50).map(value => {
    const row = record(value, ["designVersionId", "variantId", "productName", "variantName", "quantity", "unitPriceMinor", "shippingFeeMinor", "totalMinor"]);
    const quantity = integer(row.quantity, 1, 99), unitPriceMinor = money(row.unitPriceMinor), shippingFeeMinor = money(row.shippingFeeMinor), totalMinor = money(row.totalMinor);
    if (unitPriceMinor * quantity + shippingFeeMinor !== totalMinor) return invalid();
    const variantId = row.variantId === null ? null : uuid(row.variantId), variantName = row.variantName === null ? null : text(row.variantName, 1000);
    if ((variantId === null) !== (variantName === null)) return invalid();
    return { designVersionId: uuid(row.designVersionId), variantId, variantName, productName: text(row.productName, 1000), quantity, unitPriceMinor, shippingFeeMinor, totalMinor };
  });
  if (!lines.length || new Set(lines.map(row => `${row.designVersionId}:${row.variantId}`)).size !== lines.length || lines.reduce((sum, row) => sum + row.totalMinor, 0) !== money(raw.totalMinor)) return invalid();
  return { idempotencyKey: key, reviewVersion: hash(raw.reviewVersion), address, lines, totalMinor: money(raw.totalMinor), note: raw.note, currency: "CNY", amountUnit: "CNY_fen" };
}
function decodeIntent(value: unknown, key: string): DesignerIntent | null {
  const body = record(value, ["intent"]); if (body.intent === null) return null;
  const raw = record(body.intent, ["idempotencyKey", "state", "expiresAt", "order"]);
  if (uuid(raw.idempotencyKey) !== key) return invalid();
  const state = choice(raw.state, ["prepared", "expired", "invalidated", "resolved"]);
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
        const state = choice(row.state, ["prepared", "expired", "invalidated", "resolved"]), orderId = row.orderId === null ? null : uuid(row.orderId);
        if ((state === "resolved") !== (orderId !== null)) return invalid();
        return { idempotencyKey: uuid(row.idempotencyKey), state, orderId, expiresAt: timestamp(row.expiresAt), createdAt: timestamp(row.createdAt) };
      });
      const hasMore = boolean(raw.hasMore), nextKey = raw.nextKey === null ? null : uuid(raw.nextKey);
      if (new Set(items.map(item => item.idempotencyKey)).size !== items.length || hasMore !== (nextKey !== null) || hasMore && nextKey !== items.at(-1)?.idempotencyKey) return invalid();
      return { items, hasMore, nextKey };
    },
    async inspect(key: string) { return decodeIntent(await request(`${root}/${uuid(key)}`), key); },
    async review(key: string) {
      const raw = record(await request(`${root}/${uuid(key)}/review`), ["intent", "review"]);
      const intent = decodeIntent({ intent: raw.intent }, key);
      if ((intent?.state === "prepared") !== (raw.review !== null)) return invalid();
      return { intent, review: raw.review === null ? null : decodeReview(raw.review, key) };
    },
    async prepare(input: DesignerOrderInput) {
      const key = uuid(input.idempotencyKey);
      const body = { idempotencyKey: key, addressId: uuid(input.addressId), note: input.note,
        lines: array(input.lines, 50).map(value => { const line = record(value, ["designVersionId", "variantId", "quantity", "expectedQuoteVersion"]);
          return { designVersionId: uuid(line.designVersionId), variantId: line.variantId === null ? null : uuid(line.variantId), quantity: integer(line.quantity, 1, 99), expectedQuoteVersion: hash(line.expectedQuoteVersion) }; }) };
      if (typeof body.note !== "string" || body.note.length > 500 || !body.lines.length) return invalid();
      const intent = decodeIntent(await request(root, body, key), key); return intent ?? invalid();
    },
    async commit(key: string, reviewVersion?: string) { const intent = decodeIntent(await request(`${root}/${uuid(key)}/commit`, reviewVersion === undefined ? {} : { reviewVersion: hash(reviewVersion) }, key), key); return intent ?? invalid(); },
    async invalidate(key: string) { const intent = decodeIntent(await request(`${root}/${uuid(key)}/invalidate`, {}, key), key); return intent ?? invalid(); },
  };
}
