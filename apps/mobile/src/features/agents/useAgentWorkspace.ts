import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { useScreenRequestGate } from "../../platform/navigation/ScreenFocus.tsx";
import { createSessionBoundIdempotencyKey } from "../../platform/network/idempotencyKey.ts";
import { connectAgentAppClient, commandReference, prepareConfirmation, prepareCreative, prepareDisplay, taskReference,
  type AgentDraft, type AgentKind, type AgentTask, type AgentTerms, type ConfirmedDesign, type SystemModel, type TaskReference } from "../../shared/ai/agentClient/index.ts";
import { agentWorkspaceCopy as copy } from "../../shared/messages/agentWorkspace.ts";

export type AgentWorkspaceClient = Awaited<ReturnType<typeof connectAgentAppClient>>;
type State = {
  scopeKey: string;
  loading: boolean; busy: boolean; error: string | null; client: AgentWorkspaceClient | null;
  terms: Record<AgentKind, AgentTerms> | null; history: readonly AgentTask[]; historyAfter: string | null;
  drafts: readonly AgentDraft[]; draftsAfter: string | null; models: readonly SystemModel[]; modelsAfter: string | null;
  task: AgentTask | null; draft: AgentDraft | null; confirmed: ConfirmedDesign | null;
  submissionUnconfirmed: boolean;
};
const initial = (): State => ({ scopeKey: "", loading: true, busy: false, error: null, client: null, terms: null,
  history: [], historyAfter: null, drafts: [], draftsAfter: null, models: [], modelsAfter: null, task: null, draft: null, confirmed: null, submissionUnconfirmed: false });
type Lease = { client: AgentWorkspaceClient | null; active: boolean; busy: boolean; fence(): void };
export function agentWorkspaceError(error: unknown): string {
  const raw = error && typeof error === "object" ? error as { code?: unknown; kind?: unknown } : {};
  const code = typeof raw.code === "string" ? raw.code : "";
  if (code === "AI_REAL_USER_TRAFFIC_DISABLED") return copy.error.serviceDisabled;
  if (raw.kind === "authentication" || /UNAUTHORIZED|AUTHENTICATION|SESSION/u.test(code)) return copy.error.authentication;
  if (raw.kind === "network" || raw.kind === "timeout" || raw.kind === "offline") return copy.error.offline;
  if (/PRICE|TERMS/u.test(code)) return copy.error.price;
  if (/CREDIT|BALANCE/u.test(code)) return copy.error.credits;
  if (code === "AI_AGENT_DRAFT_LIMIT") return copy.error.limit;
  if (/DRAFT_(UNAVAILABLE|EXPIRED|CURSOR)|TASK_NOT_FOUND/u.test(code)) return copy.error.unavailable;
  return copy.error.generic;
}
const pending = (task: AgentTask | null) => task && ["queued", "processing", "delivering"].includes(task.state);

