import { MessageSquare, Settings, Sparkles } from "lucide-react";
import type { ProfileIdentity } from "../domain/profile";
import { ACCOUNT_ROLE_LABELS } from "../domain/authSecurity";
import { ACTION_GRADIENT as AG } from "../styles/tokens";

export function ProfileIdentityHeader({
  identity,
  unreadCount,
  workCount,
  orderCount,
  savedCount,
  onOpenMessages,
  onOpenSettings,
  onSelectStat,
}: {
  identity: ProfileIdentity;
  unreadCount: number;
  workCount: number;
  orderCount: number;
  savedCount: number;
  onOpenMessages: () => void;
  onOpenSettings: () => void;
  onSelectStat: (section: number) => void;
}) {
  const roleLabel = ACCOUNT_ROLE_LABELS[identity.role];
  const stats: [string, string, number][] = [
    [String(workCount), "作品", 0],
    [String(orderCount), "订单", 1],
    [String(savedCount), "收藏", 2],
  ];

  return (
    <div className="relative overflow-hidden px-5 pb-4 pt-8">
      <div className="absolute inset-0 opacity-[0.04]" style={{background:AG}} />
      <div className="relative mb-4 flex items-center gap-3">
        <div className="relative flex-shrink-0">
          <div className="h-14 w-14 overflow-hidden rounded-[18px] border-2 border-white shadow-md">
            <img src={identity.avatarUrl} alt={identity.displayName} className="h-full w-full object-cover" />
          </div>
          <div className="absolute -bottom-1 -right-1 flex h-5 w-5 items-center justify-center rounded-full shadow-sm" style={{background:AG}}>
            <Sparkles size={9} className="text-white" />
          </div>
        </div>
        <div className="min-w-0 flex-1">
          <h2 className="truncate text-[18px] font-extrabold leading-tight text-slate-950" style={{fontFamily:"'Plus Jakarta Sans',sans-serif"}}>
            {identity.displayName}
          </h2>
          <div className="mt-1 flex min-w-0 items-center gap-2">
            <p className="min-w-0 truncate text-[11px] font-medium text-slate-500">{identity.email ?? "本地演示账号"}</p>
            <span data-testid="profile-role-badge" className="flex-shrink-0 rounded-full bg-slate-950 px-2 py-0.5 text-[9px] font-extrabold text-white">
              {roleLabel}
            </span>
          </div>
        </div>
        <div className="flex flex-shrink-0 items-center gap-2">
          <button
            onClick={onOpenMessages}
            className="relative flex h-8 w-8 items-center justify-center rounded-full border border-border bg-card shadow-sm transition-transform active:scale-95"
            aria-label="互动消息"
          >
            <MessageSquare size={15} />
            {unreadCount > 0 && (
              <span className="absolute -right-1 -top-1 flex h-4 min-w-4 items-center justify-center rounded-full bg-slate-950 px-1 text-[8px] font-extrabold text-white ring-2 ring-background">
                {unreadCount}
              </span>
            )}
          </button>
          <button
            onClick={onOpenSettings}
            className="flex h-8 w-8 items-center justify-center rounded-full border border-border bg-card shadow-sm"
            aria-label="设置"
          >
            <Settings size={15} />
          </button>
        </div>
      </div>

      <div className="grid grid-cols-3 divide-x divide-slate-100 overflow-hidden rounded-[18px] bg-card shadow-sm ring-1 ring-slate-100">
        {stats.map(([value, label, target]) => (
          <button key={label} onClick={() => onSelectStat(target)} className="py-3 text-center transition-colors active:bg-slate-50">
            <p className="text-[18px] font-extrabold leading-none">{value}</p>
            <p className="mt-1 text-[10px] text-muted-foreground">{label}</p>
          </button>
        ))}
      </div>
    </div>
  );
}
