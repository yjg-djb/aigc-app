import { createContext, useCallback, useContext, useLayoutEffect, useRef, useState, type ReactNode } from "react";

export type MarketInvalidationScope = "following" | "favorites" | "crowdfunding";
type Revisions = Readonly<Record<MarketInvalidationScope, number>>;
const initial: Revisions = { following: 0, favorites: 0, crowdfunding: 0 };
const RevisionContext = createContext<Revisions>(initial);
const InvalidateContext = createContext<(scope: MarketInvalidationScope) => void>(() => undefined);

/** Mounted inside the account-owned tree. These revisions only request authoritative
 * rereads; they contain no product, relationship, reservation or transaction facts. */
export function MarketInvalidationProvider({ children }: { readonly children: ReactNode }) {
  const [revisions, setRevisions] = useState<Revisions>(initial);
  const mounted = useRef(true);
  useLayoutEffect(() => { mounted.current = true; return () => { mounted.current = false; }; }, []);
  const invalidate = useCallback((scope: MarketInvalidationScope) => {
    // A late completion retains this instance's callback, never a later account's.
    if (mounted.current) setRevisions(current => ({ ...current, [scope]: current[scope] + 1 }));
  }, []);
  return <InvalidateContext.Provider value={invalidate}><RevisionContext.Provider value={revisions}>{children}</RevisionContext.Provider></InvalidateContext.Provider>;
}

export function useMarketInvalidationRevision(scope: MarketInvalidationScope): number {
  return useContext(RevisionContext)[scope];
}
export function useInvalidateMarket(): (scope: MarketInvalidationScope) => void {
  return useContext(InvalidateContext);
}
