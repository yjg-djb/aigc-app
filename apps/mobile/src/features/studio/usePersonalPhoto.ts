import { useContext, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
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

type Lease = { binding: string | null; focused: boolean; alive: boolean };
type Snapshot = { binding: string | null; photo: PersonalPhoto | null; busy: boolean; error: string; wantsSelection: boolean; deleting: boolean };
/** The OS picker may background the app; transfer and preview may not. No photo survives an account replacement. */
export function usePersonalPhoto() {
  const session = useMobileSession(), binding = session.sessionBinding;
  const focused = useContext(ScreenFocusContext), active = useScreenActivity();
  const [accepted, setAccepted] = useState(false);
  const [state, setState] = useState<Snapshot>({ binding, photo: null, busy: false, error: "", wantsSelection: false, deleting: false });
  const lease = useMemo<Lease>(() => ({ binding, focused, alive: true }), [binding, focused]);
  const owner = useRef<Lease>(lease);
  const inspected = useRef<string | null>(null);
  const operation = useRef<AbortController | null>(null);
  const pending = useRef<ReturnType<typeof createPersonalPhotoTransfer> | null>(null);
  const owns = (lease: Lease) => lease === owner.current && lease.alive && lease.focused && !!lease.binding;
  useLayoutEffect(() => {
    const changedAccount = owner.current.binding !== binding;
    owner.current = lease; lease.alive = true;
    operation.current = null;
    if (changedAccount) { inspected.current = null; pending.current?.dispose(); pending.current = null; setAccepted(false); setState({ binding, photo: null, busy: false, error: "", wantsSelection: false, deleting: false }); }
    else setState(value => ({ ...value, busy: false }));
    return () => { lease.alive = false; operation.current?.abort(); };
  }, [binding, focused, lease]);
  useEffect(() => () => { pending.current?.dispose(); pending.current = null; }, []);
  const api = useMemo(() => {
    const fence = () => { if (!owns(lease) || AppState.currentState !== "active") throw Error("PERSONAL_PHOTO_SESSION_INACTIVE"); };
    return createPersonalPhotoClient({ requestWithMetadata: (path, options) => mobileApi.requestWithMetadata(path,
      { ...options, expectedSessionBinding: binding ?? "" }) }, fence);
  }, [binding, focused, lease]);
  const current = state.binding === binding ? state : { ...state, photo: null, busy: false, error: "", wantsSelection: false, deleting: false };
  const photo = current.photo;
  const usable = photo?.state === "available" && !current.deleting && Date.parse(photo.expiresAt) > Date.now();
  const image = usePrivatePreview(active && usable ? api : null, photo?.id ?? "", signal => api.image(photo!.id, signal), copy.imageError);
  async function run(work: (signal: AbortSignal, publish: (photo: PersonalPhoto) => void) => Promise<void>, failure: string) {
    const lease = owner.current;
    if (operation.current || !owns(lease) || !active) return;
    const controller = new AbortController(); operation.current = controller;
    setState(value => ({ ...value, busy: true, error: "" }));
    const subscription = AppState.addEventListener("change", value => { if (value !== "active") controller.abort(); });
    const publish = (next: PersonalPhoto) => { if (owns(lease) && !controller.signal.aborted) setState(value => ({ ...value, photo: next })); };
    try { await work(controller.signal, publish); }
    catch { if (owns(lease)) setState(value => ({ ...value, error: failure })); }
    finally { subscription.remove(); if (operation.current === controller) { operation.current = null; if (owns(lease)) setState(value => ({ ...value, busy: false })); } }
  }
  const retry = () => run(async (signal, publish) => {
    if (!pending.current) {
      const id = photo?.id ?? inspected.current;
      if (id) publish(await api.status(id, signal));
      else setState(value => ({ ...value, error: "" }));
      return;
    }
    const result = await pending.current.run(api, signal, publish);
    if (result.state === "available") { pending.current.dispose(); pending.current = null; }
  }, copy.uploadError);
  // Read-only revalidation on return to the screen. No automatic moderation retry.
  useEffect(() => {
    if (!active || !photo || operation.current) return;
    const lease = owner.current, controller = new AbortController();
    const refresh = () => { void api.status(photo.id, controller.signal).then(value => {
      if (owns(lease) && !controller.signal.aborted) setState(current => current.photo?.id === value.id ? { ...current, photo: value } : current);
    }, () => { if (owns(lease) && !controller.signal.aborted) setState(value => ({ ...value, error: copy.unavailable })); }); };
    refresh(); const timer = setTimeout(refresh, Math.max(1, Date.parse(photo.expiresAt) - Date.now()));
    return () => { controller.abort(); clearTimeout(timer); };
  }, [active, api, photo?.id]);
  return { ...current, accepted, hasPending: pending.current !== null, usable: !!usable, image,
    setAccepted, acknowledgeSelection: () => setState(value => ({ ...value, wantsSelection: false })),
    use: () => { if (usable && !operation.current) setState(value => ({ ...value, wantsSelection: true })); },
    retry,
    async choose() {
      const lease = owner.current;
      if (!owns(lease)) { setState(value => ({ ...value, error: copy.signIn })); return; }
      if (!accepted || pending.current || operation.current || photo && photo.state !== "revoked" && photo.state !== "expired") return;
      const controller = new AbortController(); operation.current = controller;
      setState(value => ({ ...value, busy: true, error: "" }));
      try {
        const { personalPhotoGallery } = await import("../../platform/media/personalPhotoGallery.ts");
        const selection = await personalPhotoGallery.choose({ consentAccepted: accepted, assertSessionBinding: () => { if (!owns(lease)) throw Error("PHOTO_OWNER_CHANGED"); } });
        if (!selection) return;
        if (!owns(lease) || operation.current !== controller) { selection.bytes.fill(0); return; }
        pending.current = createPersonalPhotoTransfer(selection, createSessionBoundIdempotencyKey(lease.binding, "personal-photo-upload"));
        setState(value => ({ ...value, wantsSelection: true, deleting: false }));
        operation.current = null;
        await retry();
      } catch { if (owns(lease)) setState(value => ({ ...value, error: copy.invalidFile })); }
      finally { if (operation.current === controller) { operation.current = null; if (owns(lease)) setState(value => ({ ...value, busy: false })); } }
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
