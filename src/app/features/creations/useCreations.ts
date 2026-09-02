import { useCallback, useEffect, useRef, useState } from "react";
import { readStored } from "../../utils/localStorage";
import type { CreatedProductPayload } from "../creation/types";
import { isValidCreationPayload } from "../creation/validation";
import { useAccountState } from "../shared/useAccountState";
import { listCreationPage, saveCreation } from "./api";

const EMPTY_CREATIONS: CreatedProductPayload[] = [];

type CreationsOptions = {
  accountId: string | null;
  cloudModeEnabled: boolean;
  enabled: boolean;
  hasCloudIdentity: boolean;
  onNotice: (message: string) => void;
  presentationDemo: boolean;
};

export function useCreations({
  accountId,
  cloudModeEnabled,
  enabled,
  hasCloudIdentity,
  onNotice,
  presentationDemo,
}: CreationsOptions) {
  const accountKey = presentationDemo ? "demo" : accountId ?? "anonymous";
  const [items, setItems] = useAccountState(
    accountKey,
    () => presentationDemo
      ? readStored<CreatedProductPayload[]>("atelier.demo.creations", []).filter(isValidCreationPayload)
      : EMPTY_CREATIONS,
    EMPTY_CREATIONS,
  );
  const [nextCursor, setNextCursor] = useState<string | null>(null);
  const [pageBusy, setPageBusy] = useState(false);
  const [pageError, setPageError] = useState<string | null>(null);
  const revision = useRef(0);
  const pendingSave = useRef<{ readonly fingerprint: string; readonly key: string } | null>(null);

  useEffect(() => {
    if (presentationDemo) window.localStorage.setItem("atelier.demo.creations", JSON.stringify(items));
  }, [items, presentationDemo]);

  useEffect(() => {
    const currentRevision = ++revision.current;
    pendingSave.current = null;
    queueMicrotask(() => {
      if (revision.current !== currentRevision) return;
      setNextCursor(null);
      setPageError(null);
      setPageBusy(false);
      if (!enabled) return;
      setPageBusy(true);
      void listCreationPage<CreatedProductPayload>()
        .then(page => {
          if (revision.current !== currentRevision) return;
          const validRemoteItems = page.items.map(item => item.payload).filter(isValidCreationPayload);
          setItems(localItems => presentationDemo
            ? [...validRemoteItems, ...localItems.filter(local => !validRemoteItems.some(remote => remote.item.id === local.item.id))]
            : validRemoteItems);
          setNextCursor(page.nextCursor);
        })
        .catch(caught => {
          if (revision.current !== currentRevision) return;
          const message = caught instanceof Error ? caught.message : "账号作品加载失败，请稍后重试";
          setPageError(message);
          if (!presentationDemo) onNotice(message);
        })
        .finally(() => { if (revision.current === currentRevision) setPageBusy(false); });
    });
    return () => { revision.current += 1; };
  }, [accountId, enabled, onNotice, presentationDemo, setItems]);

  const loadMore = useCallback(async () => {
    const cursor = nextCursor;
    if (!enabled || pageBusy || (!cursor && !pageError)) return;
    const currentRevision = revision.current;
    setPageBusy(true);
    setPageError(null);
    try {
      const page = await listCreationPage<CreatedProductPayload>(cursor);
      if (revision.current !== currentRevision) return;
      const valid = page.items.map(item => item.payload).filter(isValidCreationPayload);
      setItems(current => cursor ? [...current, ...valid.filter(item => !current.some(existing => existing.item.id === item.item.id))] : valid);
      setNextCursor(page.nextCursor);
    } catch (caught) {
      if (revision.current !== currentRevision) return;
      const message = caught instanceof Error ? caught.message : "作品续页加载失败，请重试";
      setPageError(message);
      onNotice(message);
    } finally {
      if (revision.current === currentRevision) setPageBusy(false);
    }
  }, [enabled, nextCursor, onNotice, pageBusy, pageError, setItems]);

  const save = async (payload: CreatedProductPayload) => {
    if (presentationDemo) {
      setItems(current => [payload, ...current.filter(item => item.item.id !== payload.item.id)]);
      void saveCreation(payload, crypto.randomUUID()).catch(() => undefined);
      onNotice("演示作品已保存到本机");
      return true;
    }
    if (!cloudModeEnabled || !hasCloudIdentity) {
      onNotice("未连接真实作品服务，草稿已保留");
      return false;
    }
    try {
      const fingerprint = JSON.stringify(payload), previous = pendingSave.current;
      const key = previous?.fingerprint === fingerprint ? previous.key : crypto.randomUUID();
      pendingSave.current = { fingerprint, key };
      const authority = await saveCreation(payload, key);
      if (!isValidCreationPayload(authority.payload)) throw new Error("作品保存后的权威内容无效，请使用同一草稿重试");
      pendingSave.current = null;
      setItems(current => [authority.payload, ...current.filter(item => item.item.id !== authority.payload.item.id)]);
      onNotice("作品已保存到我的创作");
      return true;
    } catch (caught) {
      onNotice(caught instanceof Error ? caught.message : "作品保存失败，草稿已保留");
      return false;
    }
  };

  return { items, save, hasMore: nextCursor !== null, loadMore, pageBusy, pageError };
}
