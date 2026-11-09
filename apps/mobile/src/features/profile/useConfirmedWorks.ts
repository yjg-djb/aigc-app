import { useLayoutEffect, useRef, useState } from "react";
import { connectAgentAppClient } from "../../shared/ai/agentClient/client.ts";
import type { AgentTask } from "../../shared/ai/agentClient/types.ts";
import { useScreenRequestGate } from "../../platform/navigation/ScreenFocus.tsx";

export type ConfirmedWorksClient = Awaited<ReturnType<typeof connectAgentAppClient>>;
type Page = { client: ConfirmedWorksClient; items: readonly AgentTask[]; nextAfter: string | null };
// Confirmed history retains revoked results. The typed decoder guarantees that
// completed creative tasks have a design and asset; only those are openable works.
const isAvailableWork = (item: AgentTask) => item.agent === "creative" && item.state === "completed";
export function useConfirmedWorks(binding: string | null) {
  const { active: focused, revision, client: apiClient, isActive } = useScreenRequestGate(), epoch = useRef(0), flight = useRef(false);
  const [attempt, setAttempt] = useState(0), [page, setPage] = useState<Page | null>(null), [error, setError] = useState(false), [busy, setBusy] = useState(Boolean(binding && focused));
  const scope = `${binding}:${focused}:${revision}:${attempt}`;
  const [observed, setObserved] = useState(scope);
  if (observed !== scope) { setObserved(scope); setPage(null); setError(false); setBusy(Boolean(binding && focused)); }
  useLayoutEffect(() => {
    const ticket = ++epoch.current, controller = new AbortController(); flight.current = false;
    const fence = () => { if (epoch.current !== ticket || !isActive()) throw Error("WORKS_SCOPE_CHANGED"); };
    if (binding && focused) {
      void (async () => {
        const client = await connectAgentAppClient({ transport: { requestWithMetadata: (path, options) => apiClient.requestWithMetadata(path, { ...options, expectedSessionBinding: binding }) }, assertSessionBinding: fence, sessionScope: binding }, controller.signal);
        const next = await client.history({ creative: "confirmed" }, controller.signal); fence();
        setPage({ client, items: next.items.filter(isAvailableWork), nextAfter: next.nextAfter });
      })().catch(() => { if (ticket === epoch.current && isActive()) setError(true); })
        .finally(() => { if (ticket === epoch.current) setBusy(false); });
    }
    const counter = epoch; return () => { counter.current++; controller.abort(); };
  }, [binding, focused, revision, apiClient, isActive, scope]);
  // Only callbacks from the committed visit and exact current page may act.
  // A prior page's callback would otherwise append to its captured older list.
  const committedPage = useRef<{ scope: string; page: Page | null } | null>(null);
  useLayoutEffect(() => {
    const owner = { scope, page }; committedPage.current = owner;
    return () => { if (committedPage.current === owner) committedPage.current = null; };
  }, [scope, page]);
  const ownsPage = () => Boolean(binding && focused && isActive()
    && committedPage.current?.scope === scope && committedPage.current.page === page);
  async function more() {
    if (!ownsPage() || !page?.nextAfter || flight.current || busy) return;
    const ticket = epoch.current; flight.current = true; setBusy(true); setError(false);
    try {
      const next = await page.client.history({ creative: "confirmed", after: page.nextAfter });
      if (ticket !== epoch.current || !ownsPage()) return;
      if (next.items.some(item => page.items.some(prior => prior.id === item.id))) throw Error("WORKS_PAGE_CHANGED");
      setPage({ ...page, items: [...page.items, ...next.items.filter(isAvailableWork)], nextAfter: next.nextAfter });
    } catch { if (ticket === epoch.current && isActive()) setError(true); }
    finally { if (ticket === epoch.current) { flight.current = false; setBusy(false); } }
  }
  return { page: focused ? page : null, busy, error, retry: () => { if (ownsPage()) setAttempt(value => value + 1); }, more };
}
