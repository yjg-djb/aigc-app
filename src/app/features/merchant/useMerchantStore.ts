import { useCallback, useEffect } from "react";
import { useAccountState } from "../shared/useAccountState";
import { getMerchantStore } from "./api";
import type { MerchantStore } from "./types";

type MerchantStoreOptions = {
  accountId: string | null;
  enabled: boolean;
  presentationDemo: boolean;
};

export function useMerchantStore({ accountId, enabled, presentationDemo }: MerchantStoreOptions) {
  const accountKey = presentationDemo ? "demo" : accountId ?? "anonymous";
  const [store, setStore] = useAccountState<MerchantStore | null>(accountKey, () => null, null);

  const refresh = useCallback(async () => {
    if (!enabled) {
      setStore(null);
      return;
    }
    try {
      setStore(await getMerchantStore());
    } catch {
      setStore(null);
    }
  }, [enabled, setStore]);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  return { store, refresh };
}
