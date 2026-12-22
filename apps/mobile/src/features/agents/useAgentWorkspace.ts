import { experienceLimitMessage } from "../../shared/messages/experienceLimits.ts";
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { useScreenRequestGate } from "../../platform/navigation/ScreenFocus.tsx";
import { clearAgentReads } from "../../shared/ai/agentReadCache.ts";
import { createSessionBoundIdempotencyKey } from "../../platform/network/idempotencyKey.ts";
import { connectAgentAppClient, commandReference, prepareConfirmation, prepareCreative, prepareDisplay, prepareTryOn, taskReference,
  type AgentDraft, type AgentKind, type AgentTask, type AgentTaskProgress, type AgentTerms, type ConfirmedDesign, type CreateCommand, type SystemModel, type TaskReference, type TryOnItem } from "../../shared/ai/agentClient/index.ts";
import { agentWorkspaceCopy as copy } from "../../shared/messages/agentWorkspace.ts";
import { displayAdmissionRejected } from "./displayAdmission.ts";

export type AgentWorkspaceClient = Awaited<ReturnType<typeof connectAgentAppClient>>;
type State = {
  scopeKey: string;
  owner: Lease | null; eventVersion: number;
  loading: boolean; busy: boolean; error: string | null; client: AgentWorkspaceClient | null;
  terms: Record<AgentKind, AgentTerms> | null; history: readonly AgentTask[]; historyAfter: string | null; historyError?: string | null;
  drafts: readonly AgentDraft[]; draftsAfter: string | null; models: readonly SystemModel[]; modelsAfter: string | null;
  task: AgentTask | null; draft: AgentDraft | null; confirmed: ConfirmedDesign | null;
  submissionUnconfirmed: boolean;
  /** Canvas only: the running creative task's model step, for the status line. Never authoritative. */
  progress: AgentTaskProgress | null;
};
const initial = (): State => ({ scopeKey: "", owner: null, eventVersion: 0, loading: true, busy: false, error: null, client: null, terms: null,
  history: [], historyAfter: null, drafts: [], draftsAfter: null, models: [], modelsAfter: null, task: null, draft: null, confirmed: null, submissionUnconfirmed: false, progress: null });
