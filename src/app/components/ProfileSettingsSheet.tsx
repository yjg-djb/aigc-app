import { useState } from "react";
import { X } from "lucide-react";
import {
  ACCOUNT_ROLE_LABELS,
  type AccountRole,
} from "../domain/authSecurity";
import type { ProfileIdentity } from "../domain/profile";
import { AdminMfaRecoverySettings } from "./AdminMfaRecoverySettings";
import { IdoBrandWordmark } from "./IdoBrand";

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
  onSignOut,
}: {
  open: boolean;
  identity: ProfileIdentity;
  onClose: () => void;
  onSignOut: () => void;
}) {
  const [notificationEnabled, setNotificationEnabled] = useState(true);
  const [autoSaveEnabled, setAutoSaveEnabled] = useState(true);
  const [publicByDefault, setPublicByDefault] = useState(false);
  const roleLabel = ACCOUNT_ROLE_LABELS[identity.role];
  const preferences: [string, string, boolean, () => void][] = [
    ["消息提醒", "订单、互动和创作进度", notificationEnabled, () => setNotificationEnabled(value => !value)],
    ["自动保存创作", "编辑时持续保存草稿", autoSaveEnabled, () => setAutoSaveEnabled(value => !value)],
    ["作品默认公开", "发布时允许社区浏览", publicByDefault, () => setPublicByDefault(value => !value)],
  ];

  if (!open) {
    return null;
  }

  return (
    <div className="absolute inset-0 z-40 flex items-end bg-slate-950/18 backdrop-blur-[2px]">
      <button className="absolute inset-0 cursor-default" onClick={onClose} aria-label="关闭设置" />
      <section className="relative max-h-[92%] w-full overflow-y-auto rounded-t-[24px] bg-white px-5 pb-6 pt-3 shadow-[0_-16px_40px_rgba(15,23,42,0.16)]">
        <span className="mx-auto mb-4 block h-1 w-10 rounded-full bg-slate-200" />
        <div className="mb-4 flex items-center justify-between">
          <div>
            <h3 className="text-[18px] font-extrabold text-slate-950">偏好设置</h3>
            <p className="mt-0.5 text-[11px] text-slate-500">设置会自动保存在当前设备</p>
          </div>
          <button onClick={onClose} className="flex h-8 w-8 items-center justify-center rounded-full bg-slate-100 text-slate-500" aria-label="完成设置">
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
              onClick={() => { onClose(); onSignOut(); }}
              className="h-8 rounded-[10px] border border-slate-200 bg-white px-3 text-[11px] font-extrabold text-slate-700"
            >
              退出
            </button>
          )}
        </div>

        <div data-testid="account-role-summary" className="mb-3 rounded-[16px] border border-slate-200 bg-white px-3.5 py-3">
          <div className="flex items-center justify-between gap-3">
            <span className="text-[12px] font-extrabold text-slate-800">当前身份</span>
            <span className="rounded-full bg-slate-100 px-2.5 py-1 text-[10px] font-extrabold text-slate-700">
              {roleLabel}
            </span>
          </div>
          <p className="mt-1.5 text-[10px] leading-5 text-slate-500">{ROLE_DESCRIPTIONS[identity.role]}</p>
        </div>

        {identity.role === "admin" && <AdminMfaRecoverySettings />}

        <div className="space-y-2">
          {preferences.map(([label, description, enabled, toggle]) => (
            <button
              key={label}
              onClick={toggle}
              aria-label={`${label}：${description}`}
              aria-pressed={enabled}
              className="flex w-full items-center justify-between rounded-[16px] bg-slate-50 px-3.5 py-3 text-left"
            >
              <span>
                <span className="block text-[13px] font-extrabold text-slate-800">{label}</span>
                <span className="mt-0.5 block text-[10px] text-slate-500">{description}</span>
              </span>
              <span className={`relative h-6 w-10 rounded-full transition-colors ${enabled ? "bg-teal-500" : "bg-slate-300"}`}>
                <span className={`absolute top-1 h-4 w-4 rounded-full bg-white shadow-sm transition-transform ${enabled ? "translate-x-5" : "translate-x-1"}`} />
              </span>
            </button>
          ))}
        </div>
        <IdoBrandWordmark className="mx-auto mt-5 h-auto w-44 object-contain" />
      </section>
    </div>
  );
}
