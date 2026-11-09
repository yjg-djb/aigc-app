import { useEffect, useState } from "react";

/** Loading plan rule 1 (user-approved 2026-11-09): a load that finishes within `delayMs` shows no loading notice at
 * all, so quick reads do not flash a spinner. True only once `active` has stayed true for the whole delay; each new
 * active period starts its own wait. */
export function useDelayedFlag(active: boolean, delayMs = 300): boolean {
  const [period, setPeriod] = useState({ active, id: 0, due: false });
  if (period.active !== active) setPeriod({ active, id: period.id + 1, due: false });
  const id = period.id;
  useEffect(() => {
    if (!active) return;
    const timer = setTimeout(() => setPeriod(current => current.id === id ? { ...current, due: true } : current), delayMs);
    return () => clearTimeout(timer);
  }, [active, id, delayMs]);
  return active && period.active && period.due;
}
