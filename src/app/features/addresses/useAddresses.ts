import { useEffect, useRef } from "react";
import { useAccountState } from "../shared/useAccountState";
import { createAddress, listAddresses } from "./api";
import type { ApiAddress } from "./types";

const EMPTY_ADDRESSES: ApiAddress[] = [];

type AddressesOptions = {
  accountId: string | null;
  catalogLoading: boolean;
  cloudModeEnabled: boolean;
  hasCloudIdentity: boolean;
  onNotice: (message: string) => void;
  presentationDemo: boolean;
};

export function useAddresses({
  accountId,
  catalogLoading,
  cloudModeEnabled,
  hasCloudIdentity,
  onNotice,
  presentationDemo,
}: AddressesOptions) {
  const accountKey = presentationDemo ? "demo" : accountId ?? "anonymous";
  const [items, setItems] = useAccountState(accountKey, () => EMPTY_ADDRESSES, EMPTY_ADDRESSES);
  const sessionRevision = useRef(0);
  const pendingCreate = useRef<{ readonly fingerprint:string; readonly key:string } | null>(null);

  useEffect(() => {
    sessionRevision.current += 1;
    pendingCreate.current = null;
  }, [accountKey, cloudModeEnabled, hasCloudIdentity]);

  useEffect(() => {
    if (!cloudModeEnabled || !hasCloudIdentity || catalogLoading) return;
    let active = true;
    listAddresses()
      .then(addresses => {
        if (active) setItems(addresses);
      })
      .catch(() => {
        if (active) onNotice("账号地址加载失败，请稍后重试");
      });
    return () => { active = false; };
  }, [accountId, catalogLoading, cloudModeEnabled, hasCloudIdentity, onNotice, setItems]);

  const create = async (input: Omit<ApiAddress, "id">) => {
    const fingerprint=JSON.stringify(input),previous=pendingCreate.current,key=previous?.fingerprint===fingerprint?previous.key:crypto.randomUUID(),revision=sessionRevision.current;
    pendingCreate.current={fingerprint,key};
    const created = await createAddress(input,key);
    if(sessionRevision.current!==revision)throw new Error("账号会话已经变化，旧地址写入结果已丢弃");
    pendingCreate.current=null;
    setItems(current => [
      created,
      ...current
        .filter(address => address.id !== created.id)
        .map(address => created.is_default ? { ...address, is_default:false } : address),
    ]);
    onNotice("收货地址已保存到账号");
    return created;
  };

  return { items, create };
}
