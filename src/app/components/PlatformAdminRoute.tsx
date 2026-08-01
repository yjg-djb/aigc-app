import { lazy } from "react";

import type { AppRoute, PlatformAdminSection } from "../navigation/routes";
import { AsyncPageBoundary } from "./AsyncPageBoundary";

const PlatformAdminCenterPage = lazy(() => import("./PlatformAdminCenterPage").then(module => ({ default:module.PlatformAdminCenterPage })));

export function PlatformAdminRoute({
  route,
  canAccess,
  presentationDemo,
  onBack,
  onRefreshCatalog,
  onSectionChange,
}: {
  route: AppRoute | null;
  canAccess: boolean;
  presentationDemo: boolean;
  onBack: () => void;
  onRefreshCatalog: () => Promise<void>;
  onSectionChange: (section: PlatformAdminSection) => void;
}) {
  if (route?.view !== "platformAdmin") return null;
  if (!canAccess) {
    return (
      <div className="flex h-full items-center justify-center bg-[#F7F8FB] px-6" role="alert">
        <div className="w-full max-w-sm rounded-[24px] bg-white p-6 text-center shadow-sm ring-1 ring-slate-100">
          <p className="text-[16px] font-extrabold text-slate-950">无法进入平台管理中心</p>
          <p className="mt-2 text-[12px] leading-5 text-slate-500">此入口仅对已完成双重验证的平台管理员开放。</p>
          <button onClick={onBack} className="mt-5 min-h-11 rounded-full bg-slate-950 px-5 text-[12px] font-extrabold text-white">返回市场</button>
        </div>
      </div>
    );
  }
  return (
    <AsyncPageBoundary loadingLabel="正在载入平台管理中心" onRecover={onBack} recoverLabel="返回市场" resetKey="platform-admin-center">
      <PlatformAdminCenterPage
        section={route.data.section}
        presentationDemo={presentationDemo}
        onBack={onBack}
        onRefreshCatalog={onRefreshCatalog}
        onSectionChange={onSectionChange}
      />
    </AsyncPageBoundary>
  );
}
