import { useEffect, useState } from "react";
import { getCurrentSession, onAuthStateChange, type AuthSession } from "../../services/identity";
import type { ApiRequestScope } from "../../services/httpClient";
import { canOpenPlatformPanel, parsePermissionsEffectKey, permissionsEffectKey } from "../admin/platformPermissions";
import type { OperationsController } from "./operationsController";
import type { OperationRole } from "./operationsContract";
import type { InventoryController } from "./inventoryController";
// Clients/controllers (with their contracts) load on demand, outside the after-sales page chunk.
const loadOperationModules = () => Promise.all([import("./operationsClient"), import("./operationsController"), import("./inventoryClient"), import("./inventoryController")]);
const PLATFORM_AFTER_SALES_PERMISSIONS = [
  "platform.after_sales.read",
  "platform.after_sales.manage",
  "platform.finance.read",
  "platform.finance.manage",
  "platform.orders.manage",
] as const;
export interface OperationsConnection { readonly id: number; readonly role: OperationRole; readonly revision: number; readonly isCurrent: () => boolean; readonly actorId: string; readonly scope: ApiRequestScope; readonly controller: OperationsController; readonly inventory: InventoryController; }
export function useOperationsConnection(role: OperationRole, permissions?: readonly string[] | null) {
  const [connection, setConnection] = useState<OperationsConnection | null>(null), [message, setMessage] = useState("正在核验售后管理身份…"), [revision, setRevision] = useState(0);
  const permissionsKey = role === "platform" ? permissionsEffectKey(permissions) : "__merchant__";
  useEffect(() => {
    let active = true, version = 0, revoke = () => {};
    const resolvedPermissions = role === "platform" ? parsePermissionsEffectKey(permissionsKey) : undefined;
    const apply = (session: AuthSession | null) => {
      revoke(); const id = ++version; setConnection(null);
      if (role === "platform") {
        const decision = canOpenPlatformPanel(session, {
          permissions: resolvedPermissions,
          requiredPermissions: PLATFORM_AFTER_SALES_PERMISSIONS,
        });
        if (!decision.allowed) {
          setMessage(
            decision.reason === "permission_denied"
              ? "当前平台角色无售后或退款查看权限，请联系管理员调整岗位权限。"
              : "平台售后需要管理身份及双重验证，请重新登录。",
          );
          return;
        }
      } else if (!session || !["merchant", "admin"].includes(session.user.app_metadata.role)) {
        setMessage("请使用店铺管理账号登录后处理售后。");
        return;
      }
      if (!session) return;
      let valid = true; revoke = () => { valid = false; }; const isCurrent = () => active && valid;
      const inventoryCurrent = () => isCurrent() && role === "platform";
      const scope: ApiRequestScope = { accessToken: session.access_token, isCurrent };
      void loadOperationModules().then(([{ createOperationsClient }, { createOperationsController }, { createInventoryClient }, { createInventoryController }]) => {
        if (!isCurrent()) return;
        setConnection({ id, role, revision, isCurrent, actorId: session.user.id, scope,
          controller: createOperationsController(createOperationsClient(scope, role), isCurrent),
          inventory: createInventoryController(createInventoryClient({ accessToken: session.access_token, isCurrent: inventoryCurrent }, session.user.id), inventoryCurrent) });
      }).catch(() => { if (isCurrent()) setMessage("售后管理模块加载失败，请重新核验。"); });
    };
    const unsubscribe = onAuthStateChange(session => { if (active) apply(session); });
    void getCurrentSession().then(session => { if (active && version === 0) apply(session); }).catch(() => { if (active && version === 0) setMessage("售后身份读取失败，请重新核验。"); });
    return () => { active = false; revoke(); unsubscribe(); };
  }, [role, revision, permissionsKey]);
  return { connection: connection?.role === role && connection.revision === revision && connection.isCurrent() ? connection : null, message, revision, retry: () => setRevision(n => n + 1) };
}
