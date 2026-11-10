import type { ReactNode } from "react";
import { RetainedEntry } from "../../platform/navigation/RetainedEntry.tsx";
import { useScreenActivity } from "../../platform/navigation/ScreenFocus.tsx";

/** Lazy, account-owned panes. A child may never regain focus while its parent is hidden. */
export function MarketRetainedPane({ selected, children }: { readonly selected: boolean; readonly children: ReactNode }) {
  const parentActive = useScreenActivity();
  return <RetainedEntry selected={selected} focused={parentActive && selected}>{children}</RetainedEntry>;
}
