import assert from "node:assert/strict";
import test from "node:test";
import { presentAiDesignDraft } from "../src/features/create/aiDesignDraftPresentation.ts";
import { initialAiDesignDraftState } from "../src/shared/ai/aiDesignDraftState.ts";

const session = { id: "synthetic", status: "active", stage: "intent", version: 1, template: { title: "合成作品" }, intent: { prompt: "合成说明" }, generationJob: null, finalDesign: {} };
const ready = { ...initialAiDesignDraftState, phase: "ready", sessionId: session.id, session };
test("an idle draft can only create or restore, and mounting does not imply a write", () => {
  const view = presentAiDesignDraft(initialAiDesignDraftState);
  assert.equal(view.canCreate, true); assert.equal(view.canSave, false); assert.equal(view.canRefresh, false); assert.equal(view.canLeave, true);
});
test("verified editable authority enables intent saving and shows only plain saved text", () => {
  const view = presentAiDesignDraft(ready); assert.equal(view.canSave, true); assert.equal(view.canCreate, false);
  assert.equal(view.title, "合成作品"); assert.equal(view.prompt, "合成说明"); assert.equal(view.version, 1);
});
for (const phase of ["writing", "reading", "unconfirmed", "conflict", "unavailable"]) {
  test(`draft ${phase} cannot authorize a new intent write`, () => assert.equal(presentAiDesignDraft({ ...ready, phase }).canSave, false));
}
for (const change of [{ status: "completed" }, { status: "abandoned" }, { status: "failed" }, { stage: "generation" }, { generationJob: { status: "queued" } }, { finalDesign: { imageUrl: "https://synthetic.invalid/private" } }]) {
  test(`noneditable authority does not expose saving: ${JSON.stringify(change)}`, () => assert.equal(presentAiDesignDraft({ ...ready, session: { ...session, ...change } }).canSave, false));
}
test("an unconfirmed command cannot be abandoned or replaced through the draft facade", () => {
  const view = presentAiDesignDraft({ ...ready, phase: "unconfirmed", pending: { operation: "intent", key: "synthetic", expectedVersion: 1 }, canRetryUnconfirmed: true });
  assert.equal(view.canSave, false); assert.equal(view.canCreate, false); assert.equal(view.canLeave, false); assert.equal(view.canRetry, true); assert.equal(view.canRefresh, true);
});
test("busy requests temporarily disable retry, adopting a newer version and leaving", () => {
  const view = presentAiDesignDraft({ ...ready, phase: "writing", canRetryUnconfirmed: true, canUseLatestVersion: true });
  assert.equal(view.canRetry, false); assert.equal(view.canUseLatest, false); assert.equal(view.canLeave, false);
});
test("unexpected structured fields never become a prompt, title or private image preview", () => {
  const view = presentAiDesignDraft({ ...ready, session: { ...session, template: { title: { privateUrl: "synthetic" } }, intent: { prompt: { privateUrl: "synthetic" } } } });
  assert.equal(view.prompt, ""); assert.equal(view.title, ""); assert.equal("imageUrl" in view, false);
});
