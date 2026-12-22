import { useCallback, useSyncExternalStore, useContext, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { AppState } from "react-native";
import { useMobileSession } from "../../platform/auth/MobileSessionProvider.tsx";
import { ScreenFocusContext, useScreenActivity } from "../../platform/navigation/ScreenFocus.tsx";
import { assertNotAborted } from "../../platform/network/assertNotAborted.ts";
import { createSessionBoundIdempotencyKey } from "../../platform/network/idempotencyKey.ts";
import { mobileApi } from "../../shared/api/mobileApi.ts";
import { createPersonalPhotoClient, type PersonalPhoto } from "../../shared/ai/agentClient/personPhotos.ts";
import { createPersonalPhotoTransfer } from "../../shared/ai/personalPhotoTransfer.ts";
import { studioModelsCopy as copy } from "../../shared/messages/studioModels.ts";
import { usePrivatePreview } from "../agents/usePrivatePreview.ts";


// Each session/focus change gets its own fence, including while a native picker is open.
function photoLease(binding: string | null, focused: boolean) {
  let mounted = false;
  const owns = () => mounted && focused && !!binding;
  const api = createPersonalPhotoClient({ requestWithMetadata: (path, options) => mobileApi.requestWithMetadata(path,
    { ...options, expectedSessionBinding: binding ?? "" }) }, () => {
    if (!owns() || AppState.currentState !== "active") throw Error("PERSONAL_PHOTO_SESSION_INACTIVE");
  });
  return { binding, api, owns, mount() { mounted = true; }, release() { mounted = false; } };
}

function useUnexpired(expiresAt: string | undefined, active: boolean) {
  const deadline = expiresAt ? Date.parse(expiresAt) : 0;
  const subscribe = useCallback((notify: () => void) => {
    const delay = deadline - Date.now();
    if (!active || delay <= 0) return () => {};
    const timer = setTimeout(notify, delay);
    return () => clearTimeout(timer);
  }, [active, deadline]);
  return useSyncExternalStore(subscribe, () => deadline > Date.now());
}

type Snapshot = { binding: string | null; focused: boolean; photo: PersonalPhoto | null; busy: boolean; error: string; wantsSelection: boolean; deleting: boolean };
/** The OS picker may background the app; transfer and preview may not. No photo survives an account replacement. */
export function usePersonalPhoto() {
  const session = useMobileSession(), binding = session.sessionBinding;
  const focused = useContext(ScreenFocusContext), active = useScreenActivity();
  // The grant identifies this choice, so re-checking cannot revive a previous picker or retry.
  const grant = useRef<symbol | null>(null);
  const [consent, setConsent] = useState<symbol | null>(null);
  const accepted = consent !== null;
  const permitted = () => consent !== null && grant.current === consent;
  const [hasPending, setHasPending] = useState(false);
  const [current, setState] = useState<Snapshot>({ binding, focused, photo: null, busy: false, error: "", wantsSelection: false, deleting: false });
  if (current.binding !== binding) {
    setConsent(null);
    setHasPending(false);
    setState({ binding, focused, photo: null, busy: false, error: "", wantsSelection: false, deleting: false });
  } else if (current.focused !== focused) {
    setState({ ...current, focused, busy: false });
  }
  const lease = useMemo(() => photoLease(binding, focused), [binding, focused]);
  const { api } = lease;
  const inspected = useRef<string | null>(null);
  const operation = useRef<AbortController | null>(null);
  const pending = useRef<ReturnType<typeof createPersonalPhotoTransfer> | null>(null);
  useLayoutEffect(() => {
    lease.mount();
    return () => { lease.release(); operation.current?.abort(); operation.current = null; };
  }, [lease]);
  useLayoutEffect(() => () => {
    inspected.current = null;
    pending.current?.dispose();
    pending.current = null;
    grant.current = null;
  }, [binding]);
  const photo = current.photo;
  const photoId = photo?.id, expiresAt = photo?.expiresAt;
  const unexpired = useUnexpired(expiresAt, active);
  const usable = photo?.state === "available" && !current.deleting && unexpired;
  const image = usePrivatePreview(active && usable ? api : null, photo?.id ?? "", signal => api.image(photo!.id, signal), copy.imageError);
  async function run(work: (signal: AbortSignal, publish: (photo: PersonalPhoto) => void) => Promise<void>, failure: string) {
    if (operation.current || !lease.owns() || !active) return;
    const controller = new AbortController(); operation.current = controller;
    setState(value => ({ ...value, busy: true, error: "" }));
    const subscription = AppState.addEventListener("change", value => { if (value !== "active") controller.abort(); });
    const publish = (next: PersonalPhoto) => { if (lease.owns() && !controller.signal.aborted) setState(value => ({ ...value, photo: next })); };
    try { await work(controller.signal, publish); }
    catch { if (lease.owns() && operation.current === controller) setState(value => ({ ...value, error: failure })); }
    finally { subscription.remove(); if (operation.current === controller) { operation.current = null; if (lease.owns()) setState(value => ({ ...value, busy: false })); } }
  }
  function setAccepted(next: boolean) {
    if (!lease.owns() || next === (grant.current !== null)) return;
    grant.current = next ? Symbol() : null;
    setConsent(grant.current);
    if (!next) {
      const transferring = pending.current !== null || !photo && !inspected.current;
      if (transferring && !current.deleting) {
        operation.current?.abort();
        operation.current = null;
        setState(value => ({ ...value, error: "", busy: false, wantsSelection: false }));
      }
      pending.current?.dispose();
      pending.current = null;
      setHasPending(false);
    }
  }
  const retry = () => run(async (signal, publish) => {
    if (!pending.current) {
      const id = photo?.id ?? inspected.current;
      if (id) publish(await api.status(id, signal));
      else setState(value => ({ ...value, error: "" }));
      return;
    }
    if (!permitted() || current.deleting) return;
    const transfer = pending.current;
    const result = await transfer.run(api, signal, publish);
    if (!permitted() || pending.current !== transfer || signal.aborted) return;
    if (result.state === "available") { pending.current.dispose(); pending.current = null; setHasPending(false); }
  }, copy.uploadError);
  // Read-only revalidation on return to the screen. No automatic moderation retry.
  useEffect(() => {
    if (!active || !photoId || operation.current) return;
    const controller = new AbortController();
    void api.status(photoId, controller.signal).then(value => {
      if (lease.owns() && !controller.signal.aborted) setState(current => current.photo?.id === value.id ? { ...current, photo: value } : current);
    }, () => { if (lease.owns() && !controller.signal.aborted) setState(value => ({ ...value, error: copy.unavailable })); });
    return () => controller.abort();
  }, [active, api, lease, photoId, unexpired]);
  return { ...current, accepted, hasPending, usable: !!usable, image,
    setAccepted, acknowledgeSelection: () => setState(value => ({ ...value, wantsSelection: false })),
    use: () => { if (usable && !operation.current) setState(value => ({ ...value, wantsSelection: true })); },
    retry,
    async choose() {
      if (!lease.owns()) {
        if (!lease.binding) setState(value => ({ ...value, error: copy.signIn }));
        return;
      }
      if (!permitted() || pending.current || operation.current || photo && photo.state !== "revoked" && photo.state !== "expired") return;
      const controller = new AbortController(); operation.current = controller;
      setState(value => ({ ...value, busy: true, error: "" }));
      try {
        const { personalPhotoGallery } = await import("../../platform/media/personalPhotoGallery.ts");
        const canChoose = () => lease.owns() && permitted() && operation.current === controller && !controller.signal.aborted;
        if (!canChoose()) return;
        const selection = await personalPhotoGallery.choose({ consentAccepted: accepted, assertSessionBinding: () => { if (!canChoose()) throw Error("PHOTO_OWNER_CHANGED"); } });
        if (!selection) return;
        if (!canChoose()) { selection.bytes.fill(0); return; }
        pending.current = createPersonalPhotoTransfer(selection, createSessionBoundIdempotencyKey(lease.binding, "personal-photo-upload"));
        setHasPending(true);
        setState(value => ({ ...value, wantsSelection: true, deleting: false }));
        operation.current = null;
        await retry();
      } catch { if (lease.owns() && permitted() && !controller.signal.aborted) setState(value => ({ ...value, error: copy.invalidFile })); }
      finally { if (operation.current === controller) { operation.current = null; if (lease.owns()) setState(value => ({ ...value, busy: false })); } }
    },
    remove: () => run(async (signal, publish) => {
      const target = photo ?? pending.current?.photo;
      setState(value => ({ ...value, deleting: true, wantsSelection: false }));
      if (target) {
        const removed = await api.revoke(target.id, signal); publish(removed);
        if (removed.state !== "revoked") throw Error("PHOTO_DELETE_UNCONFIRMED");
      }
      assertNotAborted(signal);
      pending.current?.dispose(); pending.current = null; inspected.current = null;
      setHasPending(false); grant.current = null; setConsent(null);
      setState(value => ({ ...value, photo: null, deleting: false }));
    }, copy.removeError),
    inspect: (id: string) => { inspected.current = id; return run(async (signal, publish) => { publish(await api.status(id, signal)); }, copy.unavailable); },
    refresh: () => run(async (signal, publish) => {
      if (!photo) return;
      const value = await api.status(photo.id, signal);
      publish(value.state === "reviewing" || value.state === "publishing" ? await api.complete(photo.id, signal) : value);
    }, copy.unavailable),
  };
}
export type PersonalPhotoController = ReturnType<typeof usePersonalPhoto>;
