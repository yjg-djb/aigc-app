import { lazy } from "react";

import type { StoreIdentityStatus } from "../domain/authSecurity";
import type { AppRoute, MerchantWorkbenchSection } from "../navigation/routes";
import type { MerchantStore } from "../services/api";
import { AsyncPageBoundary } from "./AsyncPageBoundary";

const MerchantWorkbenchPage = lazy(() => import("./MerchantWorkbenchPage").then(module => ({ default:module.MerchantWorkbenchPage })));

export function MerchantWorkbenchRoute({
  route,
  store,
  storeStatus,
  presentationDemo,
  onBack,
  onRefreshCatalog,
  onRetryStore,
  onSectionChange,
  onStoreChanged,
}: {
  route: AppRoute | null;
  store: MerchantStore | null;
  storeStatus: StoreIdentityStatus;
  presentationDemo: boolean;
  onBack: () => void;
  onRefreshCatalog: () => Promise<void>;
  onRetryStore: () => Promise<void>;
  onSectionChange: (section: MerchantWorkbenchSection) => void;
  onStoreChanged: () => Promise<void>;
}) {
  if (route?.view !== "merchantWorkbench") return null;
  return (
    <AsyncPageBoundary loadingLabel="正在载入商家工作台" onRecover={onBack} recoverLabel="返回市场" resetKey="merchant-workbench">
      <MerchantWorkbenchPage
        section={route.data.section}
        store={store}
        storeStatus={storeStatus}
        presentationDemo={presentationDemo}
        onBack={onBack}
        onRefreshCatalog={onRefreshCatalog}
        onRetryStore={onRetryStore}
        onSectionChange={onSectionChange}
        onStoreChanged={onStoreChanged}
      />
    </AsyncPageBoundary>
  );
}
