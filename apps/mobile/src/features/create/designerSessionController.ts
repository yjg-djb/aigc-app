import type { DesignerAttributes, DesignerClient, DesignerSession, DesignerTemplate } from "../../shared/ai/designerClient/index.ts";
import { createSessionBoundIdempotencyKey } from "../../platform/network/idempotencyKey.ts";
import { designerSessionCopy as copy } from "../../shared/messages/designerSession.zh-CN.ts";
import { agentWorkspaceError } from "../agents/useAgentWorkspace.ts";

type Pending = { kind: "create"; key: string } | { kind: "turn" | "generate"; key: string; version: number };
export interface DesignerSnapshot {
  readonly outgoingMessage: { id: string; content: string; delivery: "sending" | "unknown" | "failed" } | null;
  readonly session: DesignerSession | null;
  readonly loading: boolean;
  readonly busy: boolean;
  readonly error: string | null;
  readonly uncertain: boolean;
  readonly draft: string;
  readonly attributes: DesignerAttributes;
  readonly generationTaskId: string | null;
  /** A generation command (a picked direction or a ready design) is being sent. Thinking alone never sets it. */
  readonly startingGeneration: boolean;
}
const waiting = (session: DesignerSession | null) => session?.status === "queued" || session?.status === "running" || session?.generationIntent?.state === "pending";
const sameAttributes = (a: DesignerAttributes, b: DesignerAttributes) => Object.keys({ ...a, ...b }).every(key => (a[key] ?? "") === (b[key] ?? ""));
const codeOf = (error: unknown) => error && typeof error === "object" && "code" in error && typeof error.code === "string" ? error.code : "";
// These errors can also appear on later task reads. Only the submit response's
// documented HTTP status proves that admission rolled back.
const generationRejections: Readonly<Record<string, number>> = {
  AI_AGENT_INPUT_REVIEW_REQUIRED: 422, AI_AGENT_PRICE_POLICY_CONFLICT: 409,
  AI_EXPERIENCE_LIMIT: 429, AI_EXPERIENCE_RATE_LIMIT: 429,
  AI_MONTHLY_IDENTITY_QUOTA_EXCEEDED: 429, AI_DAILY_IDENTITY_QUOTA_EXCEEDED: 429, AI_REAL_NAME_REQUIRED_FOR_QUOTA: 429,
  AI_DIALOGUE_RATE_LIMITED: 429,
  AI_CREDITS_EXPIRED: 429, AI_DAILY_QUOTA_EXCEEDED: 429, AI_ACTIVE_LIMIT_EXCEEDED: 429,
};
const generationRejected = (error: unknown) => !!error && typeof error === "object" && "status" in error
  && generationRejections[codeOf(error)] !== undefined && generationRejections[codeOf(error)] === error.status;
const generationGuidanceResult = (error: unknown) => {
  if (!error || typeof error !== "object" || !("status" in error) || error.status !== 409) return null;
  return codeOf(error) === "AI_DESIGNER_GUIDANCE_REQUIRED" ? "saved"
    : codeOf(error) === "AI_DESIGNER_GUIDANCE_HISTORY_FULL" ? "history_full" : null;
};
const continuationRejected = (error: unknown) => !!error && typeof error === "object" && "status" in error
  && (codeOf(error) === "AI_DESIGNER_GENERATION_PENDING" && error.status === 409
    || codeOf(error) === "AI_DESIGNER_GENERATION_FLOW_UNAVAILABLE" && error.status === 503
    || generationRejected(error));
// Only documented, pre-admission rejections release the command. Everything else remains unknown.
const rejected = (error: unknown) => ["AI_DESIGNER_INPUT_INVALID", "AI_DESIGNER_VERSION_INVALID", "AI_DESIGNER_NOT_FOUND", "AI_DESIGNER_PRODUCT_UNAVAILABLE",
  "AI_DESIGNER_VERSION_CONFLICT", "AI_DESIGNER_TURN_PENDING", "AI_DESIGNER_SESSION_LIMIT", "AI_DESIGNER_ALLOWANCE_EXHAUSTED",
  "AI_DESIGNER_NOT_CONFIGURED", "AI_DESIGNER_DESIGN_NOT_READY", "AI_DESIGNER_GENERATION_DISABLED", "AI_DESIGNER_PRODUCT_CHANGED", "AI_DESIGNER_REVISION_TOO_LARGE",
  "AI_OPERATIONS_MONTHLY_LIMIT", "AI_OPERATIONS_PAUSED", "AI_MONTHLY_IDENTITY_QUOTA_EXCEEDED", "AI_DAILY_IDENTITY_QUOTA_EXCEEDED", "AI_REAL_NAME_REQUIRED_FOR_QUOTA", "AI_DIALOGUE_RATE_LIMITED",
  "AI_AGENT_APP_PRICE_CHANGED", "AI_CREDITS_INSUFFICIENT", "AI_REAL_USER_TRAFFIC_DISABLED"].includes(codeOf(error));
