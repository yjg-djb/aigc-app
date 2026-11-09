import { useState } from "react";

/** Coming back to a screen re-reads its data (a new focus revision), which used to blank it to a loading state and
 * then rebuild it ("返回会跳一下", 2026-11-09). While the same request (`identity`: everything that defines it except
 * the focus revision) is being read again, the result it last showed stays on screen; the fresh result replaces it in
 * place. A different identity (other item, query, account, retry) or an error never reuses an old result.
 *
 * Shown results are only ever the hook's own earlier server results, so nothing is invented; actions keep their own
 * request fencing (they act on the fresh read once it lands). */
export function useKeepWhileLoading<S extends { readonly status: string }>(state: S, identity: string,
  isLoading: (value: S) => boolean, isShowable: (value: S) => boolean): { readonly state: S; readonly revalidating: boolean } {
  const [shown, setShown] = useState<{ readonly identity: string; readonly state: S } | null>(null);
  if (isShowable(state) && (shown?.state !== state || shown.identity !== identity)) setShown({ identity, state });
  else if (shown !== null && !isLoading(state) && !isShowable(state)) setShown(null);
  else if (shown !== null && shown.identity !== identity) setShown(null);
  const revalidating = isLoading(state) && shown !== null && shown.identity === identity;
  return { state: revalidating && shown ? shown.state : state, revalidating };
}