/** One visible account view owns read snapshots. Only explicit user actions send mutations. */
export function useAgentWorkspace(binding: string, agent: AgentKind, source?: TaskReference) {
  const { active, revision: focusRevision, client: transport, isActive } = useScreenRequestGate();
  const [stored, setState] = useState(initial);
  const [revision, setRevision] = useState(0);
  const scopeKey = `${binding}:${agent}:${focusRevision}:${revision}`;
  const state = stored.scopeKey === scopeKey ? stored : initial();
  const lease = useRef<Lease | null>(null);
  const selected = useRef<TaskReference | null>(source ?? null);
  const readAttempt = useRef(0);
  const update = (patch: Partial<State>) => setState(current => ({ ...current, ...patch }));
  useLayoutEffect(() => {
    if (!active) return;
    const owner: Lease = { client: null, active: true, busy: false,
      fence() { if (!owner.active || lease.current !== owner || !isActive()) throw Error("SCREEN_NOT_ACTIVE"); } };
    lease.current = owner;
    void (async () => {
      try {
        const client = await connectAgentAppClient({ transport: {
          requestWithMetadata: (path, options) => transport.requestWithMetadata(path, { ...options, expectedSessionBinding: binding }),
        }, assertSessionBinding: owner.fence });
        owner.fence(); owner.client = client;
        const [terms, history, drafts, models, observed] = await Promise.all([
          client.policies(), client.history(), client.drafts(), agent === "display" ? client.models() : Promise.resolve({ models: [], nextAfter: null }),
          selected.current ? client.get(selected.current).then(task => ({ task, error: null }), error => ({ task: null, error: agentWorkspaceError(error) }))
            : Promise.resolve({ task: null, error: null }),
        ]);
        owner.fence();
        setState(current => ({ ...current, scopeKey, loading: false, busy: false, error: observed.error, confirmed: null, client, terms,
          history: history.items, historyAfter: history.nextAfter, drafts: drafts.items, draftsAfter: drafts.nextAfter,
          models: models.models, modelsAfter: models.nextAfter, task: observed.task,
          ...(observed.task ? { draft: null, submissionUnconfirmed: false } : {}) }));
      } catch (error) { if (owner.active) update({ scopeKey, loading: false, busy: false, client: null, confirmed: null, error: agentWorkspaceError(error) }); }
    })();
    return () => { owner.active = false; if (lease.current === owner) lease.current = null; };
  }, [binding, agent, active, transport, isActive, scopeKey]);

  async function run(operation: (client: AgentWorkspaceClient, owner: Lease) => Promise<void>) {
    const owner = lease.current;
    if (!owner?.client || owner.busy || !owner.active || !isActive()) return;
    owner.busy = true; update({ busy: true, error: null });
    try { await operation(owner.client, owner); }
    catch (error) { if (owner.active) update({ error: agentWorkspaceError(error) }); }
    finally { if (owner.active) { owner.busy = false; update({ busy: false }); } }
  }
  async function reloadLists(client: AgentWorkspaceClient, owner: Lease) {
    const [history, drafts] = await Promise.all([client.history(), client.drafts()]); owner.fence();
    update({ history: history.items, historyAfter: history.nextAfter, drafts: drafts.items, draftsAfter: drafts.nextAfter });
  }
  function openTask(task: AgentTask) {
    if (state.submissionUnconfirmed && task.id !== selected.current?.id) return;
    void run(async (client, owner) => {
      const reference = taskReference(client.accountId, task), current = await client.get(reference); owner.fence();
      selected.current = reference; readAttempt.current = 0;
      update({ task: current, draft: null, confirmed: null, submissionUnconfirmed: false });
    });
  }
  const readTask = () => run(async (client, owner) => {
    if (!selected.current) return;
    const task = await client.get(selected.current); owner.fence(); update({ task });
  });
  useEffect(() => {
    if (!active || state.loading || state.busy || state.error || !pending(state.task)) return;
    const timer = setTimeout(() => { readAttempt.current++; void readTask(); }, Math.min(30_000, 2_000 * 2 ** Math.min(readAttempt.current, 4)));
    return () => clearTimeout(timer);
  });

  const saveCreative = (prompt: string, productType: string) => run(async (client, owner) => {
    if (!state.terms) return;
    const command = prepareCreative(client.accountId, createSessionBoundIdempotencyKey(binding, "ai-agent-draft"), state.terms.creative,
      { projectId: createSessionBoundIdempotencyKey(binding, "ai-agent-project"), requestText: prompt.trim(), ...(productType.trim() ? { productType: productType.trim() } : {}) });
    const draft = await client.saveDraft(command); owner.fence(); selected.current = null;
    update({ draft, task: null, confirmed: null }); await reloadLists(client, owner);
  });
  const confirm = () => run(async (client, owner) => {
    if (!selected.current) return;
    const task = await client.get(selected.current); owner.fence(); update({ task });
    // Source admission is immutable. Reusing its UUID recovers the same confirmation after restart.
    const confirmed = await client.confirm(prepareConfirmation(client.accountId, task.id, task)); owner.fence(); update({ confirmed });
  });
  const saveDisplay = (modelId: string | null, scene: string) => run(async (client, owner) => {
    if (!state.terms || !state.confirmed) return;
    const command = prepareDisplay(createSessionBoundIdempotencyKey(binding, "ai-agent-draft"), state.terms.display, state.confirmed,
      { modelId, scene: scene.trim(), outputs: modelId ? ["model_display", "scene"] : ["scene"] });
    const draft = await client.saveDraft(command); owner.fence(); selected.current = null;
    update({ draft, task: null }); await reloadLists(client, owner);
  });
  const submit = () => run(async (client, owner) => {
    if (!state.draft) return;
    // Install the known reference before awaiting the receipt, so refresh recovers a committed task.
    selected.current = commandReference(state.draft.command);
    update({ submissionUnconfirmed: true });
    let receipt;
    try { receipt = await client.submitDraft(state.draft); }
    catch (error) {
      owner.fence();
      if (error && typeof error === "object" && "code" in error && typeof error.code === "string"
        && ["AI_AGENT_APP_PRICE_CHANGED", "AI_AGENT_DRAFT_UNAVAILABLE", "AI_AGENT_DRAFT_EXPIRED", "AI_CREDITS_INSUFFICIENT"].includes(error.code)) {
        selected.current = null; update({ submissionUnconfirmed: false });
      }
      throw error;
    }
    owner.fence(); readAttempt.current = 0;
    update({ task: receipt.item, draft: null, confirmed: null, submissionUnconfirmed: false }); await reloadLists(client, owner);
  });
  const cancel = () => run(async (client, owner) => {
    if (!selected.current) return;
    const receipt = await client.cancel(selected.current, selected.current.id); owner.fence(); update({ task: receipt.item }); await reloadLists(client, owner);
  });
  const more = (kind: "history" | "drafts" | "models") => run(async (client, owner) => {
    const after = state[`${kind}After`]; if (!after) return;
    if (kind === "history") { const page = await client.history({ after }); owner.fence(); update({ history: page.items, historyAfter: page.nextAfter }); }
    if (kind === "drafts") { const page = await client.drafts(after); owner.fence(); update({ drafts: page.items, draftsAfter: page.nextAfter }); }
    if (kind === "models") { const page = await client.models(after); owner.fence(); update({ models: page.models, modelsAfter: page.nextAfter }); }
  });
  return { ...state, active, client: active ? state.client : null,
    saveCreative, saveDisplay, confirm, submit, cancel, more, openTask, readTask,
    refresh() { if (!state.submissionUnconfirmed) selected.current = state.task && state.client ? taskReference(state.client.accountId, state.task) : null; setRevision(value => value + 1); },
    openDraft(draft: AgentDraft) { if (state.busy || state.submissionUnconfirmed) return; selected.current = null; update({ draft, task: null, confirmed: null }); },
    newRequest() { if (state.busy || state.submissionUnconfirmed) return; selected.current = null; update({ draft: null, task: null, confirmed: null, error: null }); },
  };
}