const errorMessage = (error: unknown, operation: "read" | "write" = "write") => /AI_DESIGNER_(VERSION_CONFLICT|TURN_PENDING|GENERATION_PENDING|DESIGN_NOT_READY|PRODUCT_CHANGED|REVISION_TOO_LARGE)/u.test(codeOf(error)) ? copy.conflict
  : codeOf(error) === "AI_DESIGNER_RESPONSE_INVALID" ? copy.responseInvalid
  : codeOf(error) === "AI_AGENT_INPUT_REVIEW_REQUIRED" ? copy.inputReviewRequired
  : codeOf(error) === "AI_DESIGNER_ALLOWANCE_EXHAUSTED" ? copy.allowanceUnavailable
  : codeOf(error) === "AI_DESIGNER_SESSION_LIMIT" ? copy.sessionLimit
  : codeOf(error) === "AI_DESIGNER_GENERATION_DISABLED" ? copy.generationDisabled
  : ["AI_DESIGNER_NOT_CONFIGURED", "AI_DESIGNER_GENERATION_FLOW_UNAVAILABLE"].includes(codeOf(error)) ? copy.unavailable : agentWorkspaceError(error, operation);

/** One account/template owns this in-memory view; persisted server sessions remain authoritative. */
export function createDesignerSessionController(binding: string, template: DesignerTemplate, defaults: DesignerAttributes, workspace?: {
  read(): Promise<DesignerSession | null>; ensure(): Promise<DesignerSession>;
}) {
  let state: DesignerSnapshot = { session: null, loading: true, busy: false, error: null, uncertain: false,
    draft: "", attributes: defaults, generationTaskId: null, outgoingMessage: null, startingGeneration: false };
  let lease: { client: DesignerClient; active: boolean } | null = null;
  let pending: Pending | null = null;
  let imageIntent: { turnId: string; priceVersion: string; attributes: DesignerAttributes } | null = null;
  // Once sent, this intent belongs to the server. Never downgrade a lost or
  // incomplete receipt into a second client-owned generation command.
  let serverIntentTurnId: string | null = null;
  const currentCommand = (): Pending | null => pending;
  let dirtyAttributes = false, reading = false, restored = false, attempt = 0;
  let readingCompletion = Promise.resolve();
  let timer: ReturnType<typeof setTimeout> | undefined;
  let cancelDelay: (() => void) | undefined;
  const listeners = new Set<() => void>();
  const update = (patch: Partial<DesignerSnapshot>) => { state = { ...state, ...patch, startingGeneration: pending?.kind === "generate" }; listeners.forEach(listener => listener()); };
  const key = () => createSessionBoundIdempotencyKey(binding, "ai-design-intent");
  // One key per offered direction: a retry or a second tap of the same card replays, never pays twice.
  const conceptKeys = new Map<string, string>();
  const assertOwner = (owner: NonNullable<typeof lease>) => { if (!owner.active || lease !== owner) throw Error("DESIGNER_SCREEN_INACTIVE"); };
  function receive(session: DesignerSession) {
    const intent = session.generationIntent;
    const submittedIndex = session.messages.findIndex(message => message.role === "user" && message.id === serverIntentTurnId);
    // Another device may finish this intent and submit a later turn before this
    // screen returns. A later admitted turn proves the older intent is terminal:
    // the server forbids advancing a session while its continuation is pending.
    if (intent?.id === serverIntentTurnId || submittedIndex >= 0
      && session.messages.slice(submittedIndex + 1).some(message => message.role === "user")) serverIntentTurnId = null;
    const admittedTurn = pending?.kind === "turn" ? session.messages.find(message => message.id === pending?.key && message.role === "user") : undefined;
    if (admittedTurn && state.outgoingMessage?.delivery === "unknown" && state.draft.trim() === admittedTurn.content.trim()) update({ draft: "" });
    if (state.outgoingMessage && session.messages.some(message => message.role === "user" && message.id === state.outgoingMessage?.id)) update({ outgoingMessage: null });
    if (pending?.kind === "create" || admittedTurn
      || pending?.kind === "generate" && session.latestGeneration?.id === pending.key) pending = null;
    const failure = intent?.state === "rejected" ? errorMessage({ code: intent.failureCode, details: {retryAt:intent.retryAt} })
      : session.status === "failed" ? copy.failed : session.status === "outcome_unknown" || pending || serverIntentTurnId ? copy.unknown : null;
    update({ session, loading: false, uncertain: !!pending || !!serverIntentTurnId || session.status === "outcome_unknown", error: failure,
      ...(!dirtyAttributes ? { attributes: session.attributes } : {}),
      // Explicit direction picks have their own generation receipt. The older
      // dialogue intent remains needs_clarification with no task ID. Only a receipt
      // for this exact design version may fill that gap; never resurrect an older task.
      generationTaskId: pending?.kind === "generate" ? pending.key : intent
        ? intent.taskId ?? (intent.state === "needs_clarification" && session.latestGeneration?.sessionVersion === session.version
          ? session.latestGeneration.id : null)
        : session.latestGeneration?.sessionVersion === session.version ? session.latestGeneration.id
          : !session.latestGeneration && session.version === state.session?.version && session.design?.status !== "needs_clarification"
            ? state.generationTaskId : null });
  }
  async function read(owner: NonNullable<typeof lease>) {
    const session = state.session ? await owner.client.get(state.session.id, template) : workspace ? await workspace.read() : await owner.client.latest(template);
    assertOwner(owner);
    restored = true;
    if (session) receive(session); else update({ loading: false, error: pending ? copy.unknown : null });
    if (session && pending?.kind === "generate") {
      const task = await owner.client.generation(session, pending.key); assertOwner(owner);
      pending = null; update({ generationTaskId: task.id, uncertain: false, error: null });
    }
    return session;
  }
  async function receiveGenerationGuidance(owner: NonNullable<typeof lease>, error: unknown, command: Pending) {
    // This exact submit response proves no image task was admitted. The server has
    // already saved its explanation as an assistant message; read that authoritative
    // dialogue instead of retrying generation or inventing a local AI response.
    const guidance = generationGuidanceResult(error);
    if (!guidance || pending !== command) return false;
    pending = null; imageIntent = null; serverIntentTurnId = null;
    update({ generationTaskId: null, uncertain: false, error: guidance === "history_full" ? copy.guidanceHistoryFull : null });
    if (guidance === "history_full") return true;
    // A definitive receipt can arrive after leaving. It still resolves its exact
    // command, but only the current visit may read/render the saved explanation.
    const observer = lease;
    if (!observer?.active) return true;
    if (observer !== owner && reading) await readingCompletion;
    if (!observer.active || lease !== observer) return true;
    // A late receipt may target a returned page after its initial read finished.
    // Hold its observation gate while loading the newer guidance version, so a
    // new turn cannot race ahead with the old expectedVersion.
    const ownsRead = !reading;
    let finishGuidanceRead: (() => void) | undefined;
    if (ownsRead) {
      stopTimer(); reading = true; update({ loading: true });
      readingCompletion = new Promise<void>(resolve => { finishGuidanceRead = resolve; });
    }
    try { await read(observer); }
    catch {
      if (observer.active && lease === observer) update({ loading: false, error: copy.guidanceReadFailed });
    } finally {
      finishGuidanceRead?.();
      if (ownsRead && observer.active && lease === observer) { reading = false; update({ loading: false }); schedule(observer); }
    }
    return true;
  }
  function stopTimer() { if (timer !== undefined) clearTimeout(timer); timer = undefined; cancelDelay?.(); cancelDelay = undefined; }
  function schedule(owner: NonNullable<typeof lease>) {
    if (!owner.active || lease !== owner || state.busy || reading || !(waiting(state.session) || pending || serverIntentTurnId)) return;
    const serverWorking = waiting(state.session) && !pending && !serverIntentTurnId;
    // While the server is working, read every 2 s so a finished turn or image shows within a
    // beat; 100 reads keep the same 200 s window as the previous 40 x 5 s before "still working".
    if (attempt >= (serverWorking ? 100 : 8)) { update({ error: serverWorking ? copy.stillWorking : copy.unknown }); return; }
    timer = setTimeout(() => { timer = undefined; attempt++; void refresh(false); }, serverWorking ? 2_000 : Math.min(30_000, 2_000 * 2 ** Math.min(attempt, 4)));
  }
  async function refresh(reset = true) {
    const owner = lease;
    if (!owner?.active || state.busy || reading) return;
    stopTimer(); if (reset) attempt = 0;
    reading = true;
    let finishRead!: () => void;
    readingCompletion = new Promise<void>(resolve => { finishRead = resolve; });
    try { await read(owner); await generateReadyTurn(owner); }
    catch (error) { if (owner.active && lease === owner) {
      if (rejected(error)) { pending = null; imageIntent = null; serverIntentTurnId = null; update({ generationTaskId: state.session?.latestGeneration?.id ?? null }); }
      update({ loading: false, uncertain: !!pending || !!serverIntentTurnId, error: pending || serverIntentTurnId ? copy.unknown : errorMessage(error, "read") });
    } }
    finally { finishRead(); if (owner.active && lease === owner) { reading = false; schedule(owner); } }
  }
  async function readySession(owner: NonNullable<typeof lease>) {
    if (state.session) return state.session;
    if (state.loading || state.error) throw Object.assign(Error("Restore first"), { code: "AI_DESIGNER_DESIGN_NOT_READY" });
    if (workspace) { const session = await workspace.ensure(); assertOwner(owner); receive(session); return session; }
    const command: Pending = { kind: "create", key: key() }; pending = command;
    update({ uncertain: true });
    const session = await owner.client.create(template, state.attributes, command.key); assertOwner(owner);
    receive(session); return session;
  }
  async function sendTurn(owner: NonNullable<typeof lease>, message: string, attributes: DesignerAttributes, priceVersion: string, referenceMaterialIds?: readonly string[]) {
    const turnKey = key();
    update({ outgoingMessage: { id: turnKey, content: message, delivery: "sending" }, draft: "" });
    const session = await readySession(owner); assertOwner(owner);
    const serverOwned = session.generationContinuationEnabled === true;
    const command: Pending = { kind: "turn", key: turnKey, version: session.version }; pending = command;
    imageIntent = serverOwned ? null : { turnId: command.key, priceVersion, attributes };
    serverIntentTurnId = serverOwned ? command.key : null;
    update({ uncertain: true });
    const updated = await owner.client.turn(session, { idempotencyKey: command.key, expectedVersion: session.version, message, attributes, ...(referenceMaterialIds ? { referenceMaterialIds } : {}),
      ...(serverOwned ? { generation: { expectedPriceVersion: priceVersion } } : {}) }); assertOwner(owner);
    // A validated 202 proves admission even before the worker advances the version.
    pending = null; if (sameAttributes(state.attributes, attributes)) dirtyAttributes = false; receive(updated);
    return { session: updated, serverOwned };
  }
  async function generateReadyTurn(owner: NonNullable<typeof lease>) {
    const intent = imageIntent, session = state.session;
    if (!intent || pending || !session || waiting(session)) return;
    // Only the explicit submitted turn owns this continuation. Restoring a ready
    // session alone never manufactures a new paid request.
    imageIntent = null;
    if (session.status !== "idle" || session.design?.status !== "ready_to_generate"
      || session.messages.filter(message => message.role === "user").at(-1)?.id !== intent.turnId
      || state.draft.trim() || !sameAttributes(state.attributes, intent.attributes)) return;
    const command: Pending = { kind: "generate", key: intent.turnId, version: session.version };
    pending = command; update({ uncertain: true, generationTaskId: command.key });
    // The admitted user turn is persisted by the server. Reuse its UUID for the
    // generation; receipt recovery must never allocate a second generation key.
    let task;
    try { task = await owner.client.generate(session, { idempotencyKey: command.key, expectedVersion: command.version,
      expectedPriceVersion: intent.priceVersion }); }
    catch (error) {
      if (await receiveGenerationGuidance(owner, error, command)) return;
      assertOwner(owner);
      if (generationRejected(error)) { pending = null; update({ generationTaskId: state.session?.latestGeneration?.id ?? null }); }
      throw error;
    }
    assertOwner(owner);
    pending = null; update({ generationTaskId: task.id, uncertain: false });
    await read(owner);
  }
  async function waitForDesign(owner: NonNullable<typeof lease>) {
    for (let n = 0; n < 8 && waiting(state.session); n++) {
      await new Promise<void>((resolve, reject) => {
        cancelDelay = () => reject(Error("DESIGNER_SCREEN_INACTIVE"));
        timer = setTimeout(() => { timer = undefined; cancelDelay = undefined; resolve(); }, Math.min(30_000, 2_000 * 2 ** Math.min(n, 4)));
      });
      assertOwner(owner); await read(owner);
    }
    assertOwner(owner);
    if (waiting(state.session)) { attempt = 8; update({ error: copy.unknown }); }
    return state.session;
  }
  async function run(operation: (owner: NonNullable<typeof lease>) => Promise<void>, waitForObservation = false) {
    const owner = lease;
    if (!owner?.active || state.busy) return;
    if (reading && waitForObservation) {
      // An explicit pick must not disappear behind an in-flight refresh. Revalidate
      // its session/version after the read; never apply an old tap to a new offer.
      const selectedSession = state.session;
      await readingCompletion;
      if (!owner.active || lease !== owner || state.error || !selectedSession
        || state.session?.id !== selectedSession.id || state.session.version !== selectedSession.version) return;
    }
    if (state.busy || reading || state.loading) return;
    if (!restored) { await refresh(); return; }
    if (pending || serverIntentTurnId || state.session?.status === "outcome_unknown") { await refresh(); return; }
    stopTimer(); attempt = 0; update({ busy: true, error: null });
    try { await operation(owner); }
    catch (error) {
      if (owner.active && lease === owner) {
        if (rejected(error) || continuationRejected(error)) { pending = null; imageIntent = null; serverIntentTurnId = null; update({ generationTaskId: state.session?.latestGeneration?.id ?? null }); }
        const command = currentCommand();
        update({ uncertain: !!command || !!serverIntentTurnId, error: command || serverIntentTurnId ? copy.unknown : errorMessage(error),
          ...(state.outgoingMessage ? { outgoingMessage: { ...state.outgoingMessage, delivery: command ? "unknown" : "failed" },
            draft: state.draft || state.outgoingMessage.content } : {}),
          ...(command?.kind === "generate" ? { generationTaskId: command.key } : {}) });
      }
    } finally { if (owner.active && lease === owner) { update({ busy: false }); schedule(owner); } }
  }
  return {
    snapshot: () => state,
    subscribe(listener: () => void) { listeners.add(listener); return () => { listeners.delete(listener); }; },
    activate(client: DesignerClient) {
      stopTimer(); if (lease) lease.active = false;
      lease = { client, active: true }; reading = false; restored = false; attempt = 0;
      update({ loading: true, busy: false }); void refresh();
    },
    suspend() { if (lease) lease.active = false; lease = null; imageIntent = null; stopTimer(); reading = false; update({ busy: false }); },
    setDraft(draft: string) { update({ draft }); },
    setAttributes(attributes: DesignerAttributes) { dirtyAttributes = true; update({ attributes }); },
    refresh,
    /** The user picked one of the directions the designer offered; the server held generation for this pick. */
    chooseConcept(priceVersion: string | undefined, conceptId: string) {
      return run(async owner => {
        if (!priceVersion) throw Object.assign(Error("Missing price"), { code: "AI_AGENT_APP_PRICE_CHANGED" });
        const session = state.session, turnId = session?.messages.filter(message => message.role === "user").at(-1)?.id;
        if (!session || !turnId || waiting(session) || session.status !== "idle" || session.design?.status !== "ready_to_generate"
          || session.generationIntent?.id !== turnId || session.generationIntent.state !== "needs_clarification"
          || !session.design.concepts.some(concept => concept.id === conceptId)) return;
        const offered = `${session.version}:${conceptId}`;
        const command: Pending = { kind: "generate", key: conceptKeys.get(offered) ?? key(), version: session.version };
        conceptKeys.set(offered, command.key);
        pending = command; update({ uncertain: true, generationTaskId: command.key });
        let task;
        try { task = await owner.client.generate(session, { idempotencyKey: command.key, expectedVersion: command.version, expectedPriceVersion: priceVersion, conceptId }); }
        catch (error) {
          if (await receiveGenerationGuidance(owner, error, command)) return;
          assertOwner(owner);
          if (generationRejected(error)) { pending = null; update({ generationTaskId: state.session?.latestGeneration?.id ?? null }); }
          throw error;
        }
        assertOwner(owner);
        pending = null; update({ generationTaskId: task.id, uncertain: false });
        await read(owner);
      }, true);
    },
    submit(priceVersion: string | undefined, override?: string, referenceMaterialIds?: readonly string[], onAccepted?: () => void) {
      const message = (override ?? state.draft).trim(), attributes = state.attributes;
      if (!message) return Promise.resolve();
      return run(async owner => {
        if (!priceVersion) throw Object.assign(Error("Missing price"), { code: "AI_AGENT_APP_PRICE_CHANGED" });
        if (waiting(state.session)) return;
        const sent = await sendTurn(owner, message, attributes, priceVersion, referenceMaterialIds ? [...referenceMaterialIds] : undefined);
        onAccepted?.();
        if (sent.serverOwned) return;
        await waitForDesign(owner);
        await generateReadyTurn(owner);
      });
    },
  };
}
