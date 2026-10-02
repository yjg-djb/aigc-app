import { useLayoutEffect, useRef, useState } from "react";
import type { AgentWorkspaceClient } from "../agents/useAgentWorkspace.ts";

type Target = { id: string; title: string; phase: "menu" | "confirm" | "deleting" | "unknown" };
/** Screen-owned mutation. Only an owned server receipt removes a card; reads never retry DELETE. */
export function useSavedWorkRemoval(client: AgentWorkspaceClient | null, blocked: boolean,
  reconcile: (id: string, removed: boolean) => void) {
  const [target, setTarget] = useState<Target | null>(null);
  const pending = useRef<{ active: boolean; abort: AbortController } | null>(null);
  const current = useRef({ client, blocked, reconcile });
  useLayoutEffect(() => { current.current = { client, blocked, reconcile }; });
  useLayoutEffect(() => () => {
    const request = pending.current;
    if (!request) return;
    request.active = false; request.abort.abort(); pending.current = null;
    setTarget(value => value?.phase === "deleting" ? { ...value, phase: "unknown" } : value);
  }, [client]);
  return {
    target, locked: target !== null, busy: target?.phase === "deleting",
    canRemove: !!client && !blocked,
    open(id: string, title: string) {
      if (!current.current.client || current.current.blocked || pending.current || target) return;
      setTarget({ id, title, phase: "menu" });
    },
    ask() { setTarget(value => value?.phase === "menu" ? { ...value, phase: "confirm" } : value); },
    close() {
      if (pending.current) return;
      if (target?.phase === "unknown") current.current.reconcile(target.id, false);
      setTarget(null);
    },
    async remove() {
      if (!target || !["confirm", "unknown"].includes(target.phase) || !client
        || current.current.client !== client || current.current.blocked || pending.current) return;
      const request = { active: true, abort: new AbortController() };
      pending.current = request; setTarget({ ...target, phase: "deleting" });
      try {
        await client.removeWork(target.id, request.abort.signal);
        if (!request.active) return;
        pending.current = null; setTarget(null); current.current.reconcile(target.id, true);
      } catch {
        // A lost reply may follow a committed revocation. Do not report success or automatically resend.
        if (request.active) setTarget({ ...target, phase: "unknown" });
      } finally { if (pending.current === request) pending.current = null; }
    },
  };
}
