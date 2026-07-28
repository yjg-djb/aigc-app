import { useEffect } from "react";
import { readStored } from "../../utils/localStorage";
import type { CreatedProductPayload } from "../creation/types";
import { isValidCreationPayload } from "../creation/validation";
import { useAccountState } from "../shared/useAccountState";
import { listCreations, saveCreation } from "./api";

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

  useEffect(() => {
    if (presentationDemo) window.localStorage.setItem("atelier.demo.creations", JSON.stringify(items));
  }, [items, presentationDemo]);

  useEffect(() => {
    if (!enabled) return;
    let active = true;
    listCreations<CreatedProductPayload>()
      .then(remoteItems => {
        if (!active) return;
        const validRemoteItems = remoteItems.filter(isValidCreationPayload);
        setItems(localItems => presentationDemo
          ? [
              ...validRemoteItems,
              ...localItems.filter(local => !validRemoteItems.some(remote => remote.item.id === local.item.id)),
            ]
          : validRemoteItems);
      })
      .catch(() => {
        if (active && !presentationDemo) onNotice("账号作品加载失败，请稍后重试");
      });
    return () => { active = false; };
  }, [accountId, enabled, onNotice, presentationDemo, setItems]);

  const save = async (payload: CreatedProductPayload) => {
    if (presentationDemo) {
      setItems(current => [payload, ...current.filter(item => item.item.id !== payload.item.id)]);
      void saveCreation(payload).catch(() => undefined);
      onNotice("演示作品已保存到本机");
      return true;
    }
    if (!cloudModeEnabled || !hasCloudIdentity) {
      onNotice("未连接真实作品服务，草稿已保留");
      return false;
    }
    try {
      await saveCreation(payload);
      setItems(current => [payload, ...current.filter(item => item.item.id !== payload.item.id)]);
      onNotice("作品已保存到我的创作");
      return true;
    } catch (caught) {
      onNotice(caught instanceof Error ? caught.message : "作品保存失败，草稿已保留");
      return false;
    }
  };

  return { items, save };
}
