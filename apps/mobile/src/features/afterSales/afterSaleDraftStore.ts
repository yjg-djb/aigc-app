import type { AfterSaleType } from "../../../../../clients/after-sales/contract.ts";
import type { AlbumFile } from "../../platform/media/materials/albumPicker.ts";

export interface AfterSaleEvidenceDraftItem {
  readonly key: string;
  readonly name: string;
  readonly file: AlbumFile | null;
  readonly stagedId: string | null;
  readonly stagedFulfillmentId: string | null;
}

export interface AfterSaleFormDraft {
  readonly type: AfterSaleType | null;
  readonly reasonCode: string | null;
  readonly description: string;
  readonly evidenceItems: readonly AfterSaleEvidenceDraftItem[];
  readonly dismissedStagedIds: readonly string[];
}

const drafts = new Map<string, AfterSaleFormDraft>();
let activeBinding: string | null = null;

function ensureSession(sessionBinding: string): void {
  if (activeBinding !== null && activeBinding !== sessionBinding) {
    drafts.clear();
  }
  activeBinding = sessionBinding;
}

function draftKey(sessionBinding: string, fulfillmentId: string): string {
  return `${sessionBinding}:${fulfillmentId}`;
}

export function readAfterSaleDraft(sessionBinding: string, fulfillmentId: string): AfterSaleFormDraft | null {
  ensureSession(sessionBinding);
  return drafts.get(draftKey(sessionBinding, fulfillmentId)) ?? null;
}

export function writeAfterSaleDraft(sessionBinding: string, fulfillmentId: string, draft: AfterSaleFormDraft): void {
  ensureSession(sessionBinding);
  const hasContent = draft.type !== null
    || draft.reasonCode !== null
    || draft.description.trim().length > 0
    || draft.evidenceItems.length > 0
    || draft.dismissedStagedIds.length > 0;
  const key = draftKey(sessionBinding, fulfillmentId);
  if (!hasContent) {
    drafts.delete(key);
    return;
  }
  drafts.set(key, draft);
}

export function clearAfterSaleDraft(sessionBinding: string, fulfillmentId: string): void {
  ensureSession(sessionBinding);
  drafts.delete(draftKey(sessionBinding, fulfillmentId));
}

export function clearAllAfterSaleDrafts(): void {
  drafts.clear();
  activeBinding = null;
}