type Lease = { client: AgentWorkspaceClient | null; active: boolean; busy: boolean; observation: object; eventVersion: number; fence(): void };
export function agentWorkspaceError(error: unknown, operation: "read" | "write" = "write"): string {
  const raw = error && typeof error === "object" ? error as { code?: unknown; kind?: unknown } : {};
  const code = typeof raw.code === "string" ? raw.code : "";
  const experienceMessage = experienceLimitMessage(error); if (experienceMessage) return experienceMessage;
  if (code === "AI_REAL_USER_TRAFFIC_DISABLED") return copy.error.serviceDisabled;
  if (code === "AI_OPERATIONS_PAUSED") return copy.error.operationsPaused;
  if (code === "AI_OPERATIONS_MONTHLY_LIMIT") return copy.error.platformBudget;
  if (code === "AI_OPERATIONS_UNAVAILABLE" || code === "AI_OPERATIONS_RECEIPT_REQUIRED") return copy.error.serviceNotReady;
  if (code === "AI_SAFETY_ACCEPTANCE_REQUIRED" || code === "AI_AGENT_APP_HOST_PREFLIGHT_REQUIRED") return copy.error.serviceNotReady;
  if (raw.kind === "authentication" || /UNAUTHORIZED|AUTHENTICATION|SESSION/u.test(code)) return copy.error.authentication;
  if (raw.kind === "network" || raw.kind === "timeout" || raw.kind === "offline") return copy.error.offline;
  if (/PRICE|TERMS/u.test(code)) return copy.error.price;
  if (code === "AI_CREDITS_EXPIRED") return copy.error.creditsExpired;
  if (code === "AI_DAILY_QUOTA_EXCEEDED") return copy.error.dailyLimit;
  if (code === "AI_ACTIVE_LIMIT_EXCEEDED") return copy.error.activeLimit;
  if (/AI_SAFETY_BUDGET|MODEL_ALLOWANCE/u.test(code)) return copy.error.platformBudget;
  if (/CREDIT|BALANCE/u.test(code)) return copy.error.credits;
  if (code === "AI_TRY_ON_SLOT_UNAVAILABLE") return copy.error.displayUnsupported;
  if (["AI_TRY_ON_IMAGE_UNAVAILABLE", "AI_TRY_ON_IMAGE_INVALID", "AI_TRY_ON_IMAGE_ORIGIN_UNAVAILABLE", "AI_TRY_ON_IMAGE_TOO_LARGE", "AI_TRY_ON_SOURCE_TOO_LARGE"].includes(code)) return copy.error.displayImageUnavailable;
  if (code === "AI_TRY_ON_VARIANT_REQUIRED") return copy.error.displayVariantRequired;
  if (["AI_TRY_ON_SOURCE_CHANGED", "AI_TRY_ON_SLOT_CHANGED"].includes(code)) return copy.error.displaySourceChanged;
  if (code === "AI_TRY_ON_DUPLICATE_GARMENT") return copy.error.displayDuplicate;
  if (code === "AI_TRY_ON_SOURCE_CHECK_TIMEOUT") return copy.error.displayCheckTimeout;
  if (code === "AI_TRY_ON_SOURCE_CHECK_UNAVAILABLE") return copy.error.displayCheckUnavailable;
  if (code === "AI_WEARABLE_ITEM_CONFLICT") return copy.error.displayConflict;
  if (code === "AI_WEARABLE_INPUT_INVALID") return copy.error.displaySelectionInvalid;
  if (code === "AI_WEARABLE_ANCHOR_CHANGED") return copy.error.displayAnchorChanged;
  if (["AI_PERSON_PHOTO_UNAVAILABLE", "AI_PERSON_PHOTO_STORAGE_CHANGED", "AI_PERSON_PHOTO_CONTENT_INVALID"].includes(code)) return copy.error.displayModelUnavailable;
  if (code === "AI_VEHICLE_INPUT_INVALID") return copy.error.displaySelectionInvalid;
  if (code === "AI_VEHICLE_SOURCE_UNSUPPORTED") return copy.error.displayVehicleUnsupported;
  if (code === "AI_DISPLAY_VEHICLE_UNAVAILABLE") return copy.error.displayVehicleUnavailable;
  if (code === "AI_AGENT_INPUT_REVIEW_REQUIRED") return copy.error.inputReviewRequired;
  if (code === "AI_DISPLAY_DESIGN_UNAVAILABLE") return copy.error.displayWorkUnavailable;
  if (code === "AI_AGENT_DESIGN_CONFIRMATION_UNAVAILABLE" || code === "AI_TRY_ON_SOURCE_UNAVAILABLE" || code === "AI_PRIVATE_RESULT_UNAVAILABLE") return copy.error.sourceUnavailable;
  if (code === "AI_AGENT_DRAFT_LIMIT") return copy.error.limit;
  if (code === "AI_WEARABLE_DRAFT_UNRESOLVED") return copy.error.wearableRecovery;
  if (/DRAFT_(UNAVAILABLE|EXPIRED|CURSOR)|TASK_NOT_FOUND/u.test(code)) return copy.error.unavailable;
  return operation === "read" ? copy.error.read : copy.error.generic;
}
const pending = (task: AgentTask | null) => task && ["queued", "processing", "delivering"].includes(task.state);
// A held upstream failure needs reconciliation, not a generation spinner or automatic retry.
export const canvasFailureHeld = (task: AgentTask | null) => task?.reason === "AI_AGENT_UPSTREAM_FAILED" && task.billing.state === "reserved";
export const canvasPending = (task: AgentTask | null) => !!task && task.reason !== "AI_AGENT_UPSTREAM_FAILED" && ["queued", "processing", "delivering", "needs_review"].includes(task.state);

