import { useLayoutEffect, useRef, useState } from "react";
import type { AgentWorkspaceClient } from "../agents/useAgentWorkspace.ts";
import type { DisplayVehicleSelection, TryOnSource, VehicleProductInput, VehicleProductSource } from "../../shared/ai/agentClient/index.ts";

type State = { readonly binding: string; readonly item: VehicleProductSource | null; readonly vehicle: DisplayVehicleSelection | null };
const empty = (binding: string): State => ({ binding, item: null, vehicle: null });

/** Never apply an asynchronous source lookup after the account, screen or selection changes. */
export function useVehicleProductSelection(client: AgentWorkspaceClient | null, binding: string, active: boolean) {
  const [stored, setStored] = useState<State>(() => empty(binding)), state = stored.binding === binding ? stored : empty(binding);
  const current = useRef<State>(state), revision = useRef(0);
  useLayoutEffect(() => {
    if (current.current.binding !== binding) {
      current.current = empty(binding);
      revision.current++;
    }
  }, [binding]);
  const lease = useRef<{ client: AgentWorkspaceClient; active: boolean; controller: AbortController } | null>(null);
  useLayoutEffect(() => {
    if (!client || !active) return;
    const owner = { client, active: true, controller: new AbortController() }; lease.current = owner;
    return () => { owner.active = false; owner.controller.abort(); if (lease.current === owner) lease.current = null; };
  }, [client, binding, active]);
  const update = (next: State) => { current.current = next; setStored(next); };
  return { ...state,
    current: () => current.current.binding === binding ? current.current : empty(binding),
    version: () => revision.current,
    async select(source: TryOnSource, id: string, valid: () => boolean = () => true, expectedProductKey?: string) {
      const owner = lease.current, turn = revision.current;
      if (!owner?.active || owner.client !== client) return false;
      const item = await owner.client.vehicleProductSource(source, id, owner.controller.signal);
      if (!owner.active || lease.current !== owner || revision.current !== turn || !valid() || (expectedProductKey && item.productKey !== expectedProductKey)) return false;
      revision.current++; update({ binding, item, vehicle: null }); return true;
    },
    async restore(intent: VehicleProductInput, valid: () => boolean = () => true) {
      const owner = lease.current, turn = revision.current;
      if (!owner?.active || owner.client !== client) return false;
      const item = await owner.client.vehicleProductSource(intent.item.source, intent.item.id, owner.controller.signal);
      if (!owner.active || lease.current !== owner || revision.current !== turn || !valid()) return false;
      revision.current++; update({ binding, item, vehicle: intent.vehicle }); return true;
    },
    clear() { revision.current++; update(empty(binding)); },
    restoreSnapshot(item: VehicleProductSource | null, vehicle: DisplayVehicleSelection | null) {
      if (item && !lease.current?.active) return false;
      revision.current++;
      update(item ? { binding, item, vehicle } : empty(binding));
      return true;
    },
    selectVehicle(vehicle: DisplayVehicleSelection | null) {
      if (!lease.current?.active || !current.current.item) return;
      revision.current++; update({ ...current.current, vehicle });
    },
  };
}
