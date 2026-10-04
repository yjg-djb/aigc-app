import { useEffect, useState } from "react";
import { getCurrentSession, onAuthStateChange, type AuthSession } from "../../services/identity";
import { createMerchantOrderClient, type MerchantOrderClient } from "./merchantOrderClient";
import { createMerchantActionController, type MerchantActionController } from "./merchantActionController";
export interface MerchantConnection { readonly id: number; readonly storeId: string; readonly api: MerchantOrderClient; readonly actions: MerchantActionController; }
export function useMerchantOrderConnection(storeId: string) {
  const [connection, setConnection] = useState<MerchantConnection | null>(null), [message, setMessage] = useState("正在核验店铺订单身份…"), [revision, setRevision] = useState(0);
  useEffect(() => {
    let active = true, version = 0, revoke = () => {};
    const apply = (session: AuthSession | null) => {
      revoke(); const id = ++version; setConnection(null);
      if (!session || !["merchant", "admin"].includes(session.user.app_metadata.role)) { setMessage("请使用当前店铺管理账号登录后读取订单。"); return; }
      let valid = true; revoke = () => { valid = false; }; const isCurrent = () => active && valid;
      const api = createMerchantOrderClient({ accessToken: session.access_token, isCurrent }, storeId);
      setConnection({ id, storeId, api, actions: createMerchantActionController(api, isCurrent) });
    };
    const unsubscribe = onAuthStateChange(session => { if (active) apply(session); });
    void getCurrentSession().then(session => { if (active && version === 0) apply(session); }).catch(() => { if (active && version === 0) setMessage("店铺身份读取失败，请重新核验。"); });
    return () => { active = false; revoke(); unsubscribe(); };
  }, [storeId, revision]);
  return { connection: connection?.storeId === storeId ? connection : null, message, retry: () => setRevision(n => n + 1), revision };
}
