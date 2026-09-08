import { useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { paymentRuntime, type PaymentRuntime } from "./paymentRuntime.ts";
import { createPaymentRecoveryOwner } from "./paymentRecoveryOwner.ts";

import { PaymentSessionContext } from "./usePaymentSession.ts";

/** Mount above pages inside the account-owned navigation subtree. No process persistence. */
export function PaymentSessionProvider({ binding, runtime = paymentRuntime, children }: {
  readonly binding: string | null; readonly runtime?: PaymentRuntime; readonly children: ReactNode;
}) {
  const [scope, setScope] = useState(() => ({ binding, runtime, owner: createPaymentRecoveryOwner(binding) }));
  const lifetime = useRef({ generation: 0 });
  const committed = useRef<typeof scope | null>(null);
  let current = scope;
  if (scope.binding !== binding || scope.runtime !== runtime) {
    current = { binding, runtime, owner: createPaymentRecoveryOwner(binding) };
    setScope(current);
  }
  useLayoutEffect(() => {
    // Speculative renders may suspend or be abandoned. Only a committed replacement
    // may destroy the scope still used by the currently visible page.
    if (committed.current !== current) committed.current?.owner.dispose();
    committed.current = current;
    const counter = lifetime.current;
    const generation = ++counter.generation;
    // Child controllers dispose synchronously. Preserve references through React's effect replay;
    // actual subtree removal clears them at the next microtask. Committed changes clear above.
    return () => { queueMicrotask(() => { if (counter.generation === generation) current.owner.dispose(); }); };
  }, [current]);
  return <PaymentSessionContext.Provider value={current}>{children}</PaymentSessionContext.Provider>;
}
