import { useRef, useState } from "react";
import { X } from "lucide-react";
import {
  ACCOUNT_ROLE_LABELS,
  type AccountRole,
} from "../domain/authSecurity";
import type { ProfileIdentity } from "../domain/profile";
import { AdminMfaRecoverySettings } from "./AdminMfaRecoverySettings";
import { AdminBackupTakeoverSettings } from "./AdminBackupTakeoverSettings";
import { IdoBrandWordmark } from "./IdoBrand";
import { AccountCenterPanel } from "./AccountCenterPanel";
import { formatAccountSignOutFailure } from "../orchestration/accountSignOut";
import { useDialogAccessibility } from "../hooks/useDialogAccessibility";

const ROLE_DESCRIPTIONS: Record<AccountRole, string> = {
  demo: "仅使用演示数据，不代表真实账号权限",
  unknown: "店铺权限接口暂时不可用，系统没有把当前账号误判为消费者",
  consumer: "可创作和购买，不具备店铺或平台审核权限",
  merchant: "可管理自己的店铺，不具备平台审核权限",
  admin: "具备平台审核权限，登录必须完成双重验证",
};

export function ProfileSettingsSheet({
  open,
  identity,
  onClose,
  onIdentityChange,
  onSignOut,
}: {
  open: boolean;
  identity: ProfileIdentity;
  onClose: () => void;
  onIdentityChange: (identity: ProfileIdentity) => void;
  onSignOut: () => Promise<void>;
}) {
  const [signOutBusy, setSignOutBusy] = useState(false);
  const [signOutError, setSignOutError] = useState("");
  const signOutLock = useRef(false);
  const dialogRef = useDialogAccessibility<HTMLDivElement>(open, onClose);
  const roleLabel = ACCOUNT_ROLE_LABELS[identity.role];

  const handleSignOut = async () => {
    if (signOutLock.current) return;
    signOutLock.current = true;
    setSignOutBusy(true);
    setSignOutError("");
    try {
      await onSignOut();
      onClose();
    } catch (error) {
      setSignOutError(formatAccountSignOutFailure(error));
    } finally {
      signOutLock.current = false;
      setSignOutBusy(false);
    }
  };

  if (!open) {
    return null;
  }

  return (
    <div ref={dialogRef} data-dialog-layer className="absolute inset-0 z-40 flex items-end bg-slate-950/18 backdrop-blur-[2px]">
      <button tabIndex={-1} aria-hidden="true" className="absolute inset-0 cursor-default" onClick={onClose} disabled={signOutBusy} aria-label="关闭设置" />
      <section role="dialog" aria-modal="true" aria-labelledby="profile-settings-title" className="relative max-h-[92%] w-full overflow-y-auto rounded-t-[24px] bg-white px-5 pb-6 pt-3 shadow-[0_-16px_40px_rgba(15,23,42,0.16)]">
        <span className="mx-auto mb-4 block h-1 w-10 rounded-full bg-slate-200" />
        <div className="mb-4 flex items-center justify-between">
          <div>
            <h3 id="profile-settings-title" className="text-[18px] font-extrabold text-slate-950">账号与隐私</h3>
            <p className="mt-0.5 text-[11px] text-slate-500">资料、偏好和数据生命周期</p>
          </div>
          <button onClick={onClose} disabled={signOutBusy} className="flex h-8 w-8 items-center justify-center rounded-full bg-slate-100 text-slate-500 disabled:opacity-50" aria-label="完成设置">
            <X size={14} />
          </button>
        </div>

        <div className="mb-3 flex items-center gap-3 rounded-[16px] bg-slate-50 px-3.5 py-3">
          <img src={identity.avatarUrl} alt="" className="h-10 w-10 rounded-[13px] object-cover" />
          <div className="min-w-0 flex-1">
            <p className="truncate text-[13px] font-extrabold text-slate-900">{identity.displayName}</p>
            <p className="mt-0.5 truncate text-[10px] text-slate-500">{identity.email ?? "配置 Supabase 公开密钥后启用真实账号"}</p>
          </div>
          {!identity.isDemo && (
            <button
              onClick={() => void handleSignOut()}
              disabled={signOutBusy}
              className="h-8 rounded-[10px] border border-slate-200 bg-white px-3 text-[11px] font-extrabold text-slate-700 disabled:opacity-50"
            >
              {signOutBusy ? "正在退出" : "退出"}
            </button>
          )}
        </div>

        {signOutError && (
          <p role="alert" className="mb-3 rounded-[12px] bg-rose-50 px-3 py-2.5 text-[11px] leading-5 text-rose-700">
            {signOutError}
          </p>
        )}

        <div data-testid="account-role-summary" className="mb-3 rounded-[16px] border border-slate-200 bg-white px-3.5 py-3">
          <div className="flex items-center justify-between gap-3">
            <span className="text-[12px] font-extrabold text-slate-800">当前身份</span>
            <span className="rounded-full bg-slate-100 px-2.5 py-1 text-[10px] font-extrabold text-slate-700">
              {roleLabel}
            </span>
          </div>
          <p className="mt-1.5 text-[10px] leading-5 text-slate-500">{ROLE_DESCRIPTIONS[identity.role]}</p>
        </div>

        {identity.role === "admin" && <><AdminMfaRecoverySettings /><AdminBackupTakeoverSettings /></>}

        <div className="mb-3 rounded-[16px] border border-slate-200 bg-white px-3.5 py-3">
          <p className="text-[12px] font-extrabold text-slate-800">通知与隐私</p>
          <p className="mt-1 text-[10px] leading-5 text-slate-500">前往“我的 → 通知”按账号管理关注、互动和锁屏预览偏好。</p>
        </div>

        <AccountCenterPanel identity={identity} onIdentityChange={onIdentityChange} />
        <IdoBrandWordmark className="mx-auto mt-5 h-auto w-44 object-contain" />
      </section>
    </div>
  );
}