/** One visible account view owns read snapshots. Only explicit user actions send mutations. */
export function useAgentWorkspace(binding: string, agent: AgentKind, source?: TaskReference, options: {
  canvas?: boolean; restoreCanvasHistory?: boolean; enabled?: boolean; projectScoped?: boolean; projectId?: string; taskId?: string; taskRevision?: number;
} = {}) {
  const canvas = options.canvas === true;
  const restoreCanvasHistory = options.restoreCanvasHistory !== false;
  const projectScoped = options.projectScoped === true, projectId = options.projectId, taskId = options.taskId;
  const { active, revision: focusRevision, client: transport, isActive } = useScreenRequestGate(options.enabled !== false);
  const [stored, setState] = useState(initial);
  const [revision, setRevision] = useState(0);
  // A render may describe a new project/task without ever committing (Suspense).
  // Only the layout effect can install a lease for this observation.
  const observation = useMemo(() => ({ binding, agent, active, transport, isActive, canvas, projectScoped, projectId, taskId,
    taskRevision: options.taskRevision, focusRevision, revision, restoreCanvasHistory }), [binding, agent, active, transport, isActive, canvas, projectScoped, projectId, taskId,
    options.taskRevision, focusRevision, revision, restoreCanvasHistory]);
  const accountScope = `${binding}:${agent}:${projectScoped ? projectId ?? "no-project" : "all"}`;
  // A task change or foreground refresh must renew server state without replacing
  // the whole canvas with its initial loading state. Account/project changes still
  // form a hard privacy boundary.
  const scopeKey = accountScope;
  const state = stored.scopeKey === scopeKey ? stored : initial();
  const lease = useRef<Lease | null>(null);
  // A display draft opens its exact saved task; a creative source still starts a new display canvas.
  const selected = useRef<TaskReference | null>(canvas ? agent === "display" && source?.agent === "display" ? source : null : source ?? null);
  const selectionScope = useRef(accountScope);
  // A foreground refresh re-reads a user-selected version, until a new generation takes over.
  const selectedVersion = useRef<{ latestId?: string; reference: TaskReference } | null>(null);
  // Retain the exact command across lost save/submit receipts and focus changes.
  const canvasCommand = useRef<CreateCommand | null>(null);
  const rejectedCanvasDrafts = useRef(new Set<string>());
  const uncertainCanvasSubmissions = useRef(new Set<string>());
  const readAttempt = useRef(0);
  const update = useCallback((owner: Lease, patch: Partial<State>) => {
    if (!owner.active || lease.current !== owner) return;
    // Invalidate retained handlers synchronously, including before React commits
    // busy/unknown/selection updates from another event in the same frame.
    const eventVersion = ++owner.eventVersion;
    setState(current => ({ ...current, ...patch, owner, eventVersion }));
  }, []);
  useLayoutEffect(() => {
    if (!active) return;
    if (selectionScope.current !== accountScope) {
      selectionScope.current = accountScope; selectedVersion.current = null; selected.current = null; canvasCommand.current = null;
      rejectedCanvasDrafts.current.clear(); uncertainCanvasSubmissions.current.clear(); readAttempt.current = 0;
    }
    const owner: Lease = { client: null, active: true, busy: false, observation, eventVersion: 0,
      fence() { if (!owner.active || lease.current !== owner || !isActive()) throw Error("SCREEN_NOT_ACTIVE"); } };
    lease.current = owner;
    void (async () => {
      try {
        const client = await connectAgentAppClient({ transport: {
          requestWithMetadata: (path, options) => transport.requestWithMetadata(path, { ...options, expectedSessionBinding: binding }),
        }, assertSessionBinding: owner.fence, sessionScope: binding });
        owner.fence(); owner.client = client;
        if (projectScoped) {
        const pinned = selectedVersion.current;
        if (pinned && pinned.latestId === taskId && pinned.reference.accountId === client.accountId
          && pinned.reference.projectId === projectId && pinned.reference.agent === agent) {
          selected.current = pinned.reference;
        } else {
          selectedVersion.current = null;
          selected.current = projectId && taskId ? { version: 1, accountId: client.accountId, projectId, agent, id: taskId } : null;
        }
      }
        const [terms, history, drafts, models, observed] = await Promise.all([
          client.policies(),
          projectScoped
            ? (projectId ? client.history({ projectId }).catch(error => ({ items: [], nextAfter: null, historyError: agentWorkspaceError(error, "read") })) : Promise.resolve({ items: [], nextAfter: null }))
            : client.history(agent === "display" ? { creative: "confirmed" } : {}),
          projectScoped ? Promise.resolve({ items: [], nextAfter: null }) : client.drafts(), agent === "display" ? client.models() : Promise.resolve({ models: [], nextAfter: null }),
          selected.current ? client.get(selected.current).then(task => ({ task, error: null }), error => ({ task: null, error: agentWorkspaceError(error, "read") }))
            : Promise.resolve({ task: null, error: null }),
        ]);
        owner.fence();
        let recovered = observed.task;
        let draft = canvas ? drafts.items.find(item => item.command.agent === agent && Date.parse(item.expiresAt) > Date.now()
          && !rejectedCanvasDrafts.current.has(item.command.body.idempotencyKey)
          && JSON.stringify(item.command.terms) === JSON.stringify(terms[agent])) ?? null : null;
        if (canvas && !projectScoped && !selected.current) {
          const candidates = history.items.filter(item => item.agent === agent);
          recovered = candidates.find(item => canvasPending(item)) ?? (restoreCanvasHistory ? candidates[0] ?? null : null);
          if (draft && !canvasPending(recovered) && (!recovered || draft.createdAt > recovered.updatedAt)) recovered = null;
          if (recovered) selected.current = taskReference(client.accountId, recovered);
        }
        if (canvas && recovered) { canvasCommand.current = null; uncertainCanvasSubmissions.current.delete(recovered.id); draft = null; }
        if (canvas && draft && !canvasCommand.current) {
          canvasCommand.current = draft.command;
          // A saved draft does not say whether a previous mount already submitted it.
          uncertainCanvasSubmissions.current.add(draft.command.body.idempotencyKey);
        }
        const initialHistory = recovered?.state === "completed" && !history.items.some(item => item.id === recovered.id)
          ? [recovered, ...history.items] : history.items;
        const eventVersion = ++owner.eventVersion;
        setState(current => ({ ...current, scopeKey, owner, eventVersion, loading: false, busy: false, error: observed.error, confirmed: null, client, terms,
          history: initialHistory, historyAfter: history.nextAfter, historyError: "historyError" in history && typeof history.historyError === "string" ? history.historyError : null, drafts: drafts.items, draftsAfter: drafts.nextAfter,
          models: models.models, modelsAfter: models.nextAfter, task: recovered,
          ...(canvas ? { draft, submissionUnconfirmed: !!canvasCommand.current } : {}),
          ...(recovered ? { draft: null, submissionUnconfirmed: false } : {}) }));
      } catch (error) { if (owner.active) {
        const eventVersion = ++owner.eventVersion;
        setState(current => ({ ...(current.scopeKey === scopeKey ? current : initial()),
          scopeKey, owner, eventVersion, loading: false, busy: false, client: null, confirmed: null, error: agentWorkspaceError(error, "read") }));
      } }
    })();
    return () => { owner.active = false; if (lease.current === owner) lease.current = null; };
  }, [binding, agent, active, transport, isActive, scopeKey, accountScope, canvas, projectScoped, projectId, taskId,
    options.taskRevision, focusRevision, revision, observation, restoreCanvasHistory]);

  const currentOwner = useCallback(() => {
    const owner = state.owner;
    return active && owner?.active && owner.observation === observation && lease.current === owner
      && owner.eventVersion === state.eventVersion && isActive() ? owner : null;
  }, [active, state.owner, state.eventVersion, observation, isActive]);
  const run = useCallback(async (operation: (client: AgentWorkspaceClient, owner: Lease) => Promise<void>) => {
    const owner = currentOwner();
    if (!owner?.client || owner.busy) return;
    owner.busy = true; update(owner, { busy: true, error: null });
    try { await operation(owner.client, owner); }
    catch (error) { if (owner.active) update(owner, { error: agentWorkspaceError(error) }); }
    finally { if (owner.active) { owner.busy = false; update(owner, { busy: false }); } }
  }, [currentOwner, update]);
  const mergeCompletedTask = (items: readonly AgentTask[], task: AgentTask | null): readonly AgentTask[] => {
    if (!task || task.state !== "completed") return items;
    const index = items.findIndex(item => item.id === task.id);
    if (index === -1) return [task, ...items];
    const next = [...items];
    next[index] = task;
    return next;
  };
  async function reloadLists(client: AgentWorkspaceClient, owner: Lease) {
    const [history, drafts] = await Promise.all([
      projectScoped
        ? (projectId ? client.history({ projectId }).catch(error => ({ items: [], nextAfter: null, historyError: agentWorkspaceError(error, "read") })) : Promise.resolve({ items: [], nextAfter: null }))
        : client.history(agent === "display" ? { creative: "confirmed" } : {}),
      projectScoped ? Promise.resolve({ items: [], nextAfter: null }) : client.drafts(),
    ]); owner.fence();
    update(owner, { history: history.items, historyAfter: history.nextAfter, historyError: "historyError" in history && typeof history.historyError === "string" ? history.historyError : null, drafts: drafts.items, draftsAfter: drafts.nextAfter });
  }
  function openTask(task: AgentTask) {
    if (projectScoped && (!projectId || task.projectId !== projectId || task.agent !== agent)) return;
    if (state.submissionUnconfirmed && task.id !== selected.current?.id) return;
    void run(async (client, owner) => {
      const reference = taskReference(client.accountId, task), current = await client.get(reference); owner.fence();
      if (projectScoped) selectedVersion.current = { latestId: taskId, reference };
      selected.current = reference; readAttempt.current = 0;
      update(owner, { task: current, history: mergeCompletedTask(state.history, current), draft: null, confirmed: null, submissionUnconfirmed: false });
    });
  }
  const readTask = useCallback(() => run(async (client, owner) => {
    if (!selected.current) return;
    const reference = selected.current;
    const task = await client.get(reference); owner.fence();
    if (canvas) { canvasCommand.current = null; uncertainCanvasSubmissions.current.delete(task.id); }
    // The step label is optional: when the progress view cannot be read the status line keeps the generic text.
    let progress: AgentTaskProgress | null = null;
    if (canvas && task.agent === "creative" && task.state === "processing") {
      try { progress = await client.progress(reference); owner.fence(); }
      catch (error) {
        owner.fence();
        console.warn("agent_progress_unavailable", { code: error && typeof error === "object" && "code" in error ? String(error.code) : "unknown" });
      }
    }
    update(owner, { task, history: mergeCompletedTask(state.history, task), submissionUnconfirmed: false, progress });
  }), [run, canvas, update, state.history]);
  const [pollTick, setPollTick] = useState(0);
  const shouldPoll = !!(canvas ? canvasPending(state.task) : pending(state.task));
  useEffect(() => {
    if (!active || state.loading || state.busy || state.error || !shouldPoll) return;
    const timer = setTimeout(() => {
      const owner = currentOwner(); if (!owner) return;
      readAttempt.current++;
      void readTask().finally(() => { if (owner.active && lease.current === owner) setPollTick(value => value + 1); });
    }, canvas ? 2_000 : Math.min(30_000, 2_000 * 2 ** Math.min(readAttempt.current, 4)));
    return () => clearTimeout(timer);
  }, [active, state.loading, state.busy, state.error, state.task?.id, state.task?.taskVersion, shouldPoll, canvas, pollTick, currentOwner, readTask]);

  const saveCreative = (prompt: string, productType: string, constraints?: readonly string[]) => run(async (client, owner) => {
    if (!state.terms) return;
    const command = prepareCreative(client.accountId, createSessionBoundIdempotencyKey(binding, "ai-agent-draft"), state.terms.creative,
      { projectId: createSessionBoundIdempotencyKey(binding, "ai-agent-project"), requestText: prompt.trim(), ...(productType.trim() ? { productType: productType.trim() } : {}), ...(constraints?.length ? { constraints } : {}) });
    const draft = await client.saveDraft(command); owner.fence(); selected.current = null;
    update(owner, { draft, task: null, confirmed: null }); await reloadLists(client, owner);
  });
  // A canvas Generate click owns the whole transaction. Observation never submits work.
  async function generateCanvas(prepare: (client: AgentWorkspaceClient, owner: Lease) => Promise<CreateCommand> | CreateCommand,
    onAccepted?: (task: AgentTask) => void) {
    return run(async (client, owner) => {
      if (!state.terms || pending(state.task) || state.task?.state === "needs_review" || state.loading) return;
      const command = canvasCommand.current ?? await prepare(client, owner);
      owner.fence(); canvasCommand.current = command;
      selected.current = null;
      update(owner, { submissionUnconfirmed: true, task: null, draft: null });
      let stage: "save" | "submit" | "observe" = "save";
      const priorSubmissionUncertain = uncertainCanvasSubmissions.current.has(command.body.idempotencyKey);
      try {
        const draft = await client.saveDraft(command); owner.fence();
        selected.current = commandReference(command);
        update(owner, { draft });
        stage = "submit";
        // A later rejected retry cannot disprove an earlier request still in flight.
        uncertainCanvasSubmissions.current.add(command.body.idempotencyKey);
        const receipt = await client.submitDraft(draft); owner.fence();
        stage = "observe";
        uncertainCanvasSubmissions.current.delete(command.body.idempotencyKey);
        canvasCommand.current = null; readAttempt.current = 0;
        update(owner, { task: receipt.item, draft: null, confirmed: null, submissionUnconfirmed: false });
        onAccepted?.(receipt.item);
        await reloadLists(client, owner);
      } catch (error) {
        owner.fence();
        const failure = error && typeof error === "object" ? error as { code?: unknown; kind?: unknown; status?: unknown } : {};
        const code = typeof failure.code === "string" ? failure.code : "";
        const refreshTerms = stage !== "observe" && ["AI_AGENT_APP_PRICE_CHANGED", "AI_AGENT_DRAFT_EXPIRED"].includes(code);
        const rejectedSelection = stage === "submit" && command.agent === "display"
          && displayAdmissionRejected(error, "mode" in command.body.input ? "try_on" : "work");
        const rejectedQuota = stage === "submit" && failure.kind === "server" && failure.status === 429
          && ["AI_EXPERIENCE_LIMIT", "AI_EXPERIENCE_RATE_LIMIT", "AI_MONTHLY_IDENTITY_QUOTA_EXCEEDED", "AI_DAILY_IDENTITY_QUOTA_EXCEEDED", "AI_REAL_NAME_REQUIRED_FOR_QUOTA", "AI_CREDITS_EXPIRED", "AI_CREDITS_INSUFFICIENT", "AI_DAILY_QUOTA_EXCEEDED", "AI_ACTIVE_LIMIT_EXCEEDED", "AI_OPERATIONS_MONTHLY_LIMIT"].includes(code);
        const rejectedPause = stage === "submit" && failure.kind === "server" && failure.status === 503 && code === "AI_OPERATIONS_PAUSED";
        // Lost receipts and errors from later reads never authorize a new command/key.
        if (!priorSubmissionUncertain && (refreshTerms || rejectedSelection || rejectedQuota || rejectedPause)) {
          rejectedCanvasDrafts.current.add(command.body.idempotencyKey);
          uncertainCanvasSubmissions.current.delete(command.body.idempotencyKey);
          canvasCommand.current = null; selected.current = null;
          update(owner, { draft: null, submissionUnconfirmed: false });
          if (refreshTerms) { const terms = await client.policies(); owner.fence(); update(owner, { terms }); }
        }
        throw error;
      }
    });
  }
  const generateTryOn = (items: readonly TryOnItem[], modelId: string, scene: string) => generateCanvas(client =>
    prepareTryOn(client.accountId, createSessionBoundIdempotencyKey(binding, "ai-agent-draft"), state.terms!.display,
      { mode: "try_on", projectId: createSessionBoundIdempotencyKey(binding, "ai-agent-project"), modelId, items, scene: scene.trim() }));
  const resumeGeneration = (onAccepted?: (task: AgentTask) => void) => generateCanvas(() => { throw Error("AI_AGENT_DRAFT_UNAVAILABLE"); }, onAccepted);
  const generateCreative = (prompt: string, productType: string, constraints?: readonly string[]) => generateCanvas(client =>
    prepareCreative(client.accountId, createSessionBoundIdempotencyKey(binding, "ai-agent-draft"), state.terms!.creative,
      { projectId: createSessionBoundIdempotencyKey(binding, "ai-agent-project"), requestText: prompt.trim(),
        ...(productType.trim() ? { productType: productType.trim() } : {}), ...(constraints?.length ? { constraints } : {}) }));
  const generateDisplay = (sourceTask: AgentTask, modelId: string | null, scene: string, onAccepted?: (task: AgentTask) => void, vehicle?: import("../../shared/ai/agentClient/types.ts").DisplayVehicleSelection) => generateCanvas(async (client, owner) => {
    const { confirmed } = await client.getConfirmedWork(sourceTask.id); owner.fence();
    return prepareDisplay(createSessionBoundIdempotencyKey(binding, "ai-agent-draft"), state.terms!.display, confirmed,
      { modelId, scene: scene.trim(), outputs: modelId ? ["model_display"] : ["scene"], ...(vehicle?{vehicle}:{}) });
  }, onAccepted);
  const confirm = (onConfirmed?: (design: ConfirmedDesign) => void) => run(async (client, owner) => {
    if (!selected.current) return;
    const task = await client.get(selected.current); owner.fence(); update(owner, { task });
    // Source admission is immutable. Reusing its UUID recovers the same confirmation after restart.
    const confirmed = await client.confirm(prepareConfirmation(client.accountId, task.id, task)); owner.fence(); update(owner, { confirmed });
    onConfirmed?.(confirmed);
  });
  const confirmWork = (id: string, onConfirmed: (design: ConfirmedDesign) => void) => run(async (client, owner) => {
    const { confirmed } = await client.getConfirmedWork(id); owner.fence();
    onConfirmed(confirmed);
  });
  const saveDisplay = (modelId: string | null, scene: string) => run(async (client, owner) => {
    if (!state.terms || !state.confirmed) return;
    const command = prepareDisplay(createSessionBoundIdempotencyKey(binding, "ai-agent-draft"), state.terms.display, state.confirmed,
      { modelId, scene: scene.trim(), outputs: modelId ? ["model_display", "scene"] : ["scene"] });
    const draft = await client.saveDraft(command); owner.fence(); selected.current = null;
    update(owner, { draft, task: null }); await reloadLists(client, owner);
  });
  const submit = () => run(async (client, owner) => {
    if (!state.draft) return;
    // Install the known reference before awaiting the receipt, so refresh recovers a committed task.
    selected.current = commandReference(state.draft.command);
    update(owner, { submissionUnconfirmed: true });
    let receipt;
    try { receipt = await client.submitDraft(state.draft); }
    catch (error) {
      owner.fence();
      if (error && typeof error === "object" && "code" in error && typeof error.code === "string"
        && ["AI_AGENT_APP_PRICE_CHANGED", "AI_AGENT_DRAFT_UNAVAILABLE", "AI_AGENT_DRAFT_EXPIRED", "AI_CREDITS_INSUFFICIENT"].includes(error.code)) {
        selected.current = null; update(owner, { submissionUnconfirmed: false });
      }
      throw error;
    }
    owner.fence(); readAttempt.current = 0;
    update(owner, { task: receipt.item, draft: null, confirmed: null, submissionUnconfirmed: false }); await reloadLists(client, owner);
  });
  const cancel = () => run(async (client, owner) => {
    if (!selected.current) return;
    const receipt = await client.cancel(selected.current, selected.current.id); owner.fence(); update(owner, { task: receipt.item }); await reloadLists(client, owner);
  });
  const more = (kind: "history" | "drafts" | "models") => run(async (client, owner) => {
    const after = state[`${kind}After`]; if (!after) return;
    if (kind === "history") { const page = await client.history({ after, ...(projectScoped && projectId ? { projectId } : {}), ...(agent === "display" ? { creative: "confirmed" as const } : {}) }); owner.fence(); update(owner, { history: canvas ? [...state.history, ...page.items.filter(item => !state.history.some(prior => prior.id === item.id))] : page.items, historyAfter: page.nextAfter }); }
    if (kind === "drafts") { const page = await client.drafts(after); owner.fence(); update(owner, { drafts: page.items, draftsAfter: page.nextAfter }); }
    if (kind === "models") { const page = await client.models(after); owner.fence(); update(owner, { models: canvas ? [...state.models, ...page.models.filter(item => !state.models.some(prior => prior.id === item.id))] : page.models, modelsAfter: page.nextAfter }); }
  });
  // The previous client is fenced on blur. Never hand that expired lease to
  // image/catalog readers while a fresh connection is still being established.
  return { ...state, active, client: active && state.owner?.active && state.owner.observation === observation ? state.client : null,
    saveCreative, saveDisplay, confirm, confirmWork, submit, cancel, more, openTask, readTask, generateCreative, generateDisplay, generateTryOn, resumeGeneration,
    dismissError() { const owner = currentOwner(); if (owner && state.error !== null) update(owner, { error: null }); },
    refresh() { const owner = currentOwner(); if (!owner || owner.busy) return;
      if (!state.submissionUnconfirmed) selected.current = state.task && state.client ? taskReference(state.client.accountId, state.task) : null;
      // An explicit refresh (pull or retry) always reads fresh answers, never the 30 s cache.
      clearAgentReads(); owner.eventVersion++; setRevision(value => value + 1); },
    openDraft(draft: AgentDraft) { const owner = currentOwner(); if (!owner || owner.busy || state.submissionUnconfirmed) return;
      selected.current = null; update(owner, { draft, task: null, confirmed: null }); },
    newRequest() { const owner = currentOwner(); if (!owner || owner.busy || state.submissionUnconfirmed) return;
      selected.current = null; update(owner, { draft: null, task: null, confirmed: null, error: null }); },
  };
}
