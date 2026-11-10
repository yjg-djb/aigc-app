import { useCallback, useLayoutEffect, useRef, useState } from "react";
import { useMobileSession } from "../../platform/auth/MobileSessionProvider.tsx";
import { useLoginRedirect } from "../../platform/navigation/LoginRedirect.tsx";
import { useScreenRequestGate } from "../../platform/navigation/ScreenFocus.tsx";
import { MobileApiError, isMobileApiError } from "../../platform/network/apiError.ts";
import { createSessionBoundIdempotencyKey } from "../../platform/network/idempotencyKey.ts";
import { mobileApiConfiguration } from "../../shared/config/mobileRuntime.ts";
import { createPublicContentRepository } from "../../shared/content/publicContentRepository.ts";
import { useInvalidateMarket } from "../../shared/catalog/MarketInvalidationProvider.tsx";
import { publicEntityCopy as copy } from "../../shared/messages/publicEntity.ts";

/** Follow or unfollow a creator, which is how a store is followed (its single linked creator).
 * The receipt only ends the request; onSettled rereads the profile, which stays the authority for state and counts.
 * `authority` is the object the reread replaces (the profile): until it changes the confirmed change is shown. */
export function useCreatorFollow(creatorId: string | null, following: boolean, authority: unknown, onSettled: () => Promise<void> | void) {
  const session = useMobileSession();
  const redirectToLogin = useLoginRedirect();
  const gate = useScreenRequestGate();
  const invalidate = useInvalidateMarket();
  const flight = useRef<{ invalidate(): void } | null>(null);
  useLayoutEffect(() => () => { flight.current?.invalidate(); }, [gate.active, session.sessionBinding, creatorId, invalidate]);
  const [pending, setPending] = useState<{ readonly desired: boolean } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [confirmed, setConfirmed] = useState<{ readonly desired: boolean; readonly authority: unknown } | null>(null);
  if (confirmed && confirmed.authority !== authority) setConfirmed(null);
  // An uncertain outcome retries the same change with the same key; a different change gets a new key.
  const attempt = useRef<{ readonly desired: boolean; readonly key: string } | null>(null);
  const toggle = useCallback(async () => {
    if (!creatorId || pending) return;
    if (session.status !== "authenticated") { (redirectToLogin ?? (session.status === "unverified" ? session.verify : session.signIn))(); return; }
    const desired = !(confirmed ? confirmed.desired : following);
    setError(null);
    const previousAttempt = attempt.current !== null;
    const currentFlight = { invalidate: () => invalidate("following") };
    let invalidateOnFinish = false;
    try {
      const key = attempt.current?.desired === desired ? attempt.current.key : createSessionBoundIdempotencyKey(session.sessionBinding, "content-follow");
      attempt.current = { desired, key };
      setPending({ desired });
      const repository = createPublicContentRepository(gate.client, { publicAssetOrigin: mobileApiConfiguration.status === "configured" ? new URL(mobileApiConfiguration.baseUrl).origin : undefined });
      flight.current = currentFlight;
      invalidateOnFinish = true; currentFlight.invalidate();
      const receipt = await repository.setFollow(creatorId, desired, key);
      if (receipt.value !== desired) throw new MobileApiError({ kind: "protocol", code: "FOLLOW_RECEIPT_MISMATCH", message: copy.followUnconfirmed });
      attempt.current = null;
      setConfirmed({ desired, authority });
    } catch (failure) {
      if (!previousAttempt && isMobileApiError(failure) && ["server", "authentication"].includes(failure.kind)
        && failure.status !== null && failure.status >= 400 && failure.status < 500 && ![408, 429].includes(failure.status)) invalidateOnFinish = false;
      setError(failure instanceof MobileApiError && failure.kind !== "protocol" ? failure.message : copy.followUnconfirmed);
      return;
    } finally {
      if (invalidateOnFinish) currentFlight.invalidate();
      if (flight.current === currentFlight) flight.current = null;
      setPending(null);
    }
    try { await onSettled(); } catch { setError(copy.followRereadFailed); }
  }, [authority, confirmed, creatorId, following, gate.client, invalidate, onSettled, pending, redirectToLogin, session]);
  return { following: pending ? pending.desired : confirmed ? confirmed.desired : following, busy: pending !== null, error, toggle, available: creatorId !== null };
}
