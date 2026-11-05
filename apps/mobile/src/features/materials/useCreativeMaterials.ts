import { useCallback, useContext, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { AppState } from "react-native";
import { useMobileSession } from "../../platform/auth/MobileSessionProvider.tsx";
import { ScreenFocusContext, useScreenRequestGate } from "../../platform/navigation/ScreenFocus.tsx";
import { createSessionBoundIdempotencyKey } from "../../platform/network/idempotencyKey.ts";
import type { AlbumFile } from "../../platform/media/materials/albumPicker.ts";
import { assertNotAborted } from "../../platform/network/assertNotAborted.ts";
import { createMaterialClient, type CreativeMaterial, type MaterialChoice } from "../../shared/materials/materialClient.ts";
import { materialCopy as copy } from "../../shared/messages/creativeMaterials.ts";
import type { MobileApiClient } from "../../platform/network/apiClient.ts";

type MaterialLease = {binding: string | null; focused: boolean; alive: boolean};
function ownsLease(lease: MaterialLease, owner: MaterialLease): boolean {
  return owner === lease && lease.alive && lease.focused && !!lease.binding;
}

type Pending = {file: AlbumFile; key: string} | {workId: string; key: string} | {ipId: string};

/** Account-owned editor state. Retried uploads retain their original idempotency key. */
export function useCreativeMaterials(limit = 2) {
  const session = useMobileSession(), gate = useScreenRequestGate(), focused = useContext(ScreenFocusContext);
  const [items, setItems] = useState<readonly CreativeMaterial[]>([]);
  const itemsRef = useRef(items);
  const [canRetry, setCanRetry] = useState(false);
  const [busy, setBusy] = useState(false), [progress, setProgress] = useState(0);
  const [error, setError] = useState(""), [choices, setChoices] = useState<readonly MaterialChoice[]>([]);
  const [picker, setPicker] = useState<"works" | "ip" | null>(null);
  const owner = useRef({binding: session.sessionBinding, focused, alive: true});
  const operation = useRef<AbortController | null>(null), pending = useRef<Pending | null>(null);
  const replace = (values: readonly CreativeMaterial[]) => { itemsRef.current = values; setItems(values); };
  useLayoutEffect(() => {
    owner.current = {binding: session.sessionBinding, focused, alive: true};
    operation.current?.abort(); operation.current = null; setBusy(false);
    return () => { owner.current.alive = false; operation.current?.abort(); };
  }, [session.sessionBinding, focused]);
  useEffect(() => { pending.current = null; setCanRetry(false); replace([]); setPicker(null); setChoices([]); setError(""); }, [session.sessionBinding]);
  const api = useMemo(() => {
    const options = {expectedSessionBinding: session.sessionBinding ?? "", auth: "required" as const};
    const client: MobileApiClient = {
      request: (path, input) => gate.client.request(path, {...input, ...options}),
      requestWithMetadata: (path, input) => gate.client.requestWithMetadata(path, {...input, ...options}),
    };
    return createMaterialClient(client);
  }, [gate.client, session.sessionBinding]);

  useEffect(() => {
    if(!gate.active||!items.length)return;
    const lease=owner.current;
    const refresh=async()=>{
      const expired=itemsRef.current.filter(item=>Date.parse(item.previewExpiresAt)<Date.now()+60000);
      if(!expired.length||operation.current)return;
      try{
        const refreshed=await Promise.all(expired.map(item=>api.preview(item.id)));
        if(ownsLease(lease, owner.current))replace(itemsRef.current.map(item=>refreshed.find(v=>v.id===item.id)??item));
      }catch(cause){if(ownsLease(lease, owner.current))setError(cause instanceof Error?cause.message:copy.failure);}
    };
    const timer=setInterval(()=>void refresh(),60000);
    return()=>clearInterval(timer);
  },[api,gate.active,items.length]);

  function add(item: CreativeMaterial) {
    const rest = itemsRef.current.filter(v => v.id !== item.id &&
      (limit !== 2 || v.contentType.startsWith("image/") !== item.contentType.startsWith("image/")));
    if (rest.length >= limit) throw Error("最多添加 " + limit + " 个素材，请先移除一个");
    replace([...rest, item]);
  }
  const run = useCallback(async (work: (signal: AbortSignal, active: () => boolean) => Promise<void>) => {
    const lease = owner.current;
    if (operation.current || !ownsLease(lease, owner.current)) return;
    const controller = new AbortController();
    operation.current = controller; setBusy(true); setError(""); setProgress(0);
    const active = () => ownsLease(lease, owner.current) && operation.current === controller && !controller.signal.aborted;
    const subscription = AppState.addEventListener("change", state => { if (state !== "active") controller.abort(); });
    try { await work(controller.signal, active); }
    catch (cause) { if (ownsLease(lease, owner.current)) setError(controller.signal.aborted ? copy.cancelled : cause instanceof Error ? cause.message : copy.failure); }
    finally {
      subscription.remove();
      if (operation.current === controller) { operation.current = null; if (ownsLease(lease, owner.current)) setBusy(false); }
    }
  }, []);
  async function transfer(p: Pending, signal: AbortSignal, active: () => boolean) {
    let material: CreativeMaterial;
    if ("workId" in p) material = await api.importWork(p.workId, p.key);
    else if ("ipId" in p) {
      material = await api.preview(p.ipId);
      if (!material.contentType.startsWith("image/")) throw Error("IP 素材必须为图片");
    } else {
      const reservation = await api.reserve(p.file, p.key);
      if (!active()) return;
      if (reservation.material) material = reservation.material;
      else {
        const { uploadMaterialFile } = await import("../../platform/network/materialFileUpload.ts");
        await uploadMaterialFile(p.file, reservation.upload, signal, value => { if (active()) setProgress(value); });
        if (!active()) return;
        material = await api.complete(reservation.id);
      }
    }
    assertNotAborted(signal);
    if (!active()) return;
    add(material); pending.current = null; setCanRetry(false); setProgress(1); setPicker(null);
  }
  const restore=useCallback(async(ids: readonly string[])=>{
    if(!ids.length)return;
    await run(async(_signal,active)=>{
      const restored=await Promise.all(ids.map(id=>api.preview(id)));
      if(active()){itemsRef.current=restored;setItems(restored);}
    });
  },[api,run]);
  return {
    items, busy, progress, error, picker, choices, canRetry, restore,
    clear: () => { if (!operation.current) { replace([]); pending.current = null; setCanRetry(false); setError(""); } },
    remove: (id: string) => { if (!operation.current) replace(itemsRef.current.filter(v => v.id !== id)); },
    closePicker: () => setPicker(null),
    retry: () => pending.current ? run((signal, active) => transfer(pending.current!, signal, active)) : Promise.resolve(),
    async album(imagesOnly = false) {
      if (!ownsLease(owner.current, owner.current)) { setError("请先登录后添加素材"); return; }
      // The OS picker backgrounds the app; cancellation applies only to the subsequent upload.
      const lease = owner.current;
      if (operation.current) return;
      const selection = new AbortController(); operation.current = selection; setBusy(true); setError("");
      try {
        const { pickAlbumFile } = await import("../../platform/media/materials/albumPicker.ts");
        const file = await pickAlbumFile(imagesOnly);
        if (!ownsLease(lease, owner.current) || operation.current !== selection || !file) return;
        const p = {file, key: createSessionBoundIdempotencyKey(lease.binding!, "content-draft-create")};
        pending.current = p; setCanRetry(true); operation.current = null;
        await run((signal, active) => transfer(p, signal, active));
      } catch (cause) { if (ownsLease(lease, owner.current)) setError(cause instanceof Error ? cause.message : copy.failure); }
      finally { if (operation.current === selection) { operation.current = null; if (ownsLease(lease, owner.current)) setBusy(false); } }
    },
    async open(kind: "ip" | "works") {
      await run(async (_signal, active) => {
        setPicker(kind); setChoices([]);
        const result = await api.list(kind);
        if (active()) setChoices(result);
      });
    },
    async choose(choice: MaterialChoice) {
      if (!ownsLease(owner.current, owner.current) || operation.current || !picker) return;
      const p: Pending = picker === "works"
        ? {workId: choice.id, key: createSessionBoundIdempotencyKey(session.sessionBinding!, "content-draft-create")}
        : {ipId: choice.id};
      pending.current = p; setCanRetry(true);
      await run((signal, active) => transfer(p, signal, active));
    },
  };
}
export type CreativeMaterialsController = ReturnType<typeof useCreativeMaterials>;
