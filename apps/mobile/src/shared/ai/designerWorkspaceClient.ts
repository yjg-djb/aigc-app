import { normalizePublicAssetUrl } from "../api/publicAssetUrl.ts";
import type { MobileApiClient } from "../../platform/network/apiClient.ts";
import { array, integer, invalid, nullable, record, text, timestamp, uuid } from "./agentClient/validation.ts";
import { decodeDesignerAttributes } from "./designerClient/decoder.ts";
import type { DesignerAttributes, DesignerTemplate } from "./designerClient/types.ts";

export interface DesignerDraft { sessionId: string; text: string; attributes: DesignerAttributes; revision: number; updatedAt: string; pendingTurnId: string | null }
export interface DesignerDraftItem { sessionId: string; template: DesignerTemplate; storeName: string | null; coverUrl: string | null; summary: string; updatedAt: string }
export type TemplateMode = "recommended" | "following" | "saved";
const optionalText = (value: unknown, max: number) => value === "" ? "" : text(value, max);
const root = "/api/ai/designer/sessions";
function draft(value: unknown, id: string): DesignerDraft {
  const raw = record(value, ["sessionId", "text", "attributes", "revision", "updatedAt", "pendingTurnId"]);
  if (uuid(raw.sessionId) !== id) return invalid("AI_DESIGNER_SESSION_MISMATCH");
  return { sessionId: id, text: optionalText(raw.text, 240), attributes: decodeDesignerAttributes(raw.attributes), revision: integer(raw.revision, 1), updatedAt: timestamp(raw.updatedAt), pendingTurnId: nullable(raw.pendingTurnId, uuid) };
}
export function createDesignerWorkspaceClient(transport: Pick<MobileApiClient, "requestWithMetadata">, publicAssetOrigin: string | null = null) {
  async function request(path: string, body?: { idempotencyKey: string; expectedRevision: number; text: string; attributes: DesignerAttributes; pendingTurnId?: string | null }, publicRead = false) {
    const result = await transport.requestWithMetadata<unknown>(`${root}/${path}`, { method: body ? "POST" : "GET", auth: publicRead ? "none" : "required",
      replayPolicy: body ? "never" : "safe-read", ...(body ? { body, idempotencyKey: body.idempotencyKey } : {}) });
    if (result.status !== 200) return invalid("AI_DESIGNER_RESPONSE_INVALID");
    return result.data;
  }
  return {
    async credits() { return nullable(record(await request("credits"), ["availableCredits"]).availableCredits, value => integer(value, 0)); },
    async readDraft(id: string) { return nullable(record(await request(`${uuid(id)}/draft`), ["item"]).item, value => draft(value, id)); },
    async saveDraft(id: string, body: { idempotencyKey: string; expectedRevision: number; text: string; attributes: DesignerAttributes; pendingTurnId?: string | null }) {
      return draft(record(await request(`${uuid(id)}/draft`, body), ["item"]).item, id);
    },
    async drafts(after?: string) {
      const raw = record(await request(`drafts${after ? `?after=${encodeURIComponent(after)}` : ""}`), ["items", "nextCursor"]);
      return { items: array(raw.items, 20).map((value): DesignerDraftItem => {
        const row = record(value, ["sessionId", "template", "summary", "updatedAt", "coverUrl"]), t = record(row.template, ["id", "title", "productType", "productId", "storeId", "storeName"]);
        const productId = nullable(t.productId, uuid); nullable(t.storeId, uuid);
        return { sessionId: uuid(row.sessionId), template: { id: text(t.id, 200), title: text(t.title, 160), productType: text(t.productType, 120), ...(productId ? { productId } : {}) },
          storeName: nullable(t.storeName, value => text(value, 200)), coverUrl: normalizePublicAssetUrl(nullable(row.coverUrl, value => text(value, 2048)), publicAssetOrigin), summary: optionalText(row.summary, 240), updatedAt: timestamp(row.updatedAt) };
      }), nextCursor: nullable(raw.nextCursor, value => text(value, 256)) };
    },
    async templates(mode: TemplateMode, query: string, after?: string) {
      const params = new URLSearchParams({ mode, q: query }); if (after) params.set("after", after);
      const raw = record(await request(`templates?${params}`, undefined, mode === "recommended"), ["items", "nextCursor"]);
      return { items: array(raw.items, 20).map(value => {
        const row = record(value, ["id", "title", "productType", "storeName", "coverUrl"]);
        return { id: uuid(row.id), title: text(row.title, 160), productType: text(row.productType, 120), storeName: text(row.storeName, 200), coverUrl: text(row.coverUrl, 2048) };
      }), nextCursor: nullable(raw.nextCursor, value => text(value, 256)) };
    },
  };
}
export type DesignerWorkspaceClient = ReturnType<typeof createDesignerWorkspaceClient>;
