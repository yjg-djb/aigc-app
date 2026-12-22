import { useEffect, useState } from "react";
import { getCurrentSession, onAuthStateChange, type AuthSession } from "../../../services/identity";
import { canOpenPlatformPanel, parsePermissionsEffectKey, permissionsEffectKey } from "../platformPermissions";
import { createAllocationApi } from "./api";
import { createAllocationController, type AllocationController } from "./controller";
import { RefundAllocationPage } from "./RefundAllocationPage";
import { allocationButton } from "./styles";

const ALLOCATION_REQUIRED_PERMISSIONS = ["platform.finance.read", "platform.finance.manage"] as const;

export function RefundAllocationPanel({
  initialRefundId = "",
  permissions,
}: {
  initialRefundId?: string;
  permissions?: readonly string[] | null;
}) {
  const [connection, setConnection] = useState<{ id: number; controller: AllocationController } | null>(null), [message, setMessage] = useState("正在核验财务管理身份…"), [revision, setRevision] = useState(0);
  const permissionsKey = permissionsEffectKey(permissions);
  useEffect(() => {
    let active = true, version = 0, revoke = () => {};
    const resolvedPermissions = parsePermissionsEffectKey(permissionsKey);
    const apply = (session: AuthSession | null) => {
      revoke(); const id = ++version; setConnection(null);
      const decision = canOpenPlatformPanel(session, {
        permissions: resolvedPermissions,
        requiredPermissions: ALLOCATION_REQUIRED_PERMISSIONS,
      });
      if (!decision.allowed) {
        setMessage(
          decision.reason === "permission_denied"
            ? "当前角色无财务金额分配查看权限，请联系管理员调整岗位权限。"
            : "金额分配需要平台管理身份及双重验证，请重新登录后查询。",
        );
        return;
      }
      if (!session) return;
      let valid = true; revoke = () => { valid = false; };
      const isCurrent = () => active && valid;
      setConnection({ id, controller: createAllocationController(createAllocationApi({ accessToken: session.access_token, isCurrent }, session.user.id), isCurrent) });
    };
    const unsubscribe = onAuthStateChange(session => { if (active) apply(session); });
    void getCurrentSession().then(session => { if (active && version === 0) apply(session); }).catch(() => { if (active && version === 0) setMessage("身份读取失败，请重新核验身份后查询。"); });
    return () => { active = false; revoke(); unsubscribe(); };
  }, [revision, permissionsKey]);
  return connection ? <RefundAllocationPage key={`${revision}:${connection.id}`} controller={connection.controller} initialRefundId={initialRefundId}/> : <div className="mt-5 space-y-3 rounded-2xl bg-white p-4 ring-1 ring-slate-200"><p role="status" className="text-sm text-slate-700">{message}</p><button type="button" className={`${allocationButton} bg-slate-100`} onClick={() => setRevision(value => value + 1)}>重新核验身份</button></div>;
}
