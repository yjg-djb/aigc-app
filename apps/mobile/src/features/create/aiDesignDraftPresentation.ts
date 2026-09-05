import { canEditAiDesignDraft, type AiDesignDraftState } from "../../shared/ai/aiDesignDraftState.ts";

export function presentAiDesignDraft(state: AiDesignDraftState) {
  const busy = state.phase === "reading" || state.phase === "writing";
  const prompt = typeof state.session?.intent.prompt === "string" ? state.session.intent.prompt : "";
  return {
    busy, prompt,
    canLeave: !busy && state.pending === null,
    canCreate: !busy && state.pending === null && state.sessionId === null,
    canSave: state.phase === "ready" && state.pending === null && canEditAiDesignDraft(state.session),
    canRefresh: !busy && state.sessionId !== null,
    canRetry: !busy && state.canRetryUnconfirmed,
    canReadCreation: !busy && state.pending?.operation === "create",
    canUseLatest: !busy && state.canUseLatestVersion,
    title: typeof state.session?.template.title === "string" ? state.session.template.title : "",
    version: state.session?.version ?? null,
  };
}
