import { createSessionBoundIdempotencyKey } from "../../platform/network/idempotencyKey.ts";
import type { DesignerAttributes, DesignerClient, DesignerSession, DesignerTemplate } from "../../shared/ai/designerClient/index.ts";
import type { DesignerWorkspaceClient } from "../../shared/ai/designerWorkspaceClient.ts";
import { creationDraftCopy as copy } from "../../shared/messages/creationDrafts.ts";
import { createDesignerSessionController } from "./designerSessionController.ts";

const equal = (a: DesignerAttributes, b: DesignerAttributes) => Object.keys({ ...a, ...b }).every(key => a[key] === b[key]);
/** Account-owned persistence continues on navigation blur; it never starts generation. */
export function createDesignerDraftWorkspace(binding: string, template: DesignerTemplate, client: DesignerClient, storage: DesignerWorkspaceClient, resumeId?: string) {
  const id = resumeId ?? (binding ? createSessionBoundIdempotencyKey(binding, "ai-design-intent") : "");
  let created = !!resumeId, initialized = !resumeId, initializing: Promise<void> | null = null;
  let creating: Promise<DesignerSession> | null = null;
  let pendingTurnId: string | null = null;
  let text = "", attributes: DesignerAttributes = {}, revision = 0, dirty = false, saved = false;
  let textEdited = false;
  const attributeEdits = new Set<string>();
  let pending: { idempotencyKey: string; expectedRevision: number; text: string; attributes: DesignerAttributes; pendingTurnId: string | null } | null = null;
  let writing: Promise<boolean> | null = null, timer: ReturnType<typeof setTimeout> | undefined;
  let state = { error: null as string | null, saving: false, updatedAt: new Date().toISOString() };
  const listeners = new Set<() => void>();
  const update = (patch: Partial<typeof state>) => { state = { ...state, ...patch }; listeners.forEach(listener => listener()); };
  async function ensure() {
    if (created) return client.get(id, template);
    // Replays always retain the original empty attributes and creation key.
    creating ??= client.create(template, {}, id).then(session => { created = true; return session; }).finally(() => { creating = null; });
    return creating;
  }
  const sessionController = createDesignerSessionController(binding, template, {}, {
    read: () => created ? client.get(id, template) : Promise.resolve(null), ensure,
  });
  // Only explicit edits made before restoration own a field. Hydration and
  // controller lifecycle updates must not turn untouched fields into patches.
  const controller = {
    ...sessionController,
    setDraft(next: string) {
      const changed = !initialized && next !== sessionController.snapshot().draft;
      if (changed) textEdited = true;
      sessionController.setDraft(next);
      if (changed) { text = next; dirty = true; update({ updatedAt: new Date().toISOString() }); }
    },
    setAttributes(next: DesignerAttributes) {
      const previous = sessionController.snapshot().attributes;
      const changed = !initialized && !equal(previous, next);
      if (changed) for (const key of Object.keys({ ...previous, ...next })) {
        if (previous[key] !== next[key]) attributeEdits.add(key);
      }
      sessionController.setAttributes(next);
      if (changed) { attributes = next; dirty = true; update({ updatedAt: new Date().toISOString() }); }
    },
  };
  function scheduleSave() {
    if (timer) clearTimeout(timer);
    timer = setTimeout(() => { timer = undefined; void flush(); }, 450);
  }
  async function flush(): Promise<boolean> {
    if (timer) clearTimeout(timer); timer = undefined;
    if (!initialized) return false;
    if (writing) return writing;
    if (!dirty && !pending) return true;
    update({ saving: true, error: null });
    writing = (async () => {
      try {
        if (!created) await ensure();
        while (dirty || pending) {
          pending ??= { idempotencyKey: createSessionBoundIdempotencyKey(binding, "ai-design-intent"), expectedRevision: revision, text, attributes, pendingTurnId };
          const receipt = await storage.saveDraft(id, pending);
          revision = receipt.revision; saved = true;
          dirty = text !== pending.text || !equal(attributes, pending.attributes) || pendingTurnId !== pending.pendingTurnId; pending = null;
          update({ updatedAt: receipt.updatedAt });
        }
        return true;
      } catch (error) {
        const code = error && typeof error === "object" && "code" in error ? error.code : "";
        update({ error: code === "AI_DESIGNER_DRAFT_CONFLICT" ? copy.conflict : code === "AI_DESIGNER_DRAFT_SCHEMA_REQUIRED" ? copy.unavailable : copy.saveError });
        return false;
      } finally { writing = null; update({ saving: false }); }
    })();
    return writing;
  }
  controller.subscribe(() => {
    if (!initialized) return;
    const next = controller.snapshot();
    const nextText = next.draft || (next.outgoingMessage?.delivery !== "failed" ? next.outgoingMessage?.content ?? "" : "");
    const turn = next.outgoingMessage?.delivery === "unknown" || next.outgoingMessage?.delivery === "sending" ? next.outgoingMessage.id : null;
    if (nextText === text && equal(next.attributes, attributes) && turn === pendingTurnId) return;
    pendingTurnId = turn;
    text = nextText; attributes = next.attributes;
    dirty = true; update({ updatedAt: new Date().toISOString() });
    scheduleSave();
  });
  return {
    id, template, controller, client, flush,
    initialized: () => initialized,
    needsSync: () => dirty || !!pending || !!state.error || state.saving,
    snapshot: () => state,
    subscribe(listener: () => void) { listeners.add(listener); return () => { listeners.delete(listener); }; },
    hasContent: () => dirty || saved || !!controller.snapshot().session?.messages.length,
    summary: () => text || controller.snapshot().session?.messages.filter(message => message.role === "user").at(-1)?.content || copy.unnamed,
    initialize() {
      if (initialized) return Promise.resolve();
      initializing ??= storage.readDraft(id).then(draft => {
        const local = sessionController.snapshot(), restoredText = draft?.text ?? "", restoredAttributes = draft?.attributes ?? {};
        const merged = { ...restoredAttributes };
        for (const key of attributeEdits) {
          const value = local.attributes[key];
          if (value === undefined) delete merged[key]; else merged[key] = value;
        }
        text = textEdited ? local.draft : restoredText; attributes = merged;
        revision = draft?.revision ?? 0; pendingTurnId = draft?.pendingTurnId ?? null; saved = !!draft;
        dirty = text !== restoredText || !equal(attributes, restoredAttributes);
        if (draft || textEdited) sessionController.setDraft(text);
        if (draft || attributeEdits.size) sessionController.setAttributes(attributes);
        if (draft) update({ updatedAt: draft.updatedAt });
        if (draft?.pendingTurnId) throw Error("DRAFT_TURN_UNCONFIRMED");
        initialized = true; textEdited = false; attributeEdits.clear(); update({ error: null });
        if (dirty) scheduleSave();
      }).catch(error => { update({ error: error instanceof Error && error.message === "DRAFT_TURN_UNCONFIRMED" ? copy.pending : copy.error }); throw error; }).finally(() => { initializing = null; });
      return initializing;
    },
  };
}
export type DesignerDraftWorkspace = ReturnType<typeof createDesignerDraftWorkspace>;
